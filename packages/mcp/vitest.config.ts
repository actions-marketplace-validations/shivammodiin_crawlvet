import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'crawlvet-mcp',
    include: ['src/**/*.test.ts'],
  },
});
