import { once } from 'node:events';
import { createServer, type IncomingMessage, type RequestListener, type Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { TLSSocket } from 'node:tls';
import { adapters } from './adapters';
import { RoomError } from './handoff';
import { listener, tlsFiles } from './listener';
import { PRIVATE_IP, type LanLink, type LanStatus } from './protocol';

const localOnly = process.env['UTTT_LOCAL_ONLY'] === '1';
export type Upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => void;

function authority(name: string, port: number, secure = false): string {
  return port === (secure ? 443 : 80) ? name : `${name}:${port}`;
}

export function address(name: string, port: number, secure = false): string {
  return `${secure ? 'https' : 'http'}://${authority(name, port, secure)}/`;
}

export function sameOrigin(req: IncomingMessage): boolean {
  return req.headers.origin === `${req.socket instanceof TLSSocket ? 'https' : 'http'}://${req.headers.host}`;
}

export function localRequest(req: IncomingMessage, hostname?: string): boolean {
  const { localPort, remoteAddress, localAddress } = req.socket;
  const remote = remoteAddress?.replace(/^::ffff:/, '') ?? '';
  if (!localPort || !localAddress) return false;
  if (remote !== '::1' && !remote.startsWith('127.') && (localOnly || !PRIVATE_IP.test(remote))) return false;
  const local = localAddress.replace(/^::ffff:/, '');
  const secure = req.socket instanceof TLSSocket;
  const names = secure && hostname ? [hostname] : PRIVATE_IP.test(local) ? [local] : ['localhost', '127.0.0.1', '[::1]'];
  return names.some(name => req.headers.host === authority(name, localPort, secure));
}

export function gameOrigin(req: IncomingMessage, hostname?: string): boolean {
  if (!localRequest(req, hostname)) return false;
  const { host, origin } = req.headers;
  if (sameOrigin(req)) return true;
  if (hostname || !PRIVATE_IP.test(host!)) return false;
  return origin === 'http://127.0.0.1:47823' || origin === 'http://localhost:5173'
    || origin === 'http://127.0.0.1:5173';
}

export function desktopOwner(req: IncomingMessage): boolean {
  return req.socket.localAddress === '127.0.0.1' && req.socket.remoteAddress === '127.0.0.1'
    && req.headers.host === authority('127.0.0.1', req.socket.localPort!);
}

export class DesktopLan {
  readonly server: Server;
  hostname?: string;
  #shared?: Server;
  link: LanLink | null = null;

  constructor(private readonly serve: RequestListener) {
    this.server = createServer(serve);
  }

  async configure(port: number, ip: string | null | undefined, upgrade: Upgrade): Promise<LanStatus> {
    if (ip === null) {
      if (this.#shared && !this.link) throw new RoomError('局域网正在开启，请稍后重试。');
      this.#shared?.close();
      this.#shared?.closeAllConnections();
      this.#shared = undefined;
      this.hostname = undefined;
      this.link = null;
    }
    const list = await adapters();
    const files = this.#shared ? undefined : tlsFiles();
    if (ip) {
      if (this.#shared) throw new RoomError('局域网已在其他窗口开启，请重新打开联机面板。');
      const adapter = list.find(item => item.ip === ip);
      if (!adapter) throw new RoomError('网络已变更，请重新选择连接。');
      const { server, secure, hostname } = listener(this.serve, files, ip);
      this.#shared = server;
      server.on('upgrade', upgrade);
      try {
        server.listen(port, ip);
        await once(server, 'listening');
        this.hostname = hostname;
        this.link = { url: address(hostname ?? ip, port, secure), adapter };
      } catch {
        this.#shared = undefined;
        throw new RoomError('无法在该网络上开启服务。请检查网络连接和端口占用。');
      }
    }
    return { adapters: list, link: this.link, https: this.link ? this.link.url.startsWith('https:') : !!files };
  }
}
