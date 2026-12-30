import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { withSharedTestLimits } from '../qa/vitest-filter-preflight/src/shared-test-limits.js';

export default withSharedTestLimits(defineConfig({
  resolve: {
    alias: [
      // `src/cel-root-member-reads.test.ts` compares the token reader with the
      // platform's CEL parser: the parser of the checkout, never of `dist/`.
      { find: /^@objectstack\/formula$/, replacement: path.resolve(__dirname, '../formula/src/index.ts') },
    ],
  },
  test: {
    // A late console.* must not redden a green suite (#10374): vitest's worker
    // forwards console output over RPC and discards the promise, and a write
    // landing after teardown's rpcDone() snapshot is rejected into an unhandled
    // error — a fully green run that exits 1. Disarming removes the mechanism.
    // Mechanism + measured costs: examples/app-showcase/vitest.config.ts.
    // Enforced repo-wide by scripts/check-console-intercept-disarm.mjs.
    disableConsoleIntercept: true,
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    environment: 'node',
  },
}));
