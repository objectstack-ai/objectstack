/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The host-labelling DECLARATION of the field widgets THIS package registers
 * (objectui#4857's audit, applied at the registering package).
 *
 * `@object-ui/fields` pins its own widgets' declarations in
 * `group-labelling-declaration.test.ts`, and holds any foreign declaration it
 * happens to see to its `AUDITED_ELSEWHERE` table. It cannot load this package
 * itself (this package depends on it, not the other way), and the ui `unit`
 * project runs with `isolate: false` over a process-wide `ComponentRegistry`,
 * so whether `record-pointer` is in the registry when that file runs depends on
 * which files shared its worker. The deterministic half of the audit for this
 * package's registrations is therefore HERE: this file loads the package
 * itself, so its registrations are always present.
 *
 * It reads them in a fresh module graph (`vi.resetModules` before importing),
 * so the registry it reads holds what this package's own import graph
 * registers and nothing another file left in the worker — the exact set below
 * cannot go red or green by file order either.
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
// Loaded at module scope so the transform of these graphs is paid during
// collection, never inside the clocked `beforeAll` below; the hook only
// re-evaluates them in a fresh module graph (`pnpm check:test-source-alias`).
import '@object-ui/core';
import '@object-ui/fields';
import '../index';

/**
 * Field widgets this package registers with a `group` / `display` declaration.
 * Growth of this set is a deliberate, audited act: a widget declared `display`
 * without actually BEING a pure display to the host label would have the form
 * renderer wrap a live control in a group and drop its `for`. Mirrored, with
 * the registering package named, in `@object-ui/fields`'s `AUDITED_ELSEWHERE`.
 *
 * `record-pointer` — the record form's control for a `referenceVia` pointer
 * pair: a record face and a button, never one input a `<label for>` could
 * reach, so the host names it as a display.
 */
const AUDITED: Readonly<Record<string, 'group' | 'display'>> = {
  'record-pointer': 'display',
};

type Registry = typeof import('@object-ui/core')['ComponentRegistry'];

let registry: Registry;
let fieldsOwnWidgets: ReadonlySet<string>;
let recordPointerComponent: unknown;

beforeAll(async () => {
  vi.resetModules();
  ({ ComponentRegistry: registry } = await import('@object-ui/core'));
  const { FIELD_WIDGET_LABELLING } = await import('@object-ui/fields');
  fieldsOwnWidgets = new Set(Object.keys(FIELD_WIDGET_LABELLING));
  await import('../index');
  ({ RecordPointerField: recordPointerComponent } = await import('../RecordPointerField'));
});

describe('@object-ui/plugin-form declares how its field widgets take the host label', () => {
  it('record-pointer is registered in the field namespace, declared `display`', () => {
    const config = registry.getConfig('record-pointer', 'field');
    expect(config?.component).toBe(recordPointerComponent);
    expect(registry.getMeta('record-pointer', 'field')?.labelling).toBe('display');
  });

  it('declares group / display labelling for exactly the audited set — no more', () => {
    // Every labelled `field:` widget in this package's graph beyond
    // `@object-ui/fields`' own (pinned there), with the value it declares.
    const declared = Object.fromEntries(
      registry
        .getKnownTypes()
        .filter((key) => key.startsWith('field:'))
        .map((key) => key.slice('field:'.length))
        .filter((type) => !fieldsOwnWidgets.has(type))
        .map((type) => [type, registry.getMeta(type, 'field')?.labelling] as const)
        .filter(([, labelling]) => labelling === 'group' || labelling === 'display'),
    );

    expect(declared).toEqual(AUDITED);
  });
});
