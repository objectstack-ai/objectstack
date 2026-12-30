// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// #3071: without these aliases, vitest resolves workspace deps through their
// package.json `exports` — i.e. `dist/` — so whether this package's tests
// even LOAD depends on turbo build ordering and cache-restore integrity on
// the runner (the deterministic zero-output CI failure). Aliasing to `src/`
// (the same convention plugin-hono-server et al. already use) removes the
// dist dependency entirely.
import { defineConfig } from 'vitest/config';
import path from 'path';

import { workspaceDistWithoutSourceMaps } from '../../../scripts/vitest-workspace-dist-maps.mjs';
import { withSharedTestLimits } from '../../qa/vitest-filter-preflight/src/shared-test-limits.js';

export default withSharedTestLimits(defineConfig({
  // [#39940] Memory. The 14 largest test files, `VITEST_MAX_WORKERS=3`, RSS
  // summed over the vitest process tree: 4.13 GB with the workspace `dist/`
  // maps, 2.76 GB without. The plugin's header says why.
  plugins: [workspaceDistWithoutSourceMaps()],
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
    // #13517: quiet the registry's per-item registration chatter — the
    // engine's own `OS_REGISTRY_LOG` seam, not a change to its shipped
    // default. Enforced by scripts/check-registry-log-declared.mjs, which
    // reads this suite as engine-booting since `audit-nav-contribution.test.ts`
    // folds the Setup app through a real `SchemaRegistry` (#23890).
    env: { OS_REGISTRY_LOG: 'warn' },
  },
  resolve: {
    // Array form with ANCHORED patterns, deliberately — the same correction
    // `service-knowledge` recorded, arriving here for the same reason. The
    // object form matches by PREFIX, so the bare `@objectstack/spec` entry
    // swallowed every subpath not spelled out above it: `@objectstack/spec/ui`
    // resolved to `spec/src/index.ts/ui` and failed with `ENOTDIR`. That kept
    // the namespace list a thing every new import had to extend by hand, and
    // the failure landed on whoever added the import, naming a path nobody
    // wrote — which is exactly how it surfaced for #5860's real-engine test
    // (`@objectstack/objectql` reaches `@objectstack/spec/ui` transitively).
    // One rule for all namespaces cannot go stale that way.
    alias: [
      { find: /^@objectstack\/core$/, replacement: path.resolve(__dirname, '../../core/src/index.ts') },
      // The never-listening route table `comment-doors-member.ts` serves the
      // comment doors on for a kernel with no `http.server`: to source, so the
      // suite's verdict is about the checkout (`pnpm check:test-source-alias`).
      {
        find: /^@objectstack\/plugin-hono-server$/,
        replacement: path.resolve(__dirname, '../plugin-hono-server/src/index.ts'),
      },
      // [#16829] The real driver `read-audit-view-instant-preservation.integration.test.ts`
      // boots. That file exists to judge the ledger row AFTER the real
      // `sys_stamp_audit_insert` hook and a real driver have both run, so
      // resolving the driver through `exports` — i.e. `dist/` — would make it a
      // verdict about build state instead (`pnpm check:test-source-alias`).
      // Registering this package as an unaliased importer is explicitly NOT the
      // fix: that registry is shrink-only.
      {
        find: /^@objectstack\/driver-sqlite-wasm$/,
        replacement: path.resolve(__dirname, '../../drivers/driver-sqlite-wasm/src/index.ts'),
      },
      // The real messaging service `mention-email.integration.test.ts` boots:
      // the @mention e-mail's dedup window, preference filter and template are
      // messaging's, so the suite's verdict is about the checkout, not
      // service-messaging's dist build state (`pnpm check:test-source-alias`).
      {
        find: /^@objectstack\/service-messaging$/,
        replacement: path.resolve(__dirname, '../../services/service-messaging/src/index.ts'),
      },
      // The CEL engine `sys-audit-log-page.test.ts` evaluates the entry page's
      // withheld-values banner predicate with: to source, so the verdict is
      // about the checkout, not formula's dist build state
      // (`pnpm check:test-source-alias`).
      { find: /^@objectstack\/formula$/, replacement: path.resolve(__dirname, '../../formula/src/index.ts') },
      // [#10101] The shared platform-row resolver's home — aliased to source
      // so the suite's verdict is about the checkout, not metadata-core's
      // dist build state (`pnpm check:test-source-alias`).
      { find: /^@objectstack\/metadata-core$/, replacement: path.resolve(__dirname, '../../metadata-core/src/index.ts') },
      {
        find: /^@objectstack\/platform-objects\/audit$/,
        replacement: path.resolve(__dirname, '../../platform-objects/src/audit/index.ts'),
      },
      // [#21197] The census objects `audit-internal-field-omission.test.ts`
      // judges the ledger mirror against — their declarations ARE the subject,
      // so they resolve to source, not to `platform-objects/dist`.
      {
        find: /^@objectstack\/platform-objects\/identity$/,
        replacement: path.resolve(__dirname, '../../platform-objects/src/identity/index.ts'),
      },
      // The settings and secret-store definitions the key-material census in
      // `audit-internal-field-omission.test.ts` judges the mirror against, and
      // that `key-material-copy.ts` takes its object names from — to source,
      // for the reason the `identity` entry above gives.
      {
        find: /^@objectstack\/platform-objects\/system$/,
        replacement: path.resolve(__dirname, '../../platform-objects/src/system/index.ts'),
      },
      // [#12642] The i18n provenance seam. This package's translation barrel
      // passes its committed `<locale>.source-hashes.generated.ts` companions
      // through `withSourceFallback`, whose home is this subpath — so without
      // the alias the suite's verdict would be about `platform-objects/dist`
      // build state rather than the checkout (`pnpm check:test-source-alias`).
      {
        find: /^@objectstack\/platform-objects\/apps$/,
        replacement: path.resolve(__dirname, '../../platform-objects/src/apps/index.ts'),
      },
      // Covers `data` / `system` / `kernel` / `api` / `contracts` / `ui` /
      // `shared` and, [ADR-0105 D1], `security` reached transitively via
      // `@objectstack/types` (tenancy posture).
      {
        find: /^@objectstack\/spec\/([a-z-]+)$/,
        replacement: `${path.resolve(__dirname, '../../spec/src')}/$1/index.ts`,
      },
      { find: /^@objectstack\/spec$/, replacement: path.resolve(__dirname, '../../spec/src/index.ts') },
      { find: /^@objectstack\/types$/, replacement: path.resolve(__dirname, '../../types/src/index.ts') },
    ],
  },
}));
