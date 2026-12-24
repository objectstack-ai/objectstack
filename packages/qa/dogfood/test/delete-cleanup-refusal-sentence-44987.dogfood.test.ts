// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44987] A delete refused while it clears the references to the record, on
// the wire of a real boot, single and bulk.
//
// Deleting a record clears the lookups that point at it with an UPDATE of each
// referencing record. A validation rule there that reads through a reference
// has no verdict on that write, so the clean-up is refused and the delete with
// it. The Console prints the answer's `error` (a bulk row's `errors[0].message`),
// which used to be the diagnosis written for the app's author.
//
//  - `clr_quote` carries the rule as a `script` condition, `clr_order` as a
//    `conditional`'s `when`: the two predicates that can fault there.
//  - The deleter holds no grant on either object. The answer names the object
//    by its label all the same, as `DELETE_RESTRICTED` does, and names no
//    record, count or API name.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const ACCOUNT = 'clr_account';
const QUOTE = 'clr_quote';
const ORDER = 'clr_order';
const SYS = { context: { isSystem: true } } as const;

const Account = ObjectSchema.create({
  name: ACCOUNT,
  label: 'Account',
  pluralLabel: 'Accounts',
  sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name', required: true }), status: Field.text({ label: 'Status' }) },
});
const Quote = ObjectSchema.create({
  name: QUOTE,
  label: 'Quote',
  pluralLabel: 'Quotes',
  sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name', required: true }), account: Field.lookup(ACCOUNT, { label: 'Account' }) },
  validations: [{
    name: 'closed_account_frozen', type: 'script', severity: 'error',
    message: 'Quotes on a closed account are frozen.', condition: "record.account.status == 'closed'",
  }],
} as any);
const Order = ObjectSchema.create({
  name: ORDER,
  label: 'Sales order',
  pluralLabel: 'Sales orders',
  sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name', required: true }), account: Field.lookup(ACCOUNT, { label: 'Account' }) },
  validations: [{
    name: 'closed_account_gate', type: 'conditional', severity: 'error', message: 'unused',
    when: "record.account.status == 'closed'",
    then: { name: 'no_orders', type: 'script', severity: 'error', message: 'No orders on a closed account.', condition: 'record.name != null' },
  }],
} as any);

const fixtureStack = defineStack({
  manifest: {
    id: 'com.dogfood.delete-cleanup-refusal',
    namespace: 'clr',
    version: '0.0.0',
    type: 'app',
    name: 'Delete clean-up refusal fixture',
    description: 'Two objects whose rules read through the lookup a delete clears.',
  },
  objects: [Account, Quote, Order],
  translations: [{ 'zh-CN': { objects: { [QUOTE]: { label: '报价单' }, [ORDER]: { label: '销售订单' } } } }],
} as never);

const deleterSet = PermissionSetSchema.parse({
  name: 'clr_deleter',
  label: 'Account deleter',
  objects: { [ACCOUNT]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
});

/** The Console prints it; every value it must not carry. */
const DEVELOPER_WORDS = [ACCOUNT, QUOTE, ORDER, 'closed_account', 'deleteBehavior', 'validation rule', 'record.'];

describe('[#44987] a delete refused while it clears references, over HTTP', () => {
  let stack: VerifyStack;
  let ql: any;
  let token = '';
  const id: Record<string, string> = {};

  const call = async (method: string, path: string, body?: unknown, locale?: string) => {
    const res = await stack.api(path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(locale ? { 'Accept-Language': locale } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : {}) as any };
  };
  const sentence = (locale: string, dependentObject: string) =>
    BUILTIN_OPERATION_MESSAGES[locale].delete_cleanup_refused.replace('{{dependentObject}}', dependentObject);
  const readsAsAPerson = (text: string) => {
    for (const word of [...DEVELOPER_WORDS, ...Object.values(id)]) expect(text).not.toContain(word);
  };

  beforeAll(async () => {
    stack = await bootStack(fixtureStack as unknown as Parameters<typeof bootStack>[0], {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, deleterSet],
        fallbackPermissionSet: deleterSet.name,
      }),
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    await stack.signIn();
    token = await stack.signUp('clr-deleter@verify.test');
    for (const key of ['quoted', 'ordered', 'free']) {
      const made = await call('POST', `/data/${ACCOUNT}`, { name: key, status: 'open' });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      id[key] = String(made.body?.id ?? made.body?.record?.id);
    }
    await ql.insert(QUOTE, { name: 'Q-1', account: id.quoted }, SYS);
    await ql.insert(ORDER, { name: 'O-1', account: id.ordered }, SYS);
  }, 240_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('the premise: the deleter may read neither referencing object', async () => {
    for (const object of [QUOTE, ORDER]) expect((await call('GET', `/data/${object}`)).status).toBe(403);
  });

  it.each([
    ['a `script` condition', 'quoted', QUOTE, 'closed_account_frozen', 'Quote', '报价单'],
    ['a `conditional`\'s `when`', 'ordered', ORDER, 'closed_account_gate', 'Sales order', '销售订单'],
  ])('DELETE by id, refused by %s: one sentence to read, the diagnosis on `developerMessage`', async (_leg, key, object, rule, en, zh) => {
    for (const [locale, label] of [['zh-CN', zh], ['en', en]]) {
      const { status, body } = await call('DELETE', `/data/${ACCOUNT}/${id[key]}`, undefined, locale);
      expect({ status, code: body.code }, JSON.stringify(body)).toEqual({ status: 400, code: 'VALIDATION_FAILED' });
      expect(body.error).toBe(sentence(locale, label));
      readsAsAPerson(body.error);
      expect(body.fields).toEqual([expect.objectContaining({ code: 'rule_violation', message: body.error })]);
      expect(body.fields[0]).not.toHaveProperty('developerMessage');
      expect(body.developerMessage).toContain(`validation rule '${rule}' on ${object}`);
      expect(body.developerMessage).toContain('`record.account != null`');
      expect(body.developerMessage).toContain(`\`deleteBehavior\` on ${object}.account`);
    }
    expect(await ql.findOne(ACCOUNT, { where: { id: id[key] }, ...SYS })).toBeTruthy();
  });

  it('deleteMany with a refused row: that row reads the same sentence, the other is deleted', async () => {
    const { status, body } = await call('POST', `/data/${ACCOUNT}/deleteMany`,
      { ids: [id.free, id.quoted], options: { continueOnError: true } }, 'zh-CN');
    expect(status, JSON.stringify(body)).toBe(207);
    expect(body).toMatchObject({ succeeded: 1, failed: 1 });
    // A row carries no `developerMessage`, as no refused row does; the log does.
    expect(body.results[1].errors).toEqual([
      { code: 'VALIDATION_FAILED', message: sentence('zh-CN', '报价单'), httpStatus: 400 },
    ]);
    expect(await ql.findOne(ACCOUNT, { where: { id: id.free }, ...SYS })).toBeFalsy();
    expect(await ql.findOne(ACCOUNT, { where: { id: id.quoted }, ...SYS })).toBeTruthy();
  });
});
