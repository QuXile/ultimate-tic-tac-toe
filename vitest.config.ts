import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['packages/core/src/**/*.test.ts', 'apps/web/{src,lan,models}/**/*.test.ts'] },
});
