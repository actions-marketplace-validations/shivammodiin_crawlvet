import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'crawlvet',
    include: ['src/**/*.test.ts'],
  },
});
