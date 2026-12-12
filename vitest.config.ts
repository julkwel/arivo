import { defineConfig } from 'vitest/config';

// Unit tests cover the pure domain layer the SQL migrations (run on node:sqlite) and the translations.
export default defineConfig({
  test: { include: ['src/domain/**/*.test.ts', 'src/db/**/*.test.ts', 'src/i18n/**/*.test.ts'], environment: 'node' },
});
