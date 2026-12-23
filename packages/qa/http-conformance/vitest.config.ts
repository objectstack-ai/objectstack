// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { defineConfig } from 'vitest/config';
import path from 'node:path';

import { workspaceDistWithoutSourceMaps } from '../../../scripts/vitest-workspace-dist-maps.mjs';

export default defineConfig({
  // [#39940] Memory. Whole suite, `VITEST_MAX_WORKERS=3`, RSS summed over the
  // vitest process tree: 6.45 GB with the workspace `dist/` maps, 2.96 GB
  // without. The plugin's header says why.
  plugins: [workspaceDistWithoutSourceMaps()],
  resolve: {
    // ARRAY form with an ANCHORED pattern, deliberately: a bare-string `find`
    // matches by PREFIX, so a key whose replacement is a FILE also swallows
    // that package's subpaths and resolves them to `…/index.ts/<subpath>` —
    // ENOTDIR at run time, in a config that reads as correct.
    // `scripts/check-test-source-alias.mjs` is the authority on the rule.
    alias: [
      // The SUBJECT of `hono-dispatcher-result-response.conformance.test.ts` is
      // `createHonoApp` itself, so its verdict has to be about this checkout's
      // adapter source and not about the last `pnpm build`. Through the
      // package `exports` this specifier resolves to `packages/adapters/hono/dist`,
      // and a stale `dist` there would leave that file green against the very
      // rendering it exists to pin. Everything else it loads —
      // `@objectstack/runtime`'s real `HttpDispatcher` above all — is
      // deliberately left resolving normally: those are the REAL boot, not the
      // subject.
      {
        find: /^@objectstack\/hono$/,
        replacement: path.resolve(__dirname, '../../adapters/hono/src/index.ts'),
      },
      // `hono-approvals-act.conformance.test.ts` boots the REAL approvals
      // plugin on both of its doors — the self-hosted raw-app mount and the
      // `handleActionPage` member behind the dispatcher domain — so its verdict
      // about either is about this checkout's plugin source, not its last
      // `dist` (`scripts/check-test-source-alias.mjs`).
      {
        find: /^@objectstack\/plugin-approvals$/,
        replacement: path.resolve(__dirname, '../../plugins/plugin-approvals/src/index.ts'),
      },
      // `hono-webhooks-redeliver.conformance.test.ts` boots the REAL
      // plugin-webhooks on both of its doors — the self-hosted raw-app mount
      // and the `handleRedeliver` member behind the dispatcher domain — over
      // the REAL messaging service and outbox, so its verdict about either is
      // about this checkout's source, not the last `dist` of either package.
      // Both entries are anchored regexes, so no subpath is swallowed.
      {
        find: /^@objectstack\/plugin-webhooks$/,
        replacement: path.resolve(__dirname, '../../plugins/plugin-webhooks/src/index.ts'),
      },
      {
        find: /^@objectstack\/service-messaging$/,
        replacement: path.resolve(__dirname, '../../services/service-messaging/src/index.ts'),
      },
      // `hono-comment-doors.conformance.test.ts` boots the REAL AuditPlugin on
      // both of its doors — the self-hosted mount on `http.server` and the
      // `handleCommentDoor` member behind the dispatcher's `/comments` domain —
      // so its verdict about either is about this checkout's plugin source.
      {
        find: /^@objectstack\/plugin-audit$/,
        replacement: path.resolve(__dirname, '../../plugins/plugin-audit/src/index.ts'),
      },
      // `cors-doors.conformance.test.ts` reads `AuthManager`'s trusted-origin
      // merge off a REAL better-auth instance — one of the CORS doors it holds
      // to one answer — so that verdict is about this checkout's auth source.
      {
        find: /^@objectstack\/plugin-auth$/,
        replacement: path.resolve(__dirname, '../../plugins/plugin-auth/src/index.ts'),
      },
      // `hono-own-row-doors.conformance.test.ts` boots the REAL
      // StorageServicePlugin on both of its doors — the self-hosted mount on
      // `http.server` and the `handleAttachmentDoor` member behind the
      // dispatcher's `/attachments` domain — so its verdict about either is
      // about this checkout's storage source. (Its personal-view half rides the
      // plugin-auth entry above.)
      {
        find: /^@objectstack\/service-storage$/,
        replacement: path.resolve(__dirname, '../../services/service-storage/src/index.ts'),
      },
      // `hono-print-door.conformance.test.ts` boots the REAL PrintServicePlugin
      // on both of its doors — the self-hosted mount on `http.server` and the
      // `handlePrintDoor` member behind the dispatcher's `/print` domain — so
      // its verdict about either is about this checkout's print source.
      {
        find: /^@objectstack\/service-print$/,
        replacement: path.resolve(__dirname, '../../services/service-print/src/index.ts'),
      },
      // The same file composes the platform objects, plugin-security and
      // plugin-sharing around the doors: the identity, grant and sharing
      // rules the doors read as the caller, so they are this checkout's too.
      {
        find: /^@objectstack\/platform-objects\/plugin$/,
        replacement: path.resolve(__dirname, '../../platform-objects/src/plugin.ts'),
      },
      {
        find: /^@objectstack\/plugin-security$/,
        replacement: path.resolve(__dirname, '../../plugins/plugin-security/src/index.ts'),
      },
      {
        find: /^@objectstack\/plugin-sharing$/,
        replacement: path.resolve(__dirname, '../../plugins/plugin-sharing/src/index.ts'),
      },
      // `hono-mcp-stateless-verbs.conformance.test.ts` serves `/api/v1/mcp`
      // from the REAL `MCPServerRuntime` on both doors, so its verdict on which
      // verbs the transport answers is about this checkout's mcp source.
      {
        find: /^@objectstack\/mcp$/,
        replacement: path.resolve(__dirname, '../../mcp/src/index.ts'),
      },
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
    globals: true,
    environment: 'node',
    // The conformance suite boots real kernels + sockets.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
