import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Windows: VS Code terminals start in "c:\..." (lowercase drive). Vitest then loads its runner
// twice under two path spellings and fails with "Cannot read properties of undefined (reading
// 'config')". Pinning root to an upper-case drive path avoids it.
const here = fileURLToPath(new URL('.', import.meta.url));
const root = here.replace(/^([a-z]):/, (_m, d: string) => `${d.toUpperCase()}:`);

export default defineConfig({
  root,
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    testTimeout: 15_000,
  },
});
