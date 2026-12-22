import { execFile } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { PRIVATE_IP, type LanAdapter } from './protocol';

interface WindowsAdapter {
  name: string;
  type: number;
  virtual: boolean;
  profile?: string;
}

const inspectWindows = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$names = @{}
foreach ($p in Get-NetConnectionProfile -ErrorAction SilentlyContinue) { $names[$p.InterfaceIndex] = $p.Name }
$cards = foreach ($a in Get-NetAdapter -ErrorAction Stop) {
  @{ name = $a.Name; type = [int]$a.InterfaceType; virtual = $a.Virtual -or !$a.HardwareInterface; profile = $names[$a.ifIndex] }
}
ConvertTo-Json -Compress -InputObject @($cards)`;

async function readWindows() {
  const shell = join(process.env['SystemRoot']!, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const { stdout } = await promisify(execFile)(shell, ['-NoProfile', '-NonInteractive', '-Command', inspectWindows], {
    windowsHide: true, timeout: 3500,
  });
  return new Map((JSON.parse(stdout) as WindowsAdapter[]).map(card => [card.name, card]));
}

let cached: Promise<Map<string, WindowsAdapter> | null> | undefined;
function windowsCards() {
  if (process.platform !== 'win32') return null;
  if (!cached) {
    cached = readWindows().catch(() => null);
    setTimeout(() => { cached = undefined; }, 30_000).unref();
  }
  return cached;
}

function kindOf(name: string, card?: WindowsAdapter) {
  if (card?.virtual) return '虚拟网卡';
  if (card?.type === 71) return 'Wi-Fi';
  if (card?.type === 6) return '有线网络';
  if (!card && /virtual|vmware|vbox|veth|docker|hyper-v|wsl|vpn|tailscale|zerotier|wireguard|(?:^|[_ -])(?:utun|tun|tap|wg)\d*|虚拟/i.test(name)) return '疑似虚拟网卡';
  if (/^(?:wi-?fi|wl|无线)/i.test(name)) return 'Wi-Fi';
  if (/^(?:ethernet|eth|en[opsx]|以太网)/i.test(name)) return '有线网络';
  return '局域网';
}

function rank(adapter: LanAdapter) {
  if (adapter.ip.startsWith('169.254.')) return 3;
  if (adapter.kind.includes('虚拟')) return 2;
  return adapter.kind === '局域网' ? 1 : 0;
}

export async function adapters(): Promise<LanAdapter[]> {
  if (process.env['UTTT_LOCAL_ONLY'] === '1') return [];
  const cards = await windowsCards();
  return Object.entries(networkInterfaces()).flatMap(([name, list]) => {
    const card = cards?.get(name);
    const kind = kindOf(name, card);
    const profile = card?.profile && card.profile !== name ? card.profile : undefined;
    return (list ?? [])
      .filter(i => i.family === 'IPv4' && !i.internal && PRIVATE_IP.test(i.address))
      .map(i => ({ name, ip: i.address, kind, profile }));
  }).sort((a, b) => rank(a) - rank(b));
}
