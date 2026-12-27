import { readFileSync } from 'node:fs';

export const searchDefines = {
  __UTTT_INFERENCE__: JSON.stringify(readFileSync(new URL('inference.wasm', import.meta.url), 'base64')),
  __UTTT_RULES__: JSON.stringify(readFileSync(new URL('rules.wasm', import.meta.url), 'base64')),
  __UTTT_SEARCH__: JSON.stringify(readFileSync(new URL('search.wasm', import.meta.url), 'base64')),
};
