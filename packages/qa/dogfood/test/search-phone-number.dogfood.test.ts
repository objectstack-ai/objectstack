// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// END-TO-END: a telephone number typed in one spelling finds the record that
// stores it in another, over HTTP, through the real field-permission guards.
// The control is the same number in a `text` field, which keeps today's answer,
// and a `phone` field hidden from the member, which finds nothing for the member.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { catalogPermissionSet } from './catalog-permission-set.js';

const PEOPLE = 'phonesearch_people';
const NOTES = 'phonesearch_notes';
const HIDDEN = 'phonesearch_hidden';

const objectOf = (name: string, phone: ReturnType<typeof Field.phone> | ReturnType<typeof Field.text>) => ObjectSchema.create({
  name,
  sharingModel: 'public_read_write',
  label: name,
  pluralLabel: name,
  fields: { name: Field.text({ label: 'Name', required: true, searchable: true }), phone },
});

const stackDef = defineStack({
  manifest: {
    id: 'com.dogfood.search-phone-number', namespace: 'phonesearch', version: '0.0.0', type: 'app',
    name: 'Phone Search Fixture', description: 'One number in a phone field, in a text field and in a hidden phone field.',
  },
  objects: [
    objectOf(PEOPLE, Field.phone({ label: 'Phone', searchable: true })),
    objectOf(NOTES, Field.text({ label: 'Phone as text', searchable: true })),
    objectOf(HIDDEN, Field.phone({ label: 'Phone', searchable: true })),
  ],
});

const objects = Object.fromEntries([PEOPLE, NOTES, HIDDEN].map((name) =>
  [name, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true }]));
const baselineSet: PermissionSet = PermissionSetSchema.parse({ name: 'phonesearch_baseline', label: 'Baseline', objects });
const memberSet: PermissionSet = PermissionSetSchema.parse({
  name: 'phonesearch_member', label: 'Member', objects,
  fields: { [`${HIDDEN}.phone`]: { readable: false, editable: false } },
});
const SYS = { context: { isSystem: true } } as const;

let stack: VerifyStack;
let adminToken: string;
let memberToken: string;

async function create(object: string, name: string, phone: string): Promise<void> {
  const res = await stack.apiAs(adminToken, 'POST', `/data/${object}`, { name, phone });
  expect(res.status, await res.text()).toBeLessThan(300);
}

/** The names a data query answers, sorted. */
async function names(token: string, object: string, search: string): Promise<string[]> {
  const res = await stack.apiAs(token, 'POST', `/data/${object}/query`, { search });
  const text = await res.text();
  expect(res.status, text).toBe(200);
  const body = JSON.parse(text) as { data?: { records?: unknown[] }; records?: unknown[] };
  return ((body.data?.records ?? body.records ?? []) as Array<{ name: string }>).map((r) => r.name).sort();
}

/** The card's table, the number typed with spaces, and the shorter pieces. */
const TABLE: Array<[typed: string, found: string[]]> = [
  ['202-555-0133', ['bare']],
  ['(202) 555 0133', ['bare']],
  ['0012025550133', ['bare']],
  ['2025550112', ['hyphens']],
  ['12025550112', ['hyphens']],
  ['00 1 202 555 0112', ['hyphens']],
  ['202-555-01', ['bare', 'hyphens']],
  ['bare 202-555-0133', ['bare']],
  ['hyphens 202-555-0133', []],
  ['202-555-0133 202-555-0112', []],
  ['00', []],
  ['12', ['bare', 'hyphens']],
  // Two digits stay text: `202-555` holds `25` only once its hyphen is left out.
  ['25', ['bare']],
];

describe('dogfood: a telephone number is found in any spelling', () => {
  beforeAll(async () => {
    stack = await bootStack(stackDef as never, {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, baselineSet, memberSet],
        fallbackPermissionSet: baselineSet.name,
      }),
    });
    adminToken = await stack.signIn();
    const email = 'phonesearch-member@verify.test';
    memberToken = await stack.signUp(email);
    const ql = await stack.kernel.getServiceAsync<{
      findOne(object: string, opts: unknown): Promise<{ id?: unknown } | null>;
      insert(object: string, data: Record<string, unknown>, opts: unknown): Promise<unknown>;
    }>('objectql');
    const user = await ql.findOne('sys_user', { where: { email }, ...SYS });
    expect(user?.id, 'member user seeded').toBeTruthy();
    expect(await catalogPermissionSet(ql, memberSet.name), 'member permission set served').toBeTruthy();
    await ql.insert('sys_user_permission_set', { user_id: user?.id, permission_set: memberSet.name }, SYS);

    for (const object of [PEOPLE, NOTES, HIDDEN]) {
      await create(object, 'bare', '+12025550133');
      await create(object, 'hyphens', '+1 202-555-0112');
    }
  }, 120_000);

  afterAll(async () => { await stack?.stop(); });

  it.each(TABLE)('%j', async (typed, found) => {
    expect(await names(adminToken, PEOPLE, typed), 'administrator').toEqual(found);
    expect(await names(memberToken, PEOPLE, typed), 'member').toEqual(found);
  });

  it('the stored spelling is untouched', async () => {
    const res = await stack.apiAs(memberToken, 'POST', `/data/${PEOPLE}/query`, { search: '2025550112' });
    expect(await res.text()).toContain('+1 202-555-0112');
  });

  it('the global search box finds it too', async () => {
    const res = await stack.apiAs(memberToken, 'GET', `/search?q=${encodeURIComponent('(202) 555 0133')}&objects=${PEOPLE}`);
    const body = JSON.parse(await res.text()) as { totalHits: number };
    expect(body.totalHits).toBe(1);
  });

  it('a text field keeps the spelling it is searched by', async () => {
    expect(await names(memberToken, NOTES, '202-555-0133')).toEqual([]);
    expect(await names(memberToken, NOTES, '202-555-0112')).toEqual(['hyphens']);
  });

  it('a phone field hidden from the member is not searched for the member', async () => {
    for (const typed of ['202-555-0133', '(202) 555 0133']) {
      expect(await names(adminToken, HIDDEN, typed), 'control: the administrator finds it').toEqual(['bare']);
      expect(await names(memberToken, HIDDEN, typed)).toEqual([]);
    }
  });
});
