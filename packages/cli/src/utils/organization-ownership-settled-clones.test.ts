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
import '@objectstack/plugin-sharing';
import '@objectstack/rest';
import '@objectstack/runtime';
import '@objectstack/service-datasource';
import '@objectstack/spec/migrations';
import '@objectstack/spec/automation';

const ORG = 'org_default';
const PKG = 'com.example.app';
type Declared = Awaited<ReturnType<NonNullable<ApplyOptions['declaredSharingRules']>['rules']>>[number];
const declaredRule = (name: string, over: Partial<Declared> = {}): Declared => ({ name, refused: null, packageId: PKG, object: 'crm_deal', ...over });
let declaredWebhooks: Array<{ name: string; packageId: string | null; active?: boolean; object?: string; definition?: Record<string, unknown> }>;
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
  const envelope = { ...envelopeOf(name), _packageId: PKG };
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

const envelopeOf = (name: string) => ({ name, label: name, object: 'crm_deal', triggers: ['create'], url: `https://hooks.example/${name}`, method: 'POST' });
const declaredWebhook = (name: string, over: Partial<(typeof declaredWebhooks)[number]> = {}): (typeof declaredWebhooks)[number] =>
  ({ name, packageId: PKG, object: 'crm_deal', definition: { ...envelopeOf(name), timeoutMs: 30_000, isActive: true }, ...over });

/** What the audit log holds of a row the seeder wrote under `name`. */
const auditedAs = (id: string, name: string, object = 'sys_sharing_rule'): void =>
  insert('sys_audit_log', { id: `aud_${id}`, object_name: object, record_id: id, old_value: null, new_value: JSON.stringify({ name, managed_by: 'package', customized: false }) });

function createDatabase(): void {
  db?.close();
  db = new Database(':memory:');
  writes = [];
  declaredWebhooks = [declaredWebhook('deal_won')];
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
      signing_secret TEXT, managed_by TEXT, customized INTEGER, created_by TEXT, record_company_id TEXT);
    CREATE TABLE sys_http_delivery (id TEXT PRIMARY KEY, organization_id TEXT, source TEXT, ref_id TEXT);
    CREATE TABLE sys_secret (id TEXT PRIMARY KEY, organization_id TEXT, namespace TEXT, ciphertext TEXT);
    CREATE TABLE sys_sharing_rule (id TEXT PRIMARY KEY, organization_id TEXT, name TEXT, object_name TEXT, managed_by TEXT,
      customized INTEGER, package_id TEXT, created_by TEXT, active INTEGER);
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

/** A ledger an earlier release's run left when it stopped at `at`. */
async function stoppedAt(at: 'declared-webhooks' | 'declared-rule-copies'): Promise<Ledger> {
  const l = await finished();
  delete l.stored!.renamesLast;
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
    clonedRule('srule_a', 'share_a_custom');
    clonedRule('srule_b', 'share_b_custom_2');
    auditedAs('whk_1', 'deal_won', 'sys_webhook');
    auditedAs('srule_a', 'share_a');
    auditedAs('srule_b', 'share_b');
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

  it('a rule and its hand-made neighbour, both standing: nothing is switched, and the neighbour is reported', async () => {
    const l = await stoppedAt('declared-rule-copies');
    seededRule('srule_a', 'share_a');
    clonedRule('srule_own', 'share_a_custom');
    grant('g1', 'srule_a', 'declared_recipient');
    const report = await apply(l);
    expect(switches()).toEqual([]);
    expect(grants()).toEqual([{ source_id: 'share_a', recipient_id: 'declared_recipient' }]);
    expect(undecided(report, 'declared-rule-copies')).toEqual([expect.stringContaining('srule_own')]);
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
    clonedWebhook('whk_1', 'deal_won_custom');
    const report = await apply(l);
    expect(switches()).toEqual([off('webhook', 'deal_won')]);
    // The line says what it was concluded from, and how both are kept.
    expect(report.warnings).toEqual([expect.stringMatching(/whk_1.*concluded from an earlier run having stopped at declared-webhooks.*If both are meant, write its switch as on first \(POST /)]);
    expect(step(report, 'declared-webhooks').notes[0]).toMatch(/as concluded from an earlier run having stopped at declared-webhooks\. To run both, switch it on/);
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

  it('a rule never chooses among several holders by the package it names', async () => {
    declaredRules = [declaredRule('share_a', { packageId: 'com.example.other' }), declaredRule('share_a')];
    clonedRule('srule_a', 'share_a_custom', { package_id: PKG });
    auditedAs('srule_a', 'share_a');
    const report = await apply(ledger());
    expect(switches()).toEqual([]);
    expect(report.warnings).toEqual([expect.stringMatching(/srule_a.* which 2 holders declare/)]);
  });

  it.each<[string, () => void]>([
    ['the package it names', () => clonedRule('srule_a', 'share_a_custom', { package_id: PKG })],
    ['a user made it', () => { clonedRule('srule_a', 'share_a_custom', { created_by: 'usr_1' }); auditedAs('srule_a', 'share_a'); }],
    ['another object', () => { clonedRule('srule_a', 'share_a_custom', { object_name: 'crm_lead' }); auditedAs('srule_a', 'share_a'); }],
    ['the log names another declaration', () => { clonedRule('srule_a', 'share_a_custom'); auditedAs('srule_a', 'share_z'); }],
    ['the log holds no provenance beside the name', () => {
      clonedRule('srule_a', 'share_a_custom');
      insert('sys_audit_log', { id: 'aud_1', object_name: 'sys_sharing_rule', record_id: 'srule_a', old_value: '{"customized":false,"managed_by":"package"}', new_value: '{"customized":true,"name":"share_a"}' });
    }],
  ])('what an administrator can write, or what does not name this very declaration, is no proof: %s', async (_why, seed) => {
    const l = await finished();
    seed();
    grant('g1', 'share_a', 'declared_recipient');
    const report = await apply(l);
    expect(switches()).toEqual([]);
    expect(grants()).toHaveLength(1);
    expect(undecided(report, 'declared-rule-copies')).toEqual([expect.stringContaining('srule_a')]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['its id', { id: 'own_1' }],
    ['its definition', { definition_json: '{"name":"something_else"}' }],
    ['a user made it', { created_by: 'usr_1' }],
    ['another object', { object_name: 'crm_lead' }],
  ])('a webhook where an earlier release stopped at the settlement is reported when one fact is missing: %s', async (_why, over) => {
    const l = await stoppedAt('declared-webhooks');
    clonedWebhook('whk_1', 'deal_won_custom', over);
    const report = await apply(l);
    expect(switches()).toEqual([]);
    expect(undecided(report, 'declared-webhooks')).toHaveLength(1);
  });

  it('a run of this release that stopped leaves no clone behind, so its stop concludes nothing', async () => {
    const l = await stoppedAt('declared-webhooks');
    l.stored!.renamesLast = true;
    clonedWebhook('whk_1', 'deal_won_custom');
    seededRule('srule_b', 'share_retired');
    clonedRule('srule_a', 'share_a_custom');
    const report = await apply(l);
    expect(switches()).toEqual([]);
    expect(report.warnings.filter((w) => w.includes('Nothing in the database says')).map((w) => w.split(':')[0])).toEqual(['sys_webhook whk_1', 'sys_sharing_rule srule_a']);
    expect(l.stored!.renamesLast).toBe(true);
  });

  it('a run a blocker ended wrote nothing in its step, so its stop concludes nothing', async () => {
    const l = await stoppedAt('declared-webhooks');
    l.stored = checkpointFromDetails({ checkpoint: l.stored }, true);
    clonedWebhook('whk_1', 'deal_won_custom');
    const report = await apply(l);
    expect(switches()).toEqual([]);
    expect(undecided(report, 'declared-webhooks')).toHaveLength(1);
    expect(l.stored).not.toHaveProperty('blocked');
  });

  it('an unedited package row back under the declared name does not silence the line; an edited or an own one answers for the name', async () => {
    for (const [over, reported] of [[{ customized: 0 }, 1], [{ customized: 1 }, 0], [{ managed_by: 'admin', customized: 0 }, 0]] as const) {
      createDatabase();
      const l = await finished();
      clonedRule('srule_a', 'share_a_custom');
      rule('srule_back', 'share_a', over);
      expect([over, undecided(await apply(l), 'declared-rule-copies').length]).toEqual([over, reported]);
    }
  });

  it.each<[string, Record<string, unknown>]>([
    ['created under the name it has now', { old_value: null, new_value: '{"name":"share_a_custom","managed_by":"admin"}' }],
    ['renamed by a write', { old_value: '{"name":"share_a"}', new_value: '{"name":"share_a_custom"}' }],
    ['given its provenance by a write', { old_value: '{"managed_by":null}', new_value: '{"managed_by":"admin"}' }],
  ])('the audit log disproves a clone the upgrade did not name: %s', async (_why, entry) => {
    for (const at of ['finished', 'stopped'] as const) {
      createDatabase();
      const l = at === 'finished' ? await finished() : await stoppedAt('declared-rule-copies');
      seededRule('srule_b', 'share_retired');
      clonedRule('srule_a', 'share_a_custom');
      if (at === 'finished') auditedAs('srule_a', 'share_a');
      insert('sys_audit_log', { id: 'aud_own', object_name: 'sys_sharing_rule', record_id: 'srule_a', ...entry });
      const report = await apply(l);
      expect([at, switches()]).toEqual([at, []]);
      expect(undecided(report, 'declared-rule-copies')).toHaveLength(1);
    }
  });

  it('a disabled package holds its name too, so no clone is finished for the other holder', async () => {
    const l = await finished();
    clonedRule('srule_a', 'share_a_custom');
    auditedAs('srule_a', 'share_a');
    const ports = { rules: async () => declaredRules, disabled: async () => [{ name: 'share_a', packageId: 'com.example.off' }] };
    expect(undecided(await apply(l, 'single', { declaredSharingRules: ports }), 'declared-rule-copies')).toHaveLength(1);
    expect(switches()).toEqual([]);
  });

  it.each<[string, Record<string, unknown>, Array<[string | null, number]>]>([
    ['switched off', { active: 0 }, [[null, 0], [PKG, 0], ['com.example.off', 0]]],
    ['edited beyond its switch', { url: 'https://hooks.example/moved' }, [[null, 0], [PKG, 0], ['com.example.off', 0]]],
    ['switched on', { active: 1 }, []],
  ])('the package an edited webhook names picks none of its holders: an off is written for each, a disabled one among them, an on is only reported: %s', async (_why, over, written) => {
    declaredWebhooks = [declaredWebhook('deal_won', { packageId: null }), declaredWebhook('deal_won')];
    webhook('whk_1', 'deal_won', { customized: 1, ...over });
    const ports = { list: async () => declaredWebhooks, disabled: async () => [{ name: 'deal_won', packageId: 'com.example.off' }] };
    const report = await apply(ledger(), 'single', { declaredWebhooks: ports });
    expect(rows('SELECT package_id, active FROM sys_metadata_activation ORDER BY package_id')).toEqual(
      written.map(([package_id, active]) => ({ package_id, active })).sort((a, b) => String(a.package_id ?? '').localeCompare(String(b.package_id ?? ''))),
    );
    const [note] = step(report, 'declared-webhooks').notes;
    expect(note).toMatch(written.length ? /webhook\/deal_won, POST .*deal_won\?package=com\.example\.app, POST .*\?package=com\.example\.off\./ : /which does not decide between them.*no switch row was written/);
  });

  it('a declaration that only reworded its label and description since keeps the switch; a label edited on the row is an edit', async () => {
    declaredWebhooks = [declaredWebhook('deal_won', { definition: { ...envelopeOf('deal_won'), label: 'Deal won, reworded', description: 'New', timeoutMs: 30_000 } })];
    webhook('whk_1', 'deal_won', { customized: 1, active: 1 });
    await apply(ledger());
    expect(rows('SELECT id FROM sys_webhook')).toEqual([]);
    expect(switches()).toEqual([{ ...off('webhook', 'deal_won'), active: 1 }]);
    createDatabase();
    webhook('whk_1', 'deal_won', { customized: 1, label: 'Our own label' });
    await apply(ledger());
    expect(rows('SELECT name FROM sys_webhook')).toEqual([{ name: 'deal_won_custom' }]);
  });

  it.each([{ secret: 'declared' }, { headers: { 'X-Key': 'declared' } }])('a declaration that carries a credential is never only switched: %j', async (credential) => {
    declaredWebhooks = [declaredWebhook('deal_won', { definition: { ...envelopeOf('deal_won'), timeoutMs: 30_000, ...credential } })];
    webhook('whk_1', 'deal_won', { customized: 1, active: 0, definition_json: JSON.stringify({ ...envelopeOf('deal_won'), ...credential, _packageId: PKG }) });
    await apply(ledger());
    expect(rows('SELECT name FROM sys_webhook')).toEqual([{ name: 'deal_won_custom' }]);
    expect(switches()).toEqual([off('webhook', 'deal_won')]);
  });

  it('⭐ a stored copy that was switched off hands its switch to the declaration; one that says no more than the declaration writes none', async () => {
    declaredRules = [declaredRule('share_a'), declaredRule('share_b'), declaredRule('share_c', { active: false }), declaredRule('share_d', { active: false })];
    for (const [name, active] of [['share_a', 0], ['share_b', 1], ['share_c', 0], ['share_d', 1]] as const) {
      rule(`srule_${name}`, name, { customized: 0, active });
      grant(`g_${name}`, `srule_${name}`, 'someone');
    }
    const report = await apply(ledger());
    expect(report).toMatchObject({ complete: true, blocking: 0 });
    expect(switches()).toEqual([off('sharing_rule', 'share_a')]);
    expect(rows('SELECT id FROM sys_sharing_rule')).toEqual([]);
    expect(grants().map((g) => g.source_id)).toEqual(['share_b', 'share_c', 'share_d']);
    expect(step(report, 'mirror-deletion').notes.filter((n) => n.includes('stored copy of'))).toEqual([
      expect.stringMatching(/declared share_a was off/), expect.stringMatching(/copy of share_d was on, and the declared one is declared inactive/),
    ]);
  });

  it('stored copies that differ between organizations decide no switch, and the run says so', async () => {
    rule('srule_1', 'share_a', { customized: 0, active: 1 });
    rule('srule_2', 'share_a', { customized: 0, active: 0 });
    const report = await apply(ledger(), 'isolated');
    expect(switches()).toEqual([]);
    expect(step(report, 'mirror-deletion').notes.join()).toContain('on in one organization and off in another');
  });

  it('⭐ the grants of an unedited row back under the name go with it once the declaration is switched off', async () => {
    const l = await finished();
    clonedRule('srule_a', 'share_a_custom');
    auditedAs('srule_a', 'share_a');
    seededRule('srule_back', 'share_a');
    grant('g1', 'srule_back', 'declared_recipient');
    grant('g2', 'srule_a', 'own_recipient');
    expect(await apply(l)).toMatchObject({ complete: true, blocking: 0 });
    expect(switches()).toEqual([off('sharing_rule', 'share_a')]);
    expect(grants()).toEqual([{ source_id: 'srule_a', recipient_id: 'own_recipient' }]);
    expect(rows('SELECT id FROM sys_sharing_rule')).toEqual([{ id: 'srule_a' }]);
  });

  it('a clone whose own name a package declares now is reported, not passed over', async () => {
    declaredRules.push(declaredRule('share_a_custom'));
    const l = await finished();
    clonedRule('srule_a', 'share_a_custom');
    auditedAs('srule_a', 'share_a');
    const report = await apply(l);
    expect(switches()).toEqual([]);
    expect(undecided(report, 'declared-rule-copies')).toEqual([expect.stringContaining('srule_a')]);
  });

  it.each<[string, Record<string, unknown>, Partial<(typeof declaredWebhooks)[number]>]>([
    ['its definition alone', { definition_json: JSON.stringify({ ...envelopeOf('deal_won'), timeoutMs: 5_000, _packageId: PKG }) }, {}],
    ['its definition and its columns alike', { url: 'https://hooks.example/moved', definition_json: JSON.stringify({ ...envelopeOf('deal_won'), url: 'https://hooks.example/moved', _packageId: PKG }) }, {}],
    ['the company it is limited to', { record_company_id: 'cmp_1' }, {}],
    ['a declaration that has moved on', {}, { definition: { ...envelopeOf('deal_won'), url: 'https://hooks.example/next', timeoutMs: 30_000 } }],
    ['a declaration this run cannot compare', {}, { definition: undefined }],
  ])('an edited webhook is only a switch while it reads as the served declaration does; else it is kept as its own: %s', async (_why, over, declared) => {
    declaredWebhooks = [declaredWebhook('deal_won', declared)];
    webhook('whk_1', 'deal_won', { customized: 1, ...over });
    await apply(ledger());
    expect(rows('SELECT id, name FROM sys_webhook')).toEqual([{ id: 'whk_1', name: 'deal_won_custom' }]);
    expect(switches()).toEqual([off('webhook', 'deal_won')]);
  });

  it('the package in an edited webhook\'s definition counts only while it holds the name', async () => {
    declaredWebhooks = [declaredWebhook('deal_won', { packageId: 'com.example.next' })];
    webhook('whk_1', 'deal_won', { customized: 1, active: 0 });
    await apply(ledger());
    expect(switches()).toEqual([{ ...off('webhook', 'deal_won'), package_id: 'com.example.next' }]);
  });

  it('the environment\'s switch is not changed for a package that holds the name beside it', async () => {
    declaredWebhooks = [declaredWebhook('deal_won'), declaredWebhook('deal_won', { packageId: null })];
    insert('sys_metadata_activation', { id: 'a1', metadata_type: 'webhook', name: 'deal_won', package_id: null, active: 1 });
    webhook('whk_1', 'deal_won', { customized: 1, active: 0 });
    await apply(ledger());
    expect(rows('SELECT package_id, active FROM sys_metadata_activation ORDER BY package_id')).toEqual([{ package_id: null, active: 1 }, { package_id: PKG, active: 0 }]);
  });

  it('a copy edited after it was read is not deleted, and the next run keeps the edit', async () => {
    webhook('whk_1', 'deal_won');
    insert('sys_http_delivery', { id: 'd1', source: 'webhook', ref_id: 'whk_1' });
    db.exec(`CREATE TRIGGER beside AFTER UPDATE OF ref_id ON sys_http_delivery BEGIN
      UPDATE sys_webhook SET customized = 1, url = 'https://hooks.example/moved'; END`);
    const l = ledger();
    await expect(apply(l)).rejects.toThrow('may have been edited since it was read');
    db.exec('DROP TRIGGER beside');
    expect(await apply(l)).toMatchObject({ complete: true, blocking: 0 });
    expect(rows('SELECT name, url FROM sys_webhook')).toEqual([{ name: 'deal_won_custom', url: 'https://hooks.example/moved' }]);
  });

  it('a wall leaves every clone alone and reports it, and a declaration its plugin refuses to serve is not reported', async () => {
    clonedRule('srule_a', 'share_a_custom');
    auditedAs('srule_a', 'share_a');
    expect(undecided(await apply(ledger(), 'isolated'), 'declared-rule-copies')).toEqual([expect.stringContaining('srule_a')]);
    expect(switches()).toEqual([]);
    declaredRules = [declaredRule('share_a', { refused: 'the declaration names no object' })];
    db.exec(`DELETE FROM sys_audit_log`);
    expect((await apply(ledger())).warnings).toEqual([]);
  });

  it('⭐ declarations that could not all be read: the run says so and decides nothing, and the next one settles both steps', async () => {
    declaredRules.push(declaredRule('share_b'));
    const l = await stoppedAt('declared-rule-copies');
    seededRule('srule_seeded', 'share_retired');
    clonedRule('srule_a', 'share_a_custom');
    clonedRule('srule_b', 'share_b_custom');
    auditedAs('srule_b', 'share_b');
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

  it('a switch set while the run is at work stays as it was set', async () => {
    const l = await finished();
    clonedRule('srule_a', 'share_a_custom');
    auditedAs('srule_a', 'share_a');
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
    expect(await ports.declaredWebhooks.list()).toMatchObject([PKG, 'com.example.other'].map((packageId) => ({ name: 'deal_won', packageId, active: true, object: 'crm_deal', definition: { url: 'https://hooks.example/x' } })));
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
    clonedRule('srule_a', 'share_a_custom');
    auditedAs('srule_a', 'share_a');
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
