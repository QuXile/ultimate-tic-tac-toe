import { PAINT, STROKE, strokeOf, type ChartBlock, type ChartSeries } from './view';
import { BOX, PAD, PLOT, boxX, boxY, endingLabels, polylineOf, seriesGeometry, xTicks, yTicks } from './geometry';
import { MARK_O_R, MARK_STROKE, MARK_X } from '../markGeometry';

const EXPORT = {
  pad: 12,
  titleH: 26,
  legendH: 20,
  gap: 14,
  footerH: 22,
  noteH: 18,
  titleSize: 15,
  legendSize: 11,
  noteSize: 12,
  footerSize: 11,
  stone: 12,
  scale: 2,
} as const;

interface ExportPalette {
  readonly colorBlind?: boolean;
  readonly surface: string;
  readonly ink: string;
  readonly ink2: string;
  readonly ink3: string;
  readonly line: string;
  readonly mark0: string;
  readonly mark1: string;
  readonly font: string;
}

export function readPalette(style: CSSStyleDeclaration, colorBlind: boolean): ExportPalette {
  const read = (name: string): string => {
    const value = style.getPropertyValue(name).trim();
    if (value === '') throw new Error(`取不到颜色 ${name}`);
    return value;
  };
  const font = style.getPropertyValue('--font').trim();
  if (font === '') throw new Error('取不到字体 --font');
  return {
    colorBlind,
    surface: read('--surface'),
    ink: read('--fg'),
    ink2: read('--fg-2'),
    ink3: read('--fg-3'),
    line: read('--line'),
    mark0: read('--mark-0'),
    mark1: read('--mark-1'),
    font,
  };
}

export function chartSvg(
  blocks: readonly ChartBlock[],
  opts: { readonly palette: ExportPalette; readonly steps: number },
): string {
  const { palette, steps } = opts;

  const heightOf = (block: ChartBlock): number =>
    EXPORT.titleH + EXPORT.legendH + BOX.h + (block.partialText === '' ? 0 : EXPORT.noteH) + EXPORT.gap;
  const height = EXPORT.pad + blocks.reduce((sum, block) => sum + heightOf(block), 0) + EXPORT.footerH;

  const body: string[] = [];
  let top = EXPORT.pad;
  for (const block of blocks) {
    body.push(titleOf(block, top, palette));
    body.push(legendOf(block, top + EXPORT.titleH, palette));
    body.push(plotOf(block, steps, palette, top + EXPORT.titleH + EXPORT.legendH));
    if (block.partialText !== '') {
      body.push(
        `<text x="${String(EXPORT.pad)}" y="${String(top + EXPORT.titleH + EXPORT.legendH + BOX.h + EXPORT.noteSize)}" ` +
          `font-size="${String(EXPORT.noteSize)}" fill="${escapeAttr(palette.ink3)}">${escapeText(block.partialText)}</text>`,
      );
    }
    top += heightOf(block);
  }
  body.push(footerOf(steps, height, palette));

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(BOX.w)}" height="${String(height)}" ` +
    `viewBox="0 0 ${String(BOX.w)} ${String(height)}" font-family="${escapeAttr(palette.font)}">` +
    `<rect width="100%" height="100%" fill="${escapeAttr(palette.surface)}" />` +
    body.join('') +
    `</svg>`
  );
}

export async function pngOf(svg: string): Promise<string> {
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth * EXPORT.scale;
  canvas.height = image.naturalHeight * EXPORT.scale;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('画布不可用');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

function titleOf(block: ChartBlock, top: number, palette: ExportPalette): string {
  const y = top + EXPORT.titleSize + 4;
  return (
    `<text x="${String(EXPORT.pad)}" y="${String(y)}" font-size="${String(EXPORT.titleSize)}" ` +
    `font-weight="600" fill="${escapeAttr(palette.ink)}">${escapeText(block.title)}</text>` +
    (block.legendNote === ''
      ? ''
      : `<text x="${String(BOX.w - EXPORT.pad)}" y="${String(y)}" text-anchor="end" ` +
        `font-size="${String(EXPORT.legendSize)}" fill="${escapeAttr(palette.ink3)}">${escapeText(block.legendNote)}</text>`)
  );
}

function legendOf(block: ChartBlock, top: number, palette: ExportPalette): string {
  const y = top + EXPORT.legendH / 2 + 2;
  const parts: string[] = [];
  let x = EXPORT.pad;
  const lines = block.series.filter(one => one.showInLegend !== false);
  if (block.split && lines.length) lines.push({ ...lines[0]!, player: 1 });
  for (const series of lines) {
    parts.push(stoneOf(series, x, y - EXPORT.stone / 2, palette));
    const labelX = x + EXPORT.stone + 4;
    const label = block.split ? (series.player ? '下' : '上') : series.player === null ? series.label : '方';
    parts.push(
      `<text x="${String(labelX)}" y="${String(y + 2)}" font-size="${String(EXPORT.legendSize)}" ` +
        `fill="${escapeAttr(palette.ink2)}">${escapeText(label)}</text>`,
    );
    x = labelX + label.length * EXPORT.legendSize + 14;
  }
  return parts.join('');
}

function stoneOf(series: Pick<ChartSeries, 'player'>, x: number, y: number, palette: ExportPalette): string {
  const color = colorOf(series, palette);
  if (series.player === null) {
    return (
      `<line x1="${String(x)}" y1="${String(y + EXPORT.stone / 2)}" x2="${String(x + EXPORT.stone)}" ` +
      `y2="${String(y + EXPORT.stone / 2)}" stroke="${escapeAttr(color)}" stroke-width="${String(STROKE.draw.width)}" ` +
      `stroke-dasharray="${STROKE.draw.dash}" />`
    );
  }
  // 形状几何在 24×24 里 ⇒ 缩放成 `EXPORT.stone` 见方
  const k = EXPORT.stone / 24;
  const inner =
    series.player === 0
      ? `<path d="${MARK_X}" fill="none" stroke="${escapeAttr(color)}" stroke-width="${String(MARK_STROKE)}" stroke-linecap="round" />`
      : `<circle cx="12" cy="12" r="${String(MARK_O_R)}" fill="none" stroke="${escapeAttr(color)}" stroke-width="${String(MARK_STROKE)}" />`;
  return `<g transform="translate(${String(x)},${String(y)}) scale(${String(k)})">${inner}</g>`;
}

function colorOf(series: Pick<ChartSeries, 'player'>, palette: ExportPalette): string {
  if (series.player === 0) return palette.mark0;
  if (series.player === 1) return palette.mark1;
  return palette.ink3;
}

function plotOf(block: ChartBlock, steps: number, palette: ExportPalette, top: number): string {
  const parts: string[] = [`<g transform="translate(0,${String(top)})">`];

  for (const tick of yTicks(block.min, block.max, block.yFormat)) {
    const y = boxY(tick.at);
    const mid = block.split && tick.at === .5;
    parts.push(
      `<line x1="${String(PAD.left)}" x2="${String(PAD.left + PLOT.w)}" y1="${String(y)}" y2="${String(y)}" ` +
        `stroke="${escapeAttr(mid ? palette.ink3 : palette.line)}" stroke-width="${mid ? 1.25 : PAINT.gridWidth}" />`,
    );
    if (tick.text !== '') {
      parts.push(
        `<text x="${String(PAD.left - 8)}" y="${String(y + 4)}" text-anchor="end" font-size="${String(PAINT.axisFont)}" ` +
          `fill="${escapeAttr(palette.ink3)}">${escapeText(tick.text)}</text>`,
      );
    }
  }
  if (block.right !== undefined) {
    for (const tick of yTicks(block.right.min, block.right.max, block.yFormat)) {
      if (tick.text === '') continue;
      parts.push(
        `<text x="${String(PAD.left + PLOT.w + 8)}" y="${String(boxY(tick.at) + 4)}" font-size="${String(PAINT.axisFont)}" ` +
          `fill="${escapeAttr(palette.ink3)}">${escapeText(tick.text)}</text>`,
      );
    }
  }
  for (const tick of xTicks(steps)) {
    const x = boxX(tick.at);
    parts.push(
      `<line x1="${String(x)}" x2="${String(x)}" y1="${String(PAD.top)}" y2="${String(PAD.top + PLOT.h)}" ` +
        `stroke="${escapeAttr(palette.line)}" stroke-width="${String(PAINT.gridWidth)}" stroke-dasharray="${STROKE.grid}" />`,
    );
    parts.push(
      `<text x="${String(x)}" y="${String(PAD.top + PLOT.h + 16)}" text-anchor="middle" font-size="${String(PAINT.axisFont)}" ` +
        `fill="${escapeAttr(palette.ink3)}">${escapeText(tick.text)}</text>`,
    );
  }

  for (const series of block.series) {
    const geometry = seriesGeometry(series, block, palette.colorBlind);
    const color = block.split ? palette.ink2 : colorOf(series, palette);
    const stroke = strokeOf(series);
    const paint = `fill="none" stroke="${escapeAttr(color)}" stroke-width="${String(stroke.width)}" stroke-linecap="round" stroke-linejoin="round"` +
      (stroke.dash === null ? '' : ` stroke-dasharray="${stroke.dash}"`);
    for (const area of geometry.areas) {
      parts.push(`<polygon points="${polylineOf(area.points)}" fill="${escapeAttr(colorOf(area, palette))}" opacity=".24"/>`);
    }
    for (const run of geometry.runs) {
      if (run.length < 2) continue;
      parts.push(`<polyline points="${polylineOf(run)}" ${paint} />`);
    }
    for (const { x, y, ring, upper, adjusted } of geometry.dots) {
      const cx = boxX(x), cy = boxY(y), r = PAINT.dotR;
      const dot = ring
        ? `fill="${escapeAttr(palette.surface)}" stroke="${escapeAttr(color)}" stroke-width="${PAINT.ringWidth}"`
        : `fill="${escapeAttr(color)}"`;
      if (block.key === 'loss' || block.key === 'aiLoss') parts.push(`<line x1="${cx}" x2="${cx}" y1="${boxY(0)}" y2="${cy}" stroke="${escapeAttr(color)}" stroke-width="2" opacity=".55"/>`);
      if (upper !== undefined) parts.push(
        `<line x1="${cx}" x2="${cx}" y1="${cy}" y2="${boxY(upper)}" stroke="${escapeAttr(color)}" stroke-width="2" stroke-dasharray="${STROKE.draw.dash}"/>`,
        `<line x1="${cx-r}" x2="${cx+r}" y1="${boxY(upper)}" y2="${boxY(upper)}" stroke="${escapeAttr(color)}" stroke-width="2"/>`,
      );
      parts.push(adjusted
        ? `<rect transform="translate(${cx} ${cy}) rotate(45)" x="${-r}" y="${-r}" width="${2*r}" height="${2*r}" ${dot}/>` : geometry.square
        ? `<rect x="${cx-r}" y="${cy-r}" width="${2*r}" height="${2*r}" ${dot}/>`
        : `<circle cx="${cx}" cy="${cy}" r="${r}" ${dot}/>`);
    }
  }

  for (const label of endingLabels(block, steps)) {
    if (label.player !== null) parts.push(stoneOf(label, label.x, label.y - EXPORT.stone / 2, palette));
    const color = label.player === null ? palette.ink2 : colorOf(label, palette);
    parts.push(`<text x="${label.x + label.textX}" y="${label.y + 4}" font-size="11" font-weight="600" fill="${escapeAttr(color)}" ` +
      `paint-order="stroke" stroke="${escapeAttr(palette.surface)}" stroke-width="3">${escapeText(label.text)}</text>`);
  }

  if (block.series.length === 0 && block.emptyText !== '') {
    parts.push(
      `<text x="${String(PAD.left)}" y="${String(PAD.top + PLOT.h / 2)}" font-size="${String(EXPORT.noteSize)}" ` +
        `fill="${escapeAttr(palette.ink3)}">${escapeText(block.emptyText)}</text>`,
    );
  }

  parts.push('</g>');
  return parts.join('');
}

function footerOf(steps: number, height: number, palette: ExportPalette): string {
  const y = height - EXPORT.pad + 2;
  return (
    `<text x="${String(EXPORT.pad)}" y="${String(y)}" font-size="${String(EXPORT.footerSize)}" ` +
    `fill="${escapeAttr(palette.ink3)}">${escapeText(`Ultimate Tic-Tac-Toe · 横轴是步数 · 共 ${String(steps)} 步`)}</text>`
  );
}

function escapeText(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(raw: string): string {
  return escapeText(raw).replace(/"/g, '&quot;');
}
