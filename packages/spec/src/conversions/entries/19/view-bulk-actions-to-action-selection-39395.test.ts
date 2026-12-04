// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `view-bulk-actions-to-action-selection` (protocol 19) — the object that
 * ALREADY declares `actionLayout.selection`.
 *
 * The source half (`os migrate meta --from 18 --write`) writes the arm
 * `{ pinned: <first three>, more?: <the rest> }` from the list's order. The
 * stored half (`os migrate meta --stored --apply`) then replays this same
 * entry over a Studio-saved view row with the deployment's declared objects
 * and actions beside it (`judgeStoredViewBulkActions` builds exactly the
 * `{ views: [row], objects, actions }` stack used here). The row is rewritten
 * when the declared arm already draws its order — every name in the arm, the
 * arm's order restricted to the row's names is the row, each name on the side
 * of the pinned / more split it would get (the criterion the entry's own
 * multi-list merge applies to each list) — and left as stored, with its TODO,
 * for any other arm: a declared arrangement is never overwritten and never
 * read as agreeing with a list it does not keep.
 */

import { describe, expect, it } from 'vitest';

import { ALL_CONVERSIONS } from '../../registry.js';
import type { ConversionApplication, ConversionTodoDetail } from '../../types.js';

const ID = 'view-bulk-actions-to-action-selection';
const entry = () => ALL_CONVERSIONS.find((c) => c.id === ID)!;

/** Five actions of `crm_lead`, declared in alphabetical order, all already placed at `selection`. */
const ACTIONS = ['alpha_act', 'beta_act', 'gamma_act', 'delta_act', 'epsilon_act'].map((name) => ({
  name,
  label: name,
  objectName: 'crm_lead',
  type: 'script',
  locations: ['record', 'selection'],
}));

/** A Studio-saved list view row naming `names`, as the stored pass reads it. */
const row = (names: string[]) => ({
  name: 'lead_grid',
  object: 'crm_lead',
  list: { type: 'grid', data: { provider: 'object', object: 'crm_lead' }, columns: ['name'], bulkActions: names },
});

/** The stack the stored pass replays the entry over: the row alone, beside the deployment's declarations. */
const storedStack = (names: string[], selection: unknown) => ({
  views: [row(names)],
  objects: [{ name: 'crm_lead', actionLayout: { selection } }],
  actions: structuredClone(ACTIONS),
});

function run(stack: Record<string, unknown>) {
  const applied: ConversionApplication[] = [];
  const todos: ConversionTodoDetail[] = [];
  const out = entry().apply(structuredClone(stack), (d) => applied.push(d), {
    atRest: true,
    reportTodo: (t) => todos.push(t),
  }) as { views: Array<{ list: Record<string, unknown> }>; objects: Array<Record<string, unknown>> };
  return { out, applied, todos };
}

describe(`${ID} — a declared actionLayout.selection`, () => {
  // Not the default order (alpha, beta, …), so keeping it needs the arm.
  const TWO = ['beta_act', 'alpha_act'];
  const FOUR = ['delta_act', 'beta_act', 'alpha_act', 'gamma_act'];

  it('rewrites the row when the declared arm is the one the source half writes (pinned only)', () => {
    const { out, applied, todos } = run(storedStack(TWO, { pinned: ['beta_act', 'alpha_act'] }));
    expect(todos).toEqual([]);
    expect(out.views[0]!.list).not.toHaveProperty('bulkActions');
    // The row is the whole write: no action and no object is touched.
    expect(applied.filter((d) => !d.path.startsWith('views[0]'))).toEqual([]);
    expect(out.objects[0]!.actionLayout).toEqual({ selection: { pinned: ['beta_act', 'alpha_act'] } });
  });

  it('rewrites the row when the declared arm is the one the source half writes (pinned and more)', () => {
    const arm = { pinned: ['delta_act', 'beta_act', 'alpha_act'], more: ['gamma_act'] };
    const { out, applied, todos } = run(storedStack(FOUR, arm));
    expect(todos).toEqual([]);
    expect(out.views[0]!.list).not.toHaveProperty('bulkActions');
    expect(applied.filter((d) => !d.path.startsWith('views[0]'))).toEqual([]);
  });

  it.each([
    ['the arm the entry writes with an empty more', TWO, { pinned: ['beta_act', 'alpha_act'], more: [] }],
    ['wider, naming another action after the row', TWO, { pinned: ['beta_act', 'alpha_act', 'gamma_act'] }],
    ['wider, naming another action between the row', TWO, { pinned: ['beta_act', 'gamma_act', 'alpha_act'] }],
    ['wider in more', FOUR, { pinned: ['delta_act', 'beta_act', 'alpha_act'], more: ['gamma_act', 'epsilon_act'] }],
  ])('rewrites the row when the declared arm is %s', (_label, names, arm) => {
    const { out, applied, todos } = run(storedStack(names, arm));
    expect(todos).toEqual([]);
    expect(out.views[0]!.list).not.toHaveProperty('bulkActions');
    expect(applied.filter((d) => !d.path.startsWith('views[0]'))).toEqual([]);
    expect(out.objects[0]!.actionLayout).toEqual({ selection: arm });
  });

  it('rewrites each stored row of an object whose arm the source half merged from several lists', () => {
    // Source half: views [beta, alpha] and [beta, alpha, gamma] merge to pinned [beta, alpha, gamma].
    const source = run({
      views: [{ ...row(TWO), name: 'lead_short' }, { ...row([...TWO, 'gamma_act']), name: 'lead_long' }],
      objects: [{ name: 'crm_lead' }],
      actions: structuredClone(ACTIONS),
    });
    expect(source.todos).toEqual([]);
    const arm = (source.out.objects[0]!.actionLayout as { selection: unknown }).selection;
    expect(arm).toEqual({ pinned: ['beta_act', 'alpha_act', 'gamma_act'] });
    // Stored half: each row replayed alone against that arm.
    for (const names of [TWO, [...TWO, 'gamma_act']]) {
      const { out, applied, todos } = run(storedStack(names, arm));
      expect(todos).toEqual([]);
      expect(out.views[0]!.list).not.toHaveProperty('bulkActions');
      expect(applied.filter((d) => !d.path.startsWith('views[0]'))).toEqual([]);
    }
  });

  it.each([
    ['another order', TWO, { pinned: ['alpha_act', 'beta_act'] }],
    ['the same order split differently', TWO, { pinned: ['beta_act'], more: ['alpha_act'] }],
    ['a subset of the names', FOUR, { pinned: ['delta_act', 'beta_act', 'alpha_act'] }],
    ['wider, moving a named action to more', TWO, { pinned: ['gamma_act', 'delta_act', 'beta_act'], more: ['alpha_act'] }],
    ['not an arm', TWO, ['beta_act', 'alpha_act']],
  ])('leaves the row as stored, with its TODO, when the declared arm is %s', (_label, names, arm) => {
    const { out, applied, todos } = run(storedStack(names, arm));
    expect(applied).toEqual([]);
    expect(todos.map((t) => t.path)).toEqual(['views[0].list.bulkActions']);
    expect(todos[0]!.reason).toContain(`the arm it declares, ${JSON.stringify(arm)}, is not`);
    expect(out.views[0]!.list.bulkActions).toEqual(names);
    expect(out.objects[0]!.actionLayout).toEqual({ selection: arm });
  });

  it('still writes the arm where the object declares none, and still leaves an undeclared object as stored', () => {
    const fresh = run({ ...storedStack(TWO, undefined), objects: [{ name: 'crm_lead' }] });
    expect(fresh.todos).toEqual([]);
    expect(fresh.out.objects[0]!.actionLayout).toEqual({ selection: { pinned: ['beta_act', 'alpha_act'] } });

    const orphan = run({ ...storedStack(TWO, undefined), objects: [] });
    expect(orphan.applied).toEqual([]);
    expect(orphan.todos.map((t) => t.path)).toEqual(['views[0].list.bulkActions']);
  });
});
