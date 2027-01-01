// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46075] A permission set hides a field that an action its holders can run
 * names: a warning where the handler names it, a note where the action is
 * withheld for it. Each case beside its control.
 */

import { applyObjectSchemaMask } from '@objectstack/metadata-core';
import { describe, expect, it, vi } from 'vitest';

import {
  SECURITY_ACTION_HANDLER_READS_HIDDEN_FIELD,
  SECURITY_ACTION_HANDLER_READS_UNMATCHED,
  SECURITY_ACTION_WITHHELD_BY_HIDDEN_FIELD,
} from './validate-security-action-hidden-field.js';
import { validateSecurityPosture } from './validate-security-posture.js';

/** The real mask, counted: what this rule hands it decides what a publish costs. */
vi.mock('@objectstack/metadata-core', async (load) => {
  const real = await load<typeof import('@objectstack/metadata-core')>();
  return { ...real, applyObjectSchemaMask: vi.fn(real.applyObjectSchemaMask) };
});

type AnyRec = Record<string, unknown>;

const script = (name: string, source: string, extra: AnyRec = {}): AnyRec => ({
  name,
  label: name,
  type: 'script',
  locations: ['record_header'],
  body: { language: 'js', source, capabilities: [] },
  ...extra,
});

const invoice = (actions: AnyRec[]): AnyRec => ({
  name: 'invoice',
  label: 'Invoice',
  sharingModel: 'private',
  fields: {
    name: { type: 'text', label: 'Name' },
    total: { type: 'number', label: 'Total' },
    bill: { type: 'number', label: 'Bill' },
  },
  actions,
});

const VENDOR: AnyRec = {
  name: 'vendor',
  label: 'Vendor',
  sharingModel: 'private',
  fields: { name: { type: 'text', label: 'Name' }, rate: { type: 'number', label: 'Rate' } },
};

/** The set that hides `invoice.bill` from its holders. */
const member = (extra: AnyRec = {}): AnyRec => ({
  name: 'member',
  objects: { invoice: { allowRead: true }, vendor: { allowRead: true } },
  fields: { 'invoice.bill': { readable: false, editable: false } },
  ...extra,
});

const of = (stack: AnyRec, rule: string) => validateSecurityPosture(stack).filter((f) => f.rule === rule);
const warnings = (stack: AnyRec) => of(stack, SECURITY_ACTION_HANDLER_READS_HIDDEN_FIELD);
const notes = (stack: AnyRec) => of(stack, SECURITY_ACTION_WITHHELD_BY_HIDDEN_FIELD);

describe('security-action-handler-reads-hidden-field', () => {
  it('warns where a set hides a field that the handler of an action it can run names', () => {
    const stack = { objects: [invoice([script('settle', 'return { ok: ctx.record.bill > 0 };')])], permissions: [member()] };
    const found = warnings(stack);
    expect(found).toHaveLength(1);
    const [f] = found;
    expect(f!.severity).toBe('warning');
    expect(f!.where).toBe('action "settle" on "invoice"');
    expect(f!.path).toBe('objects[0].actions[0].body');
    expect(f!.message).toContain("'invoice.bill'");
    expect(f!.message).toContain('"member"');
    expect(f!.hint).toContain('requiredPermissions');
    expect(notes(stack)).toEqual([]);
  });

  it('control: a handler that does not name the field, and a set that hides nothing', () => {
    expect(warnings({ objects: [invoice([script('settle', 'return { ok: ctx.record.total > 0 };')])], permissions: [member()] })).toEqual([]);
    expect(warnings({
      objects: [invoice([script('settle', 'return { ok: ctx.record.bill > 0 };')])],
      permissions: [member({ fields: { 'invoice.bill': { readable: true, editable: false } } })],
    })).toEqual([]);
  });

  it('reads the name as an identifier, not as part of a longer one', () => {
    const stack = { objects: [invoice([script('settle', 'return { ok: ctx.record.billing_total > 0, rebill: 1 };')])], permissions: [member()] };
    expect(warnings(stack)).toEqual([]);
  });

  it('reads a `handler` function the build has not lowered yet', () => {
    const action = { name: 'settle', type: 'script', capabilities: [], handler: (_input: unknown, ctx: any) => ({ ok: ctx.record.bill > 0 }) };
    const found = warnings({ objects: [invoice([action])], permissions: [member()] });
    expect(found.map((f) => f.path)).toEqual(['objects[0].actions[0].handler']);
  });

  it('is about the sets that can run the action: requiredPermissions, else read on its object', () => {
    const gated = script('settle', 'return ctx.record.bill;', { requiredPermissions: ['settle_invoices'] });
    expect(warnings({ objects: [invoice([gated])], permissions: [member()] })).toEqual([]);
    expect(warnings({ objects: [invoice([gated])], permissions: [member({ systemPermissions: ['settle_invoices'] })] })).toHaveLength(1);

    const open = script('settle', 'return ctx.record.bill;');
    const noRead = member({ objects: { vendor: { allowRead: true } } });
    expect(warnings({ objects: [invoice([open])], permissions: [noRead] })).toEqual([]);
  });

  it('reads a top-level action bound to the object, once', () => {
    const bound = script('settle', 'return ctx.record.bill;', { objectName: 'invoice' });
    const found = warnings({ objects: [invoice([bound])], actions: [bound], permissions: [member()] });
    expect(found.map((f) => f.path)).toEqual(['actions[0].body']);
  });

  it('skips an action on another object, an unqualified row and a field the object does not declare', () => {
    const onVendor = { ...VENDOR, actions: [script('rerate', 'return ctx.record.bill;')] };
    expect(warnings({ objects: [invoice([]), onVendor], permissions: [member()] })).toEqual([]);
    const odd = member({ fields: { bill: { readable: false }, 'invoice.gone': { readable: false } } });
    expect(warnings({ objects: [invoice([script('settle', 'return ctx.record.bill + ctx.record.gone;')])], permissions: [odd] })).toEqual([]);
  });

  it('judges each set on its own, one finding per hidden field the handler names', () => {
    const stack = {
      objects: [invoice([script('settle', 'return ctx.record.bill + ctx.record.total;')])],
      permissions: [
        member({ fields: { 'invoice.bill': { readable: false }, 'invoice.total': { readable: false } } }),
        { name: 'finance', objects: { invoice: { allowRead: true } } },
      ],
    };
    expect(warnings(stack).map((f) => f.message.match(/'invoice\.[a-z]+'/)![0])).toEqual(["'invoice.bill'", "'invoice.total'"]);
  });
});

describe('[#47065] `handlerReads`: a handler checked for a hidden field', () => {
  const unmatched = (stack: AnyRec) => of(stack, SECURITY_ACTION_HANDLER_READS_UNMATCHED);
  const checked = (handlerReads: unknown, source = 'return { ok: ctx.record.bill > 0 };', extra: AnyRec = {}) =>
    script('settle', source, { handlerReads, ...extra });
  const BILL = { bill: 'The answer is a yes or no.' };

  it('settles the warning for that action and field, whichever set hides it', () => {
    const stack = { objects: [invoice([checked(BILL)])], permissions: [member(), member({ name: 'clerk' })] };
    expect(warnings(stack)).toEqual([]);
    expect(unmatched(stack)).toEqual([]);
    expect(notes(stack)).toEqual([]);
  });

  it('settles no other field and no other action', () => {
    const both = member({ fields: { 'invoice.bill': { readable: false }, 'invoice.total': { readable: false } } });
    const stack = {
      objects: [invoice([checked(BILL, 'return ctx.record.bill + ctx.record.total;'), script('resettle', 'return ctx.record.bill;')])],
      permissions: [both],
    };
    expect(warnings(stack).map((f) => `${f.where} ${f.message.match(/'invoice\.[a-z]+'/)![0]}`)).toEqual([
      'action "settle" on "invoice" \'invoice.total\'',
      'action "resettle" on "invoice" \'invoice.bill\'',
    ]);
    expect(unmatched(stack)).toEqual([]);
  });

  it('an entry with no reason settles nothing', () => {
    for (const reason of ['', '  ', true]) {
      expect(warnings({ objects: [invoice([checked({ bill: reason })])], permissions: [member()] })).toHaveLength(1);
    }
  });

  it.each([
    ['the handler does not name the field', () => ({ objects: [invoice([checked(BILL, 'return { ok: true };')])], permissions: [member()] })],
    ['no set hides the field', () => ({ objects: [invoice([checked(BILL)])], permissions: [member({ fields: {} })] })],
    ['the set that hides it cannot run the action', () => ({
      objects: [invoice([checked(BILL, undefined, { requiredPermissions: ['settle_invoices'] })])], permissions: [member()],
    })],
    ['the action is withheld from the set that hides it', () => ({
      objects: [invoice([checked(BILL, undefined, { visible: 'record.bill > 0' })])], permissions: [member()],
    })],
    ['the action names a registered function', () => ({
      objects: [invoice([{ ...checked(BILL), body: undefined, target: 'settle_invoice' }])], permissions: [member()],
    })],
    ['the stack declares no permission sets', () => ({ objects: [invoice([checked(BILL)])] })],
  ])('reports an entry that settles nothing: %s', (_label, stackOf) => {
    const found = unmatched(stackOf());
    expect(found.map((f) => [f.severity, f.where, f.path])).toEqual([
      ['warning', 'action "settle" on "invoice"', 'objects[0].actions[0].handlerReads.bill'],
    ]);
  });

  it('reads a `handler` function before the build: a name only the bundle can hold is not reported', () => {
    const action = (source: (input: unknown, ctx: any) => unknown) =>
      ({ name: 'settle', type: 'script', capabilities: [], handler: source, handlerReads: BILL });
    const shared = { objects: [invoice([action(() => ({ ok: true }))])], permissions: [member()] };
    expect(unmatched(shared)).toEqual([]);
    const own = { objects: [invoice([action((_i, ctx) => ctx.record.bill > 0)])], permissions: [member()] };
    expect([...warnings(own), ...unmatched(own)]).toEqual([]);
  });

  it('in the run over one package, leaves a field that a set of another package hides', () => {
    const body = { objects: [invoice([checked(BILL)])], permissions: [{ name: 'finance', objects: { invoice: { allowRead: true } } }] };
    const access = { permissions: [member()] };
    const run = (sibling: AnyRec) => ({ ...body, manifest: body, packages: [{ manifest: body }, { manifest: sibling }] });
    expect(unmatched(run(access))).toEqual([]);
    expect(unmatched(run({ permissions: [member({ fields: {} })] }))).toHaveLength(1);
  });

  it('with `packages`, still reports a field that only a set judged in this run hides', () => {
    const run = (action: AnyRec) => {
      const body = { objects: [invoice([action])], permissions: [member()] };
      return { ...body, manifest: body, packages: [{ manifest: structuredClone(body) }, { manifest: { permissions: [] } }] };
    };
    expect(unmatched(run(checked(BILL, undefined, { requiredPermissions: ['settle_invoices'] })))).toHaveLength(1);
    expect(unmatched(run(checked(BILL, undefined, { visible: 'record.bill > 0' })))).toHaveLength(1);
    expect(unmatched(run(checked(BILL)))).toEqual([]);
  });

  it('reports a mark on an action bound to no object', () => {
    const stack = { objects: [VENDOR], actions: [checked(BILL)], permissions: [member()] };
    expect(unmatched(stack).map((f) => [f.where, f.path])).toEqual([['action "settle"', 'actions[0].handlerReads.bill']]);
    expect(unmatched(stack)[0]!.message).toContain('the action is bound to no object');
  });

  it('says nothing of an action on an object the stack does not define', () => {
    const foreign = { ...checked(BILL), objectName: 'elsewhere' };
    expect(unmatched({ objects: [VENDOR], actions: [foreign], permissions: [member()] })).toEqual([]);
  });
});

describe('security-action-withheld-by-hidden-field', () => {
  const source = 'return { ok: true };';

  it.each([
    ['a param', { params: [{ field: 'bill' }] }, '`params`'],
    ['a default value', { params: [{ name: 'note', type: 'text', defaultValue: 'bill' }] }, '`params`'],
    ['a `visible` condition', { visible: 'record.bill > 0' }, '`visible`'],
    ['a `disabled` condition', { disabled: { dialect: 'cel', source: 'record.bill == 0' } }, '`disabled`'],
    ['a key of `patch`', { operation: 'update', patch: { bill: 0 } }, '`patch`'],
    ['the condition of a notice', { notices: { high: { body: 'High.', visible: 'record.bill > 10' } } }, '`notices`'],
  ])('notes an action that names the hidden field in %s', (_label, extra, key) => {
    const stack = { objects: [invoice([script('settle', source, extra)])], permissions: [member()] };
    const found = notes(stack);
    expect(found).toHaveLength(1);
    const [f] = found;
    expect(f!.severity).toBe('info');
    expect(f!.where).toBe('permission set "member"');
    expect(f!.path).toBe('permissions[0].fields["invoice.bill"]');
    expect(f!.message).toContain('action "settle" on "invoice"');
    expect(f!.message).toContain(`names in ${key}:`);
  });

  it('control: the same positions over a readable field, and a notice that only says the name', () => {
    const quiet = [
      script('by_total', source, { params: [{ field: 'total' }], visible: 'record.total > 0' }),
      script('says_it', source, { notices: { heads_up: { body: 'The bill is not sent.' } }, description: 'Ignores bill.' }),
    ];
    expect(notes({ objects: [invoice(quiet)], permissions: [member()] })).toEqual([]);
  });

  it('does not also warn about the handler of an action the set is not shown', () => {
    const stack = {
      objects: [invoice([script('settle', 'return ctx.record.bill;', { visible: 'record.bill > 0' })])],
      permissions: [member()],
    };
    expect(notes(stack)).toHaveLength(1);
    expect(warnings(stack)).toEqual([]);
  });

  it('judges a param under `objectOverride` on the object it names', () => {
    const picks = (field: string) => script('pick', source, { params: [{ field, objectOverride: 'vendor' }] });
    const hidesRate = member({ fields: { 'invoice.bill': { readable: false }, 'vendor.rate': { readable: false } } });
    // The row on the other object is the one named, never the row on this one.
    const found = notes({ objects: [invoice([picks('rate')]), VENDOR], permissions: [hidesRate] });
    expect(found.map((f) => f.path)).toEqual(['permissions[0].fields["vendor.rate"]']);
    expect(found[0]!.message).toContain('names in `params`:');
    // `name` on the other object is readable there, so nothing withholds the action.
    expect(notes({ objects: [invoice([picks('name')]), VENDOR], permissions: [hidesRate] })).toEqual([]);
    // A field of an object this stack does not define is not ours to judge.
    const elsewhere = script('pick', source, { params: [{ field: 'anything', objectOverride: 'sys_user' }] });
    expect(notes({ objects: [invoice([elsewhere]), VENDOR], permissions: [hidesRate] })).toEqual([]);
  });

  it('is silent for a set that cannot run the action', () => {
    const gated = script('settle', source, { visible: 'record.bill > 0', requiredPermissions: ['settle_invoices'] });
    expect(notes({ objects: [invoice([gated])], permissions: [member()] })).toEqual([]);
  });
});

describe('what the rule asks the mask', () => {
  const wide = (actions: AnyRec[]): AnyRec => {
    const object = invoice(actions);
    const more = Array.from({ length: 40 }, (_, i) => [`extra_${i}`, { type: 'text', label: `Extra ${i}` }]);
    return { ...object, fields: { ...(object.fields as AnyRec), ...Object.fromEntries(more) } };
  };
  const asked = (actions: AnyRec[]): AnyRec[] => {
    const mask = vi.mocked(applyObjectSchemaMask);
    mask.mockClear();
    notes({ objects: [wide(actions)], permissions: [member()] });
    return mask.mock.calls.map(([document]) => document as AnyRec);
  };

  it('asks once about an action the mask serves, with the hidden field alone', () => {
    const probes = asked([script('settle', 'return 1;', { visible: 'record.total > 0', params: [{ field: 'total' }] })]);
    expect(probes).toHaveLength(1);
    expect(Object.keys(probes[0]!.fields as AnyRec)).toEqual(['bill']);
  });

  it('asks key by key only about an action it withholds', () => {
    const settle = script('settle', 'return 1;', { visible: 'record.bill > 0' });
    expect(asked([settle])).toHaveLength(1 + Object.keys(settle).length);
  });

  it('notes an action whose own name is the hidden field', () => {
    const found = notes({ objects: [invoice([script('bill', 'return 1;')])], permissions: [member()] });
    expect(found.map((f) => f.message)).toEqual([expect.stringContaining('names in `name`:')]);
  });
});
