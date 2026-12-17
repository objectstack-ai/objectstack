// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41412] `defineStack` accepts a list placement's `child.field` where the
 * placing package's own extension of another package's child adds that
 * lookup: package A owns the parent, B the child, and D extends B's child
 * with a lookup to A's parent and places `child.field` on it. Every refusal
 * row differs from the accepted control by one key, and asserts the ADR-0112
 * envelope and the named subject.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { defineStack } from './stack.zod';

type Refusal = Error & { code?: string; status?: number; issues?: readonly string[] };

const pkg = (id: string, namespace: string) => ({ id, namespace, name: namespace, version: '1.0.0', type: 'module' as const });

const parent = {
  name: 'fka_milestone',
  label: 'Milestone',
  fields: { name: { type: 'text' as const, label: 'Name' } },
  relatedLists: ['*'],
};
const expense = (fields: Record<string, unknown> = {}) => ({
  name: 'fkb_expense',
  label: 'Expense',
  fields: { name: { type: 'text' as const, label: 'Name' }, ...fields },
});
const LOOKUP = { fka_milestone: { type: 'lookup' as const, label: 'Milestone', reference: 'fka_milestone' } };

/** D: its extension of B's child (adding `added`), and its extension of A's parent placing `place`. */
const placingPackage = (place: unknown[], added: Record<string, unknown> | null) => ({
  manifest: {
    ...pkg('com.example.fkd', 'fkd'),
    objectExtensions: [
      ...(added === null ? [] : [{ extend: 'fkb_expense', fields: added }]),
      { extend: 'fka_milestone', place },
    ],
  },
});

const stackWith = (place: unknown[], options: { added?: Record<string, unknown>; childFields?: Record<string, unknown>; omitAdded?: boolean } = {}) => ({
  manifest: pkg('com.example.fka', 'fka'),
  objects: [parent],
  packages: [
    { manifest: { ...pkg('com.example.fkb', 'fkb'), objects: [expense(options.childFields)] } },
    placingPackage(place, options.omitAdded ? null : options.added ?? LOOKUP),
  ],
}) as any;

const refusalOf = (fn: () => unknown): Refusal | undefined => {
  try {
    fn();
    return undefined;
  } catch (e) {
    return e as Refusal;
  }
};

const LIST = { list: 'fkb_expense.fka_milestone', label: 'Expenses', columns: ['name'] };

describe('defineStack — a package that adds the lookup places child.field (#41412)', () => {
  it('accepts D placing fkb_expense.fka_milestone, the lookup its own extension adds', () => {
    expect(() => defineStack(stackWith([LIST]))).not.toThrow();
  });

  it('refuses it when D does not add the lookup', () => {
    const refusal = refusalOf(() => defineStack(stackWith([LIST], { omitAdded: true })));
    expect(refusal?.code).toBe('STACK_CROSS_REFERENCE_INVALID');
    expect(typeof refusal?.status).toBe('number');
    expect(refusal?.issues).toHaveLength(1);
    expect(refusal?.issues?.[0]).toContain(
      "place[0].list names 'fkb_expense.fka_milestone', which is not a child object this package defines",
    );
  });

  it('refuses it when the field D adds is no lookup to the parent', () => {
    const refusal = refusalOf(() => defineStack(stackWith([LIST], { added: { fka_milestone: { type: 'text', label: 'Milestone' } } })));
    expect(refusal?.code).toBe('STACK_CROSS_REFERENCE_INVALID');
    expect(refusal?.issues).toHaveLength(1);
    expect(refusal?.issues?.[0]).toContain("'fkb_expense.fka_milestone' is not a lookup / master_detail field whose reference is 'fka_milestone'");
  });

  it('refuses it when the child\'s owner declares the lookup itself (D redeclaring it does not make it D\'s)', () => {
    const refusal = refusalOf(() => defineStack(stackWith([LIST], { childFields: LOOKUP })));
    expect(refusal?.code).toBe('STACK_CROSS_REFERENCE_INVALID');
    expect(refusal?.issues).toHaveLength(1);
    expect(refusal?.issues?.[0]).toContain("names 'fkb_expense.fka_milestone', which is not a child object this package defines");
  });

  it('refuses the bare child: D adds one relationship, not the child', () => {
    const refusal = refusalOf(() => defineStack(stackWith([{ list: 'fkb_expense' }])));
    expect(refusal?.code).toBe('STACK_CROSS_REFERENCE_INVALID');
    expect(refusal?.issues).toHaveLength(1);
    expect(refusal?.issues?.[0]).toContain("place[0].list names 'fkb_expense', which is not a child object this package defines");
  });
});

describe('defineStack — another package adds the same field to the child (#41664)', () => {
  afterEach(() => vi.restoreAllMocks());

  /** E: a third package whose extension of B's child adds `added` too. */
  const withSecondAdder = (place: unknown[], added: Record<string, unknown>) => {
    const stack = stackWith(place);
    stack.packages.push({ manifest: { ...pkg('com.example.fke', 'fke'), objectExtensions: [{ extend: 'fkb_expense', fields: added }] } });
    return stack;
  };
  const warnings = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((call) => String(call[0]));

  it('warns, and still accepts, when another body adds fka_milestone to fkb_expense: only one package\'s placement applies at boot', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => defineStack(withSecondAdder([LIST], LOOKUP))).not.toThrow();
    const named = warnings(warn).filter((line) => line.includes("names 'fkb_expense.fka_milestone', a lookup this package adds"));
    expect(named).toHaveLength(1);
    expect(named[0]).toContain("packages[1].manifest.objectExtensions[1] (extending 'fka_milestone') place[0].list");
    expect(named[0]).toContain("'packages[2].manifest' also adds 'fka_milestone' to 'fkb_expense'");
  });

  it('says nothing when the other body adds a different field (control)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => defineStack(withSecondAdder([LIST], { fke_note: { type: 'text', label: 'Note' } }))).not.toThrow();
    expect(warnings(warn).filter((line) => line.includes('a lookup this package adds'))).toEqual([]);
  });
});
