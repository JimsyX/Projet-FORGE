import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'core/test/**/*.test.ts',
      'packages/*/test/**/*.test.ts',
      'boreal/characters/*/test/**/*.test.ts',
      'intelligence/*/test/**/*.test.ts',
      'studio/*/test/**/*.test.ts',
      'runtime/host/test/**/*.test.ts',
      'sync/test/**/*.test.ts',
      'tests/brands/**/*.test.ts',
      'tests/integration/**/*.test.ts',
      'tests/zones/**/*.test.ts',
      'apps/*/test/**/*.test.ts',
      'brands/*/apps/*/test/**/*.test.ts',
      'modules/*/*.test.ts',
    ],
    environment: 'node',
  },
});
