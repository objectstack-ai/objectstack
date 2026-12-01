// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { ObjectSchema } from './object.zod';
import { getMetadataTypeSchema } from '../kernel/metadata-type-schemas';
import { ObjectStackDefinitionSchema } from '../stack.zod';

// ---------------------------------------------------------------------------
// [ADR-0162 D1] `closedStates` — the key and its authoring refusals.
//
// The key maps a stored, single-value `select` field of the object to a
// non-empty list of that field's own option values, each listed once. Every
// declaration that breaks one of those rules is ONE located `custom` issue at
// parse, at the save door (the `object` metadata schema) and at the stack
// door; so is the declaration a removed or retyped field, or a removed option,
// leaves behind. The pins bear weight both ways: the ADR's own two-field
// example parses clean and keeps its value.
// ---------------------------------------------------------------------------

const STATUS_OPTIONS = [
  { label: 'Draft', value: 'draft' },
  { label: 'Paid', value: 'paid' },
  { label: 'Void', value: 'void' },
];
const APPROVAL_OPTIONS = [
  { label: 'Pending', value: 'pending' },
  { label: 'Approved', value: 'approved' },
  { label: 'Rejected', value: 'rejected' },
];

const invoice = (closedStates: unknown, fields: Record<string, unknown> = {}) => ({
  name: 'invoice',
  fields: {
    name: { type: 'text', label: 'Number' },
    status: { type: 'select', label: 'Status', options: STATUS_OPTIONS },
    approval_status: { type: 'select', label: 'Approval', options: APPROVAL_OPTIONS },
    ...fields,
  },
  ...(closedStates === undefined ? {} : { closedStates }),
});

const ADR_EXAMPLE = { status: ['paid', 'void'], approval_status: ['approved'] };

/** The one issue a refused declaration carries: its code and path, and the message. */
function refusedAt(input: unknown, path: (string | number)[]): string {
  const parsed = ObjectSchema.safeParse(input);
  expect(parsed.success, 'the declaration must NOT parse clean').toBe(false);
  if (parsed.success) throw new Error('unreachable');
  expect(parsed.error.issues.map((i) => [i.code, i.path])).toEqual([['custom', path]]);
  return parsed.error.issues[0]!.message;
}

describe('[ADR-0162 D1] `closedStates` — accepted shapes', () => {
  it('accepts the ADR example: two fields, each with its own closing values, and keeps it as written', () => {
    const parsed = ObjectSchema.safeParse(invoice(ADR_EXAMPLE));
    expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues)).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.closedStates).toEqual(ADR_EXAMPLE);
  });

  it('is optional: an object without the key parses, and no parsed object grows one (control)', () => {
    const parsed = ObjectSchema.safeParse(invoice(undefined));
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect('closedStates' in parsed.data).toBe(false);
  });

  it('needs no `state_machine` rule on the field, and a `state_machine` rule does not need the key', () => {
    expect(ObjectSchema.safeParse(invoice({ status: ['paid'] })).success).toBe(true);
    const machine = {
      ...invoice(undefined),
      validations: [{
        type: 'state_machine',
        name: 'status_flow',
        message: 'Illegal status move',
        field: 'status',
        transitions: { draft: ['paid', 'void'], paid: [], void: [] },
      }],
    };
    const parsed = ObjectSchema.safeParse(machine);
    expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues)).toBe(true);
    if (!parsed.success) return;
    expect('closedStates' in parsed.data).toBe(false);
  });

  it('`create()` keeps the declaration', () => {
    const created = ObjectSchema.create(invoice(ADR_EXAMPLE) as never) as { closedStates?: unknown };
    expect(created.closedStates).toEqual(ADR_EXAMPLE);
  });
});

describe('[ADR-0162 D1] `closedStates` — refused where the object is authored', () => {
  it('refuses a key that names no field of the object', () => {
    const message = refusedAt(invoice({ state: ['paid'] }), ['closedStates', 'state']);
    expect(message).toContain('declares no field `state`');
  });

  it('refuses a field that is not a `select`', () => {
    const message = refusedAt(invoice({ name: ['x'] }), ['closedStates', 'name']);
    expect(message).toContain('is a `text` field, not a single-value `select`');
  });

  it('refuses a `multiple: true` select', () => {
    const tags = { type: 'select', label: 'Tags', multiple: true, options: STATUS_OPTIONS };
    const message = refusedAt(invoice({ tags: ['paid'] }, { tags }), ['closedStates', 'tags']);
    expect(message).toContain('a `multiple: true` `select`');
  });

  it('refuses a `radio`, an option type that is not a `select` (the key names a select)', () => {
    const stage = { type: 'radio', label: 'Stage', options: STATUS_OPTIONS };
    refusedAt(invoice({ stage: ['paid'] }, { stage }), ['closedStates', 'stage']);
  });

  it('refuses a `picklist`-backed select: its options are not declared on this object', () => {
    const kind = { type: 'select', label: 'Kind', picklist: 'invoice_kind' };
    const message = refusedAt(invoice({ kind: ['credit'] }, { kind }), ['closedStates', 'kind']);
    expect(message).toContain("picklist: 'invoice_kind'");
  });

  it('refuses an empty list', () => {
    const message = refusedAt(invoice({ status: [] }), ['closedStates', 'status']);
    expect(message).toContain('empty list');
  });

  it('refuses a value that is not one of the field\'s options, located at the value', () => {
    const message = refusedAt(invoice({ status: ['paid', 'closed'] }), ['closedStates', 'status', 1]);
    expect(message).toContain("'closed', which is not an option of `status`");
  });

  it('refuses a value the list repeats, located at the repeat', () => {
    const message = refusedAt(invoice({ status: ['paid', 'void', 'paid'] }), ['closedStates', 'status', 2]);
    expect(message).toContain("lists the value 'paid' twice");
  });

  it('refuses a key that is not a field name, and a list of non-strings, by the key\'s own shape', () => {
    expect(ObjectSchema.safeParse(invoice({ Status: ['paid'] })).success).toBe(false);
    expect(ObjectSchema.safeParse(invoice({ status: [1] })).success).toBe(false);
    expect(ObjectSchema.safeParse(invoice({ status: 'paid' })).success).toBe(false);
  });

  it('judges each field on its own: one issue per offending entry, the sound entry untouched', () => {
    const parsed = ObjectSchema.safeParse(invoice({ status: ['paid'], approval_status: ['done'], state: ['x'] }));
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues.map((i) => i.path)).toEqual([
      ['closedStates', 'approval_status', 0],
      ['closedStates', 'state'],
    ]);
  });
});

describe('[ADR-0162 D1] `closedStates` — a field or option a declaration still names is not removed or retyped', () => {
  // The object's next version is judged whole, so each edit below leaves a
  // declaration that names what the edit took away, and the edit is refused.
  it('refuses removing the field', () => {
    const before = invoice(ADR_EXAMPLE);
    expect(ObjectSchema.safeParse(before).success).toBe(true);
    const { approval_status: _removed, ...rest } = before.fields;
    const message = refusedAt({ ...before, fields: rest }, ['closedStates', 'approval_status']);
    expect(message).toContain('cannot be removed or renamed while the declaration names it');
  });

  it('refuses retyping the field', () => {
    const message = refusedAt(
      invoice(ADR_EXAMPLE, { approval_status: { type: 'text', label: 'Approval' } }),
      ['closedStates', 'approval_status'],
    );
    expect(message).toContain('cannot be retyped while the declaration names it');
  });

  it('refuses making the field multi-value', () => {
    refusedAt(
      invoice(ADR_EXAMPLE, { status: { type: 'select', label: 'Status', multiple: true, options: STATUS_OPTIONS } }),
      ['closedStates', 'status'],
    );
  });

  it('refuses removing an option the declaration lists', () => {
    const message = refusedAt(
      invoice(ADR_EXAMPLE, { status: { type: 'select', label: 'Status', options: STATUS_OPTIONS.slice(0, 2) } }),
      ['closedStates', 'status', 1],
    );
    expect(message).toContain('cannot be removed while the declaration lists it');
  });

  it('CONTROL: removing an option the declaration does not list lands', () => {
    const parsed = ObjectSchema.safeParse(
      invoice(ADR_EXAMPLE, { status: { type: 'select', label: 'Status', options: STATUS_OPTIONS.slice(1) } }),
    );
    expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues)).toBe(true);
  });
});

describe('[ADR-0162 D1] `closedStates` — every door refuses at the same path', () => {
  it('the save and publish door (the `object` metadata schema)', () => {
    const schema = getMetadataTypeSchema('object');
    expect(schema).toBeDefined();
    const bad = schema!.safeParse(invoice({ status: ['closed'] }));
    expect(bad.success).toBe(false);
    if (bad.success) return;
    expect(bad.error.issues.map((i) => [i.code, i.path])).toEqual([['custom', ['closedStates', 'status', 0]]]);
    expect(schema!.safeParse(invoice(ADR_EXAMPLE)).success).toBe(true);
  });

  it('the stack door, inside `objects`', () => {
    const manifest = {
      id: 'com.example.closedstates',
      name: 'closed-states-test',
      version: '1.0.0',
      type: 'app' as const,
      namespace: 'crm',
    };
    const bad = ObjectStackDefinitionSchema.safeParse({ manifest, objects: [invoice({ state: ['paid'] })] });
    expect(bad.success).toBe(false);
    if (bad.success) return;
    expect(bad.error.issues.map((i) => [i.code, i.path])).toEqual([['custom', ['objects', 0, 'closedStates', 'state']]]);
    expect(ObjectStackDefinitionSchema.safeParse({ manifest, objects: [invoice(ADR_EXAMPLE)] }).success).toBe(true);
  });
});

describe('[ADR-0162 D1] `closedStates` — a line object', () => {
  it('a `master_detail` line needs no declaration, and may declare its own', () => {
    const line = (closedStates?: unknown) => ({
      name: 'invoice_line',
      fields: {
        invoice: { type: 'master_detail', label: 'Invoice', reference: 'invoice' },
        line_status: { type: 'select', label: 'Line status', options: [{ label: 'Open', value: 'open' }, { label: 'Shipped', value: 'shipped' }] },
      },
      ...(closedStates === undefined ? {} : { closedStates }),
    });
    expect(ObjectSchema.safeParse(line()).success).toBe(true);
    expect(ObjectSchema.safeParse(line({ line_status: ['shipped'] })).success).toBe(true);
  });
});
