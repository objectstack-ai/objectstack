// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The ADR-0131 D10 `--apply` on a database that already holds a settled clone
 * (`organization-ownership-settled-clones.ts`): a re-run finishes the clone
 * whose declaration has no switch row where the database proves what it is,
 * reports it where nothing does, and leaves every switch row as it stands —
 * whether or not the settlement is already in the ledger.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { buildOrganizationOwnershipPlan, inventoryDigest } from './organization-ownership-plan.js';
import {
  applyOrganizationOwnership,
  CEREMONY_STEPS,
  checkpointFromDetails,
  reviewedConflictsOf,
  type ApplyExecutor,
  type ApplyOptions,
  type CeremonyCheckpoint,
  type CeremonyLedgerPort,
  type ColumnDropPort,
  type OrganizationOwnershipApplyReport,
} from './organization-ownership-apply.js';
import { declaredPortsOf } from './organization-ownership-declared-ports.js';
import { cloneNameOf, clonedNamesOf } from './organization-ownership-settled-clones.js';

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
import '@objectstack/spec/migrations';
import '@objectstack/spec/automation';

const ORG = 'org_default';
const PKG = 'com.example.app';
type Declared = Awaited<ReturnType<NonNullable<ApplyOptions['declaredSharingRules']>['rules']>>[number];
const declaredRule = (name: string, over: Partial<Declared> = {}): Declared => ({ name, refused: null, packageId: PKG, object: 'crm_deal', ...over });
let declaredWebhooks: Array<{ name: string; packageId: string | null; active?: boolean }>;
let declaredRules: Declared[];

let db: Database.Database;
/** Every write the ceremony issued, in order. */
let writes: string[];

const executor = (): ApplyExecutor => ({
  dialect: 'sqlite',
  client: 'better-sqlite3',
  async query(sql, params = []) {
    return db.prepare(sql).all(...(params as unknown[])) as Record<string, unknown>[];
  },
  async execute(sql, params = []) {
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

async function apply(l: Ledger, posture = 'single', over: Partial<ApplyOptions> = {}): Promise<OrganizationOwnershipApplyReport> {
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
    declaredWebhooks: { async list() { return declaredWebhooks; } },
    declaredSharingRules: { async rules() { return declaredRules; } },
    door: { async save(type, name) { throw new Error(`no environment save is expected here (${type} ${name})`); } },
    templates: { async find() { return undefined; } },
    forms: { async list() { return []; } },
    lock: { async verdict() { return { editable: true }; } },
    columnDrops,
    ledger: l,
    now: () => new Date('2026-10-19T00:00:00Z'),
    ...over,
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

const grant = (id: string, sourceId: string, recipient: string): void =>
  insert('sys_record_share', { id, organization_id: ORG, object_name: 'crm_deal', record_id: 'deal_1', source: 'rule', source_id: sourceId, recipient_id: recipient });

function createDatabase(): void {
  db?.close();
  db = new Database(':memory:');
  writes = [];
  declaredWebhooks = [{ name: 'deal_won', packageId: PKG }];
  declaredRules = [declaredRule('share_a')];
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
      customized INTEGER, package_id TEXT);
    CREATE TABLE sys_record_share (id TEXT PRIMARY KEY, organization_id TEXT, object_name TEXT, record_id TEXT, source TEXT, source_id TEXT, recipient_id TEXT);
    CREATE TABLE sys_audit_log (id TEXT PRIMARY KEY, object_name TEXT, record_id TEXT, old_value TEXT, new_value TEXT);
  `);
}

/** A ledger that already records the ceremony as finished, by a run on this database while it held nothing to settle. */
async function finished(): Promise<Ledger> {
  const l = ledger();
  expect(await apply(l)).toMatchObject({ complete: true, blocking: 0 });
  writes = [];
  return l;
}

/** A ledger an earlier run left when it stopped at `at`. */
async function stoppedAt(at: 'declared-webhooks' | 'declared-rule-copies'): Promise<Ledger> {
  const l = await finished();
  for (const s of CEREMONY_STEPS.slice(CEREMONY_STEPS.indexOf(at))) delete l.stored!.completed[s];
  return l;
}

const switches = (): Record<string, unknown>[] => rows('SELECT metadata_type, name, package_id, active FROM sys_metadata_activation ORDER BY metadata_type, name');
const switchesLeft = (): unknown => rows('SELECT COUNT(*) AS n FROM sys_metadata_activation')[0]!.n;
const grants = (): Record<string, unknown>[] => rows('SELECT source_id, recipient_id FROM sys_record_share ORDER BY id');
const off = (type: string, name: string): Record<string, unknown> => ({ metadata_type: type, name, package_id: PKG, active: 0 });
const step = (report: OrganizationOwnershipApplyReport, name: string) => report.steps.find((s) => s.step === name)!;
/** The lines that report an undecided clone, in the warnings and in the step's notes: always the same ones. */
function undecided(report: OrganizationOwnershipApplyReport, name: 'declared-webhooks' | 'declared-rule-copies'): string[] {
  const lines = step(report, name).notes.filter((n) => n.includes('Nothing in the database says'));
  expect(report.warnings.filter((w) => w.includes('Nothing in the database says'))).toEqual(lines);
  return lines;
}
const clonedWebhook = (id: string, name: string, over: Record<string, unknown> = {}): void => webhook(id, name, { managed_by: 'admin', customized: 0, ...over });
const clonedRule = (id: string, name: string, over: Record<string, unknown> = {}): void => rule(id, name, { managed_by: 'admin', customized: 0, ...over });
/** A row the retired seeder wrote, which nobody edited. */
const seededRule = (id: string, name: string): void => rule(id, name, { customized: 0 });

beforeEach(createDatabase);
afterEach(() => db.close());

describe('organization-ownership --apply: a settled clone whose declaration has no switch row', () => {
  it('⭐ the settlement is in the ledger: a proven clone\'s declaration is switched off, its grants go, and the next run writes nothing', async () => {
    declaredRules.push(declaredRule('share_b'));
    const l = await finished();
    clonedWebhook('whk_1', 'deal_won_custom');
    clonedRule('srule_a', 'share_a_custom', { package_id: PKG });
    clonedRule('srule_b', 'share_b_custom_2');
    insert('sys_audit_log', { id: 'aud_1', object_name: 'sys_sharing_rule', record_id: 'srule_b', old_value: '{"customized":false}', new_value: '{"customized":true}' });
    grant('g1', 'share_a', 'declared_recipient');
    grant('g2', 'srule_a', 'own_recipient');

    const report = await apply(l);
    expect(report).toMatchObject({ complete: true, blocking: 0 });
    expect(switches()).toEqual([off('sharing_rule', 'share_a'), off('sharing_rule', 'share_b'), off('webhook', 'deal_won')]);
    expect(grants()).toEqual([{ source_id: 'srule_a', recipient_id: 'own_recipient' }]);
    expect(step(report, 'declared-webhooks')).toMatchObject({ status: 'done', summary: { activationRows: 1, clonesFinished: 1 } });
    expect(step(report, 'declared-rule-copies')).toMatchObject({ status: 'done', summary: { activationRows: 2, grantsRemoved: 1, clonesFinished: 2 } });
    expect(step(report, 'declared-webhooks').notes[0]).toContain('POST /api/v1/security/_activation/webhook/deal_won?package=com.example.app with { "enabled": true }');
    expect(report.warnings).toHaveLength(3);

    writes = [];
    const again = await apply(l);
    expect(writes).toEqual([]);
    expect(again.warnings).toEqual([]);
    expect(step(again, 'declared-rule-copies')).toMatchObject({ status: 'checkpointed', notes: [] });
  });

  it.each([1, 0])('a clone-named row beside a declaration with a switch row (active %i) changes nothing and is not reported', async (active) => {
    for (const recorded of [true, false]) {
      createDatabase();
      const l = recorded ? await finished() : ledger();
      clonedWebhook('whk_1', 'deal_won_custom');
      clonedRule('srule_a', 'share_a_custom', { package_id: PKG });
      insert('sys_metadata_activation', { id: 'a1', metadata_type: 'webhook', name: 'deal_won', package_id: PKG, active });
      insert('sys_metadata_activation', { id: 'a2', metadata_type: 'sharing_rule', name: 'share_a', package_id: null, active });
      const before = switches();
      const report = await apply(l);
      expect(switches()).toEqual(before);
      expect(report.warnings).toEqual([]);
      expect(step(report, 'declared-rule-copies').notes).toEqual([]);
    }
  });

  it('⭐ a sharing rule: the re-run leaves the settled clone\'s grants and none of the switched-off declaration\'s', async () => {
    declaredRules.push(declaredRule('share_b'));
    const l = await stoppedAt('declared-rule-copies');
    seededRule('srule_b', 'share_b');
    clonedRule('srule_a', 'share_a_custom');
    grant('g1', 'share_a', 'declared_recipient');
    grant('g2', 'srule_a', 'edited_recipient');
    const report = await apply(l);
    expect(report).toMatchObject({ complete: true, blocking: 0 });
    expect(switches()).toEqual([off('sharing_rule', 'share_a')]);
    expect(grants()).toEqual([{ source_id: 'srule_a', recipient_id: 'edited_recipient' }]);
  });

  it('the only declared rule was the edited one: the column the earlier release declared says its seeder ran', async () => {
    const l = await stoppedAt('declared-rule-copies');
    db.exec('CREATE TABLE sys_metadata_audit (id TEXT PRIMARY KEY, organization_id TEXT)');
    clonedRule('srule_a', 'share_a_custom');
    await apply(l);
    expect(switches()).toEqual([off('sharing_rule', 'share_a')]);
  });

  it('a rule and its hand-made neighbour, both standing: nothing is switched', async () => {
    const l = await stoppedAt('declared-rule-copies');
    seededRule('srule_a', 'share_a');
    clonedRule('srule_own', 'share_a_custom');
    grant('g1', 'srule_a', 'declared_recipient');
    const report = await apply(l);
    expect(switches()).toEqual([]);
    expect(grants()).toEqual([{ source_id: 'share_a', recipient_id: 'declared_recipient' }]);
    expect(undecided(report, 'declared-rule-copies')).toEqual([]);
  });

  it.each<[string, () => void]>([
    ['the settlement is in the ledger', () => seededRule('srule_b', 'share_b')],
    ['no run reached the settlement', () => seededRule('srule_b', 'share_b')],
    ['a run stopped before the settlement', () => seededRule('srule_b', 'share_b')],
    ['no sign the seeder ran', () => {}],
    ['another object', () => { seededRule('srule_b', 'share_b'); declaredRules = [declaredRule('share_a', { object: 'crm_lead' }), declaredRule('share_b')]; }],
  ])('a sharing rule known by its name alone is reported and nothing is written: %s', async (why, seed) => {
    declaredRules.push(declaredRule('share_b'));
    const l = why === 'the settlement is in the ledger' ? await finished()
      : why === 'no run reached the settlement' ? ledger()
      : await stoppedAt(why === 'a run stopped before the settlement' ? 'declared-webhooks' : 'declared-rule-copies');
    seed();
    clonedRule('srule_a', 'share_a_custom');
    grant('g1', 'share_a', 'declared_recipient');
    const report = await apply(l);
    expect(report).toMatchObject({ complete: true, blocking: 0 });
    expect(switches()).toEqual([]);
    expect(grants()).toEqual([{ source_id: 'share_a', recipient_id: 'declared_recipient' }]);
    const [line, ...more] = undecided(report, 'declared-rule-copies');
    expect(more).toEqual([]);
    expect(line).toContain('srule_a');
    expect(line).toContain('share_a_custom replaces the declared one, switch that one off (POST /api/v1/security/_activation/sharing_rule/share_a with');
  });

  it('a webhook known by its name alone is reported and nothing is written', async () => {
    clonedWebhook('own_1', 'deal_won_custom');
    const report = await apply(ledger());
    expect(switches()).toEqual([]);
    expect(undecided(report, 'declared-webhooks')).toEqual([expect.stringContaining('own_1')]);
  });

  it('a webhook whose own definition carries the clone\'s name is finished where a run stopped at the settlement', async () => {
    const l = await stoppedAt('declared-webhooks');
    clonedWebhook('own_1', 'deal_won_custom');
    await apply(l);
    expect(switches()).toEqual([off('webhook', 'deal_won')]);
  });

  it('names the length cut alike, two holders and no package, and another package\'s switch row are reported, never guessed', async () => {
    const long = 'x'.repeat(95);
    declaredWebhooks = [`${long}_one`, `${long}_two`, 'shared', 'taken'].map((name) => ({ name, packageId: PKG }));
    declaredWebhooks.push({ name: 'shared', packageId: 'com.example.other' });
    clonedWebhook('whk_1', `${long.slice(0, 93)}_custom`);
    clonedWebhook('whk_2', 'shared_custom');
    clonedWebhook('whk_3', 'taken_custom');
    insert('sys_metadata_activation', { id: 'a1', metadata_type: 'webhook', name: 'taken', package_id: 'com.example.other', active: 1 });
    const before = switches();
    const report = await apply(ledger());
    expect(switches()).toEqual(before);
    expect(undecided(report, 'declared-webhooks').map((l) => l.split(':')[0])).toEqual(['sys_webhook whk_1', 'sys_webhook whk_2', 'sys_webhook whk_3']);
  });

  it('a rule that names its package is finished for that package among several holders', async () => {
    declaredRules = [declaredRule('share_a', { packageId: 'com.example.other' }), declaredRule('share_a')];
    clonedRule('srule_a', 'share_a_custom', { package_id: PKG });
    await apply(ledger());
    expect(switches()).toEqual([off('sharing_rule', 'share_a')]);
  });

  it('a wall leaves every clone alone, and a declaration its plugin refuses to serve is not reported', async () => {
    clonedRule('srule_a', 'share_a_custom', { package_id: PKG });
    expect((await apply(ledger(), 'isolated')).warnings).toEqual([]);
    expect(switches()).toEqual([]);
    declaredRules = [declaredRule('share_a', { refused: 'the declaration names no object' })];
    db.exec(`UPDATE sys_sharing_rule SET package_id = NULL`);
    expect((await apply(ledger())).warnings).toEqual([]);
  });

  it('⭐ declarations that could not all be read: the run says so and decides nothing, and the next one settles both steps', async () => {
    declaredRules.push(declaredRule('share_b'));
    const l = await stoppedAt('declared-rule-copies');
    seededRule('srule_seeded', 'share_retired');
    clonedRule('srule_a', 'share_a_custom');
    clonedRule('srule_b', 'share_b_custom', { package_id: PKG });
    const unread = await apply(l, 'single', { declarationsIncomplete: 'the configuration did not load' });
    expect(unread).toMatchObject({ complete: true, blocking: 0 });
    expect(unread.warnings).toEqual([expect.stringMatching(/^NOT CHECKED: .*the configuration did not load/)]);
    expect(step(unread, 'declared-rule-copies').notes).toEqual(unread.warnings);
    expect(switches()).toEqual([]);
    expect(checkpointFromDetails({ checkpoint: l.stored })?.notLookedAt).toEqual(['declared-rule-copies']);

    // What the first pass alone could prove is reported now: a declaration may have come since.
    const read = await apply(l);
    expect(read.resumedFrom).not.toContain('declared-rule-copies');
    expect(switches()).toEqual([off('sharing_rule', 'share_b')]);
    expect(undecided(read, 'declared-rule-copies')).toEqual([expect.stringContaining('srule_a')]);
    expect(l.stored!.notLookedAt).toBeUndefined();
  });

  it('⭐ a webhook row the seeder wrote and nobody edited, declarations unread: it stays, and the run that reads them removes it', async () => {
    webhook('whk_1', 'deal_won');
    const l = ledger();
    const declared = declaredWebhooks;
    declaredWebhooks = [];
    const unread = await apply(l, 'single', { declarationsIncomplete: 'the configuration did not load' });
    expect(unread.warnings).toEqual([expect.stringMatching(/^NOT CHECKED: /)]);
    expect(step(unread, 'declared-webhooks').notes.join()).toContain('nothing this run could read declares');
    expect(l.stored!.notLookedAt).toEqual(['declared-webhooks']);
    expect(rows('SELECT id FROM sys_webhook')).toEqual([{ id: 'whk_1' }]);
    declaredWebhooks = declared;
    const read = await apply(l);
    expect(step(read, 'declared-webhooks')).toMatchObject({ status: 'done', summary: { mirrorsDeleted: 1, undeclaredKept: 0 } });
    expect(l.stored!.completed['declared-webhooks']!.summary).toMatchObject({ mirrorsDeleted: 1, undeclaredKept: 0 });
    expect(rows('SELECT id FROM sys_webhook')).toEqual([]);
  });

  it('a settlement recorded as complete runs again while a package\'s own row stands under a declared name, and only then', async () => {
    const l = await finished();
    webhook('whk_1', 'deal_won');
    webhook('whk_2', 'retired_hook');
    rule('srule_a', 'share_a');
    expect((await apply(l)).resumedFrom).not.toEqual(expect.arrayContaining(['declared-webhooks']));
    expect(rows('SELECT id FROM sys_webhook')).toEqual([{ id: 'whk_2' }]);
    expect(rows('SELECT name FROM sys_sharing_rule')).toEqual([{ name: 'share_a_custom' }]);
    expect(switches()).toEqual([off('sharing_rule', 'share_a')]);
    writes = [];
    expect((await apply(l)).resumedFrom).toEqual([...CEREMONY_STEPS]);
    expect(writes).toEqual([]);
  });

  it('under a wall a settlement recorded as complete is not taken back over an edited row', async () => {
    const l = ledger();
    await apply(l, 'isolated');
    webhook('whk_1', 'deal_won', { customized: 1 });
    expect(await apply(l, 'isolated')).toMatchObject({ complete: true, blocking: 0 });
  });

  it('a webhook\'s switch is its own package\'s: another package\'s row for the name is not taken for it', async () => {
    declaredWebhooks = [{ name: 'deal_won', packageId: PKG }, { name: 'deal_won', packageId: 'com.example.other' }];
    insert('sys_metadata_activation', { id: 'a1', metadata_type: 'webhook', name: 'deal_won', package_id: 'com.example.other', active: 1 });
    webhook('whk_1', 'deal_won', { customized: 1, url: 'https://hooks.example/moved' });
    await apply(ledger());
    expect(rows('SELECT package_id, active FROM sys_metadata_activation ORDER BY package_id')).toEqual([
      { package_id: PKG, active: 0 }, { package_id: 'com.example.other', active: 1 },
    ]);
  });

  it('a switch set while the run is at work stays as it was set', async () => {
    const l = await finished();
    clonedRule('srule_a', 'share_a_custom', { package_id: PKG });
    grant('g1', 'share_a', 'declared_recipient');
    db.exec(`CREATE TRIGGER beside AFTER DELETE ON sys_record_share BEGIN
      INSERT INTO sys_metadata_activation (id, metadata_type, name, package_id, active) VALUES ('a1', 'sharing_rule', 'share_a', '${PKG}', 1); END`);
    const report = await apply(l);
    expect(switches()).toEqual([{ ...off('sharing_rule', 'share_a'), active: 1 }]);
    expect(step(report, 'declared-rule-copies').notes).toContainEqual(expect.stringContaining('stays as it was set'));
  });

  it('a caller with no registry to ask is told the same, and a database with nothing that depends on it is not', async () => {
    expect((await apply(ledger(), 'single', { declaredSharingRules: undefined })).warnings).toEqual([]);
    clonedRule('srule_a', 'share_a_custom', { package_id: PKG });
    const report = await apply(ledger(), 'single', { declaredSharingRules: undefined });
    expect(report.warnings).toEqual([expect.stringMatching(/^NOT CHECKED: .*no registry to read them from/)]);
    expect(switches()).toEqual([]);
  });

  it('the command\'s own port lists every package that declares a webhook name, so the name is never decided for one of them', async () => {
    const item = (packageId: string) => ({ name: 'deal_won', object: 'crm_deal', triggers: ['create'], url: 'https://hooks.example/x', _packageId: packageId });
    const registry = { listItems: (type: string) => (type === 'webhook' ? [item(PKG), item('com.example.other'), item(PKG)] : []) };
    const ports = declaredPortsOf({ getService: (name) => (name === 'objectql' ? { registry } : undefined) });
    expect(await ports.declaredWebhooks.list()).toEqual([PKG, 'com.example.other'].map((packageId) => ({ name: 'deal_won', packageId, active: true })));
    clonedWebhook('whk_1', 'deal_won_custom');
    const report = await apply(ledger(), 'single', ports);
    expect(switches()).toEqual([]);
    expect(undecided(report, 'declared-webhooks')).toEqual([expect.stringContaining('deal_won?package=com.example.app, POST /api/v1/security/_activation/webhook/deal_won?package=com.example.other')]);
  });

  it('the line says what is so: declared inactive, declared twice, declared by a disabled package', async () => {
    declaredWebhooks = [{ name: 'deal_won', packageId: PKG, active: false }];
    clonedWebhook('own_1', 'deal_won_custom');
    declaredRules = [declaredRule('share_a'), declaredRule('share_a', { packageId: 'com.example.other' })];
    clonedRule('srule_a', 'share_a_custom');
    clonedRule('srule_b', 'share_b_custom');
    const rules = { rules: async () => declaredRules, disabled: async () => [{ name: 'share_b', packageId: 'com.example.off' }] };
    const report = await apply(ledger(), 'single', { declaredSharingRules: rules });
    expect(report).toMatchObject({ complete: true, blocking: 0 });
    expect(switches()).toEqual([]);
    const [inactive, twice, disabled] = report.warnings;
    expect(inactive).toMatch(/own_1.* is declared inactive, so it is off/);
    expect(twice).toMatch(/srule_a.* which 2 holders declare \(com\.example\.app, com\.example\.other\)/);
    expect(disabled).toMatch(/srule_b.* which a disabled package declares \(com\.example\.off\)/);
    expect(`${twice}${disabled}`).not.toContain('POST');
    expect(report.warnings).toHaveLength(3);
  });

  it('a grant made while the switch is written goes too, and the finished settlement keeps its own summary', async () => {
    const l = await finished();
    const first = l.stored!.completed['declared-rule-copies']!;
    clonedRule('srule_a', 'share_a_custom', { package_id: PKG });
    db.exec(`CREATE TRIGGER beside AFTER INSERT ON sys_metadata_activation BEGIN
      INSERT INTO sys_record_share (id, organization_id, source, source_id) VALUES ('g_beside', '${ORG}', 'rule', 'share_a'); END`);
    await apply(l);
    expect(grants()).toEqual([]);
    expect(l.stored!.completed['declared-rule-copies']).toEqual({ ...first, finished: { at: expect.any(String), summary: { activationRows: 1, grantsRemoved: 1, clonesFinished: 1 } } });
  });

  it('switch rows that cannot be read with their package: one line, nothing written', async () => {
    db.exec('ALTER TABLE sys_metadata_activation DROP COLUMN package_id');
    clonedRule('srule_a', 'share_a_custom', { package_id: PKG });
    grant('g1', 'share_a', 'declared_recipient');
    const report = await apply(ledger());
    expect(report.warnings).toEqual([expect.stringMatching(/srule_a share_a_custom: .*package_id column, is missing/)]);
    expect(switchesLeft()).toBe(0);
    expect(grants()).toHaveLength(1);
  });

  it('a declaration whose own name ends as a clone\'s does is not read as a clone', async () => {
    declaredWebhooks.push({ name: 'deal_won_custom', packageId: PKG });
    webhook('whk_1', 'deal_won_custom', { customized: 1, url: 'https://hooks.example/moved' });
    const report = await apply(ledger());
    expect(switches()).toEqual([off('webhook', 'deal_won_custom')]);
    expect(rows('SELECT name FROM sys_webhook')).toEqual([{ name: 'deal_won_custom_custom' }]);
    expect(report.warnings).toEqual([]);
  });
});

describe('clone names', () => {
  it('clonedNamesOf reads back every name cloneNameOf gives, and no other', () => {
    const long = 'y'.repeat(100);
    for (const n of [1, 2, 13]) for (const base of ['a', long]) expect(clonedNamesOf(cloneNameOf(base, n), ['a', long, 'b'])).toEqual([base]);
    for (const name of ['a', 'a_custom_1', 'a_custom_02', 'a_customer', '_custom', 'c_custom']) expect(clonedNamesOf(name, ['a', long, 'b'])).toEqual([]);
  });
});
