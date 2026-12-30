// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// This config exists for exactly one setting; everything else stays on
// vitest's defaults, deliberately — a key added here re-specifies behaviour
// for every test file in the package (packages/cli/vitest.config.ts's header
// records the incident that taught that).
import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { withSharedTestLimits } from '../../qa/vitest-filter-preflight/src/shared-test-limits.js';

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
    // ARRAY form with an ANCHORED `find`, deliberately. The object form matches
    // by PREFIX, so a bare key whose replacement is a FILE also swallows that
    // package's subpaths and resolves them to `.../index.ts/<subpath>` —
    // ENOTDIR at run time, in a config that reads as correct.
    // `scripts/check-test-source-alias.mjs` is the authority on the rule.
    alias: [
      // `api-trigger.ts` verifies every inbound post through
      // @objectstack/core's `verifyHttpSignature`, the one definition of the
      // signature scheme. Without this entry the specifier resolves through
      // core's `exports` to its `dist/`, so the signature pins here would be a
      // verdict on another package's BUILD STATE rather than on the source in
      // this checkout — and the dangerous direction is the quiet one: an
      // unbuilt change to the verifier leaves these pins green against stale
      // bytes.
      {
        find: /^@objectstack\/core$/,
        replacement: path.resolve(__dirname, '../../core/src/index.ts'),
      },
      // `start()` reads each hook's one verifier with @objectstack/spec's
      // `apiTriggerVerifierOf`, the reader the engine and the lint share, and
      // the declared-signature pins judge what it answers. The same reason:
      // without this entry those pins read spec's `dist/`, not its source.
      {
        find: /^@objectstack\/spec\/automation$/,
        replacement: path.resolve(__dirname, '../../spec/src/automation/index.ts'),
      },
    ],
  },
}));
