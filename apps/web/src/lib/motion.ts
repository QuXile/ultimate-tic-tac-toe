import { flip } from 'svelte/animate';
import { fly, scale, slide } from 'svelte/transition';

// 生产构建会把 200ms 压缩成 .2s，Svelte 的时长参数始终使用毫秒。
function duration(node: Element, token: '--dur' | '--reveal') {
  const value = getComputedStyle(node).getPropertyValue(token).trim();
  return (parseFloat(value) || 0) * (value.endsWith('ms') ? 1 : 1000);
}

export function reorder(node: Element, positions: Parameters<typeof flip>[1]) {
  return flip(node, positions, { duration: duration(node, '--reveal') });
}

export function reveal(node: Element) {
  return fly(node, { duration: duration(node, '--dur'), x: 4, opacity: .6 });
}

export function unfold(node: Element) {
  return slide(node, { duration: duration(node, '--reveal') });
}

export function expandText(node: Element) {
  return slide(node, { axis: 'x', duration: duration(node, '--reveal') });
}

export function stamp(node: Element) {
  return scale(node, { duration: duration(node, '--reveal'), start: .68, opacity: .45 });
}
