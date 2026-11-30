// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Canonical registry of the PLATFORM-PROVIDED apps a stock runtime serves.
 *
 * A stack legitimately translates apps it does not declare: the platform's own
 * Setup and Account apps are served beside the stack's apps (`GET /meta/app`),
 * and an `apps.APP` / `apps.APP.navigation.ID` key a stack's translation bundle
 * carries for one of them is folded over the served app like any other — the
 * stack's label wins over the platform's. A static check that knows only the
 * stack's own apps calls those keys orphans and refuses a bundle the server
 * boots and applies.
 *
 * Structure mirrors `PLATFORM_PROVIDED_OBJECT_NAMES`: the contract package owns
 * the curated list, and the composition that serves the apps carries the
 * conformance pin (`@objectstack/plugin-dev`, `platform-app-names.pin.test.ts`),
 * which starts every app package of the stock boot loop and asserts this set
 * equals the app names they register. Scanning or importing those packages from
 * here would invert the spec → * dependency direction.
 *
 * Members are what a STOCK boot serves (ADR-0048: one app per package, the
 * `@objectstack/setup` and `@objectstack/account` loop in `plugin-dev` and in
 * `os serve`). `studio` is deliberately absent: its package is not
 * default-loaded (the console ships a dedicated Studio surface instead), so a
 * stock boot answers 404 for it and a key under it is read by nothing.
 *
 * Only the names are listed. Each app's navigation tree is assembled at runtime
 * from the `navigationContributions` of whichever capability plugins the
 * deployment composes (ADR-0029 D7), so no static list of its item ids is
 * faithful; a consumer that cannot see the composition judges the app name and
 * leaves the subtree below it alone, as it does for a platform object's fields.
 *
 * Maintenance contract: adding an app package to the stock boot loop, or
 * dropping one, means editing this set in the same change; the pin above fails
 * otherwise.
 */
export const PLATFORM_PROVIDED_APP_NAMES: ReadonlySet<string> = new Set(['account', 'setup']);
