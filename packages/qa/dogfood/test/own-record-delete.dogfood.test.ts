// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0148 D2, ADR-0090 D5] A member deletes a record they OWN with
// `allowDeleteOwn` alone, the record's own lines with it, and brings all of it
// back. Over the real HTTP stack, with security, sharing and audit on: what the
// key admits, what it does not, and that a refused delete has removed nothing.
//
// Every refusal here is read twice: by its answer, and by the tables and the
// recycle bin after it. The second half also runs on a store that cannot roll
// back, where only a judgement before the first row leaves nothing behind.
//
// authz-row: own-delete-owner-only
// authz-row: own-delete-lines
// authz-row: own-delete-not-a-line

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { bootStack, type VerifyStack } from '@objectstack/verify';

type Row = Record<string, any>;

const DOC = 'odr_doc';
const LINE = 'odr_line';
const SUB = 'odr_subline';
const TWO = 'odr_two_masters';
const name = Field.text({ label: 'Name', required: true });
const master = (of: string, more: Row = {}) => Field.masterDetail(of, { label: 'Of', required: true, ...more });
const objects = [
  ObjectSchema.create({ name: DOC, label: 'Document', sharingModel: 'private', fields: { name } }),
  ObjectSchema.create({ name: 'odr_open_doc', label: 'Open document', sharingModel: 'public_read_write', fields: { name } }),
  ObjectSchema.create({ name: LINE, label: 'Line', sharingModel: 'controlled_by_parent', fields: { name, doc: master(DOC) } }),
  ObjectSchema.create({ name: SUB, label: 'Subline', sharingModel: 'controlled_by_parent', fields: { name, line: master(LINE) } }),
  // Its access follows `home`; `beside` is another parent, whose delete takes it too.
  ObjectSchema.create({ name: 'odr_home', label: 'Home', sharingModel: 'public_read_write', fields: { name } }),
  ObjectSchema.create({
    name: TWO, label: 'Shared line', sharingModel: 'controlled_by_parent',
    fields: { name, home: master('odr_home'), beside: Field.lookup(DOC, { label: 'Beside', deleteBehavior: 'cascade' }) },
  }),
  // Its owner may delete it, and not edit it.
  ObjectSchema.create({ name: 'odr_kept_doc', label: 'Kept document', sharingModel: 'private', fields: { name } }),
  ObjectSchema.create({ name: 'odr_kept_line', label: 'Kept line', sharingModel: 'controlled_by_parent', fields: { name, doc: master('odr_kept_doc') } }),
  // A lookup that asks to be deleted with the document: a record of its own.
  ObjectSchema.create({ name: 'odr_follower', label: 'Follower', sharingModel: 'public_read_write', fields: { name, doc: Field.lookup(DOC, { label: 'Doc', deleteBehavior: 'cascade' }) } }),
  // Nobody holds the key here.
  ObjectSchema.create({ name: 'odr_keyless', label: 'Keyless', sharingModel: 'private', fields: { name } }),
  ObjectSchema.create({ name: 'odr_keyless_line', label: 'Keyless line', sharingModel: 'controlled_by_parent', fields: { name, doc: master('odr_keyless') } }),
  // What holds a document or a line from outside.
  ObjectSchema.create({ name: 'odr_holder', label: 'Holder', sharingModel: 'private', fields: { name, doc: Field.lookup(DOC, { label: 'Doc', deleteBehavior: 'restrict' }), line: Field.lookup(LINE, { label: 'Line', deleteBehavior: 'restrict' }) } }),
  ObjectSchema.create({ name: 'odr_needs', label: 'Needs a line', sharingModel: 'private', fields: { name, line: Field.lookup(LINE, { label: 'Line', required: true }) } }),
  ObjectSchema.create({ name: 'odr_needs_some', label: 'Needs some lines', sharingModel: 'private', fields: { name, lines: Field.lookup(LINE, { label: 'Lines', required: true, multiple: true }) } }),
  // No owner to compare with.
  ObjectSchema.create({ name: 'odr_unowned', label: 'Unowned', sharingModel: 'public_read_write', ownership: 'none', fields: { name } }),
  ObjectSchema.create({ name: 'odr_org_owned', label: 'Org owned', sharingModel: 'public_read_write', ownership: 'org', fields: { name } }),
];

/** What the hooks of this app do, switched by the cases below. */
const hookPlan: { refuse?: string; deleteAsPerson?: string; saw: string[] } = { saw: [] };
const hooks = [
  {
    name: 'odr_line_before_delete', object: LINE, events: ['beforeDelete'],
    handler: async (ctx: any) => {
      hookPlan.saw.push(String(ctx.input.id));
      const row = ctx.previous?.name;
      if (hookPlan.refuse !== undefined && row === hookPlan.refuse) throw Object.assign(new Error('This line stays.'), { code: 'VALIDATION_FAILED', status: 400 });
      const other = hookPlan.deleteAsPerson;
      hookPlan.deleteAsPerson = undefined;
      if (other !== undefined) await ctx.api.object(SUB).delete({ where: { id: other } });
    },
  },
];

const edits = { allowRead: true, allowCreate: true, allowEdit: true };
const own = { ...edits, allowDeleteOwn: true, allowRestoreOwnDeleted: true };
const all = { ...edits, allowDelete: true };
const EVERYONE = PermissionSetSchema.parse({
  name: 'odr_everyone', label: 'Everyone',
  objects: {
    [DOC]: own, odr_open_doc: own, [LINE]: edits, [SUB]: edits,
    odr_home: edits, [TWO]: own, odr_follower: own,
    odr_kept_doc: { allowRead: true, allowDeleteOwn: true }, odr_kept_line: edits,
    odr_unowned: own, odr_org_owned: own,
  },
  // A row rule of the app's own, on the line: a sealed one stays.
  rowLevelSecurity: [{ name: 'odr_sealed_lines_stay', object: LINE, operation: 'delete', using: "record.name != 'sealed'" }],
});
const set = (setName: string, grants: Row, extra: Row = {}) =>
  PermissionSetSchema.parse({ name: setName, label: setName, objects: grants, ...extra });
const EXTRA = {
  unit: set('odr_unit_depth', { [DOC]: { ...edits, readScope: 'org', writeScope: 'unit' } }),
  org: set('odr_org_depth', { [DOC]: { ...edits, readScope: 'org', writeScope: 'org' } }),
  deletes: set('odr_deletes', { [DOC]: { ...all, readScope: 'org', writeScope: 'org' } }),
  deletesFollowers: set('odr_deletes_followers', { odr_follower: all }),
  deletesKeyless: set('odr_deletes_keyless', { odr_keyless: all, odr_keyless_line: all }),
  agentKey: set('odr_agent_key', { [DOC]: own, [LINE]: edits, [SUB]: edits }),
  agentDeletes: set('odr_agent_deletes', { [DOC]: all, [LINE]: edits }),
  agentEdits: set('odr_agent_edits', { [DOC]: edits }),
};
/** A set as a store could hold it, whatever the parse says: the key on `'*'`. */
const STORED_WILDCARD = { ...set('odr_wildcard', { '*': edits }), objects: { '*': { ...edits, allowDeleteOwn: true } } };

const SYS = { context: { isSystem: true } };
type Person = 'member' | 'colleague' | 'manager';

describe('allowDeleteOwn: a member deletes their own record, and restores it', () => {
  let stack: VerifyStack;
  let ql: any;
  let asOwner: Row;
  const token = {} as Record<Person, string>;
  const user = {} as Record<Person, string>;

  const seed = async (object: string, data: Row): Promise<string> => String((await ql.insert(object, data, asOwner)).id);
  const read = async (object: string, id: string): Promise<Row | null> => (await ql.findOne(object, { where: { id }, ...SYS })) ?? null;
  const entriesOf = async (id: string): Promise<Row[]> => ql.find('sys_recycle_bin', { where: { record_id: id }, ...SYS });
  const call = async (who: Person, method: string, path: string, body?: Row) => {
    const res = await stack.apiAs(token[who], method as 'POST', path, body);
    const answer: any = await res.json().catch(() => ({}));
    return { status: res.status, code: answer.code ?? answer.error?.code ?? null, message: String(answer.error?.message ?? answer.message ?? answer.error ?? ''), answer };
  };
  const remove = (who: Person, object: string, id: string) => call(who, 'DELETE', `/data/${object}/${id}`);
  const newDoc = (who: Person = 'member', more: Row = {}) => seed(DOC, { name: 'Document', owner_id: user[who], ...more });
  /** A record `who` made themselves. */
  const ownMade = async (who: Person, object = DOC, data: Row = {}): Promise<string> => {
    const made = await call(who, 'POST', `/data/${object}`, { name: 'Made here', ...data });
    expect(made.status, JSON.stringify(made.answer)).toBeLessThan(300);
    const id = String(made.answer.id ?? made.answer.data?.id);
    expect(await read(object, id)).toMatchObject({ created_by: user[who] });
    return id;
  };
  const newLine = (doc: string, lineName = 'Line', who: Person = 'member') => seed(LINE, { name: lineName, doc, created_by: user[who] });
  /** Every row named still there, and no entry of the record. */
  const nothingRemoved = async (root: [string, string], ...rows: Array<[string, string]>): Promise<void> => {
    for (const [object, id] of [root, ...rows]) expect(await read(object, id), `${object}/${id} is still there`).not.toBeNull();
    expect(await entriesOf(root[1]), 'no recycle-bin entry').toEqual([]);
  };
  /** The delete on behalf of `member`, by an agent whose ceiling is `ceiling`. */
  const agentDelete = async (ceiling: string, object: string, id: string, person: Person = 'member'): Promise<Row> => {
    const context = {
      userId: user[person], tenantId: asOwner.context.tenantId, positions: [], permissions: [ceiling],
      principalKind: 'agent', onBehalfOf: { userId: user[person], principalKind: 'human' },
    };
    try { return { removed: await ql.delete(object, { where: { id }, context }) }; } catch (e) { return e as Row; }
  };

  beforeAll(async () => {
    const app = defineStack({
      manifest: { id: 'com.dogfood.own-record-delete', namespace: 'odr', version: '0.0.0', type: 'app', name: 'Own record delete' },
      objects, hooks: hooks as never,
    });
    stack = await bootStack(app, {
      security: new SecurityPlugin({
        defaultPermissionSets: [
          ...securityDefaultPermissionSets, EVERYONE, STORED_WILDCARD as never, ...Object.values(EXTRA),
        ],
        fallbackPermissionSet: EVERYONE.name,
      }),
      extraPlugins: [new AuditPlugin()],
    });
    ql = await stack.kernel.getServiceAsync<any>('objectql');
    const admin = await stack.contextFor(await stack.signIn());
    asOwner = { context: { ...admin, isSystem: true } };
    for (const who of ['member', 'colleague', 'manager'] as Person[]) {
      token[who] = await stack.signUp(`${who}@verify.test`);
      user[who] = String((await ql.find('sys_user', { where: { email: `${who}@verify.test` }, ...SYS }))[0].id);
    }
    await ql.insert('sys_user_permission_set', { user_id: user.manager, permission_set: EXTRA.deletes.name }, SYS);
  }, 180_000);

  afterAll(async () => { await stack?.stop(); });
  beforeEach(() => { hookPlan.refuse = undefined; hookPlan.deleteAsPerson = undefined; hookPlan.saw = []; });

  /** `who` holds `set` beside the set everyone holds, for the length of `run`. */
  const alsoHolding = async (who: Person, setName: string, run: () => Promise<void>): Promise<void> => {
    const row = await ql.insert('sys_user_permission_set', { user_id: user[who], permission_set: setName }, SYS);
    try { await run(); } finally { await ql.delete('sys_user_permission_set', { where: { id: row.id }, ...SYS }); }
  };

  describe('the record itself', () => {
    it('is deleted by its owner, into one entry, and comes back under its id', async () => {
      const doc = await newDoc();
      const deleted = await remove('member', DOC, doc);
      expect(deleted.status, JSON.stringify(deleted.answer)).toBe(200);
      expect(await read(DOC, doc)).toBeNull();
      const entries = await entriesOf(doc);
      expect(entries.length).toBe(1);

      const restored = await call('member', 'POST', `/data/${DOC}/recycle-bin/${entries[0].id}/restore`);
      expect(restored.status, JSON.stringify(restored.answer)).toBe(200);
      expect(await read(DOC, doc)).toMatchObject({ id: doc, owner_id: user.member });
    });

    it('is not a colleague\'s, whatever depth another set of theirs writes at', async () => {
      const doc = await newDoc('colleague');
      // Hidden from the member: the answer for an id that names nothing.
      const [hidden, missing] = [await remove('member', DOC, doc), await remove('member', DOC, 'no_such_document')];
      expect([hidden.status, hidden.code]).toEqual([404, 'RECORD_NOT_FOUND']);
      expect([missing.status, missing.code]).toEqual([404, 'RECORD_NOT_FOUND']);
      for (const extra of [EXTRA.unit, EXTRA.org]) {
        await alsoHolding('member', extra.name, async () => {
          const refused = await remove('member', DOC, doc);
          expect([refused.status, refused.code], extra.name).toEqual([403, 'PERMISSION_DENIED']);
        });
      }
      await nothingRemoved([DOC, doc]);
    });

    it('follows the owner of today: not the creator, a sharing recipient, or nobody', async () => {
      const given = await seed('odr_open_doc', { name: 'Given away', owner_id: user.colleague, created_by: user.member });
      expect((await remove('member', 'odr_open_doc', given)).status).toBe(403);
      await nothingRemoved(['odr_open_doc', given]);
      expect((await remove('colleague', 'odr_open_doc', given)).status).toBe(200);

      const shared = await newDoc('colleague');
      await ql.insert('sys_record_share', {
        object_name: DOC, record_id: shared, recipient_type: 'user', recipient_id: user.member, access_level: 'edit', source: 'manual',
      }, asOwner);
      const edit = await call('member', 'PATCH', `/data/${DOC}/${shared}`, { name: 'Edited by the recipient' });
      expect(edit.status, JSON.stringify(edit.answer)).toBe(200);
      expect((await remove('member', DOC, shared)).status).toBe(403);
      await nothingRemoved([DOC, shared]);

      const nobodys = await seed('odr_open_doc', { name: 'Nobody\'s' });
      await ql.update('odr_open_doc', { id: nobodys, owner_id: null }, asOwner);
      expect((await read('odr_open_doc', nobodys))?.owner_id ?? null).toBeNull();
      expect((await remove('member', 'odr_open_doc', nobodys)).status).toBe(403);
      await nothingRemoved(['odr_open_doc', nobodys]);
    });

    it('needs an owner column: an object without one gives nothing', async () => {
      for (const object of ['odr_unowned', 'odr_org_owned']) {
        const id = await seed(object, { name: 'No owner', created_by: user.member });
        const refused = await remove('member', object, id);
        expect([refused.status, refused.code], object).toEqual([403, 'PERMISSION_DENIED']);
        await nothingRemoved([object, id]);
      }
    });

    it('goes by its id alone: a filter over the member\'s own rows, or a delete for good, is refused', async () => {
      const doc = await newDoc('member', { name: 'Only mine' });
      const context = await stack.contextFor(token.member);
      for (const options of [
        { where: { name: 'Only mine' }, multi: true },
        { where: { id: doc }, multi: true },
        { where: { id: { $in: [doc] } }, multi: true },
        { where: { id: doc }, permanent: true },
      ]) {
        await expect(ql.delete(DOC, { ...options, context }), JSON.stringify(options)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      }
      await nothingRemoved([DOC, doc]);
    });

    it('a list of ids is judged id by id', async () => {
      const mine = [await newDoc(), await newDoc()];
      const theirs = await newDoc('colleague');
      const answers = [];
      for (const id of [...mine, theirs]) answers.push((await remove('member', DOC, id)).status);
      expect(answers).toEqual([200, 200, 404]);
      await nothingRemoved([DOC, theirs]);
    });

    it('a stored set that carries the key on \'*\' gives nothing', async () => {
      const id = await seed('odr_home', { name: 'Home', owner_id: user.member });
      await alsoHolding('member', STORED_WILDCARD.name, async () => {
        expect((await remove('member', 'odr_home', id)).status).toBe(403);
      });
      await nothingRemoved(['odr_home', id]);
    });

    it('no request can claim it: the operation\'s own fields are not read from one', async () => {
      const doc = await newDoc('colleague');
      const claim = { ownDeleteAdmission: { caller: true, delegator: true, ownerId: user.colleague, onlyBasis: false }, cascadeDelete: { line: { caller: true, delegator: true } } };
      const sent = await call('member', 'DELETE', `/data/${DOC}/${doc}?ownDeleteAdmission=true&cascadeDelete=true`, claim);
      expect(sent.status).toBeGreaterThanOrEqual(400);
      const context = { ...(await stack.contextFor(token.member)), ...claim };
      await expect(ql.delete(DOC, { where: { id: doc }, context })).rejects.toMatchObject({ code: 'RECORD_NOT_FOUND' });
      await nothingRemoved([DOC, doc]);
    });

    it('is given to somebody else while the delete runs: their record stays', async () => {
      const doc = await newDoc();
      const driver: any = ql.getDriver(DOC);
      const beginTransaction = driver.beginTransaction.bind(driver);
      // Between the middleware's question and the delete's own unit of work.
      driver.beginTransaction = async (...args: unknown[]) => {
        delete driver.beginTransaction;
        await driver.update(DOC, doc, { owner_id: user.colleague }, {});
        return beginTransaction(...args);
      };
      let refused;
      try { refused = await remove('member', DOC, doc); } finally { delete driver.beginTransaction; }
      expect([refused.status, refused.code], JSON.stringify(refused.answer)).toEqual([403, 'PERMISSION_DENIED']);
      expect(await read(DOC, doc)).toMatchObject({ owner_id: user.colleague });
      await nothingRemoved([DOC, doc]);
    });

    it('is explained as it is judged: the key named for the object, and an answer for one record', async () => {
      const [mine, theirs, open] = [await newDoc(), await newDoc('colleague'), await seed('odr_open_doc', { name: 'Theirs', owner_id: user.colleague })];
      const explain = async (object: string, recordId?: string) => {
        const res = await call('member', 'POST', '/security/explain', { object, operation: 'delete', ...(recordId ? { recordId } : {}) });
        expect(res.status, JSON.stringify(res.answer)).toBe(200);
        const decision = res.answer.data ?? res.answer;
        return { ...decision, crud: decision.layers.find((l: Row) => l.layer === 'object_crud') };
      };
      const ofObject = await explain(DOC);
      expect([ofObject.allowed, ofObject.crud.verdict]).toEqual([false, 'denies']);
      expect(ofObject.crud.detail).toContain("'allowDeleteOwn'");

      const ofMine = await explain(DOC, mine);
      expect([ofMine.allowed, ofMine.record.visible, ofMine.crud.verdict], ofMine.crud.detail).toEqual([true, true, 'grants']);
      expect(ofMine.crud.contributors.map((c: Row) => c.name)).toEqual([EVERYONE.name]);

      const ofOpen = await explain('odr_open_doc', open);
      expect([ofOpen.allowed, ofOpen.record.visible, ofOpen.record.decidedBy]).toEqual([false, false, 'object_crud']);

      // One they cannot read is explained as one that is not there.
      const [hidden, missing] = [await explain(DOC, theirs), await explain(DOC, 'no_such_document')];
      const words = (d: Row) => JSON.stringify(d).replaceAll(theirs, '<id>').replaceAll('no_such_document', '<id>');
      expect(hidden.allowed).toBe(false);
      expect(words(hidden)).toBe(words(missing));

      // An object the key gives nothing on does not name it.
      expect((await explain('odr_unowned')).crud.detail).not.toContain('allowDeleteOwn');
    });

    it('leaves the answer for ANY record of the object as it was', async () => {
      const mine = await call('member', 'GET', '/auth/me/permissions');
      const objects = (mine.answer.data ?? mine.answer).objects;
      expect(objects[DOC]).toMatchObject({ allowDelete: false, allowDeleteOwn: true });
    });

    it('an agent needs the person\'s right and its own', async () => {
      const cases: Array<[string, Person, Person, boolean]> = [
        // ceiling, whose record, for whom, goes?
        [EXTRA.agentKey.name, 'member', 'member', true],
        [EXTRA.agentDeletes.name, 'member', 'member', true],
        [EXTRA.agentEdits.name, 'member', 'member', false],
        [EXTRA.agentKey.name, 'colleague', 'member', false],
        [EXTRA.agentDeletes.name, 'colleague', 'member', false],
      ];
      for (const [ceiling, owner, person, goes] of cases) {
        const doc = await ownMade(owner);
        const answer = await agentDelete(ceiling, DOC, doc, person);
        const at = `${ceiling} on a record of ${owner}`;
        if (goes) { expect(await read(DOC, doc), `${at}: ${String(answer.message)}`).toBeNull(); continue; }
        expect(['PERMISSION_DENIED', 'RECORD_NOT_FOUND', 'FORBIDDEN'], at).toContain(answer.code);
        await nothingRemoved([DOC, doc]);
      }
    });
  });

  it('costs a holder of the delete grant nothing: their delete reads the records it deletes as often as before the key', async () => {
    const driver: any = ql.getDriver('odr_keyless');
    const context = { ...(await stack.contextFor(token.member)), permissions: [EXTRA.deletesKeyless.name] };
    const asked = async (lines: number): Promise<number> => {
      const doc = await seed('odr_keyless', { name: 'Document', owner_id: user.member });
      for (let i = 0; i < lines; i += 1) await seed('odr_keyless_line', { name: 'Line', doc });
      const calls: string[] = [];
      const wrapped = ['find', 'findOne', 'count', 'aggregate', 'execute', 'create', 'update', 'updateMany', 'delete', 'deleteMany'].filter((m) => typeof driver[m] === 'function');
      for (const method of wrapped) {
        const inner = driver[method].bind(driver);
        driver[method] = (...args: unknown[]) => { calls.push(`${method} ${String(args[0])}`); return inner(...args); };
      }
      try { await ql.delete('odr_keyless', { where: { id: doc }, context }); } finally { for (const method of wrapped) delete driver[method]; }
      expect(await read('odr_keyless', doc)).toBeNull();
      // The judgement the key adds reads the records themselves. Who the person is (units, queues, shares) is asked
      // by every delete, and other changes move how often.
      return calls.filter((call) => /^\w+ odr_keyless(_line)?$/.test(call)).length;
    };
    await asked(0); // what the first delete of an object reads once
    // Counted on the build before the key as well, call by call the same. A change of how a delete reads its
    // records moves these numbers; a question asked for the key must not.
    expect([await asked(0), await asked(2)]).toEqual([8, 25]);
  });

  // The rows a refusal leaves behind are the same with and without a rollback.
  describe.each([{ store: 'a store that rolls back', rollback: true }, { store: 'a store that cannot roll back', rollback: false }])('with its lines, on $store', ({ rollback }) => {
    let driver: any;
    let begin: unknown;
    beforeEach(() => {
      driver = ql.getDriver(DOC);
      if (!rollback) { begin = driver.beginTransaction; driver.beginTransaction = undefined; }
    });
    afterEach(() => { if (!rollback) { delete driver.beginTransaction; if (driver.beginTransaction !== begin) driver.beginTransaction = begin; } });

    const newTree = async (who: Person = 'member') => {
      const doc = await newDoc(who);
      const lines = [await newLine(doc), await newLine(doc, 'A colleague\'s', 'colleague')];
      const subs = [await seed(SUB, { name: 'Sub', line: lines[0] }), await seed(SUB, { name: 'Sub', line: lines[1], created_by: user.colleague })];
      const rows: Array<[string, string]> = [...lines.map((id): [string, string] => [LINE, id]), ...subs.map((id): [string, string] => [SUB, id])];
      return { doc, lines, subs, rows };
    };

    it('takes every line of it, a colleague\'s and the lines\' own too, and restores them together', async () => {
      const { doc, rows } = await newTree();
      const deleted = await remove('member', DOC, doc);
      expect(deleted.status, JSON.stringify(deleted.answer)).toBe(200);
      for (const [object, id] of [[DOC, doc], ...rows]) expect(await read(object, id), `${object}/${id}`).toBeNull();
      const entries = await entriesOf(doc);
      expect(entries.map((e) => e.record_count)).toEqual([5]);
      for (const [, id] of rows) expect(await entriesOf(id)).toEqual([]);

      const restored = await call('member', 'POST', `/data/${DOC}/recycle-bin/${entries[0].id}/restore`);
      expect(restored.status, JSON.stringify(restored.answer)).toBe(200);
      for (const [object, id] of [[DOC, doc], ...rows]) expect(await read(object, id), `${object}/${id}`).not.toBeNull();
    });

    it('a line on its own stays with the delete grant', async () => {
      const { doc, lines, rows } = await newTree();
      const refused = await remove('member', LINE, lines[0]);
      expect([refused.status, refused.code]).toEqual([403, 'PERMISSION_DENIED']);
      await nothingRemoved([DOC, doc], ...rows);
    });

    it('the person must be able to edit the record: without that, one with lines stays and one without goes', async () => {
      const newKept = () => seed('odr_kept_doc', { name: 'Kept', owner_id: user.member });
      const [withLine, alone] = [await newKept(), await newKept()];
      const line = await seed('odr_kept_line', { name: 'Line', doc: withLine });
      const refused = await remove('member', 'odr_kept_doc', withLine);
      expect([refused.status, refused.code], JSON.stringify(refused.answer)).toEqual([403, 'PERMISSION_DENIED']);
      await nothingRemoved(['odr_kept_doc', withLine], ['odr_kept_line', line]);
      expect((await remove('member', 'odr_kept_doc', alone)).status).toBe(200);
    });

    it('a line a row rule keeps refuses the whole delete, wherever it stands', async () => {
      const { doc, rows } = await newTree();
      const sealed = await newLine(doc, 'sealed', 'colleague');
      const refused = await remove('member', DOC, doc);
      expect([refused.status, refused.code], JSON.stringify(refused.answer)).toEqual([403, 'PERMISSION_DENIED']);
      expect(hookPlan.saw, 'no hook of a line has run').toEqual([]);
      await nothingRemoved([DOC, doc], ...rows, [LINE, sealed]);
    });

    it('501 lines, the last one kept: refused, and all are there', async () => {
      const doc = await newDoc();
      const made = await ql.insert(LINE, Array.from({ length: 501 }, (_, i) => ({ name: i === 500 ? 'sealed' : `Line ${i}`, doc })), asOwner);
      const refused = await remove('member', DOC, doc);
      expect([refused.status, refused.code]).toEqual([403, 'PERMISSION_DENIED']);
      expect(await ql.count(LINE, { where: { doc }, ...SYS })).toBe(made.length);
      await nothingRemoved([DOC, doc]);
    }, 60_000);

    it('a line that follows another record is judged by the person\'s own right', async () => {
      const { doc, rows } = await newTree();
      const home = await seed('odr_home', { name: 'Home', owner_id: user.member });
      const two = await seed(TWO, { name: 'Shared', home, beside: doc });
      const refused = await remove('member', DOC, doc);
      expect([refused.status, refused.code], JSON.stringify(refused.answer)).toEqual([403, 'PERMISSION_DENIED']);
      await nothingRemoved([DOC, doc], ...rows, [TWO, two]);
    });

    it('a record that is deleted along is not a line: the key does not reach it, the delete grant does', async () => {
      const { doc, rows } = await newTree();
      const follower = await seed('odr_follower', { name: 'Follower', doc, owner_id: user.member });
      const refused = await remove('member', DOC, doc);
      expect([refused.status, refused.code], JSON.stringify(refused.answer)).toEqual([403, 'PERMISSION_DENIED']);
      await nothingRemoved([DOC, doc], ...rows, ['odr_follower', follower]);
      await alsoHolding('member', EXTRA.deletesFollowers.name, async () => {
        const deleted = await remove('member', DOC, doc);
        expect(deleted.status, JSON.stringify(deleted.answer)).toBe(200);
      });
      expect(await read('odr_follower', follower)).toBeNull();
    });

    it('what holds the record or a line from outside refuses before anything goes', async () => {
      const holders: Array<[string, (t: Row) => Row]> = [
        ['odr_holder', (t) => ({ doc: t.doc })],
        ['odr_holder', (t) => ({ line: t.lines[1] })],
        ['odr_needs', (t) => ({ line: t.lines[1] })],
        ['odr_needs_some', (t) => ({ lines: [...t.lines] })],
      ];
      for (const [object, link] of holders) {
        const tree = await newTree();
        const holder = await seed(object, { name: 'Holder', ...link(tree) });
        const refused = await remove('member', DOC, tree.doc);
        expect([refused.status, refused.code], `${object}: ${JSON.stringify(refused.answer)}`).toEqual([409, 'DELETE_RESTRICTED']);
        expect(hookPlan.saw).toEqual([]);
        await nothingRemoved([DOC, tree.doc], ...tree.rows, [object, holder]);
      }
    });

    it('a list that keeps one line of another record lets the delete through', async () => {
      const [tree, other] = [await newTree(), await newTree('colleague')];
      const many = await seed('odr_needs_some', { name: 'Some', lines: [...tree.lines, other.lines[0]] });
      const deleted = await remove('member', DOC, tree.doc);
      expect(deleted.status, JSON.stringify(deleted.answer)).toBe(200);
      expect((await read('odr_needs_some', many))?.lines).toEqual([other.lines[0]]);
    });

    it('a delete a hook makes during it is the person\'s own', async () => {
      const { doc, rows } = await newTree();
      const elsewhere = await newTree();
      hookPlan.deleteAsPerson = elsewhere.subs[0];
      const refused = await remove('member', DOC, doc);
      expect([refused.status, refused.code], JSON.stringify(refused.answer)).toEqual([403, 'PERMISSION_DENIED']);
      expect(await read(SUB, elsewhere.subs[0])).not.toBeNull();
      expect(await read(DOC, doc)).not.toBeNull();
      if (rollback) await nothingRemoved([DOC, doc], ...rows);
    });

    it('a hook that refuses half way rolls back what the store can', async () => {
      const { doc, rows } = await newTree();
      hookPlan.refuse = 'A colleague\'s';
      const refused = await remove('member', DOC, doc);
      expect(refused.status, JSON.stringify(refused.answer)).toBeGreaterThanOrEqual(400);
      expect(await read(DOC, doc)).not.toBeNull();
      expect(await entriesOf(doc)).toEqual([]);
      if (rollback) await nothingRemoved([DOC, doc], ...rows);
    });

    it('a holder of the delete grant as well deletes their own by this rule, and others\' records as before', async () => {
      const mine = await newTree('manager');
      expect((await remove('manager', DOC, mine.doc)).status).toBe(200);
      const theirs = await newTree('colleague');
      const refused = await remove('manager', DOC, theirs.doc);
      expect([refused.status, refused.code], JSON.stringify(refused.answer)).toEqual([403, 'PERMISSION_DENIED']);
      if (rollback) await nothingRemoved([DOC, theirs.doc], ...theirs.rows);
    });

    it('an agent takes the lines with the person\'s own record, as the person does, and is refused by one its own sets do not reach', async () => {
      const ownTree = async () => {
        const doc = await ownMade('member');
        const line = await ownMade('member', LINE, { doc });
        return { doc, rows: [[LINE, line], [SUB, await ownMade('member', SUB, { line })]] as Array<[string, string]> };
      };
      const { doc, rows } = await ownTree();
      const answer = await agentDelete(EXTRA.agentKey.name, DOC, doc);
      for (const [object, id] of [[DOC, doc], ...rows]) expect(await read(object, id), `${object}/${id}: ${String(answer.message)}`).toBeNull();
      // The agent stands on the delete grant, which reaches no line; the person's key does.
      const second = await ownTree();
      expect(await agentDelete(EXTRA.agentDeletes.name, DOC, second.doc)).toMatchObject({ code: 'PERMISSION_DENIED' });
      await nothingRemoved([DOC, second.doc], ...second.rows);
      // [#46791] A colleague's line goes with the person's own document, for the agent as for the person,
      // under a ceiling that carries the key and under the one an assistant connected with write access has.
      for (const ceiling of [EXTRA.agentKey.name, 'mcp_agent_data_write']) {
        const third = await ownTree();
        const theirs = await seed(SUB, { name: 'A colleague\'s', line: third.rows[0][1] });
        const taken = await agentDelete(ceiling, DOC, third.doc);
        for (const [object, id] of [[DOC, third.doc], ...third.rows, [SUB, theirs]]) {
          expect(await read(object, id), `${ceiling}, ${object}/${id}: ${String(taken.message)}`).toBeNull();
        }
      }
      // The person's own key still says whose document it is.
      const colleagues = await newDoc('colleague');
      expect(await agentDelete('mcp_agent_data_write', DOC, colleagues)).toMatchObject({ code: 'RECORD_NOT_FOUND' });
      await nothingRemoved([DOC, colleagues]);
    });
  });
});
