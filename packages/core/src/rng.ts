import type { Rng } from './types';

export function randomUint32(): number {
  return (Math.random() * 0x1_0000_0000) >>> 0;
}

export function randomRng(): Rng {
  const next = (): number => Math.random();
  return {
    next,
    int: (max: number): number => (max <= 1 ? 0 : Math.floor(next() * max)),
  };
}

export function* pairedStreams(source: Rng, games: number) {
  if (!(games > 0 && games % 2 === 0)) throw new Error('逐手对弈需要完整换边，每组两局。');
  for (let i = 0; i < games; i += 2) {
    const seed = source.int(2 ** 32);
    yield [createRng(seed), createRng(seed + 1)] as const;
    yield [createRng(seed + 1), createRng(seed)] as const;
  }
}

export function createRng(seed: number) {
  let state = seed | 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    snapshot: () => state >>> 0,
    restore: (value: number) => { state = value | 0; },
    int: (max: number): number => (max <= 1 ? 0 : Math.floor(next() * max)),
  };
}
