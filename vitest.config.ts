import { defineConfig } from 'vitest/config';

// Each folder under packages/ is its own Vitest project. Packages may add a local
// vitest.config.ts to override defaults (name, setup files, include patterns).
export default defineConfig({
  test: {
    projects: ['packages/*', 'site'],
    passWithNoTests: true,
  },
});
