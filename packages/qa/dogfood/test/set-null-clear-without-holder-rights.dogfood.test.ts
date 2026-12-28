// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44797, ruling record 8033782226] Deleting a record empties the `set_null`
// links that point at it without asking the person for any right on the records
// that hold them: a salesperson deletes a sales order line that a purchase
// order line they cannot see names. Over the real HTTP stack, with security,
// sharing and audit on, on SQLite and on PostgreSQL.
//
//   WHERE it runs: PostgreSQL where `OS_TEST_POSTGRES_URL` names a server,
//   in a database of its own, and a named skip otherwise.

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ownPostgresDatabase } from './live-database.testkit.js';

type Row = Record<string, any>;

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const CELLS = [
  { name: 'sqlite', runs: true, live: false },
  { name: 'postgresql (OS_TEST_POSTGRES_URL)', runs: !!PG_URL, live: true },
];

/** What Sales deletes: a line of its own order. */
const LINE = 'snc_sales_line';
const name = Field.text({ label: 'Name', required: true });
const STATUS = Field.select({ label: 'Status', options: [{ label: 'Draft', value: 'draft' }, { label: 'Confirmed', value: 'confirmed' }] });
const closed = { closedStates: { status: ['confirmed'] } };
// No `deleteBehavior`: `set_null` is a lookup's default, and it is ruled the same.
const link = (more: Row = {}) => Field.lookup(LINE, { label: 'For line', ...more });

/** The holders by their sharing model; `snc_order_line` follows its document. */
const HOLDERS = ['snc_private', 'snc_read_only', 'snc_open', 'snc_order_line'] as const;
const objects = [
  ObjectSchema.create({ name: LINE, label: 'Sales line', sharingModel: 'public_read_write', fields: { name } }),
  ObjectSchema.create({ name: 'snc_private', label: 'Private note', sharingModel: 'private', ...closed, fields: { name, status: STATUS, link: link() } }),
  ObjectSchema.create({ name: 'snc_read_only', label: 'Read-only note', sharingModel: 'public_read', ...closed, fields: { name, status: STATUS, link: link({ deleteBehavior: 'set_null' }) } }),
  ObjectSchema.create({ name: 'snc_open', label: 'Open note', sharingModel: 'public_read_write', ...closed, fields: { name, status: STATUS, link: link() } }),
  ObjectSchema.create({ name: 'snc_order', label: 'Purchase order', sharingModel: 'private', ...closed, fields: { name, status: STATUS } }),
  ObjectSchema.create({
    name: 'snc_order_line', label: 'Purchase order line', sharingModel: 'controlled_by_parent',
    fields: { name, order: Field.masterDetail('snc_order', { label: 'Order', required: true }), link: link() },
  }),
  ObjectSchema.create({ name: 'snc_many', label: 'Bundle', sharingModel: 'private', fields: { name, links: link({ multiple: true }) } }),
  // What still says no.
  ObjectSchema.create({ name: 'snc_restrict', label: 'Restricting note', sharingModel: 'private', fields: { name, link: link({ deleteBehavior: 'restrict' }) } }),
  ObjectSchema.create({ name: 'snc_required', label: 'Requiring note', sharingModel: 'private', fields: { name, link: link({ required: true }) } }),
  ObjectSchema.create({
    name: 'snc_ruled', label: 'Ruled note', sharingModel: 'private', fields: { name, link: link() },
    validations: [{ name: 'link_stays', type: 'script', severity: 'error', message: 'A ruled note keeps its line.', condition: 'record.link == null' }],
  }),
  ObjectSchema.create({ name: 'snc_checked', label: 'Checked note', sharingModel: 'private', fields: { name, link: link() } }),
  ObjectSchema.create({ name: 'snc_cascade', label: 'Following note', sharingModel: 'private', fields: { name, link: link({ deleteBehavior: 'cascade' }) } }),
  // An app hook that writes a third record while the link empties.
  ObjectSchema.create({ name: 'snc_hooked', label: 'Hooked note', sharingModel: 'public_read_write', fields: { name, link: link() } }),
  ObjectSchema.create({ name: 'snc_vault', label: 'Vault', sharingModel: 'public_read_write', fields: { name } }),
];
const hooks = [{
  name: 'snc_touch_vault', object: 'snc_hooked', events: ['afterUpdate'],
  handler: async (ctx: any) => { await ctx.api.object('snc_vault').update({ id: 'vault_1', name: 'written by the hook' }); },
}];

const full = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const all = { ...full, viewAllRecords: true, modifyAllRecords: true };
const sales = { [LINE]: { ...full, allowRestoreOwnDeleted: true } };
const documents = [...HOLDERS, 'snc_order', 'snc_many'];
const over = (grant: Row) => Object.fromEntries(documents.map((o) => [o, grant]));
const set = (setName: string, grants: Row, extra: Row = {}) =>
  PermissionSetSchema.parse({ name: setName, label: setName, objects: { ...sales, ...grants }, ...extra });
/** The four people of the card: each may delete the sales line, and none may empty the link by hand. */
const PEOPLE = {
  nothing: set('snc_nothing', {
    snc_hooked: { allowRead: true, allowEdit: true },
  }, {
    rowLevelSecurity: [{ name: 'snc_link_is_set', object: 'snc_checked', operation: 'update', check: 'link != null' }],
  }),
  reads: set('snc_reads', over({ allowRead: true, viewAllRecords: true })),
  others: set('snc_others', over(full)),
  locked: set('snc_locked', over(all), {
    fields: Object.fromEntries(HOLDERS.map((o) => [`${o}.link`, { readable: true, editable: false }])),
  }),
};
type Person = keyof typeof PEOPLE;

const SYS = { context: { isSystem: true } };
const without = (row: Row, ...keys: string[]) =>
  Object.fromEntries(Object.entries(row).filter(([key]) => ![...keys, 'updated_at', 'updated_by'].includes(key)));

for (const cell of CELLS) {
  describe.skipIf(!cell.runs)(`[#44797] a delete empties a set_null link the person has no right on (${cell.name})`, () => {
    let stack: VerifyStack;
    let database: Awaited<ReturnType<typeof ownPostgresDatabase>> | undefined;
    let ql: any;
    let owner: Row;
    const token = {} as Record<Person, string>;
    const user = {} as Record<Person, string>;

    const seed = async (object: string, data: Row): Promise<string> => String((await ql.insert(object, data, owner)).id);
    const read = async (object: string, id: string): Promise<Row | null> => (await ql.findOne(object, { where: { id }, ...SYS })) ?? null;
    const call = async (who: Person, method: string, path: string, body?: Row) => {
      const res = await stack.apiAs(token[who], method as 'POST', path, body);
      const answer: any = await res.json().catch(() => ({}));
      return { status: res.status, code: answer.code ?? answer.error?.code ?? null, answer };
    };
    /** A sales line of `who`, who may therefore delete it. */
    const newLine = (who: Person = 'nothing') => seed(LINE, { name: 'Sales line', owner_id: user[who] });
    /** A holder of `line`, on an open or a confirmed document. */
    const hold = async (object: (typeof HOLDERS)[number], line: string, status = 'draft'): Promise<string> =>
      object === 'snc_order_line'
        ? seed(object, { name: 'Line', order: await seed('snc_order', { name: 'Order', status }), link: line })
        : seed(object, { name: 'Note', status, link: line });

    beforeAll(async () => {
      const app = defineStack({
        manifest: { id: 'com.dogfood.set-null-clear', namespace: 'snc', version: '0.0.0', type: 'app', name: 'Set null clear' },
        objects,
        hooks: hooks as never,
      });
      if (cell.live) database = await ownPostgresDatabase(PG_URL!, import.meta.url);
      stack = await bootStack(app, {
        ...(database ? { databaseDriver: 'postgres' as const, databaseUrl: database.url } : {}),
        security: new SecurityPlugin({
          defaultPermissionSets: [...securityDefaultPermissionSets, PermissionSetSchema.parse({ name: 'snc_base', label: 'Base', objects: {} }), ...Object.values(PEOPLE)],
          fallbackPermissionSet: 'snc_base',
        }),
        extraPlugins: [new AuditPlugin()],
      });
      ql = await stack.kernel.getServiceAsync<any>('objectql');
      const admin = await stack.contextFor(await stack.signIn());
      owner = { context: { ...admin, isSystem: true } };
      for (const who of Object.keys(PEOPLE) as Person[]) {
        token[who] = await stack.signUp(`${who}@verify.test`);
        user[who] = String((await ql.find('sys_user', { where: { email: `${who}@verify.test` }, ...SYS }))[0].id);
        await ql.insert('sys_user_permission_set', { user_id: user[who], permission_set: PEOPLE[who].name }, SYS);
      }
      await ql.insert('snc_vault', { id: 'vault_1', name: 'as it was' }, owner);
    }, 180_000);

    afterAll(async () => {
      await stack?.stop();
      await database?.drop();
    });

    it.each(Object.keys(PEOPLE) as Person[])('%s: the delete goes through on every kind of holder, open or confirmed, and only the link empties', async (who) => {
      for (const object of HOLDERS) {
        for (const status of ['draft', 'confirmed']) {
          const line = await newLine(who);
          const id = await hold(object, line, status);
          const before = await read(object, id);
          const at = `${who} / ${object} / ${status}`;

          const deleted = await call(who, 'DELETE', `/data/${LINE}/${line}`);

          expect(deleted.status, `${at}: ${JSON.stringify(deleted.answer)}`).toBe(200);
          expect(await read(LINE, line), at).toBe(null);
          const after = await read(object, id);
          expect(after?.link ?? null, at).toBe(null);
          expect(without(after!, 'link'), at).toEqual(without(before!, 'link'));
        }
      }
    });

    it.each(Object.keys(PEOPLE) as Person[])('%s: may neither empty the link nor point it elsewhere by an update of their own', async (who) => {
      const [line, elsewhere] = [await newLine(who), await newLine(who)];
      // An edit grant on an open holder is a right on it: that one is `others`' to edit.
      for (const object of HOLDERS.filter((o) => !(who === 'others' && o === 'snc_open'))) {
        const id = await hold(object, line);
        for (const value of [null, elsewhere]) {
          const edit = await call(who, 'PATCH', `/data/${object}/${id}`, { link: value });
          expect([403, 404], `${who} / ${object}: ${JSON.stringify(edit.answer)}`).toContain(edit.status);
          expect((await read(object, id))?.link).toBe(line);
        }
      }
    });

    it('a link to many records loses the deleted one alone', async () => {
      const [line, kept] = [await newLine(), await newLine()];
      const id = await seed('snc_many', { name: 'Bundle', links: [line, kept] });
      expect((await call('nothing', 'DELETE', `/data/${LINE}/${line}`)).status).toBe(200);
      expect((await read('snc_many', id))?.links).toEqual([kept]);
    });

    it('the same person\'s restore puts every link back', async () => {
      for (const who of Object.keys(PEOPLE) as Person[]) {
        const [line, kept] = [await newLine(who), await newLine(who)];
        const holders = await Promise.all(HOLDERS.map(async (object) => [object, await hold(object, line, 'confirmed')] as const));
        const many = await seed('snc_many', { name: 'Bundle', links: [line, kept] });
        expect((await call(who, 'DELETE', `/data/${LINE}/${line}`)).status).toBe(200);
        const [entry] = await ql.find('sys_recycle_bin', { where: { record_id: line }, ...SYS });

        const restored = await call(who, 'POST', `/data/${LINE}/recycle-bin/${entry.id}/restore`);

        expect(restored.status, `${who}: ${JSON.stringify(restored.answer)}`).toBe(200);
        expect((await read(LINE, line))?.name).toBe('Sales line');
        for (const [object, id] of holders) expect((await read(object, id))?.link, `${who} / ${object}`).toBe(line);
        expect([...((await read('snc_many', many))?.links ?? [])].sort(), who).toEqual([line, kept].sort());
      }
    });

    it('still refused, and nothing moves: restrict, a required link, a validation rule, a declared check, a cascade', async () => {
      const refusals = {
        snc_restrict: [409, 'DELETE_RESTRICTED'],
        snc_required: [409, 'DELETE_RESTRICTED'],
        snc_ruled: [400, 'VALIDATION_FAILED'],
        snc_checked: [403, 'PERMISSION_DENIED'],
        // The holder would go with it: that is the person's own delete, as before.
        snc_cascade: [403, 'PERMISSION_DENIED'],
      } as const;
      for (const [object, expected] of Object.entries(refusals)) {
        const line = await newLine();
        const id = await seed(object, { name: 'Note', link: line });
        const refused = await call('nothing', 'DELETE', `/data/${LINE}/${line}`);
        expect([refused.status, refused.code], `${object}: ${JSON.stringify(refused.answer)}`).toEqual(expected);
        expect((await read(object, id))?.link, object).toBe(line);
        expect(await read(LINE, line), object).not.toBe(null);
      }
    });

    it('a write an app hook makes while the link empties is the person\'s own, and refused as such', async () => {
      const line = await newLine();
      const id = await seed('snc_hooked', { name: 'Note', link: line });

      const edit = await call('nothing', 'PATCH', `/data/snc_hooked/${id}`, { name: 'Renamed' });
      const deleted = await call('nothing', 'DELETE', `/data/${LINE}/${line}`);

      expect([edit.status, deleted.status]).toEqual([403, 403]);
      expect((await read('snc_vault', 'vault_1'))?.name).toBe('as it was');
      expect((await read('snc_hooked', id))?.link).toBe(line);
      expect(await read(LINE, line)).not.toBe(null);
    });

    it('the holder\'s audit entry names the person, the deleted record and the delete; an edit by hand carries no such mark', async () => {
      const line = await newLine();
      const id = await hold('snc_order_line', line, 'confirmed');
      expect((await call('nothing', 'DELETE', `/data/${LINE}/${line}`)).status).toBe(200);
      const other = await hold('snc_private', await newLine());
      await ql.update('snc_private', { id: other, link: null }, owner);

      const entryOf = (record: string) => vi.waitFor(async () => {
        const [entry] = await ql.find('sys_audit_log', { where: { record_id: record, action: 'update' }, ...SYS });
        expect(entry).toBeTruthy();
        return entry as Row;
      }, { timeout: 10_000 });
      const cleared = await entryOf(id);
      expect(cleared.user_id).toBe(user.nothing);
      expect(JSON.parse(cleared.old_value)).toMatchObject({ link: line });
      expect(JSON.parse(cleared.metadata)).toEqual({ event: 'record.reference_cleared' });
      expect((await entryOf(other)).metadata ?? null).toBe(null);
    });
  });
}
