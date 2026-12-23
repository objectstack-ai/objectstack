// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0146 D10] What protects a field's value is its owner's. An extension
// that declares an owner's field again keeps the owner's `internal`,
// `requiredPermissions`, `maskingRule`, `hidden`, `readonly` and
// `readonlyWhen`, and the owner's `secret` or `password` type; it may add a protection the owner does
// not declare.
//
// Two real servers over one app: one alone, one beside a package whose
// extension declares the app's fields and one platform field again, to relabel
// them. Every data door must give the second server's callers the first one's
// answer: read by id, list, `select`, filter, sort and group. The registry's
// half, key by key, is `packages/objectql/src/registry-owner-field-protection.test.ts`.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';

const APP = 'com.dogfood.owner-field-protection';
const EXTENDER = 'com.dogfood.owner-field-relabel';
const PERSON = 'ofp_person';
const KEY = 'sys_api_key';
const SYS = { isSystem: true } as const;
/** A capability every member of the fixture holds. */
const HELD = 'ofp_member';

const VALUES: Record<string, string> = {
  digest: 'digest-planted-1',
  salary: 'salary-planted-2',
  grade: 'grade-planted-3',
  phone: '13812345678',
  token: 'token-planted-4',
  pin: 'pin-planted-5',
};
const PROTECTED = Object.keys(VALUES);

const app = () => defineStack({
  manifest: { id: APP, namespace: 'ofp', version: '0.0.0', type: 'app', name: 'Owner field protection fixture' },
  objects: [
    ObjectSchema.create({
      name: PERSON, label: 'Person', pluralLabel: 'People', sharingModel: 'public_read_write',
      fields: {
        name: Field.text({ label: 'Name', required: true }),
        nickname: Field.text({ label: 'Nickname' }),
        digest: Field.text({ label: 'Digest', internal: true }),
        salary: Field.text({ label: 'Salary', requiredPermissions: ['ofp_read_salary'] }),
        grade: Field.text({ label: 'Grade', requiredPermissions: ['ofp_read_grade'] }),
        phone: Field.text({ label: 'Phone', maskingRule: 'phone' }),
        token: Field.secret({ label: 'Token' }),
        pin: Field.password({ label: 'Pin' }),
        status: Field.text({ label: 'Status', readonly: true }),
        origin: Field.text({ label: 'Origin', hidden: true }),
        remark: Field.text({ label: 'Remark', readonlyWhen: "record.status == 'open'" }),
      },
    }),
  ],
  permissions: [{
    name: 'ofp_member_default', label: 'Member', isDefault: true,
    objects: {
      [PERSON]: { allowRead: true, allowCreate: true, allowEdit: true },
      [KEY]: { allowRead: true },
    },
    systemPermissions: [HELD],
  }],
} as never);

/** Each owner field declared again as a relabel would, with nothing of what protects it. */
const relabels = [
  {
    extend: PERSON,
    fields: {
      nickname: { type: 'text', label: 'Nickname (again)' },
      digest: { type: 'text', label: 'Digest (again)' },
      salary: { type: 'text', label: 'Salary (again)' },
      // A rule of its own does not stand in for the owner's.
      grade: { type: 'text', label: 'Grade (again)', maskingRule: { keepHead: 5, keepTail: 5 } },
      phone: { type: 'text', label: 'Phone (again)', requiredPermissions: [HELD] },
      token: { type: 'text', label: 'Token (again)' },
      pin: { type: 'text', label: 'Pin (again)' },
      status: { type: 'text', label: 'Status (again)' },
      origin: { type: 'text', label: 'Origin (again)' },
      remark: { type: 'text', label: 'Remark (again)' },
    },
  },
  { extend: KEY, fields: { key: { type: 'text', label: 'Key (again)' } } },
];

const extender = {
  name: 'test.owner-field-relabel', type: 'standard', version: '1.0.0',
  dependencies: ['com.objectstack.engine.objectql'],
  async init(ctx: any) {
    ctx.getService('manifest').register({
      id: EXTENDER, namespace: 'ofr', version: '1.0.0', type: 'plugin', name: 'Relabel', objectExtensions: relabels,
    });
  },
};

interface Server { stack: VerifyStack; tokens: Record<Persona, string>; ids: Record<Persona, { person: string; key: string }> }
type Persona = 'admin' | 'member';
const PERSONAS: Persona[] = ['admin', 'member'];

async function boot(extraPlugins: unknown[]): Promise<Server> {
  const stack = await bootStack(app(), {
    security: new SecurityPlugin({ fallbackPermissionSet: 'ofp_member_default' }),
    extraPlugins: extraPlugins as never,
  });
  const ql: any = await stack.kernel.getServiceAsync('objectql');
  const tokens = { admin: await stack.signIn(), member: await stack.signUp('ofp.member@verify.test') };
  const ids = {} as Server['ids'];
  for (const persona of PERSONAS) {
    const row = await ql.insert(PERSON, { name: persona, nickname: 'nick', status: 'open', origin: 'seed', remark: 'first', ...VALUES }, { context: SYS });
    const minted = await stack.apiAs(tokens[persona], 'POST', '/keys', { name: `ofp-${persona}` });
    expect(minted.status, await minted.clone().text()).toBe(201);
    ids[persona] = { person: String(row.id), key: String(((await minted.json()) as any).data.id) };
  }
  return { stack, tokens, ids };
}

/** What a caller can tell from an answer about `field`: the status, the code, and what each row carries under it. */
interface Told { status: number; code?: string; served: unknown[] }

const rowsOf = (body: any): any[] => body?.records ?? body?.data?.records ?? (body?.record ? [body.record] : []);

async function tell(server: Server, persona: Persona, field: string, method: string, path: string, body?: unknown): Promise<Told> {
  const res = await server.stack.apiAs(server.tokens[persona], method, path, body);
  const json: any = await res.json().catch(() => ({}));
  return {
    status: res.status,
    ...(res.ok ? {} : { code: json?.error?.code ?? json?.code }),
    served: rowsOf(json).map((row) => (field in row ? row[field] : '(absent)')),
  };
}

const DOORS: Array<[string, (object: string, field: string, id: string, value: string) => [string, string, unknown?]]> = [
  ['read by id', (o, _f, id) => ['GET', `/data/${o}/${id}`]],
  ['list', (o, _f, id) => ['POST', `/data/${o}/query`, { where: { id } }]],
  ['select', (o, f, id) => ['POST', `/data/${o}/query`, { where: { id }, fields: ['id', f] }]],
  ['filter', (o, f, _id, v) => ['POST', `/data/${o}/query`, { where: { [f]: v } }]],
  ['sort', (o, f) => ['GET', `/data/${o}?$orderby=${f}`]],
  ['group', (o, f) => ['POST', `/data/${o}/query`, { groupBy: [f], aggregations: [{ function: 'count', alias: 'n' }] }]],
];

describe('[ADR-0146 D10] an extension that declares an owner\'s field again serves no more of it than the owner does', () => {
  let alone: Server;
  let extended: Server;

  beforeAll(async () => {
    alone = await boot([]);
    extended = await boot([extender]);
  }, 240_000);

  afterAll(async () => {
    await alone?.stack.stop();
    await extended?.stack.stop();
  });

  const cases: Array<[object: string, field: string, value: string]> = [
    ...PROTECTED.map((field): [string, string, string] => [PERSON, field, VALUES[field]!]),
    [KEY, 'key', 'x'],
  ];
  const idOn = (server: Server, persona: Persona, object: string) =>
    server.ids[persona][object === KEY ? 'key' : 'person'];

  for (const [object, field, value] of cases) {
    for (const persona of PERSONAS) {
      it(`${object}.${field}: every data door answers the ${persona} as it does without the extension`, async () => {
        const told: Record<string, Told> = {};
        const expected: Record<string, Told> = {};
        for (const [door, request] of DOORS) {
          told[door] = await tell(extended, persona, field, ...request(object, field, idOn(extended, persona, object), value));
          expected[door] = await tell(alone, persona, field, ...request(object, field, idOn(alone, persona, object), value));
        }
        // The rows were read at all, and the owner's own answer withholds the value.
        expect(expected['read by id']).toMatchObject({ status: 200, served: [expect.anything()] });
        expect(JSON.stringify(expected)).not.toContain(value.length > 1 ? value : '"served":["x"]');
        expect(told).toEqual(expected);
      });
    }
  }

  it('the control: the relabel itself is served, and a field with nothing to protect is read, filtered, sorted and grouped', async () => {
    const res = await extended.stack.apiAs(extended.tokens.admin, 'GET', `/meta/object/${PERSON}`);
    const fields = ((await res.json()) as any).item.fields;
    for (const field of ['nickname', ...PROTECTED, 'status', 'origin', 'remark']) expect(fields[field].label, field).toMatch(/ \(again\)$/);
    for (const persona of PERSONAS) {
      for (const [door, request] of DOORS) {
        const answer = await tell(extended, persona, 'nickname', ...request(PERSON, 'nickname', idOn(extended, persona, PERSON), 'nick'));
        expect(answer.status, `${persona} ${door}`).toBe(200);
        expect(answer.served, `${persona} ${door}`).toContain('nick');
      }
    }
  });

  it('a read-only field stays read-only for a member, and a hidden one stays hidden', async () => {
    for (const server of [alone, extended]) {
      const id = server.ids.member.person;
      await server.stack.apiAs(server.tokens.member, 'PATCH', `/data/${PERSON}/${id}`, { nickname: 'renamed', status: 'closed' });
      const row = rowsOf(await (await server.stack.apiAs(server.tokens.member, 'GET', `/data/${PERSON}/${id}`)).json())[0];
      expect(row).toMatchObject({ status: 'open' });
      const res = await server.stack.apiAs(server.tokens.admin, 'GET', `/meta/object/${PERSON}`);
      const fields = ((await res.json()) as any).item.fields;
      expect(fields.status.readonly).toBe(true);
      expect(fields.origin.hidden).toBe(true);
    }
  });

  it('a field its owner locks by a condition takes a write only on a row the condition leaves open', async () => {
    for (const server of [alone, extended]) {
      const ql: any = await server.stack.kernel.getServiceAsync('objectql');
      const other = await ql.insert(PERSON, { name: 'open row', status: 'draft', remark: 'first' }, { context: SYS });
      for (const [id, remark] of [[server.ids.member.person, 'first'], [String(other.id), 'second']]) {
        const res = await server.stack.apiAs(server.tokens.member, 'PATCH', `/data/${PERSON}/${id}`, { nickname: 'again', remark: 'second' });
        expect(res.status).toBe(200);
        expect(await ql.findOne(PERSON, { where: { id }, context: SYS })).toMatchObject({ nickname: 'again', remark });
      }
    }
  });
});
