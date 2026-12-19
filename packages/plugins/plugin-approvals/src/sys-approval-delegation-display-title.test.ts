// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record title of `sys_approval_delegation`, which declared a
 * `titleFormat` and no title pointer (#20044).
 *
 * ADR-0079 resolves a record's title as `nameField ?? displayNameField ??
 * derivation`, and an explicit `nameField` takes precedence over the
 * render-only `titleFormat`. With no pointer declared, the registry's
 * designate-only pass (`provisionPrimary(…, { synthesize: false })`) stamped
 * `nameField: 'id'` — the first title-eligible field — onto the registered
 * body, and a `/meta` read serves that stamp as if the author had written it.
 * A renderer honouring the order therefore drew the raw id as the record
 * page's H1.
 *
 * The object now points at `display_title`, a text formula that names the
 * two PEOPLE — each user's `name`, or `email` where it is blank — read one hop
 * through each `sys_user` lookup, not their raw ids (#40933: the header, the
 * create toast, the activity line and the phone card all read this title).
 * Through the real engine and the real `sys_user` this file asserts:
 *
 *  1. the body the registry holds after registration names `display_title`;
 *  2. a seeded row's H1 is "Delegator Name → Delegate Name", not either id,
 *     and the server-side accessor (`servedRecordTitle`) agrees;
 *  3. a row missing a title column is refused by the write path, so the
 *     formula never sees a NULL part (every title column is required);
 *  4. the formula reads the two users only through the hop, and only columns
 *     `sys_user` declares; a blank name falls back to the email;
 *  4b. both hops are read as the READER: a user the reader may not read, or
 *     one that no longer exists, leaves the title null and none of its name
 *     or email reaches the row;
 *  5. the formula adds no stored column, and no search companion column
 *     either — not even where pinyin search provisions one (a formula is
 *     never a companion source).
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import {
  ObjectQL,
  SEARCH_COMPANION_FIELD,
  provisionSearchCompanion,
  servedRecordTitle,
  resolveSearchCompanionSources,
} from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { resolveDisplayField } from '@objectstack/spec/data';
import { SysUser } from '@objectstack/platform-objects';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const SYS = { context: { isSystem: true } } as any;
const OBJECT = 'sys_approval_delegation';

/** A reader who is not SYSTEM: the shape every request's context has. */
const READER: ExecutionContext = { userId: 'usr_reader', tenantId: 'org_1' };

/** Every `record.<path>` the `display_title` expression reads, as written. */
function formulaReads(schema: { fields: Record<string, any> }): string[] {
  const source = schema.fields.display_title?.expression?.source;
  if (typeof source !== 'string') throw new Error('display_title carries no expression source');
  return [...new Set([...source.matchAll(/record\.([A-Za-z_][A-Za-z0-9_.]*)/g)].map((m) => m[1]))].sort();
}

describe('[#20044] sys_approval_delegation resolves a real record title under ADR-0079 order', () => {
  let engine: ObjectQL;
  let driver: SqlDriver;
  let alice: string;
  let bob: string;
  /** The `sys_user` ids a reader that is not SYSTEM may read. */
  const readable = new Set<string>();
  const user = async (name: string, email: string): Promise<string> =>
    String((await engine.insert('sys_user', { name, email }, SYS)).id);

  beforeAll(async () => {
    engine = new ObjectQL();
    driver = new SqlDriver({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
    });
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject(SysUser as any, 'com.objectstack.test.20044');
    engine.registry.registerObject(SysApprovalDelegation as any, 'com.objectstack.test.20044');
    await engine.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(engine);
    // Row-level security on `sys_user` for a reader that is not SYSTEM: the ids in `readable`.
    engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
      if (ctx.object === 'sys_user' && ['find', 'findOne'].includes(ctx.operation) && !ctx.context?.isSystem) {
        const scoped = { id: { $in: [...readable] } };
        ctx.ast = { ...(ctx.ast ?? {}), where: ctx.ast?.where ? { $and: [ctx.ast.where, scoped] } : scoped };
      }
      await next();
    });
    alice = await user('Alice Liddell', 'alice@example.com');
    bob = await user('Bob Kinney', 'bob@example.com');
  });

  beforeEach(() => readable.clear());

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('the registered body points at display_title, a text formula — not the id the designation pass stamped', () => {
    const registered = engine.registry.getObject(OBJECT) as any;
    expect(registered.nameField).toBe('display_title');
    expect(registered.displayNameField).toBe('display_title');
    expect(resolveDisplayField(registered)).toBe('display_title');
    expect(registered.fields.display_title?.type).toBe('formula');
    expect(registered.fields.display_title?.returnType).toBe('text');
  });

  it('the H1 names the delegator and the delegate, not their ids', async () => {
    const registered = engine.registry.getObject(OBJECT) as any;
    const created = await engine.insert(OBJECT, { delegator_id: alice, delegate_id: bob }, SYS);
    // The write response carries the title too (read-your-write): the create toast.
    expect(created.display_title).toBe('Alice Liddell → Bob Kinney');
    const row = await engine.findOne(OBJECT, { where: { id: created.id } }, SYS);
    expect(row).not.toBeNull();

    const h1 = row![resolveDisplayField(registered)!];
    expect(h1).toBe('Alice Liddell → Bob Kinney');
    for (const id of [row!.id, alice, bob]) expect(h1).not.toContain(String(id));
    // The row still holds the foreign KEYS; only the title reads through them.
    expect(row!.delegator_id).toBe(alice);
    expect(row!.delegate_id).toBe(bob);
    expect(servedRecordTitle(registered, row!)).toBe('Alice Liddell → Bob Kinney');
  });

  it('a user whose stored name is blank is named by their email', async () => {
    // `name` is required at the write door, so a nameless user is a row written past it.
    const nameless = await user('Placeholder', 'no-name@example.com');
    await driver.getKnex()('sys_user').where({ id: nameless }).update({ name: '  ' });
    const created = await engine.insert(OBJECT, { delegator_id: alice, delegate_id: nameless }, SYS);
    expect(created.display_title).toBe('Alice Liddell → no-name@example.com');
  });

  describe('both hops are read as the reader', () => {
    it('users the reader may read are named for that reader', async () => {
      const created = await engine.insert(OBJECT, { delegator_id: alice, delegate_id: bob }, SYS);
      readable.add(alice).add(bob);
      const row = await engine.findOne(OBJECT, { where: { id: created.id } }, { context: READER });
      expect(row!.display_title).toBe('Alice Liddell → Bob Kinney');
    });

    it('a user the reader may not read leaves the title null, and nothing of that user reaches the row', async () => {
      const carol = await user('Carol Hidden', 'carol.hidden@example.com');
      const created = await engine.insert(OBJECT, { delegator_id: alice, delegate_id: carol }, SYS);
      readable.add(alice);
      // The reader's own read of that user returns nothing…
      expect(await engine.find('sys_user', { where: { id: carol } }, { context: READER })).toEqual([]);
      // …so the title over it has no value, and neither the name nor the email leaks.
      const row = await engine.findOne(OBJECT, { where: { id: created.id } }, { context: READER });
      expect(row!.display_title).toBeNull();
      expect(JSON.stringify(row)).not.toContain('Carol Hidden');
      expect(JSON.stringify(row)).not.toContain('carol.hidden@example.com');
      // SYSTEM reads the user directly, so it reads the name through the hop.
      expect((await engine.findOne(OBJECT, { where: { id: created.id } }, SYS))!.display_title).toBe('Alice Liddell → Carol Hidden');
    });

    it('a delegation whose user no longer exists has no title, never one computed in its place', async () => {
      const created = await engine.insert(OBJECT, { delegator_id: alice, delegate_id: 'usr_gone' }, SYS);
      const row = await engine.findOne(OBJECT, { where: { id: created.id } }, SYS);
      expect(row!.display_title).toBeNull();
    });
  });

  it('a row missing a title column is refused, so the formula never sees a NULL part', async () => {
    for (const [omit, keep] of [['delegator_id', { delegate_id: bob }], ['delegate_id', { delegator_id: alice }]] as const) {
      await expect(engine.insert(OBJECT, keep, SYS)).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
        fields: expect.arrayContaining([expect.objectContaining({ field: omit, code: 'required' })]),
      });
    }
  });

  it('the formula reads both users only through the hop, and only columns sys_user declares', () => {
    const fields = SysApprovalDelegation.fields as Record<string, any>;
    // Neither id is read bare: a bare read beside a traversal is refused.
    expect(formulaReads(SysApprovalDelegation as any)).toEqual([
      'delegate_id.email', 'delegate_id.name', 'delegator_id.email', 'delegator_id.name',
    ]);
    const userFields = (SysUser as any).fields;
    for (const column of ['delegator_id', 'delegate_id']) {
      expect(fields[column].reference, column).toBe('sys_user');
      expect(fields[column].required, column).toBe(true);
    }
    for (const column of ['name', 'email']) expect(userFields[column], `sys_user.${column}`).toBeDefined();
  });

  it('adds no stored column: the formula is computed on read', async () => {
    const columns = Object.keys(await driver.getKnex()(OBJECT).columnInfo());
    expect(columns).toContain('delegator_id');
    expect(columns).not.toContain('display_title');
  });

  it('provisions no search companion column, even where pinyin search is on', () => {
    // The companion (`__search`) is a real column fed by the title field. A
    // registry provisions it only where pinyin search is on, by running
    // `provisionSearchCompanion` over the body it has just designated, so run
    // that step over the registered body. A formula title is never a source.
    const registered = engine.registry.getObject(OBJECT) as any;
    expect(resolveSearchCompanionSources(registered)).toEqual([]);
    expect(provisionSearchCompanion(registered).fields[SEARCH_COMPANION_FIELD]).toBeUndefined();
  });
});
