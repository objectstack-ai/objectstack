import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { withSharedTestLimits } from '../../qa/vitest-filter-preflight/src/shared-test-limits.js';

/**
 * Every workspace package these tests import resolves to its SOURCE in this
 * checkout, so a verdict here is a verdict about the source, never about a
 * stale `dist/` (`pnpm check:test-source-alias`). Anchored, array form: a bare
 * string `find` matches by prefix and would swallow the subpaths.
 */

export default withSharedTestLimits(defineConfig({
  test: {
    // A late console.* must not redden a green suite (#10374): vitest's worker
    // forwards console output over RPC and discards the promise, and a write
    // landing after teardown's rpcDone() snapshot is rejected into an unhandled
    // error — a fully green run that exits 1. Disarming removes the mechanism.
    // Mechanism + measured costs: examples/app-showcase/vitest.config.ts.
    // Enforced repo-wide by scripts/check-console-intercept-disarm.mjs.
    disableConsoleIntercept: true,
  },
  resolve: {
    alias: [
      { find: /^@objectstack\/connector-imap$/, replacement: path.resolve(__dirname, '../../connectors/connector-imap/src/index.ts') },
      { find: /^@objectstack\/connector-imap\/testing$/, replacement: path.resolve(__dirname, '../../connectors/connector-imap/src/testing.ts') },
      { find: /^@objectstack\/lint$/, replacement: path.resolve(__dirname, '../../lint/src/index.ts') },
      { find: /^@objectstack\/core$/, replacement: path.resolve(__dirname, '../../core/src/index.ts') },
      { find: /^@objectstack\/types$/, replacement: path.resolve(__dirname, '../../types/src/index.ts') },
      { find: /^@objectstack\/objectql$/, replacement: path.resolve(__dirname, '../../objectql/src/index.ts') },
      { find: /^@objectstack\/driver-sql$/, replacement: path.resolve(__dirname, '../../drivers/driver-sql/src/index.ts') },
      { find: /^@objectstack\/platform-objects\/apps$/, replacement: path.resolve(__dirname, '../../platform-objects/src/apps/index.ts') },
      { find: /^@objectstack\/platform-objects\/identity$/, replacement: path.resolve(__dirname, '../../platform-objects/src/identity/index.ts') },
      { find: /^@objectstack\/platform-objects\/audit$/, replacement: path.resolve(__dirname, '../../platform-objects/src/audit/index.ts') },
      { find: /^@objectstack\/platform-objects\/system$/, replacement: path.resolve(__dirname, '../../platform-objects/src/system/index.ts') },
      // The real `file-attachments` verb the attachment pins store through, and what it reads.
      { find: /^@objectstack\/service-storage$/, replacement: path.resolve(__dirname, '../service-storage/src/index.ts') },
      { find: /^@objectstack\/observability$/, replacement: path.resolve(__dirname, '../../observability/src/index.ts') },
      { find: /^@objectstack\/spec$/, replacement: path.resolve(__dirname, '../../spec/src/index.ts') },
      { find: /^@objectstack\/spec\/api$/, replacement: path.resolve(__dirname, '../../spec/src/api/index.ts') },
      { find: /^@objectstack\/spec\/contracts$/, replacement: path.resolve(__dirname, '../../spec/src/contracts/index.ts') },
      { find: /^@objectstack\/spec\/data$/, replacement: path.resolve(__dirname, '../../spec/src/data/index.ts') },
      { find: /^@objectstack\/spec\/kernel$/, replacement: path.resolve(__dirname, '../../spec/src/kernel/index.ts') },
      { find: /^@objectstack\/spec\/system$/, replacement: path.resolve(__dirname, '../../spec/src/system/index.ts') },
      { find: /^@objectstack\/spec\/security$/, replacement: path.resolve(__dirname, '../../spec/src/security/index.ts') },
      { find: /^@objectstack\/spec\/shared$/, replacement: path.resolve(__dirname, '../../spec/src/shared/index.ts') },
      { find: /^@objectstack\/spec\/identity$/, replacement: path.resolve(__dirname, '../../spec/src/identity/index.ts') },
    ],
  },
}));
