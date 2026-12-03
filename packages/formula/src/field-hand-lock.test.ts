// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  effectiveUiReadonlyWhen,
  fieldHasConditionalHandLock,
  fieldLockPredicates,
  fieldReadOnlyByHand,
  fieldStaticallyReadOnlyByHand,
  resolveFieldLockState,
} from './index';

/**
 * The field-lock verdict, judged where it now lives (ruling 「5395 A」 on
 * objectstack-ai/cloud#5395): a server that links this package and no UI
 * package — the in-app assistant writing a record for a person — asks the same
 * question the console asks, "may a person edit this field by hand, now?".
 *
 * The first three blocks are the console's own matrix
 * (`@object-ui/core` `evaluator/__tests__/handLock-36806.test.ts`), case for
 * case, against this package's entry: the parity this move owes is "same
 * inputs, same results", and the console file asserts in its turn that the
 * names it imports from `@object-ui/core` ARE these functions. The last block
 * pins what a server caller leans on that the console matrix never spelled
 * out: `previous` binding, the lock fold's short-circuit and its fault report.
 */

// A predicate that cannot be evaluated warns once per text; the warnings are
// not under test here, only kept off the runner's output.
let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => warn.mockRestore());

describe('fieldReadOnlyByHand — the field level (parity with the console matrix)', () => {
  it('the static half: readonly or uiReadonly, a literal `true` only', () => {
    expect(fieldStaticallyReadOnlyByHand({ uiReadonly: true })).toBe(true);
    expect(fieldStaticallyReadOnlyByHand({ readonly: true })).toBe(true);
    expect(fieldStaticallyReadOnlyByHand({})).toBe(false);
    expect(fieldStaticallyReadOnlyByHand(undefined)).toBe(false);
    expect(fieldStaticallyReadOnlyByHand({ uiReadonly: 'yes' })).toBe(false);
  });

  it('the full verdict judges uiReadonlyWhen and readonlyWhen over the record', () => {
    const def = { uiReadonlyWhen: "record.status != 'draft'" };
    expect(fieldReadOnlyByHand(def, { status: 'approved' }, { object: null })).toBe(true);
    expect(fieldReadOnlyByHand(def, { status: 'draft' }, { object: null })).toBe(false);
    const server = { readonlyWhen: "record.status == 'paid'" };
    expect(fieldReadOnlyByHand(server, { status: 'paid' }, { object: null })).toBe(true);
    expect(fieldReadOnlyByHand(server, { status: 'draft' }, { object: null })).toBe(false);
    expect(fieldReadOnlyByHand({ uiReadonly: true }, { status: 'draft' }, { object: null })).toBe(true);
    expect(fieldReadOnlyByHand({}, { status: 'draft' }, { object: null })).toBe(false);
  });

  it('a uiReadonlyWhen that cannot be evaluated LOCKS; a faulted readonlyWhen stays open', () => {
    expect(fieldReadOnlyByHand({ uiReadonlyWhen: 'record.(' }, { status: 'x' }, { object: null })).toBe(true);
    expect(fieldReadOnlyByHand({ readonlyWhen: 'record.(' }, { status: 'x' }, { object: null })).toBe(false);
  });

  it("a row missing the predicate's operand is locked, and judged once the operand is read", () => {
    const def = { uiReadonlyWhen: "record.status != 'draft'" };
    expect(fieldReadOnlyByHand(def, { name: 'projected row' }, { object: null })).toBe(true);
    expect(fieldReadOnlyByHand(def, { name: 'full row', status: 'draft' }, { object: null })).toBe(false);
  });

  it('judges a current_user predicate over the host scope it is given', () => {
    const def = { uiReadonlyWhen: 'current_user.id != record.owner' };
    const scope = { current_user: { id: 'u1' } };
    expect(fieldReadOnlyByHand(def, { owner: 'u1' }, { object: null, scope })).toBe(false);
    expect(fieldReadOnlyByHand(def, { owner: 'u2' }, { object: null, scope })).toBe(true);
    expect(fieldReadOnlyByHand(def, { owner: 'u1' }, { object: null })).toBe(true);
  });
});

describe('fieldReadOnlyByHand — the object level (parity with the console matrix)', () => {
  const ORDER = { uiReadonlyWhen: "record.status in ['confirmed', 'done']" };
  const confirmed = { status: 'confirmed', notes: 'x', amount: 1 };
  const draft = { status: 'draft', notes: 'x', amount: 1 };

  it('locks every field that declares no hand lock of its own while TRUE, and only then', () => {
    expect(fieldReadOnlyByHand({}, confirmed, { object: ORDER })).toBe(true);
    expect(fieldReadOnlyByHand(undefined, confirmed, { object: ORDER })).toBe(true);
    expect(fieldReadOnlyByHand({}, draft, { object: ORDER })).toBe(false);
    expect(fieldReadOnlyByHand({}, confirmed, { object: null })).toBe(false);
    expect(fieldReadOnlyByHand({}, confirmed, { object: {} })).toBe(false);
  });

  it("a field's own hand lock wins in both directions; `uiReadonly: false` is not one", () => {
    expect(fieldReadOnlyByHand({ uiReadonlyWhen: 'false' }, confirmed, { object: ORDER })).toBe(false);
    expect(
      fieldReadOnlyByHand({ uiReadonlyWhen: { dialect: 'cel', source: 'false' } }, confirmed, { object: ORDER }),
    ).toBe(false);
    expect(fieldReadOnlyByHand({ uiReadonlyWhen: "record.status != ''" }, draft, { object: ORDER })).toBe(true);
    expect(fieldReadOnlyByHand({ uiReadonly: true }, draft, { object: ORDER })).toBe(true);
    expect(fieldReadOnlyByHand({ uiReadonly: false }, confirmed, { object: ORDER })).toBe(true);
    expect(fieldReadOnlyByHand({ uiReadonly: false }, draft, { object: ORDER })).toBe(false);
    expect(fieldReadOnlyByHand({ uiReadonly: false, uiReadonlyWhen: 'false' }, confirmed, { object: ORDER })).toBe(
      false,
    );
  });

  it('the server lock does not cancel the object default; an unevaluable object lock fails CLOSED', () => {
    const server = { readonlyWhen: "record.status == 'paid'" };
    expect(fieldReadOnlyByHand(server, confirmed, { object: ORDER })).toBe(true);
    expect(fieldReadOnlyByHand(server, { status: 'paid' }, { object: ORDER })).toBe(true);
    expect(fieldReadOnlyByHand(server, draft, { object: ORDER })).toBe(false);
    expect(fieldReadOnlyByHand({}, draft, { object: { uiReadonlyWhen: 'record.(' } })).toBe(true);
    expect(fieldReadOnlyByHand({}, { notes: 'x' }, { object: ORDER })).toBe(true);
  });

  it('the fold every hand-off reads: the effective predicate, the predicate list, the conditional flag', () => {
    expect(effectiveUiReadonlyWhen({}, ORDER)).toBe(ORDER.uiReadonlyWhen);
    expect(effectiveUiReadonlyWhen({ uiReadonly: false }, ORDER)).toBe(ORDER.uiReadonlyWhen);
    expect(effectiveUiReadonlyWhen({ uiReadonlyWhen: 'false' }, ORDER)).toBe('false');
    expect(effectiveUiReadonlyWhen({ uiReadonly: true }, ORDER)).toBeUndefined();
    expect(effectiveUiReadonlyWhen({}, null)).toBeUndefined();
    expect(fieldLockPredicates({ readonlyWhen: 'record.a' }, ORDER)).toEqual(['record.a', ORDER.uiReadonlyWhen]);
    expect(fieldLockPredicates({}, null)).toEqual([]);
    expect(fieldHasConditionalHandLock({}, ORDER)).toBe(true);
    expect(fieldHasConditionalHandLock({}, null)).toBe(false);
  });
});

describe('what a server caller leans on: previous, the short-circuit, the fault report', () => {
  it('binds the stored row as `previous`, so a transition lock judges the edit it starts from', () => {
    // "Locked once it has left draft": the stored row decides, whatever the
    // incoming values say.
    const def = { uiReadonlyWhen: "previous.status != 'draft'" };
    expect(fieldReadOnlyByHand(def, { status: 'draft' }, { object: null, previous: { status: 'approved' } })).toBe(
      true,
    );
    expect(fieldReadOnlyByHand(def, { status: 'approved' }, { object: null, previous: { status: 'draft' } })).toBe(
      false,
    );
    // No stored row: the root is unbound, the hand lock cannot be judged, it locks.
    expect(fieldReadOnlyByHand(def, { status: 'draft' }, { object: null })).toBe(true);
  });

  it('with no record the predicates are judged over an empty one: readonlyWhen open, uiReadonlyWhen locked', () => {
    expect(fieldReadOnlyByHand({ readonlyWhen: "record.status == 'paid'" }, null, { object: null })).toBe(false);
    expect(fieldReadOnlyByHand({ uiReadonlyWhen: "record.status == 'paid'" }, undefined, { object: null })).toBe(
      true,
    );
  });

  it('resolveFieldLockState reports each faulted rule under its own key, and runs no rule it does not need', () => {
    const both = resolveFieldLockState({ readonlyWhen: 'record.(', uiReadonlyWhen: 'record.)' }, { a: 1 }, {});
    expect(both.readonly).toBe(true);
    expect(Object.keys(both.faults).sort()).toEqual(['readonlyWhen', 'uiReadonlyWhen']);
    expect(both.faults.readonlyWhen).toMatch(/^\[\w+\] /);

    // A static lock short-circuits: neither predicate runs, so neither faults.
    const statically = resolveFieldLockState({ readonlyWhen: 'record.(', uiReadonlyWhen: 'record.(' }, {}, {
      uiReadonly: true,
    });
    expect(statically).toEqual({ readonly: true, faults: {} });

    // A TRUE readonlyWhen short-circuits the hand lock's predicate.
    const early = resolveFieldLockState({ readonlyWhen: 'true', uiReadonlyWhen: 'record.(' }, {}, {});
    expect(early).toEqual({ readonly: true, faults: {} });

    // No rule at all: open, nothing reported.
    expect(resolveFieldLockState({}, {}, {})).toEqual({ readonly: false, faults: {} });
  });
});
