import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: '@crawlvet/checker',
    include: ['src/**/*.test.ts'],
  },
});
