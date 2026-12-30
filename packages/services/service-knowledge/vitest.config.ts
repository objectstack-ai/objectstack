// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { defineConfig } from 'vitest/config';
import path from 'path';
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
    globals: true,
    environment: 'node',
    // [#46256] A case that boots a real kernel ran under vitest's 5000 ms, and
    // `drained()` alone waits that long for the queue: on a busy runner the
    // boot and the wait together passed it, and the time-out hid what the wait
    // had to say. A case has to outlast its boots plus its longest wait, so a
    // real stall fails with the wait's own message. 60s is the value the other
    // packages with real drivers use (service-datasource). ⛔ A limit of its own
    // on one case, below this one, only brings the time-out back.
    testTimeout: 60_000,
  },
  resolve: {
    // Array form with anchored patterns, deliberately. The object form matches
    // by PREFIX, so the bare `@objectstack/spec` entry swallowed every subpath
    // that was not spelled out above it — `@objectstack/spec/ui` resolved to
    // `spec/src/index.ts/ui` and failed with `ENOTDIR`. That made the list of
    // namespaces something every new import had to extend by hand, and the
    // failure landed on whoever added the import, naming a path nobody wrote.
    // One rule for all namespaces cannot go stale that way.
    alias: [
      { find: /^@objectstack\/core$/, replacement: path.resolve(__dirname, '../../core/src/index.ts') },
      // The settings contribution (`knowledge-settings-contribution.ts`) imports
      // `@objectstack/service-settings`; its source, and the source of every
      // workspace package that source reaches, like every sibling here.
      // `platform-objects` takes explicit subpaths: its export map is not uniform.
      { find: /^@objectstack\/service-settings$/, replacement: path.resolve(__dirname, '../service-settings/src/index.ts') },
      { find: /^@objectstack\/types$/, replacement: path.resolve(__dirname, '../../types/src/index.ts') },
      // The plugin builds its settings-configured embedder from
      // `@objectstack/embedder-openai`; its source, like every sibling here.
      {
        find: /^@objectstack\/embedder-openai$/,
        replacement: path.resolve(__dirname, '../../plugins/embedder-openai/src/index.ts'),
      },
      // The record-sync queue suite boots a real kernel over the SQL driver and
      // the platform's queue service; their source, like every sibling here.
      { find: /^@objectstack\/driver-sql$/, replacement: path.resolve(__dirname, '../../drivers/driver-sql/src/index.ts') },
      // The search-terms suite (#38710) boots the real segmenter plugin over the
      // search-word object; its source, like every sibling here.
      {
        find: /^@objectstack\/service-segmenter$/,
        replacement: path.resolve(__dirname, '../service-segmenter/src/index.ts'),
      },
      { find: /^@objectstack\/service-queue$/, replacement: path.resolve(__dirname, '../service-queue/src/index.ts') },
      {
        find: /^@objectstack\/platform-objects\/audit$/,
        replacement: path.resolve(__dirname, '../../platform-objects/src/audit/index.ts'),
      },
      {
        find: /^@objectstack\/platform-objects\/system$/,
        replacement: path.resolve(__dirname, '../../platform-objects/src/system/index.ts'),
      },
      {
        find: /^@objectstack\/platform-objects\/identity$/,
        replacement: path.resolve(__dirname, '../../platform-objects/src/identity/index.ts'),
      },
      { find: /^@objectstack\/platform-objects$/, replacement: path.resolve(__dirname, '../../platform-objects/src/index.ts') },
      {
        find: /^@objectstack\/spec\/([a-z-]+)$/,
        replacement: `${path.resolve(__dirname, '../../spec/src')}/$1/index.ts`,
      },
      { find: /^@objectstack\/spec$/, replacement: path.resolve(__dirname, '../../spec/src/index.ts') },
    ],
  },
}));
