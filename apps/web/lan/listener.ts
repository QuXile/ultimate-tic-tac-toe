import { X509Certificate } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { createServer, type RequestListener, type Server } from 'node:http';
import { createServer as httpsServer } from 'node:https';
import { join } from 'node:path';
import { RoomError } from './handoff';

export function tlsFiles() {
  const { UTTT_TLS_CERT: cert, UTTT_TLS_KEY: key, UTTT_TLS_HOST: host, UTTT_TLS_DIR: dir } = process.env;
  if (cert || key || host) return { cert, key, host: host || undefined };
  if (!dir) return;
  let files: string[];
  try {
    mkdirSync(dir, { recursive: true });
    files = readdirSync(dir).map(name => name.toLowerCase());
  } catch { throw new RoomError('无法读取 HTTPS 配置目录，请检查文件夹权限。'); }
  if (!files.some(f => f.endsWith('.pem') || f === 'host.txt')) return;
  return {
    cert: join(dir, 'cert.pem'), key: join(dir, 'key.pem'),
    hostFile: files.includes('host.txt') ? join(dir, 'host.txt') : undefined,
  };
}

export function listener(serve: RequestListener, files?: ReturnType<typeof tlsFiles>, ip?: string): {
  server: Server; secure: boolean; hostname?: string;
} {
  if (!files) return { server: createServer(serve), secure: false };
  if (!files.cert || !files.key) throw new RoomError('启用 HTTPS 需同时指定 UTTT_TLS_CERT 和 UTTT_TLS_KEY。');
  let cert: Buffer, key: Buffer, hostname: string | undefined;
  try {
    cert = readFileSync(files.cert);
    key = readFileSync(files.key);
    hostname = (files.hostFile ? readFileSync(files.hostFile, 'utf8') : files.host)?.trim().toLowerCase();
  } catch {
    throw new RoomError('hostFile' in files
      ? '无法读取 HTTPS 配置，请检查 cert.pem、key.pem 和可选的 host.txt。'
      : '无法读取 HTTPS 配置，请检查 UTTT_TLS_CERT 和 UTTT_TLS_KEY 指向的文件。');
  }
  if (hostname !== undefined && (hostname.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(hostname))) {
    throw new RoomError('HTTPS 域名只能填写完整主机名，不含协议、端口或路径。');
  }
  try {
    const leaf = new X509Certificate(cert);
    const now = Date.now();
    if (now < Date.parse(leaf.validFrom) || now >= Date.parse(leaf.validTo)) {
      throw new RoomError('HTTPS 证书已过期或尚未生效，请检查证书和系统时间。');
    }
    if (hostname ? !leaf.checkHost(hostname, { subject: 'never' }) : ip && !leaf.checkIP(ip)) {
      throw new RoomError(`HTTPS 证书不包含 ${hostname ?? ip}，请检查证书或邀请地址。`);
    }
    return { server: httpsServer({ cert, key }, serve), secure: true, hostname };
  } catch (error) {
    if (error instanceof RoomError) throw error;
    throw new RoomError('无法启用 HTTPS，请使用匹配的 PEM 证书链和未加密的私钥。');
  }
}
