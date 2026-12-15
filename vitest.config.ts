import { defineConfig } from 'vitest/config';

// Unit tests cover the pure domain layer the SQL migrations and the sync engine (run on node:sqlite), the translations and pure UI helpers.
export default defineConfig({
  test: { include: ['src/domain/**/*.test.ts', 'src/db/**/*.test.ts', 'src/i18n/**/*.test.ts', 'src/ui/**/*.test.ts', 'src/services/**/*.test.ts'], environment: 'node' },
});
