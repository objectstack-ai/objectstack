// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D5] Two servers over one real database, both storing a grant to a
 * business unit as one row, and the points of a pass at which a test makes
 * another transaction step in.
 *
 * Each server is `bootServer` (`rule-pass.testkit.ts`): its own engine, its own
 * connections and its own copy of the plugin's modules. The hooks that follow a
 * record's own write are off unless `recordHooks` asks for them, so that a test of
 * a pass sees what the pass did.
 *
 * `.testkit.ts`, not `.test.ts`: it holds no assertions and is not collected as
 * a suite. Only tests import it, so it is never bundled into `dist`.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SqlDriver } from '@objectstack/driver-sql';

import { SysSharingRulePass } from '../objects/sys-sharing-rule-pass.object.js';
import { RulePassProgress } from '../rule-pass-progress.js';
import { SHARING_RULE_HOOK_PACKAGE } from '../rule-hooks.js';
import type { DeclaredSharingRule } from '../declared-sharing-rules.js';
import type { RecordUnitWaits } from '../unit-rule-rows.js';
import { bootServer, DEAL, freshModules, ORG, SYSTEM, type Server } from './rule-pass.testkit.js';

export const UNIT = 'bu_sales';
export const RULE = 'srule_open';
export const DECLARED = 'declared_open';

/** One database a test runs on. The SQLite one always runs, the others where their address is set. */
export interface Database {
  readonly id: 'sqlite' | 'postgres' | 'mysql';
  readonly url?: string;
}

export const DATABASES: readonly Database[] = [
  { id: 'sqlite', url: 'file' },
  { id: 'postgres', url: process.env.OS_TEST_POSTGRES_URL },
  { id: 'mysql', url: process.env.OS_TEST_MYSQL_URL },
];

async function onServer(database: Database, statement: string): Promise<void> {
  const server = new SqlDriver({ client: database.id === 'mysql' ? 'mysql2' : 'pg', connection: database.url } as never);
  try {
    await server.execute(statement);
  } finally {
    await server.disconnect();
  }
}

/** An empty space of its own in `database`: the connection to it, and how it is dropped. */
async function spaceIn(database: Database): Promise<{ config: Record<string, unknown>; drop: () => Promise<void> }> {
  const space = `unit_pass_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  if (database.id === 'sqlite') {
    const dir = mkdtempSync(path.join(tmpdir(), 'unit-rule-pass-'));
    return {
      // No wait for a held file: both servers share this process, so the holder could not go on meanwhile.
      config: {
        client: 'better-sqlite3', connection: { filename: path.join(dir, 'one.db') }, useNullAsDefault: true,
        pool: { min: 1, max: 1, afterCreate: (db: any, done: (err: unknown, db: unknown) => void) => { db.pragma('busy_timeout = 0'); done(null, db); } },
      },
      drop: async () => { rmSync(dir, { recursive: true, force: true }); },
    };
  }
  if (database.id === 'postgres') {
    await onServer(database, `CREATE SCHEMA ${space}`);
    return {
      config: { client: 'pg', connection: database.url, searchPath: [space] },
      drop: () => onServer(database, `DROP SCHEMA IF EXISTS ${space} CASCADE`),
    };
  }
  await onServer(database, `CREATE DATABASE ${space}`);
  const target = new URL(database.url!);
  target.pathname = `/${space}`;
  return {
    config: { client: 'mysql2', connection: target.toString() },
    drop: () => onServer(database, `DROP DATABASE IF EXISTS ${space}`),
  };
}

type DriverFind = (object: string, query: any, options?: any) => Promise<any[]>;

export interface UnitServer extends Server {
  /**
   * Run `step` once at a point of the next page that settles records of {@link DEAL}:
   * `before` it locks them, or `after`, when it holds the rule and them. On SQLite
   * a page holds the whole file from its first lock, the rule's, so `before` is there.
   */
  atRecordLock(when: 'before' | 'after', step: () => Promise<unknown>): void;
  /** Run `step` once in the next page, before it asks for the row that orders the rule. */
  atRuleLock(step: () => Promise<unknown>): void;
}

export interface UnitDatabaseOptions {
  readonly declared?: DeclaredSharingRule[];
  readonly organizations?: string[];
  readonly patienceMs?: number;
  /** `false`: the servers store person rows, as every deployment does today. */
  readonly unitRows?: boolean;
  /**
   * [ADR-0172] Serve the rules that take their unit from the record, with these waits, and
   * bind the hooks that follow a save on every object they may name.
   */
  readonly recordUnits?: RecordUnitWaits;
  /** `true`: the write of a record is followed by its rules, as in the product. */
  readonly recordHooks?: boolean;
}

export async function bootUnitDatabase(database: Database, options: UnitDatabaseOptions = {}) {
  const { config, drop } = await spaceIn(database);
  const servers: UnitServer[] = [];
  const boot = async (extra: UnitDatabaseOptions = {}): Promise<UnitServer> => {
    const wanted = { ...options, ...extra };
    const modules = await freshModules();
    const server = await bootServer(config, modules, { declared: wanted.declared, organizations: wanted.organizations });
    server.ql.registerObject(SysSharingRulePass as never);
    await server.ql.syncObjectSchema(SysSharingRulePass.name);
    if (wanted.recordHooks !== true) {
      server.ql.unregisterHooksByPackage(SHARING_RULE_HOOK_PACKAGE);
      // Rebinding, which every rule write does, would bring them back.
      (server.ql as any).registerHook = ((register) => (event: string, handler: unknown, opts: any) =>
        (opts?.packageId === SHARING_RULE_HOOK_PACKAGE ? undefined : register(event, handler, opts)))(server.ql.registerHook.bind(server.ql) as any);
    }
    server.rules.keepRulePasses(new RulePassProgress(server.ql as never));
    if (wanted.unitRows !== false) {
      server.rules.storeUnitRows({ patienceMs: wanted.patienceMs ?? 10_000, recordUnits: wanted.recordUnits });
      if (wanted.recordUnits) server.modules.bindRecordUnitHooks(server.ql as never, server.rules);
    }

    const steps: { rule?: () => Promise<unknown>; before?: () => Promise<unknown>; after?: () => Promise<unknown> } = {};
    const driver = server.driver as unknown as { find: DriverFind };
    const find = driver.find.bind(server.driver);
    driver.find = async (object, query, opts) => {
      if (opts?.skipLockedRows !== true) return find(object, query, opts);
      const take = (when: 'rule' | 'before' | 'after') => { const step = steps[when]; steps[when] = undefined; return step?.(); };
      if (object !== DEAL) await take('rule');
      if ((object === DEAL) !== (database.id === 'sqlite')) await take('before');
      const rows = await find(object, query, opts);
      if (object === DEAL) await take('after');
      return rows;
    };
    const unit: UnitServer = { ...server, atRecordLock: (when, step) => { steps[when] = step; }, atRuleLock: (step) => { steps.rule = step; } };
    servers.push(unit);
    return unit;
  };
  const one = await boot();
  const create = (object: string, row: Record<string, unknown>) => one.driver.create(object, row as never);
  const read = async (object: string, where: Record<string, unknown> = {}): Promise<Array<Record<string, any>>> =>
    one.driver.find(object, { object, where } as never) as never;

  return {
    config,
    one,
    boot,
    create,
    read,
    /** A unit of {@link ORG} with `people` members, written straight to the store. */
    async unit(people: number, id = UNIT, organization = ORG) {
      await create('sys_business_unit', { id, name: id, kind: 'department', active: true, parent_business_unit_id: null, organization_id: organization });
      for (let i = 0; i < people; i += 1) {
        await create('sys_business_unit_member', { id: `${id}_m${i}`, user_id: `${id}_u${i}`, business_unit_id: id, organization_id: organization });
      }
    },
    /** `count` records at `stage`, ids in order. */
    async deals(count: number, stage = 'open', { prefix = 'd', organization = ORG, unit = null as string | null } = {}) {
      const rows = Array.from({ length: count }, (_, i) => ({
        id: `${prefix}${String(i).padStart(5, '0')}`, stage, owner_id: 'u_owner', organization_id: organization, unit_id: unit,
      }));
      for (let i = 0; i < rows.length; i += 200) await one.driver.bulkCreate(DEAL, rows.slice(i, i + 200) as never);
      return rows.map((row) => row.id);
    },
    /** A stored rule, written straight to the store: no pass follows. */
    rule: (extra: Record<string, unknown> = {}) => create('sys_sharing_rule', {
      id: RULE, organization_id: ORG, name: 'open_deals', label: 'Open deals', object_name: DEAL,
      criteria_json: JSON.stringify({ stage: 'open' }), recipient_type: 'business_unit', recipient_id: UNIT,
      access_level: 'read', active: true, managed_by: 'admin', customized: false, ...extra,
    }),
    /** {@link rule}, taking its unit from the record. */
    unitFieldRule: (extra: Record<string, unknown> = {}) => create('sys_sharing_rule', {
      id: RULE, organization_id: ORG, name: 'open_deals', label: 'Open deals', object_name: DEAL,
      criteria_json: JSON.stringify({ stage: 'open' }), recipient_type: 'field', recipient_id: 'unit_id', recipient_expand_as: 'business_unit',
      access_level: 'read', active: true, managed_by: 'admin', customized: false, ...extra,
    }),
    /** The rows of one rule, by record. */
    async rowsOf(rule = RULE) {
      const rows = await read('sys_record_share', { source: 'rule', source_id: rule });
      return rows.sort((a, b) => (String(a.record_id) < String(b.record_id) ? -1 : 1));
    },
    /** Give the first server the table of the audit trail, which a deployment may leave out. */
    async keepAnAuditTrail(): Promise<void> {
      const text = (name: string) => ({ name, type: 'text', label: name });
      one.ql.registerObject({
        name: 'sys_audit_log', label: 'Audit', isSystem: true, systemFields: { tenant: false },
        fields: Object.fromEntries(['action', 'user_id', 'actor', 'object_name', 'tenant_id', 'metadata'].map((name) => [name, text(name)])),
      } as never);
      await one.ql.syncObjectSchema('sys_audit_log');
    },
    evaluate: (server: Server = one, rule = RULE) => server.rules.evaluateRule(rule, SYSTEM),
    /**
     * A write another transaction may refuse to share the file with: on SQLite it is
     * told so at once and sent again, as its caller would, for as long as it takes.
     * Elsewhere it waits.
     */
    async sent(write: () => Promise<unknown>): Promise<void> {
      for (;;) {
        try {
          await write();
          return;
        } catch (err: any) {
          if (database.id !== 'sqlite' || !/^(LOCK_CONFLICT|SQLITE_BUSY.*)$/.test(String(err?.code))) throw err;
          await new Promise((resolve) => { setTimeout(resolve, 20); });
        }
      }
    },
    async close() {
      for (const server of servers) await server.ql.destroy();
      await drop();
    },
  };
}

export type UnitDatabase = Awaited<ReturnType<typeof bootUnitDatabase>>;

export const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

export const declaredRule = (extra: Partial<DeclaredSharingRule> = {}): DeclaredSharingRule => ({
  name: DECLARED, label: 'Declared open', description: null, object: DEAL, criteria: { stage: 'open' },
  recipientType: 'business_unit', recipientId: UNIT, accessLevel: 'read', active: true, ...extra,
} as DeclaredSharingRule);
