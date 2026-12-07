// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Canonical registry of the PLATFORM-PROVIDED apps a stock runtime serves.
 *
 * A stack legitimately translates apps it does not declare: the platform's own
 * Setup, Account and Workbench apps are served beside the stack's apps (`GET /meta/app`),
 * and an `apps.APP` / `apps.APP.navigation.ID` key a stack's translation bundle
 * carries for one of them is folded over the served app like any other — the
 * stack's label wins over the platform's. A static check that knows only the
 * stack's own apps calls those keys orphans and refuses a bundle the server
 * boots and applies.
 *
 * Structure mirrors `PLATFORM_PROVIDED_OBJECT_NAMES`: the contract package owns
 * the curated list, and each composition that serves the apps carries a
 * conformance pin that parses its stock boot loop, starts every app package it
 * names and asserts this set equals the app names they register:
 * `packages/cli/src/commands/serve-platform-app-names.pin.test.ts` for
 * `os serve` (which `os dev` runs as `serve --dev`), and
 * `packages/plugins/plugin-dev/src/dev-plugin-literal-imports.pin.test.ts` for
 * `DevPlugin`. Scanning or importing those packages from here would invert the
 * spec → * dependency direction.
 *
 * Members are what a STOCK boot serves (ADR-0048: one app per package, the
 * `@objectstack/setup`, `@objectstack/account` and `@objectstack/workbench`
 * loop in both compositions). `studio` is deliberately absent: its package is
 * not default-loaded (the console ships a dedicated Studio surface instead), so a
 * stock boot answers 404 for it and a key under it is read by nothing.
 *
 * Only the names are listed. Each app's navigation tree is assembled at runtime
 * from the `navigationContributions` of whichever capability plugins the
 * deployment composes (ADR-0029 D7), so no static list of its item ids is
 * faithful; a consumer that cannot see the composition judges the app name and
 * leaves the subtree below it alone, as it does for a platform object's fields.
 *
 * Maintenance contract: adding an app package to either stock boot loop, or
 * dropping one, means editing this set in the same change; that loop's pin
 * fails otherwise.
 */
export const PLATFORM_PROVIDED_APP_NAMES: ReadonlySet<string> = new Set(['account', 'setup', 'workbench']);
