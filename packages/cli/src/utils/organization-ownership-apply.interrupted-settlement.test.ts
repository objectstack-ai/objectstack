// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The ADR-0131 D10 `--apply`, stopped at a write and run again: a re-run
 * finishes what the interrupted run began. Pinned for the two steps that
 * settle the stored copies of declared webhooks and declared sharing rules,
 * at EVERY write either step issues — the row under the declared name leaves
 * last, so the re-run finds what is still owed.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { buildOrganizationOwnershipPlan, inventoryDigest } from './organization-ownership-plan.js';
import {
  applyOrganizationOwnership,
  reviewedConflictsOf,
  type ApplyExecutor,
  type CeremonyCheckpoint,
  type CeremonyLedgerPort,
  type ColumnDropPort,
  type OrganizationOwnershipApplyReport,
} from './organization-ownership-apply.js';

// Pay the first load of what the source under test reaches through dynamic
// `import()`s at MODULE LOAD, outside the clocked cases.
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/runtime';
import '@objectstack/service-datasource';
import '@objectstack/spec/automation';
import '@objectstack/spec/migrations';

const ORG = 'org_default';
const PKG = 'com.example.app';
const WEBHOOKS = ['task_changed', 'deal_won', 'lead_scored', 'lead_lost'].map((name) => ({
  name, packageId: PKG, object: 'crm_deal',
  definition: { name, label: name, object: 'crm_deal', triggers: ['create'], url: `https://hooks.example/${name}`, method: 'POST', timeoutMs: 30_000, isActive: true },
}));
const RULES = ['share_a', 'share_b'];

let db: Database.Database;
/** Every write the ceremony issued, in order. */
let writes: string[];
/** Refuse the write this answers true for, before it reaches the database. */
let refuse: (sql: string, params: readonly unknown[]) => boolean;

const executor = (): ApplyExecutor => ({
  dialect: 'sqlite',
  client: 'better-sqlite3',
  async query(sql, params = []) {
    return db.prepare(sql).all(...(params as unknown[])) as Record<string, unknown>[];
  },
  async execute(sql, params = []) {
    if (refuse(sql, params)) throw new Error('refused by the test');
    writes.push(sql);
    db.prepare(sql).run(...(params as unknown[]));
  },
});

const columnDrops: ColumnDropPort = {
  async drop(columns) {
    return columns.map(({ table, column }) => {
      db.exec(`ALTER TABLE "${table}" DROP COLUMN "${column}"`);
      return { table, column, outcome: 'dropped' as const };
    });
  },
};

type Ledger = CeremonyLedgerPort & { stored: CeremonyCheckpoint | null };
function ledger(): Ledger {
  const l: Ledger = {
    stored: null,
    async read() {
      return l.stored ? (JSON.parse(JSON.stringify(l.stored)) as CeremonyCheckpoint) : null;
    },
    async write(checkpoint) {
      l.stored = JSON.parse(JSON.stringify(checkpoint)) as CeremonyCheckpoint;
    },
  };
  return l;
}

async function apply(l: Ledger): Promise<OrganizationOwnershipApplyReport> {
  const posture = 'single';
  const database = 'fixture.db';
  const reviewed = await buildOrganizationOwnershipPlan({ reader: executor(), posture, database });
  return applyOrganizationOwnership({
    executor: executor(),
    posture,
    database,
    reviewedPlan: {
      file: 'plan.json', generatedAt: reviewed.generatedAt, database, inventoryDigest: inventoryDigest(), posture,
      conflicts: reviewedConflictsOf(reviewed),
    },
    catalog: { async resolve() { return undefined; } },
    declaredWebhooks: { async list() { return WEBHOOKS; } },
    declaredSharingRules: { async rules() { return RULES.map((name) => ({ name, refused: null, packageId: PKG })); } },
    door: { async save(type, name) { throw new Error(`no environment save is expected here (${type} ${name})`); } },
    templates: { async find() { return undefined; } },
    forms: { async list() { return []; } },
    lock: { async verdict() { return { editable: true }; } },
    columnDrops,
    ledger: l,
    now: () => new Date('2026-10-19T00:00:00Z'),
  });
}

const rows = (sql: string): Record<string, unknown>[] => db.prepare(sql).all() as Record<string, unknown>[];

function insert(table: string, row: Record<string, unknown>): void {
  const keys = Object.keys(row);
  db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => row[k]));
}

function webhook(id: string, name: string, over: Record<string, unknown> = {}): void {
  const envelope = { name, label: name, object: 'crm_deal', triggers: ['create'], url: `https://hooks.example/${name}`, method: 'POST', _packageId: PKG };
  insert('sys_webhook', {
    id, organization_id: ORG, name, label: name, object_name: 'crm_deal', triggers: '["create"]', url: envelope.url,
    method: 'post', description: null, active: 1, definition_json: JSON.stringify(envelope), managed_by: 'package', customized: 0, ...over,
  });
}

function rule(id: string, name: string, over: Record<string, unknown> = {}): void {
  insert('sys_sharing_rule', { id, organization_id: ORG, name, object_name: 'crm_deal', managed_by: 'package', customized: 1, ...over });
}

const grant = (id: string, sourceId: string): void =>
  insert('sys_record_share', { id, organization_id: ORG, object_name: 'crm_deal', record_id: 'deal_1', source: 'rule', source_id: sourceId });

function createDatabase(): void {
  db?.close();
  db = new Database(':memory:');
  writes = [];
  refuse = () => false;
  db.exec(`
    CREATE TABLE sys_organization (id TEXT PRIMARY KEY, slug TEXT);
    INSERT INTO sys_organization VALUES ('${ORG}', 'default');
    CREATE TABLE crm_deal (id TEXT PRIMARY KEY, organization_id TEXT, name TEXT);
    INSERT INTO crm_deal VALUES ('deal_1', '${ORG}', 'Acme');
    CREATE TABLE sys_metadata_activation (id TEXT PRIMARY KEY, created_at TEXT, updated_at TEXT, metadata_type TEXT,
      name TEXT, package_id TEXT, active INTEGER DEFAULT 1);
    CREATE TABLE sys_webhook (id TEXT PRIMARY KEY, organization_id TEXT, name TEXT, label TEXT, object_name TEXT,
      triggers TEXT, url TEXT, method TEXT, description TEXT, active INTEGER, definition_json TEXT, headers_secret TEXT,
      signing_secret TEXT, managed_by TEXT, customized INTEGER);
    CREATE TABLE sys_http_delivery (id TEXT PRIMARY KEY, organization_id TEXT, source TEXT, ref_id TEXT);
    CREATE TABLE sys_secret (id TEXT PRIMARY KEY, organization_id TEXT, namespace TEXT, ciphertext TEXT);
    CREATE TABLE sys_sharing_rule (id TEXT PRIMARY KEY, organization_id TEXT, name TEXT, object_name TEXT, managed_by TEXT,
      customized INTEGER, package_id TEXT, active INTEGER);
    CREATE TABLE sys_record_share (id TEXT PRIMARY KEY, organization_id TEXT, object_name TEXT, record_id TEXT, source TEXT, source_id TEXT);
  `);
}

/** Everything the two steps own, without the minted switch-row ids. */
const settled = (): Record<string, unknown> => ({
  switches: rows(`SELECT metadata_type, name, package_id, active FROM sys_metadata_activation ORDER BY metadata_type, name`),
  webhooks: rows(`SELECT id, name, url, managed_by, customized, definition_json, signing_secret FROM sys_webhook ORDER BY id`),
  deliveries: rows(`SELECT id, ref_id FROM sys_http_delivery ORDER BY id`),
  secrets: rows(`SELECT id FROM sys_secret ORDER BY id`),
  rules: rows(`SELECT id, name, managed_by, customized FROM sys_sharing_rule ORDER BY id`),
  grants: rows(`SELECT id, source_id FROM sys_record_share ORDER BY id`),
});

/** Stop a fresh run of `seed` at each write it issues in turn, re-run it, and compare with the run nothing stopped. */
async function stoppedAtEachWrite(seed: () => void): Promise<{ clean: Record<string, unknown>; issued: string[]; unfinished: string[] }> {
  createDatabase();
  seed();
  expect((await apply(ledger())).complete).toBe(true);
  const clean = settled();
  const issued = [...writes];
  const unfinished: string[] = [];
  for (let stop = 0; stop < issued.length; stop++) {
    createDatabase();
    seed();
    refuse = () => writes.length === stop;
    const l = ledger();
    await expect(apply(l)).rejects.toThrow('refused by the test');
    refuse = () => false;
    const again = await apply(l);
    const same = JSON.stringify(settled()) === JSON.stringify(clean);
    if (!again.complete || again.blocking !== 0 || !same) unfinished.push(`${stop}: ${issued[stop]}`);
  }
  return { clean, issued, unfinished };
}

beforeEach(createDatabase);
afterEach(() => db.close());

describe('organization-ownership --apply: a re-run finishes what an interrupted run began', () => {
  it('⭐ declared webhooks: stopped at any write, the re-run ends where an uninterrupted run ends', async () => {
    const { clean, issued, unfinished } = await stoppedAtEachWrite(() => {
      insert('sys_secret', { id: 'sec_1', organization_id: ORG, namespace: 'sys_webhook', ciphertext: 'c' });
      webhook('whk_edited', 'lead_scored', { url: 'https://hooks.example/moved', customized: 1 });
      webhook('whk_edited_too', 'lead_lost', { url: 'https://hooks.example/moved-too', customized: 1 });
      webhook('whk_pristine', 'task_changed', { signing_secret: 'secret:sec_1' });
      webhook('whk_switched', 'deal_won', { active: 0, customized: 1 });
      for (const id of ['whk_edited', 'whk_pristine', 'whk_switched']) {
        insert('sys_http_delivery', { id: `dlv_${id}`, organization_id: ORG, source: 'webhook', ref_id: id });
      }
    });
    expect(clean.switches).toEqual([
      { metadata_type: 'webhook', name: 'deal_won', package_id: PKG, active: 0 },
      { metadata_type: 'webhook', name: 'lead_lost', package_id: PKG, active: 0 },
      { metadata_type: 'webhook', name: 'lead_scored', package_id: PKG, active: 0 },
    ]);
    expect(clean.webhooks).toMatchObject([{ id: 'whk_edited', name: 'lead_scored_custom' }, { id: 'whk_edited_too', name: 'lead_lost_custom' }]);
    expect(clean.secrets).toEqual([]);
    expect(issued.filter((w) => /sys_webhook|sys_metadata_activation|sys_secret|sys_http_delivery/.test(w)).length).toBeGreaterThanOrEqual(10);
    expect(unfinished).toEqual([]);
  });

  it('⭐ declared sharing rules, two copies: stopped at any write, the re-run ends where an uninterrupted run ends', async () => {
    const { clean, issued, unfinished } = await stoppedAtEachWrite(() => {
      rule('srule_a', 'share_a');
      rule('srule_b', 'share_b');
      grant('grant_a', 'srule_a');
      grant('grant_b', 'srule_b');
      grant('grant_name_a', 'share_a');
      grant('grant_name_b', 'share_b');
    });
    expect(clean.switches).toEqual(RULES.map((name) => ({ metadata_type: 'sharing_rule', name, package_id: PKG, active: 0 })));
    expect(clean.rules).toMatchObject([{ id: 'srule_a', name: 'share_a_custom' }, { id: 'srule_b', name: 'share_b_custom' }]);
    expect(clean.grants).toEqual([{ id: 'grant_a', source_id: 'srule_a' }, { id: 'grant_b', source_id: 'srule_b' }]);
    expect(issued.length).toBeGreaterThanOrEqual(6);
    expect(unfinished).toEqual([]);
  });

  it('⭐ a stored rule that was switched off: stopped at any write, its switch is the declaration\'s and no grant is left', async () => {
    const { clean, unfinished } = await stoppedAtEachWrite(() => {
      rule('srule_a', 'share_a', { customized: 0, active: 0 });
      grant('grant_a', 'srule_a');
    });
    expect(clean).toMatchObject({ switches: [{ metadata_type: 'sharing_rule', name: 'share_a', package_id: PKG, active: 0 }], rules: [], grants: [] });
    expect(unfinished).toEqual([]);
  });

  it('stored copies of a rule that differ: stopped at any write, the re-run writes no switch either and keeps the grants', async () => {
    const { clean, unfinished } = await stoppedAtEachWrite(() => {
      rule('srule_a_on', 'share_a', { customized: 0, active: 1 });
      rule('srule_b_off', 'share_a', { customized: 0, active: 0 });
      grant('grant_a', 'srule_a_on');
    });
    expect(clean).toMatchObject({ switches: [], rules: [], grants: [{ id: 'grant_a', source_id: 'share_a' }] });
    expect(unfinished).toEqual([]);
  });
});
