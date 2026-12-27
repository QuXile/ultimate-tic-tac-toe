import { readFileSync, readdirSync } from 'node:fs';
import type { RequestListener } from 'node:http';
import { isMainThread } from 'node:worker_threads';
import { isolationHeaders } from './headers';
import { createRooms } from './middleware';
import { listener, tlsFiles } from './listener';
import { adapters } from './adapters';
import { address, DesktopLan, desktopOwner, localRequest } from './network';
import { models } from '../models/catalog';
import { modelFiles, serveModel } from '../models/assets';

function serve(): void {
  const desktop = process.env['UTTT_DESKTOP'] === '1';
  const localOnly = desktop || process.env['UTTT_LOCAL_ONLY'] === '1';
  const port = Number(process.env['UTTT_PORT'] ?? (desktop ? 47823 : 5173));

  // 常规页面在启动时读取，模型和推理库按需发送。
  const files = new Map<string, { type: string; data: Buffer }>();
  const add = (name: string, type: string): void => {
    files.set('/' + name, { type, data: readFileSync('dist/' + name) });
  };
  const html = readFileSync('dist/index.html', 'utf8');
  const page = (mode: string) => ({
    type: 'text/html', data: Buffer.from(html.replace('<head>', `<head><meta name="uttt-lan" content="${mode}">`)),
  });
  const index = page(desktop ? 'guest' : '1');
  const owner = desktop ? page('desktop') : index;
  add('favicon.svg', 'image/svg+xml');
  add('THIRD-PARTY-NOTICES.txt', 'text/plain; charset=utf-8');
  for (const name of readdirSync('dist/assets')) {
    if (name.endsWith('.js')) add('assets/' + name, 'text/javascript');
    if (name.endsWith('.css')) add('assets/' + name, 'text/css');
  }
  const assets = modelFiles(models);
  const servePage: RequestListener = (req, res) => {
    if (!localRequest(req, network.hostname)) {
      return res.writeHead(403).end();
    }
    const path = req.url?.split('?')[0] ?? '';
    if (path === rooms.path) return rooms.handle(req, res);
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    if (path.startsWith('/models/')) {
      const file = assets.get(path.slice('/models/'.length));
      if (file) return serveModel(file, res);
    }
    const file = path === '/' || path === '/index.html' ? (desktopOwner(req) ? owner : index) : files.get(path);
    if (!file) return res.writeHead(404).end();
    res.writeHead(200, { ...isolationHeaders, 'Content-Type': file.type, 'Content-Length': file.data.length,
      'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : file.data);
  };
  const network = desktop ? new DesktopLan(servePage) : listener(servePage, tlsFiles());
  const { server } = network;
  const rooms = createRooms(server, network);
  server.once('close', rooms.dispose);
  server.once('error', (error: NodeJS.ErrnoException) => {
    rooms.dispose();
    console.error(`端口 ${port} 无法使用（${error.code}）。请关闭占用端口的程序，或设置 UTTT_PORT 后重试。`);
    process.exitCode = 1;
  });
  server.listen(port, localOnly ? '127.0.0.1' : '0.0.0.0', async () => {
    const bound = server.address();
    const actual = bound && typeof bound === 'object' ? bound.port : port;
    if (network instanceof DesktopLan) {
      process.stdin.once('end', () => process.exit(0)).resume();
      console.log(actual);
      return;
    }
    const { secure, hostname } = network;
    if (hostname) console.log(`打开 ${address(hostname, actual, secure)}`);
    else {
      console.log(`本机打开 ${address('localhost', actual, secure)}`);
      for (const { name, kind, ip } of await adapters()) console.log(`${kind} · ${name}  ${address(ip, actual, secure)}`);
    }
    console.log('按 Ctrl+C 关闭房间服务。');
  });
}

if (isMainThread) serve();
