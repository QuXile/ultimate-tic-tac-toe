const types = { chart: 'png', moves: 'txt', save: 'json', saves: 'json' };

export function exportName(kind: keyof typeof types, startedAt: number | null, ...parts: string[]) {
  const d = new Date(startedAt ?? Date.now());
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate());
  const time = pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
  const safe = parts.map(s => s.replace(/[\\/:*?"<>|\s]+/g, '_'));
  return ['uttt', kind, date, time, ...safe].join('-') + '.' + types[kind];
}

export function download(name: string, url: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
}

export function downloadText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  download(name, url);
  URL.revokeObjectURL(url);
}
