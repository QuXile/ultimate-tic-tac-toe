import { randomInt } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Server } from 'node:net';
import { promisify } from 'node:util';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { gzip } from 'node:zlib';
import { WebSocketServer } from 'ws';
import { AIWorkerPool, runSearchWorker, type WorkerChannel } from '@uttt/core';
import { RoomError } from './handoff';
import { adapters } from './adapters';
import { address, DesktopLan, desktopOwner, gameOrigin, sameOrigin, type Upgrade } from './network';
import { HOST, ROOM_PATH, packetKind, packRoom, type Command, type RoomBasis, type RoomView, type Setup } from './protocol';
import { Room } from './room';
import { RoomSearchQueue } from './searchQueue';
import { modelLoader } from '../models/loader';

declare const __MODEL_PATH__: string;
declare const __ORT_PATH__: string;

const compress = promisify(gzip);
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_ROOMS = 16;

class Reply {
  readonly json: string;
  compressed?: Promise<Buffer>;
  constructor(result: unknown) { this.json = JSON.stringify({ result }); }
}

// 同一轮唤醒共用序列化和压缩结果。下一轮重取计时，避免重连后时钟滞后。
type Batch = { version: number } & Partial<Record<ReturnType<typeof packetKind>, Reply>>;
const replies = new WeakMap<Room, Batch>();
function broadcast(room: Room, view: RoomView, known: Partial<RoomBasis>): Reply {
  let batch = replies.get(room);
  if (batch?.version !== view.version) {
    batch = { version: view.version };
    replies.set(room, batch);
    setImmediate(() => { if (replies.get(room) === batch) replies.delete(room); });
  }
  const key = packetKind(view, known);
  return batch[key] ??= new Reply(packRoom(view, known));
}

// 子线程只启动搜索。
const SEARCH_THREAD = 'uttt-room-ai';
if (!isMainThread && workerData === SEARCH_THREAD) {
  const port = parentPort!;
  runSearchWorker({
    postMessage: message => port.postMessage(message),
    addEventListener: (_type, listen) => { port.on('message', data => listen({ data })); },
  }, modelLoader(pathToFileURL(resolve(__ORT_PATH__, 'ort.wasm.min.mjs')),
    id => readFile(resolve(__MODEL_PATH__, id + '.onnx'))));
}

function createChannel(): WorkerChannel {
  const thread = new Worker(new URL(import.meta.url), { workerData: SEARCH_THREAD, execArgv: [] });
  return {
    send: data => thread.postMessage(data),
    listen({ onMessage, onError }) {
      thread.on('message', onMessage);
      thread.on('error', onError);
      return () => {
        thread.off('message', onMessage);
        thread.off('error', onError);
      };
    },
    terminate: () => { void thread.terminate(); },
  };
}

interface Request {
  action: string;
  ip?: string | null;
  setup: Setup;
  code: string;
  token: string;
  version: number;
  revision: number;
  contentVersion?: number;
  name?: string;
  command: Command;
}

async function bodyOf(req: IncomingMessage): Promise<Request> {
  const mime = req.headers['content-type']?.split(';')[0]?.trim();
  if (mime !== 'application/json') throw new RoomError('请求无效。');
  const tooLarge = new RoomError('棋谱过大，请选择小于 8 MB 的存档。');
  if (Number(req.headers['content-length']) > MAX_BODY_BYTES) throw tooLarge;
  let bytes = 0;
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > MAX_BODY_BYTES) throw tooLarge;
    body += chunk;
  }
  const input: unknown = JSON.parse(body);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new RoomError('请求无效。');
  return input as Request;
}

export function createRooms(server?: Pick<Server, 'address' | 'on' | 'off'> | null, network?: { hostname?: string }) {
  const desktop = network instanceof DesktopLan ? network : undefined;
  const rooms = new Map<string, Room>();
  const searches = new RoomSearchQueue(availableParallelism());
  const pool = new AIWorkerPool(Math.max(2, searches.capacity), createChannel);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 2048 });
  const upgrade: Upgrade = (req, stream, head) => {
    if (req.url !== '/talk') {
      if (!req.headers['sec-websocket-protocol']) stream.destroy();
      return;
    }
    if (!gameOrigin(req, network?.hostname) || disposed) return void stream.destroy();
    sockets.handleUpgrade(req, stream, head, socket => {
      socket.on('error', () => socket.terminate());
      const expiry = setTimeout(() => socket.terminate(), 5000);
      socket.once('close', () => clearTimeout(expiry));
      socket.once('message', data => {
        clearTimeout(expiry);
        try {
          const { code, token } = JSON.parse(data.toString());
          const room = rooms.get(code);
          if (!room) return socket.close(4003);
          room.talk.connect(room.identify(token), socket);
        } catch { socket.close(4003); }
      });
    });
  };
  server?.on('upgrade', upgrade);
  let disposed = false;
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms) if (room.expire(now)) rooms.delete(code);
  }, 1_000).unref();

  async function dispatch(request: Request, signal: AbortSignal, req: IncomingMessage) {
    if (disposed || signal.aborted) throw new RoomError('房间服务已关闭。');
    const { action, code, token, version } = request;
    const port = req.socket.localPort!;
    if (!sameOrigin(req) && ['create', 'lan', 'info'].includes(action)) {
      throw new RoomError('请在本机管理房间服务。');
    }
    if (action === 'lan') {
      if (!desktop || !desktopOwner(req)) throw new RoomError('请在运行游戏的电脑上管理局域网。');
      if (request.ip === null && rooms.size) throw new RoomError('请先结束房间共享，再关闭局域网。');
      return desktop.configure(port, request.ip, upgrade);
    }
    if (action === 'info') {
      if (desktop) return desktopOwner(req) && desktop.link ? [desktop.link] : [];
      const remote = req.socket.remoteAddress?.replace(/^::ffff:/, '');
      if (remote !== '::1' && remote !== '127.0.0.1') return [{ url: req.headers.origin + '/' }];
      if (network?.hostname) return [{ url: address(network.hostname, port, true) }];
      const bound = server?.address();
      if (!bound || typeof bound === 'string') return [];
      const any = bound.address === '0.0.0.0' || bound.address === '::';
      return (await adapters())
        .filter(item => any || item.ip === bound.address)
        .map(adapter => ({ url: address(adapter.ip, port, req.headers.origin?.startsWith('https:')), adapter }));
    }
    if (action === 'create') {
      if (desktop && (!desktopOwner(req) || !desktop.link)) throw new RoomError('请先在本机开启局域网。');
      if (rooms.size >= MAX_ROOMS) throw new RoomError('房间已满，请稍后重试。');
      let id: string;
      do id = String(randomInt(100000, 1000000)); while (rooms.has(id));
      const room = new Room(id, request.setup, ruleId => searches.attach(pool.host(ruleId)), request.name);
      rooms.set(id, room);
      return room.owner();
    }

    const room = rooms.get(code);
    if (!room) throw new RoomError('房间不存在或已关闭。');
    if (action === 'join') return room.join(request.name);
    const id = room.identify(token);
    if (action === 'leave') {
      room.leave(id);
      if (id === HOST) rooms.delete(code);
      return id === HOST ? packRoom(room.view()) : null;
    }
    if (action === 'watch') {
      const changed = await room.wait(version, signal, id, request.contentVersion);
      return changed && !signal.aborted ? broadcast(room, room.afterWait(token), request) : null;
    } else if (action === 'act' && request.command) {
      room.act(id, request.revision, request.command);
    } else throw new RoomError('请求无效。');
    return broadcast(room, room.view(), request);
  }

  async function respond(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!gameOrigin(req, network?.hostname)) throw new RoomError('请求来源无效。');
      if (!sameOrigin(req)) {
        res.setHeader('Access-Control-Allow-Origin', req.headers.origin!);
        res.setHeader('Vary', 'Origin');
        if (req.method === 'OPTIONS') {
          res.writeHead(204, {
            'Access-Control-Allow-Methods': 'POST',
            'Access-Control-Allow-Headers': 'Content-Type',
            'Access-Control-Max-Age': '600',
          }).end();
          return;
        }
      }
      if (req.method !== 'POST') throw new RoomError('请求来源无效。');
      const result = await dispatch(await bodyOf(req), controller.signal, req);
      if (controller.signal.aborted) return;
      const body = result instanceof Reply ? result : new Reply(result);
      if (body.json.length > 4096 && /(?:^|,)\s*gzip\s*(?:,|$)/.test(req.headers['accept-encoding'] ?? '')) {
        const bytes = await (body.compressed ??= compress(body.json, { level: 1 }));
        res.setHeader('Content-Encoding', 'gzip');
        res.end(bytes);
      } else {
        res.end(body.json);
      }
    } catch (error) {
      const message = error instanceof RoomError ? error.message : '请求无效。';
      res.end(JSON.stringify({ error: message }));
    }
  }

  return {
    path: ROOM_PATH,
    handle(req: IncomingMessage, res: ServerResponse): void {
      void respond(req, res);
    },
    dispose(): void {
      disposed = true;
      server?.off('upgrade', upgrade);
      for (const socket of sockets.clients) socket.terminate();
      sockets.close();
      clearInterval(timer);
      for (const room of rooms.values()) room.leave(HOST);
      rooms.clear();
    },
  };
}
