import { prefersReducedMotion } from 'svelte/motion';
import { slide } from 'svelte/transition';

export function unfold(node: HTMLElement) {
  return slide(node, { duration: prefersReducedMotion.current ? 0 : 200 });
}
