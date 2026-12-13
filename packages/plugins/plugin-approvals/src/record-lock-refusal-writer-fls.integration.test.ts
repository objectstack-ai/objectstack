// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#23618] The record lock's per-row refusal names the record by a title the
 * WRITER may be served, or by the object's label alone.
 *
 * ## The contract
 *
 * The refusal (`RECORD_LOCKED`, #18153) names the record from the engine's
 * update pre-image (`ctx.previous`). That pre-image is the row as STORED — a raw
 * driver read (`readUpdatePriorRow` in `@objectstack/objectql`), shaped to the
 * declared columns and narrowed by no caller's field-level security. The
 * sentence is served to the writer, so it answers to the rule every other
 * approval-path title answers to (`payload-redaction.ts`, #10749: keyed on the
 * caller): the served-fields answer (`resolveReadableSnapshotFields`, readable
 * and not masked for this caller), asked as the writer, with the writer's own
 * execution envelope — the one riding on the operation — never one rebuilt from
 * the hook session. A display field the writer may not be served gives no
 * title: the sentence degrades to the object's label, ⛔ never to the id.
 *
 * ## What this pins
 *
 * Driven end to end — real `ObjectQL`, real sqlite driver, the real
 * `beforeUpdate` hook — with a field-visibility source in place of
 * `plugin-security`'s:
 *
 *  (a) a writer who may not read the display field is refused without the
 *      title, on a by-id write and on a predicate write (the per-row dispatch);
 *  (a-masked) a display field served MASKED to the writer is withheld the same
 *      way (#20964);
 *  (b) the control: a writer who may read the field is told the title;
 *  (c) one ask per refusal, made with the writer's own envelope, and none for
 *      a write the lock does not refuse.
 *
 * `RECORD_LOCKED` / 409 is asserted on every refusal: the wire vocabulary does
 * not move (ADR-0112).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { bindApprovalLockHook, bindDetailRowLockHook } from './lifecycle-hooks.js';
import type { FieldVisibilitySource } from './payload-redaction.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
/** The writer's envelope carries `permissions`, which the hook session does not. */
const asUser = (userId: string) => ({ userId, positions: [], permissions: [`grant_${userId}`] }) as any;

/** May not read the display field. */
const RESTRICTED = 'u_restricted';
/** Served the display field MASKED: readable, not queryable (#20964). */
const MASKED = 'u_masked';
/** May read every field (the control). */
const WRITER = 'u_writer';

const TITLE = 'Acme secret renewal';
const LOCKED_SENTENCE = 'is locked while an approval is in progress, and cannot be edited until that approval is complete';

const OPPORTUNITY = {
  name: 'opportunity',
  label: 'Opportunity',
  nameField: 'name',
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    name: { name: 'name', type: 'text' as const },
    amount: { name: 'amount', type: 'number' as const },
    approval_status: { name: 'approval_status', type: 'text' as const },
  },
};

const APPROVAL_REQUEST = {
  name: 'sys_approval_request',
  label: 'Approval Request',
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    object_name: { name: 'object_name', type: 'text' as const },
    record_id: { name: 'record_id', type: 'text' as const },
    status: { name: 'status', type: 'text' as const },
    flow_run_id: { name: 'flow_run_id', type: 'text' as const },
    node_config_json: { name: 'node_config_json', type: 'text' as const },
  },
};

const ALL = ['id', 'name', 'amount', 'approval_status'];
/** writer → [readable, queryable] on `opportunity`. */
const ANSWERS: Record<string, [string[], string[]]> = {
  [RESTRICTED]: [['id', 'amount', 'approval_status'], ['id', 'amount', 'approval_status']],
  [MASKED]: [ALL, ['id', 'amount', 'approval_status']],
  [WRITER]: [ALL, ALL],
};

interface Ask { object: string; userId?: string; permissions?: unknown }

/** Stands in for `plugin-security`: the system context reads every field, as its `isSystem` bypass does. */
function makeVisibility(): FieldVisibilitySource & { calls: Ask[] } {
  const calls: Ask[] = [];
  const answer = (context: any, which: 0 | 1) => {
    if (context?.isSystem) return ALL;
    return ANSWERS[String(context?.userId ?? '')]?.[which] ?? [];
  };
  return {
    calls,
    async getReadableFields(object: string, context?: any) {
      calls.push({ object, userId: context?.userId, permissions: context?.permissions });
      return answer(context, 0);
    },
    async getQueryableFields(_object: string, context?: any) {
      return answer(context, 1);
    },
  };
}

describe('[#23618] the RECORD_LOCKED refusal names the record from what its writer may read', () => {
  let engine: ObjectQL;
  let vis: ReturnType<typeof makeVisibility>;
  let lockedId: string;
  let freeId: string;

  afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  beforeEach(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
    }), true);
    await engine.init();
    for (const o of [OPPORTUNITY, APPROVAL_REQUEST]) {
      engine.registry.registerObject(o as any, 'com.objectstack.test.23618');
    }
    await engine.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(engine);

    lockedId = String((await engine.insert('opportunity', { name: TITLE, amount: 100 }, { context: SYSTEM } as any)).id);
    freeId = String((await engine.insert('opportunity', { name: 'Unlocked deal', amount: 5 }, { context: SYSTEM } as any)).id);
    await engine.insert('sys_approval_request', {
      object_name: 'opportunity', record_id: lockedId, status: 'pending', flow_run_id: 'run_1',
      node_config_json: JSON.stringify({ lockRecord: true, approvalStatusField: 'approval_status' }),
    }, { context: SYSTEM } as any);

    vis = makeVisibility();
    bindApprovalLockHook(engine as any, { warn: () => {}, info: () => {} }, () => vis);
  });

  async function refusal(writer: string, options: Record<string, unknown> = { where: { id: lockedId } }): Promise<any> {
    let thrown: any = null;
    try {
      await engine.update('opportunity', { amount: 999 }, { ...options, context: asUser(writer) } as any);
    } catch (e) { thrown = e; }
    expect(thrown, `${writer} was not refused`).not.toBeNull();
    expect(thrown.code).toBe('RECORD_LOCKED');
    expect(thrown.statusCode).toBe(409);
    return thrown;
  }

  it('(a) a writer who may not read the display field is refused without the title — by-id write', async () => {
    const thrown = await refusal(RESTRICTED);
    expect(thrown.message).toBe(`RECORD_LOCKED: This Opportunity ${LOCKED_SENTENCE}`);
    expect(thrown.message).not.toContain(TITLE);
    expect(thrown.message).not.toContain(lockedId);
  });

  it('(a) …and on a predicate write, where the hook runs once per matched row', async () => {
    const thrown = await refusal(RESTRICTED, { where: { amount: 100 }, multi: true });
    expect(thrown.message).toBe(`RECORD_LOCKED: This Opportunity ${LOCKED_SENTENCE}`);
    expect(thrown.message).not.toContain(TITLE);
  });

  it('(a-masked) a display field served MASKED to the writer is withheld the same way (#20964)', async () => {
    const thrown = await refusal(MASKED);
    expect(thrown.message).toBe(`RECORD_LOCKED: This Opportunity ${LOCKED_SENTENCE}`);
    expect(thrown.message).not.toContain(TITLE);
  });

  it('(b) control: a writer who may read the display field is told the title', async () => {
    const thrown = await refusal(WRITER);
    expect(thrown.message).toBe(`RECORD_LOCKED: Opportunity '${TITLE}' ${LOCKED_SENTENCE}`);
  });

  it('(c) one ask per refusal, with the writer\'s own envelope — and none for a write the lock does not refuse', async () => {
    vis.calls.length = 0;
    await engine.update('opportunity', { amount: 6 }, { where: { id: freeId }, context: asUser(RESTRICTED) } as any);
    expect(vis.calls).toEqual([]);

    await refusal(RESTRICTED);
    expect(vis.calls).toEqual([{ object: 'opportunity', userId: RESTRICTED, permissions: [`grant_${RESTRICTED}`] }]);
  });
});

/**
 * A locked record's refusal names it only by a field the writer may read.
 *
 * A column declared `internal: true`, or of a credential type, is one no
 * caller reads on any read path, so it never titles the refusal. When the
 * served-fields source cannot answer, the refusal names no title. A writer
 * refused a title still gets the same code, status and sentence, naming the
 * object's label.
 *
 * The stand-in source serves the writer every declared field (full
 * field-level access).
 */
describe('a locked record\'s refusal names it only by a field the writer may read', () => {
  const STORED = 'stored-value-7f3a';
  const ORDINARY_TITLE = 'Ordinary title';

  const fieldsOf = (extra: Record<string, unknown>) => ({
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    ...extra,
    amount: { name: 'amount', type: 'number' as const },
  });

  /** An explicit title pointer at an `internal: true` text column. */
  const INTERNAL_NAMED = {
    name: 'vault_entry', label: 'Vault Entry', nameField: 'code',
    fields: fieldsOf({ code: { name: 'code', type: 'text' as const, internal: true } }),
  };
  /** No pointer: the derivation lands on a name-ish column, which is `internal: true`. */
  const INTERNAL_DERIVED = {
    name: 'vault_token', label: 'Vault Token',
    fields: fieldsOf({ holder_name: { name: 'holder_name', type: 'text' as const, internal: true } }),
  };
  /** An explicit title pointer at a credential-typed column. */
  const CREDENTIAL_NAMED = {
    name: 'service_login', label: 'Service Login', nameField: 'passcode',
    fields: fieldsOf({ passcode: { name: 'passcode', type: 'password' as const } }),
  };
  /** The control: an ordinary display field. */
  const ORDINARY = {
    name: 'plain_deal', label: 'Plain Deal', nameField: 'name',
    fields: fieldsOf({ name: { name: 'name', type: 'text' as const } }),
  };
  /** A line under a locked master whose display field is `internal: true`. */
  const LINE = {
    name: 'vault_entry_line', label: 'Vault Entry Line',
    fields: {
      id: { name: 'id', type: 'text' as const, primaryKey: true },
      qty: { name: 'qty', type: 'number' as const },
      vault_entry: { name: 'vault_entry', type: 'master_detail' as const, reference: 'vault_entry' },
    },
  };

  const OBJECTS = [INTERNAL_NAMED, INTERNAL_DERIVED, CREDENTIAL_NAMED, ORDINARY, LINE, APPROVAL_REQUEST];

  type Mode = 'full' | 'throws' | 'no-answer' | 'none';
  let mode: Mode;
  let engine: ObjectQL;
  const locked: Record<string, string> = {};
  let lineId: string;

  /** Full field-level access for the writer, as the security service answers it. */
  const source = (): FieldVisibilitySource | undefined => {
    if (mode === 'none') return undefined;
    const every = (object: string) => Object.keys((OBJECTS.find((o) => o.name === object) as any)?.fields ?? {});
    return {
      async getReadableFields(object: string, context?: any) {
        if (mode === 'throws' && !context?.isSystem) throw new Error('field-visibility source unavailable');
        if (mode === 'no-answer' && !context?.isSystem) return undefined;
        return every(object);
      },
      async getQueryableFields(object: string) {
        return every(object);
      },
    };
  };

  afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  beforeEach(async () => {
    mode = 'full';
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
    }), true);
    await engine.init();
    for (const o of OBJECTS) engine.registry.registerObject(o as any, 'com.objectstack.test.lock-title-withheld');
    await engine.syncSchemas();
    await installDefaultOrganization(engine);

    const seeds: Array<[string, Record<string, unknown>]> = [
      ['vault_entry', { code: STORED, amount: 1 }],
      ['vault_token', { holder_name: STORED, amount: 1 }],
      ['service_login', { passcode: STORED, amount: 1 }],
      ['plain_deal', { name: ORDINARY_TITLE, amount: 1 }],
    ];
    for (const [object, row] of seeds) {
      locked[object] = String((await engine.insert(object, row, { context: SYSTEM } as any)).id);
      await engine.insert('sys_approval_request', {
        object_name: object, record_id: locked[object], status: 'pending', flow_run_id: `run_${object}`,
        node_config_json: JSON.stringify({ lockRecord: true }),
      }, { context: SYSTEM } as any);
    }
    lineId = String((await engine.insert('vault_entry_line', { qty: 1, vault_entry: locked.vault_entry }, { context: SYSTEM } as any)).id);

    bindApprovalLockHook(engine as any, { warn: () => {}, info: () => {} }, source);
    bindDetailRowLockHook(engine as any, { warn: () => {}, info: () => {} });
  });

  async function refused(write: () => Promise<unknown>): Promise<any> {
    let thrown: any = null;
    try { await write(); } catch (e) { thrown = e; }
    expect(thrown, 'the write was not refused').not.toBeNull();
    expect(thrown.code).toBe('RECORD_LOCKED');
    expect(thrown.statusCode).toBe(409);
    return thrown;
  }

  const update = (object: string, options: Record<string, unknown> = { where: { id: locked[object] } }) =>
    refused(() => engine.update(object, { amount: 2 }, { ...options, context: asUser(WRITER) } as any));

  const expectUntitled = (thrown: any, label: string) => {
    const sentence = `This ${label} ${LOCKED_SENTENCE}`;
    expect(thrown.message).toBe(`RECORD_LOCKED: ${sentence}`);
    expect(thrown.userMessage).toBe(sentence);
    expect(`${thrown.message} ${thrown.userMessage}`).not.toContain(STORED);
  };

  it('an internal display field named by the object gives no title — by-id update', async () => {
    expectUntitled(await update('vault_entry'), 'Vault Entry');
  });

  it('…nor on a predicate update, where the refusal is raised per matched row', async () => {
    expectUntitled(await update('vault_entry', { where: { amount: 1 }, multi: true }), 'Vault Entry');
  });

  it('an internal display field the object derives gives no title', async () => {
    expectUntitled(await update('vault_token'), 'Vault Token');
  });

  it('a credential-typed display field gives no title', async () => {
    expectUntitled(await update('service_login'), 'Service Login');
  });

  it('a line under a locked master is refused without the master\'s withheld title — update and delete', async () => {
    const opts = { where: { id: lineId }, context: asUser(WRITER) } as any;
    expectUntitled(await refused(() => engine.update('vault_entry_line', { qty: 3 }, opts)), 'Vault Entry');
    expectUntitled(await refused(() => engine.delete('vault_entry_line', opts)), 'Vault Entry');
  });

  it('a served-fields source that cannot answer gives no title', async () => {
    mode = 'throws';
    expectUntitled(await update('plain_deal'), 'Plain Deal');
  });

  it('a served-fields source that has no answer for the writer gives no title', async () => {
    mode = 'no-answer';
    expectUntitled(await update('plain_deal'), 'Plain Deal');
  });

  it('control: an ordinary display field still names the record', async () => {
    const thrown = await update('plain_deal');
    expect(thrown.message).toBe(`RECORD_LOCKED: Plain Deal '${ORDINARY_TITLE}' ${LOCKED_SENTENCE}`);
  });

  it('control: with no served-fields source wired, an ordinary display field still names the record', async () => {
    mode = 'none';
    const thrown = await update('plain_deal');
    expect(thrown.message).toBe(`RECORD_LOCKED: Plain Deal '${ORDINARY_TITLE}' ${LOCKED_SENTENCE}`);
  });

  it('with no served-fields source wired, a withheld display field still gives no title', async () => {
    mode = 'none';
    expectUntitled(await update('vault_entry'), 'Vault Entry');
    expectUntitled(await update('service_login'), 'Service Login');
  });
});
