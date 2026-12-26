import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: '@crawlvet/core',
    include: ['src/**/*.test.ts'],
  },
});
