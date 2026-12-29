/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43804: what a record page's Duplicate opens the create form
 * with. The last block pins it against the server's own copy (`cloneData`),
 * read from the checkout's source: a type or column that copy starts leaving
 * out must leave the form too, or this turns red.
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { FIELD_TYPES } from '@objectstack/spec/browser-safe';
import { applyOwningCompanyOffer, setSeveralCompanies } from '@object-ui/core';
import { buildRecordDuplicate, type DuplicableObject } from '../recordDuplicate';
import { recordFormFieldNames } from '../recordFormFields';
// The source's own dynamic imports, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

const TRANSITIONS = { pending: ['assigned'], assigned: ['done'] };

const ORDER: DuplicableObject = {
  name: 'repair_order',
  fields: {
    order_no: { type: 'autonumber', label: 'No.' },
    name: { type: 'text', label: 'Subject' },
    asset_code: { type: 'text', unique: true },
    shop_code: { type: 'text', unique: 'organization' },
    serial: { type: 'text', unique: 'global' },
    repeatable: { type: 'text', unique: false },
    status: {
      type: 'select',
      options: [
        { value: 'pending', label: 'Pending', default: true },
        { value: 'assigned', label: 'Assigned' },
        { value: 'done', label: 'Done' },
      ],
    },
    assignee: { type: 'user' },
    due_date: { type: 'date' },
    customer: { type: 'lookup', reference: 'customer' },
    watchers: { type: 'lookup', reference: 'sys_user', multiple: true },
    urgent: { type: 'boolean' },
    hours: { type: 'number' },
    tags: { type: 'multiselect', options: [] },
    address: { type: 'address' },
    photo: { type: 'image' },
    files: { type: 'file', multiple: true },
    api_key: { type: 'secret' },
    pin: { type: 'password' },
    phone: { type: 'phone', maskingRule: 'phone' },
    total: { type: 'summary' },
    score: { type: 'formula' },
    approved_by: { type: 'text', readonly: true },
    internal_note: { type: 'text', hidden: true },
    closing_note: { type: 'text', showOnCreate: false },
    locked_later: { type: 'text', readonlyWhen: { language: 'cel', expression: 'record.status == "done"' } },
    owner_id: { type: 'lookup', reference: 'sys_user', system: true },
    created_at: { type: 'datetime', system: true, readonly: true },
  },
  validations: [
    { type: 'state_machine', field: 'status', transitions: TRANSITIONS, initialStates: ['pending'] },
  ],
};

const SOURCE = {
  id: 'r22',
  order_no: 'WO-0022',
  name: 'Light is stuck',
  asset_code: 'A-1',
  shop_code: 'S-1',
  serial: 'X-1',
  repeatable: 'again',
  status: 'assigned',
  assignee: 'u7',
  due_date: '2026-12-30',
  customer: 'c1',
  watchers: ['u1', 'u2'],
  urgent: false,
  hours: 0,
  tags: ['a'],
  address: { city: 'Suzhou' },
  photo: { id: 'file_photo_1', name: 'p.png', url: '/x', size: 1, mimeType: 'image/png' },
  files: [{ id: 'file_doc_1', name: 'a.pdf' }, 'file_doc_2', { id: 'file_doc_3', metadataRefused: true }],
  api_key: '••••••••',
  pin: '••••••••',
  phone: '138****5678',
  total: 12,
  score: 3,
  approved_by: 'boss',
  internal_note: 'secret plan',
  closing_note: 'done well',
  locked_later: 'kept',
  owner_id: 'u9',
  created_at: '2026-01-01T00:00:00Z',
};

const build = (over: Partial<Parameters<typeof buildRecordDuplicate>[0]> = {}) =>
  buildRecordDuplicate({ object: ORDER, source: SOURCE, perms: null, ...over });

describe('buildRecordDuplicate', () => {
  it('carries what the create form would save, in the stored form', () => {
    expect(build().values).toEqual({
      name: 'Light is stuck',
      repeatable: 'again',
      assignee: 'u7',
      due_date: '2026-12-30',
      customer: 'c1',
      watchers: ['u1', 'u2'],
      urgent: false,
      hours: 0,
      tags: ['a'],
      address: { city: 'Suzhou' },
      photo: 'file_photo_1',
      files: ['file_doc_1', 'file_doc_2'],
      locked_later: 'kept',
    });
  });

  it('names the source and the state that started over', () => {
    expect(build().notice).toEqual({
      source: 'Light is stuck',
      restarted: [{ field: 'status', value: 'pending' }],
    });
    expect(build({ source: { ...SOURCE, status: 'pending' } }).notice.restarted).toEqual([]);
    expect(build({ source: { id: 'r22' } }).notice.source).toContain('r22');
  });

  it('leaves a state field to its default, and fills the one state the machine opens in when there is none', () => {
    const status = { type: 'select', options: [{ value: 'pending' }, { value: 'assigned' }] };
    const object = { ...ORDER, fields: { status } };
    const only = build({ object });
    expect(only.values).toEqual({ status: 'pending' });
    expect(only.notice.restarted).toEqual([{ field: 'status', value: 'pending' }]);
    // Two ways to open: the person picks, so nothing is claimed about it.
    const two = build({
      object: { ...object, validations: [{ type: 'state_machine', field: 'status', transitions: {}, initialStates: ['pending', 'assigned'] }] },
    });
    expect(two).toMatchObject({ values: {}, notice: { restarted: [] } });
  });

  it('does not carry the state of a machine that only warns', () => {
    const [rule] = ORDER.validations as object[];
    expect(build({ object: { ...ORDER, validations: [{ ...rule, severity: 'warning' }] } }).values).not.toHaveProperty('status');
  });

  it('leaves a field with a unique index of its own empty, and keeps the parts of a joint one', () => {
    const indexes = [
      { fields: ['name'], unique: 'organization' },
      { fields: ['repeatable', 'due_date'], unique: 'global' },
      { fields: ['hours'] },
    ];
    const { values } = build({ object: { ...ORDER, indexes } });
    expect(values).not.toHaveProperty('name');
    expect(values).toMatchObject({ repeatable: 'again', due_date: '2026-12-30', hours: 0 });
  });

  it('carries a masked-type value that was served whole, and reduces an expanded reference to its id', () => {
    const { values } = build({
      source: { ...SOURCE, phone: '13800005678', customer: { id: 'c1', name: 'ACME' }, watchers: [{ id: 'u1' }, 'u2'] },
    });
    expect(values).toMatchObject({ phone: '13800005678', customer: 'c1', watchers: ['u1', 'u2'] });
  });

  it('carries neither a field this caller may not read nor one they may not write on create', () => {
    const refused: Record<string, string> = { hours: 'read', due_date: 'create' };
    const perms = {
      isLoaded: true,
      checkField: (_object: string, field: string, action: string) => refused[field] !== action,
    } as unknown as Parameters<typeof buildRecordDuplicate>[0]['perms'];
    const { values } = build({ perms });
    expect(values).not.toHaveProperty('hours');
    expect(values).not.toHaveProperty('due_date');
    expect(values).toHaveProperty('name');
  });

  // objectstack#46271: the form does not list the option, and a copy without it shares with more people.
  it('carries the option of a sharing rule that keeps it within the record\'s company, and only when it is on', () => {
    const fields = {
      label: { type: 'text' },
      recipient_type: { type: 'select', options: [{ value: 'position' }] },
      within_record_company: { type: 'boolean', hidden: true, defaultValue: false },
      other_switch: { type: 'boolean', hidden: true },
    };
    const source = { id: 's1', label: 'Deals', recipient_type: 'position', within_record_company: true, other_switch: true };
    const rule = { object: { name: 'sys_sharing_rule', fields }, source };
    expect(build(rule).values).toEqual({ label: 'Deals', recipient_type: 'position', within_record_company: true });
    expect(build({ ...rule, source: { ...source, within_record_company: false } }).values)
      .toEqual({ label: 'Deals', recipient_type: 'position' });
    // Any other object keeps the rule: what the form does not list is not copied.
    expect(build({ ...rule, object: { name: 'repair_order', fields } }).values).not.toHaveProperty('within_record_company');
  });

  it('carries how far a sharing rule reaches into the business unit a record names', () => {
    const fields = {
      label: { type: 'text' },
      recipient_type: { type: 'select', options: [{ value: 'field' }] },
      recipient_id: { type: 'text' },
      recipient_expand_as: { type: 'text', hidden: true },
    };
    const source = { id: 's1', label: 'Deals', recipient_type: 'field', recipient_id: 'owning_unit', recipient_expand_as: 'business_unit' };
    const object = { name: 'sys_sharing_rule', fields };
    expect(build({ object, source }).values).toEqual({
      label: 'Deals', recipient_type: 'field', recipient_id: 'owning_unit', recipient_expand_as: 'business_unit',
    });
    expect(build({ object, source: { ...source, recipient_expand_as: null } }).values).not.toHaveProperty('recipient_expand_as');
  });

  it('and carries it whether or not the session has a second company, which decides if the form lists it', () => {
    const object = {
      name: 'sys_sharing_rule',
      fields: { label: { type: 'text' }, within_record_company: { type: 'boolean', hidden: true, defaultValue: false } },
    };
    const source = { id: 's1', label: 'Deals', within_record_company: true };
    try {
      for (const several of [false, true]) {
        setSeveralCompanies(several);
        applyOwningCompanyOffer(object);
        expect(recordFormFieldNames(object.fields, 'create').includes('within_record_company')).toBe(several);
        expect(build({ object, source }).values).toEqual({ label: 'Deals', within_record_company: true });
      }
    } finally {
      setSeveralCompanies(undefined);
    }
  });

  // The same loss on a webhook: a copy without its company sends the changes of every record.
  it('carries the company a webhook is limited to, whether or not the form lists it', () => {
    // `packages/plugins/plugin-webhooks/src/sys-webhook.object.ts` serves it hidden; the Console shows it from the second company on.
    const shown = (hidden: boolean): DuplicableObject => ({
      name: 'sys_webhook',
      fields: { label: { type: 'text' }, record_company_id: { type: 'lookup', reference: 'sys_business_unit', hidden } },
    });
    const source = { id: 'w1', label: 'Orders', record_company_id: 'bu_east' };
    for (const hidden of [true, false]) {
      expect(build({ object: shown(hidden), source }).values).toMatchObject({ label: 'Orders', record_company_id: 'bu_east' });
      // A read that expands the lookup, and a webhook for every company.
      expect(build({ object: shown(hidden), source: { ...source, record_company_id: { id: 'bu_east', name: 'East' } } }).values)
        .toHaveProperty('record_company_id', 'bu_east');
      expect(build({ object: shown(hidden), source: { ...source, record_company_id: null } }).values).not.toHaveProperty('record_company_id');
    }
  });

  it('reads fields served as an array', () => {
    const fields = Object.entries(ORDER.fields as Record<string, object>).map(([name, def]) => ({ name, ...def }));
    expect(build({ object: { ...ORDER, fields } })).toEqual(build());
  });
});

describe('parity with the server copy (cloneData)', () => {
  const HERE = dirname(fileURLToPath(import.meta.url));
  const read = (file: string) =>
    readFileSync(resolve(HERE, '../../../../../../packages/metadata-protocol/src', file), 'utf8');
  const body = /static async cloneData\([\s\S]*?defineOwnColumn\(data, k, v\)/.exec(read('protocol-data-crud.ts'))?.[0] ?? '';
  const strippedTypes = [...body.matchAll(/\.type === '(\w+)'/g)].map((m) => m[1]);
  const strippedColumns = [
    ...(/CLONE_STRIP_FIELDS[^=]*= \[([^\]]*)\]/.exec(read('protocol-write-constants.ts'))?.[1] ?? '').matchAll(/'(\w+)'/g),
  ].map((m) => m[1]);

  /** A plain value every type can hold for the question 「is it carried」, or the one given. */
  const carries = (name: string, def: object, value: unknown = 'value_1') =>
    name in buildRecordDuplicate({
      object: { name: 'o', fields: { [name]: def } },
      source: { id: 's1', [name]: value },
      perms: null,
    }).values;

  it('reads the server rule from its source', () => {
    expect(strippedTypes).toEqual(expect.arrayContaining(['autonumber', 'formula', 'summary']));
    expect(strippedColumns).toEqual(expect.arrayContaining(['id', 'created_at', 'updated_by']));
    expect(body).toContain('.system === true');
    // Every column the source left empty is left out: `null`, or a blank the
    // write door stores as `null` (its blank-as-null rule, read per column).
    expect(body).toContain('const blanks = blankAsNullColumns(schema)');
    expect(body).toContain('if ((blankStorageForm(data[name], blanks.get(name)) ?? null) === null) delete data[name];');
  });

  it('leaves out the empties the server copy leaves out, and carries 0 and false', () => {
    // Each of these is `null` after the server's blank-as-null rule.
    expect(carries('f', { type: 'text' }, null)).toBe(false);
    expect(carries('f', { type: 'number' }, '')).toBe(false);
    expect(carries('f', { type: 'date' }, '')).toBe(false);
    expect(carries('f', { type: 'select', options: [{ value: 'a' }] }, '')).toBe(false);
    expect(carries('f', { type: 'lookup', reference: 'customer' }, '')).toBe(false);
    expect(carries('f', { type: 'multiselect', options: [{ value: 'a' }] }, [])).toBe(false);
    expect(carries('f', { type: 'lookup', reference: 'sys_user', multiple: true }, [])).toBe(false);
    // Values on both sides.
    expect(carries('f', { type: 'number' }, 0)).toBe(true);
    expect(carries('f', { type: 'boolean' }, false)).toBe(true);
  });

  it('differs from the server copy on a text \'\' it carries, and on a blank number it leaves out', () => {
    // The form leaves a text `''` out by its documented rule, so the form's
    // default fills it, while the server copy keeps a plain optional text
    // column's `''` as written (its write door stores it so).
    expect(carries('f', { type: 'text' }, '')).toBe(false);
    // And the server reads a whitespace-only value of a non-text column as a
    // blank and leaves it out; the form carries it, and the write door then
    // stores it as `null`, the same row.
    expect(carries('f', { type: 'number' }, '  ')).toBe(true);
  });

  it('leaves out every column and type the server copy leaves out', () => {
    expect(strippedColumns.filter((name) => carries(name, { type: 'text' }))).toEqual([]);
    expect(strippedTypes.filter((type) => carries('f', { type }))).toEqual([]);
    expect(carries('f', { type: 'text', system: true })).toBe(false);
    expect(carries('f', { type: 'text', readonly: true })).toBe(false);
  });

  it('and, of the other field types, only the ones a read answers with a placeholder', () => {
    const left = [...FIELD_TYPES].filter((type) => !strippedTypes.includes(type) && !carries('f', { type }));
    expect(left.sort()).toEqual(['password', 'secret']);
  });
});
