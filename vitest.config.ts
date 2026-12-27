import { defineConfig } from 'vitest/config';

import { searchDefines } from './packages/core/native/bundle.js';

export default defineConfig({
  define: searchDefines,
  test: { setupFiles: ['packages/core/src/test/setup.ts'], include: ['packages/core/src/**/*.test.ts', 'apps/web/{src,lan,models}/**/*.test.ts'] },
});
