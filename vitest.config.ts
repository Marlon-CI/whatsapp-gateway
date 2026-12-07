import { defineConfig } from 'vitest/config';

// Integration tests share one database, so test files run one at a time.
export default defineConfig({ test: { fileParallelism: false, include: ['test/**/*.test.ts'] } });
