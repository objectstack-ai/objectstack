// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The ONE "clean" stack the CLI suites build when they need a config that
 * `os validate`, `os lint` and `os build` have nothing to say about.
 *
 * ## Why this is shared
 *
 * The `*.e2e.test.*` files run only in the nightly tiers (`OS_TEST_TIERS`,
 * `scripts/nightly-tiers.mjs`), never per PR or in the merge queue. Several of
 * them hold a "clean" control — a stack that must draw zero advisories, or
 * exit 0 under `--strict` — and each used to write its own. So a PR adding an
 * author-time rule that fires on such a stack stayed green on its own checks
 * and turned the next nightly red: two app-shell rules did exactly that to
 * three e2e files, whose clean apps had no navigation entry opening their
 * object.
 *
 * Built here once, the clean stack is held to "nothing to say" by a PER-PR
 * test, `test/clean-stack.test.ts`, which runs the real `validate` and `lint`
 * commands over it in-process. A new rule that fires on it turns that test red
 * before merge, on the PR that adds the rule.
 *
 * ## What it covers, and what it does not
 *
 * A caller that EXTENDS the stack (a page, a flow, a `packages[]` entry) is
 * covered for the base only: a rule firing on what the caller added is about
 * that caller's subject and stays the caller's nightly. Keep additions to what
 * the test is about.
 *
 * ## Shape
 *
 * - `manifest.engines.protocol` names the installed spec major, so the
 *   protocol rules (`protocol/missing-engines-range`, the version-gap
 *   advisory) have nothing to report, and the range moves with the major.
 * - One private object with a title field and a list view: the app-shell rules
 *   warn on an object no navigation entry opens, and on one opened with no
 *   list view.
 * - One app whose navigation opens that object: the app-shell rules warn on an
 *   app with no navigation entry.
 *
 * Every name carries the namespace. The namespaces callers may use are listed
 * in {@link CLEAN_STACK_NAMESPACES}, and the per-PR test judges every one, so
 * no caller builds a clean stack the per-PR test has not judged: the type
 * refuses a namespace that is not listed.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineStackSource, SPEC_PACKAGE_ROOT } from './define-stack-fixture.js';

/** Every namespace a caller builds the clean stack under; the per-PR test judges each. */
export const CLEAN_STACK_NAMESPACES = ['clean', 'jxg', 'cln', 'strictexit'] as const;
export type CleanStackNamespace = (typeof CLEAN_STACK_NAMESPACES)[number];

/** The installed spec's major, which is the protocol major. */
const PROTOCOL_MAJOR = Number(
  (JSON.parse(readFileSync(join(SPEC_PACKAGE_ROOT, 'package.json'), 'utf8')) as { version: string }).version.split('.')[0],
);

export interface CleanStackNavEntry {
  id: string;
  type: string;
  label: string;
  [key: string]: unknown;
}

export interface CleanStack {
  manifest: {
    id: string;
    name: string;
    version: string;
    type: 'app';
    namespace: string;
    engines: { protocol: string };
  };
  objects: Array<Record<string, unknown> & { name: string }>;
  apps: Array<{ name: string; label: string; navigation: CleanStackNavEntry[] }>;
  [key: string]: unknown;
}

/** The clean stack under `ns`, as a JSON-able value. A fresh copy on every call. */
export function cleanStack(ns: CleanStackNamespace): CleanStack {
  const object = `${ns}_ticket`;
  return {
    manifest: {
      id: `com.example.${ns}`,
      name: ns,
      version: '1.0.0',
      type: 'app',
      namespace: ns,
      engines: { protocol: `^${PROTOCOL_MAJOR}` },
    },
    objects: [
      {
        name: object,
        label: 'Ticket',
        sharingModel: 'private',
        fields: { title: { type: 'text', label: 'Title' } },
        listViews: { all: { type: 'grid', columns: ['title'] } },
      },
    ],
    apps: [
      {
        name: `${ns}_app`,
        label: 'Clean App',
        navigation: [{ id: 'nav_ticket', type: 'object', label: 'Tickets', objectName: object }],
      },
    ],
  };
}

/**
 * The `objectstack.config.ts` module source over `stack` (the clean stack, or
 * a caller's extension of it). `strict: false`, as every clean fixture it
 * replaces was written: what the stack draws is the commands' to judge, not
 * `defineStack`'s at load.
 */
export function cleanStackSource(stack: CleanStack): string {
  return defineStackSource(stack, { strict: false });
}
