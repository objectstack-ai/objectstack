// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The ADR-0131 D10 preflight against a fixture database carrying each fate:
 * the per-table plan (fate, counts, the unattributable ids, NOT NULL
 * readiness), the refusal of every table it cannot enumerate, and the control
 * — a run leaves the database byte-identical and issues SELECTs only.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// Paid at collection, never inside a clocked test body: the plan's source
// reaches each of these through a dynamic `import()` (via `unmanaged-tables.ts`
// → `migrate/duplicates.ts` → `schema-migrate.ts`), and this package resolves
// them through `dist/`, so a first call would transform the dependency's whole
// module graph while a `testTimeout` runs (`check:test-source-alias`). This
// decides only WHERE the load is paid.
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
import {
  buildOrganizationOwnershipPlan,
  ceremonyDialectOf,
  OrganizationOwnershipPlanRefusal,
  type OrganizationOwnershipPlan,
  type PlanReader,
  type TablePlan,
} from './organization-ownership-plan.js';
import { inventoryEntryFor, JOINTLY_HELD_OBJECTS, ORGANIZATION_OWNERSHIP_INVENTORY } from './organization-ownership-inventory.js';

let dir: string;
let file: string;
let db: Database.Database;

/** Every statement the plan issued, in order. */
let statements: string[];

function reader(opts: { failOn?: RegExp } = {}): PlanReader {
  return {
    dialect: 'sqlite',
    client: 'better-sqlite3',
    async query(sql, params = []) {
      statements.push(sql);
      if (opts.failOn?.test(sql)) throw new Error('SQLITE_IOERR: disk I/O error');
      return db.prepare(sql).all(...(params as unknown[])) as Record<string, unknown>[];
    },
  };
}

const plan = (posture: string, r = reader()): Promise<OrganizationOwnershipPlan> =>
  buildOrganizationOwnershipPlan({ reader: r, posture, database: file, now: new Date('2026-10-10T00:00:00Z') });

const table = (p: OrganizationOwnershipPlan, object: string): TablePlan => {
  const found = p.tables.find((t) => t.object === object);
  if (!found) throw new Error(`no ${object} in the plan`);
  return found;
};

async function refusal(promise: Promise<unknown>): Promise<OrganizationOwnershipPlanRefusal> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof OrganizationOwnershipPlanRefusal) return error;
    throw error;
  }
  throw new Error('the plan did not refuse');
}

/** A 17.x-shaped database carrying every fate. */
function seed(): void {
  db.exec(`
    CREATE TABLE sys_organization (id TEXT PRIMARY KEY, slug TEXT);
    INSERT INTO sys_organization VALUES ('org_default', 'default'), ('org_b', 'b');

    -- fate 1: a D7 object whose physical column is still there
    CREATE TABLE sys_job (id TEXT PRIMARY KEY, organization_id TEXT);
    INSERT INTO sys_job VALUES ('job_1', NULL), ('job_2', 'org_b');
    -- fate 1, nothing to drop: better-auth's own table
    CREATE TABLE sys_user (id TEXT PRIMARY KEY, email TEXT);
    INSERT INTO sys_user VALUES ('usr_1', 'a@example.com');
    -- fate 1 with the ruled promotion categories, in the 17.x shape: no
    -- bundle_member column (it first shipped in 18.0.0-next.0)
    CREATE TABLE sys_metadata (id TEXT PRIMARY KEY, organization_id TEXT, type TEXT, name TEXT, state TEXT, package_id TEXT);
    INSERT INTO sys_metadata VALUES
      ('md_1', NULL, 'object', 'crm_deal', 'active', NULL),
      ('md_2', 'org_default', 'view', 'deal_list', 'active', NULL),
      ('md_3', 'org_b', 'view', 'deal_list', 'active', NULL),
      ('md_4', 'org_b', 'flow', 'escalate', 'active', NULL);

    -- fate 2: the catalog, seeded mirrors beside one Setup-authored row
    CREATE TABLE sys_position (id TEXT PRIMARY KEY, organization_id TEXT, name TEXT, managed_by TEXT);
    INSERT INTO sys_position VALUES
      ('pos_1', NULL, 'org_admin', 'platform'),
      ('pos_2', 'org_b', 'org_admin', 'platform'),
      ('pos_3', 'org_b', 'sales_rep', 'admin');

    -- fate 3: a subject anchor, a parent anchor, and one row nothing derives
    CREATE TABLE crm_deal (id TEXT PRIMARY KEY, organization_id TEXT, name TEXT);
    INSERT INTO crm_deal VALUES ('deal_1', 'org_b', 'Acme'), ('deal_2', NULL, 'Orphan');
    CREATE TABLE sys_approval_request (id TEXT PRIMARY KEY, organization_id TEXT, object_name TEXT, record_id TEXT);
    INSERT INTO sys_approval_request VALUES
      ('req_1', NULL, 'crm_deal', 'deal_1'),
      ('req_2', NULL, 'crm_deal', 'deal_missing'),
      ('req_3', 'org_b', 'crm_deal', 'deal_1');
    CREATE TABLE sys_approval_action (id TEXT PRIMARY KEY, organization_id TEXT, request_id TEXT);
    INSERT INTO sys_approval_action VALUES ('act_1', NULL, 'req_3'), ('act_2', NULL, 'req_2');
    -- fate 3 with a departure: the global rung moves out before the gate
    CREATE TABLE sys_setting (id TEXT PRIMARY KEY, organization_id TEXT, scope TEXT);
    INSERT INTO sys_setting VALUES ('set_1', NULL, 'global'), ('set_2', 'org_b', 'tenant');

    -- outside the ceremony: no column, no inventory row
    CREATE TABLE _objectstack_sequences (name TEXT PRIMARY KEY, value INTEGER);
  `);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'os-c7a-plan-'));
  file = join(dir, 'fixture.db');
  db = new Database(file);
  statements = [];
  seed();
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('ADR-0131 D10 preflight — the per-table plan', () => {
  it('plans a 17.x sys_metadata with no bundle_member column, and keys by the member where the column exists', async () => {
    // The 17.x shape (the seed): planned, not refused for the missing column.
    const before = table(await plan('isolated'), 'sys_metadata');
    expect(before.categories.find((c) => c.id === 'environment-overlay-duplicates')?.groups).toBe(1);

    // An 18.x shape: two locales of one item are two keys, not a duplicate.
    db.exec(`ALTER TABLE sys_metadata ADD COLUMN bundle_member TEXT;
      UPDATE sys_metadata SET bundle_member = 'en-US' WHERE id = 'md_2';
      UPDATE sys_metadata SET bundle_member = 'fr-FR' WHERE id = 'md_3';`);
    const after = table(await plan('isolated'), 'sys_metadata');
    expect(after.categories.find((c) => c.id === 'environment-overlay-duplicates')?.groups).toBe(0);
    expect(after.metadataConflicts).toEqual([]);
  });

  it('names each fate with its counts, the unattributable ids, and NOT NULL readiness (isolated)', async () => {
    const p = await plan('isolated');

    expect(p).toMatchObject({ readOnly: true, ceremonyVersion: 1, posture: 'isolated', organizations: 2 });
    expect(p.defaultOrganization).toEqual({ id: 'org_default', slug: 'default' });

    expect(table(p, 'sys_job')).toMatchObject({
      fate: 'column-drop',
      rows: { total: 2, organizationNull: 1, stamped: 1 },
      fateCounts: { columnPresent: true, rowsLosingTheirStamp: 1 },
      notNull: { willReceive: false },
    });
    expect(table(p, 'sys_user')).toMatchObject({ fate: 'column-drop', organizationColumn: 'absent', fateCounts: { columnPresent: false } });

    const metadata = table(p, 'sys_metadata');
    expect(metadata.fate).toBe('column-drop');
    expect(Object.fromEntries(metadata.categories.map((c) => [c.id, c.groups ?? c.rows]))).toEqual({
      'organization-presentational-promotion': 2,
      'organization-presentational-conflicts': 1, // deal_list, held by two organizations
      'organization-scoped-other-types': 1,
      'environment-overlay-duplicates': 1, // (view, deal_list, no package) twice once the organization leaves the key
    });
    // The conflict list the promotion blocks on, by row id (rulings A on #22011 / #22008).
    expect(metadata.metadataConflicts).toEqual([
      {
        type: 'view',
        name: 'deal_list',
        packageId: null,
        bundleMember: null,
        candidates: [
          { id: 'md_2', organizationId: 'org_default', state: 'active' },
          { id: 'md_3', organizationId: 'org_b', state: 'active' },
        ],
      },
    ]);

    expect(table(p, 'sys_position')).toMatchObject({
      fate: 'mirror-deletion',
      fateCounts: { mirrorRows: 2, nonMirrorRows: 1 },
      categories: [expect.objectContaining({ id: 'authored', rows: 1 })],
      notNull: { willReceive: false },
    });

    const requests = table(p, 'sys_approval_request');
    expect(requests).toMatchObject({ fate: 'attribution', attribution: { 'subject:object_name/record_id': 1 } });
    expect(requests.unattributable).toEqual([{ id: 'req_2', reason: 'crm_deal row deal_missing not found' }]);
    expect(requests.notNull.willReceive).toBe(false);

    const actions = table(p, 'sys_approval_action');
    expect(actions.attribution).toEqual({ 'parent:request_id->sys_approval_request': 1 });
    expect(actions.unattributable).toEqual([{ id: 'act_2', reason: 'sys_approval_request row req_2 has no organization' }]);

    // An application object: the default fate, its NULL row reported under a wall.
    expect(table(p, 'crm_deal')).toMatchObject({ source: 'application-default', fate: 'attribution', unattributable: [{ id: 'deal_2' }] });

    const settings = table(p, 'sys_setting');
    expect(settings.departures).toEqual([expect.objectContaining({ id: 'global-rung-move', as: 'moved', rows: 1 })]);
    expect(settings).toMatchObject({ unattributable: [], notNull: { willReceive: true } });

    // An inventoried object with no table here is ABSENT — never a table of zero rows.
    expect(table(p, 'sys_view_definition')).toMatchObject({ physical: 'absent', rows: null, tables: [] });

    expect(p.summary.notNull.willReceive).toEqual(['sys_setting']);
    expect(p.summary.notNull.willNotReceive).toEqual(
      expect.arrayContaining(['sys_approval_action', 'sys_approval_request', 'crm_deal', 'sys_job', 'sys_metadata', 'sys_position']),
    );
    expect(p.summary.unattributableRows).toBe(3);
    expect(p.summary.outsideCeremony).toBe(1);
  });

  it('under single, what no anchor derives falls to the Default Organization, and the tables clear', async () => {
    const p = await plan('single');
    const requests = table(p, 'sys_approval_request');
    expect(requests.attribution).toEqual({ 'subject:object_name/record_id': 1, 'default-organization': 1 });
    expect(requests.unattributable).toEqual([]);
    expect(requests.notNull.willReceive).toBe(true);
    expect(table(p, 'crm_deal').attribution).toEqual({ 'default-organization': 1 });
    expect(p.summary.unattributableRows).toBe(0);
  });

  it('a deployment composed without the auth family holds no organization: nothing derives, the plan still runs', async () => {
    db.exec('DROP TABLE sys_organization');
    const p = await plan('single');
    expect(p).toMatchObject({ organizations: 0, defaultOrganization: null, defaultOrganizationCreatedByApply: false });
    expect(table(p, 'crm_deal').unattributable).toEqual([{ id: 'deal_2', reason: expect.stringContaining('no Default Organization') }]);
  });

  it('⭐ under single, a database that holds no organization at all: what no anchor derives falls to the Default Organization --apply creates, and a warning says so', async () => {
    db.exec('DELETE FROM sys_organization');
    const p = await plan('single');
    expect(p).toMatchObject({ organizations: 0, defaultOrganization: null, defaultOrganizationCreatedByApply: true });
    expect(table(p, 'crm_deal').attribution).toEqual({ 'default-organization': 1 });
    expect(table(p, 'crm_deal').unattributable).toEqual([]);
    expect(p.summary.unattributableRows).toBe(0);
    expect(p.warnings).toContainEqual(expect.stringMatching(/^This database holds no organization, and the tenancy posture is single: --apply creates the Default Organization \(slug 'default'\)/));
    // Read-only still: SELECTs only.
    expect(statements.every((s) => /^\s*SELECT/i.test(s))).toBe(true);

    // Under a wall nothing derives to an organization that does not exist.
    const walled = await plan('isolated');
    expect(walled.defaultOrganizationCreatedByApply).toBe(false);
    expect(table(walled, 'crm_deal').unattributable.map((u) => u.id)).toEqual(['deal_2']);
    expect(walled.warnings.some((w) => /creates the Default Organization/.test(w))).toBe(false);
  });

  it('a v17 database still holding the retired sys_scim_provider plans, listing it as fate 4', async () => {
    // The rc.1-era table every database that booted before the retirement still
    // holds, in its last declared shape. Neither census counted the object.
    db.exec(`
      CREATE TABLE sys_scim_provider (
        id TEXT PRIMARY KEY, provider_id TEXT, provider_key TEXT, scim_token TEXT,
        organization_id TEXT, user_id TEXT, created_at TEXT, updated_at TEXT
      );
      INSERT INTO sys_scim_provider VALUES
        ('scim_1', 'okta-scim', 'org_b:okta-scim', 'hash_1', 'org_b', 'usr_1', '2026-07-01', '2026-07-01'),
        ('scim_2', 'entra-scim', NULL, 'hash_2', NULL, NULL, '2026-07-02', '2026-07-02');
    `);

    for (const posture of ['isolated', 'single']) {
      const scim = table(await plan(posture), 'sys_scim_provider');
      expect(scim, posture).toMatchObject({
        source: 'inventory',
        fate: 'report',
        physical: 'present',
        organizationColumn: 'present',
        rows: { total: 2, organizationNull: 1, stamped: 1 },
        fateCounts: { reportedRows: 1 },
        // Reported, never attributed — not even to the Default Organization under single.
        unattributable: [{ id: 'scim_2', reason: 'fate 4: reported, never guessed' }],
        notNull: { willReceive: false, reason: expect.stringContaining('left in place untouched') },
      });
      expect(scim.census, posture).toEqual(['retired-before-census']);
      expect(scim.citation, posture).toContain('scim-provider-object-retired');
    }

    // Control: without its row the same database is refused, by name.
    const r = await refusal(
      buildOrganizationOwnershipPlan({
        reader: reader(),
        posture: 'isolated',
        database: file,
        inventory: ORGANIZATION_OWNERSHIP_INVENTORY.filter((e) => e.object !== 'sys_scim_provider'),
      }),
    );
    expect(r).toMatchObject({ reason: 'uninventoried-platform-table', table: 'sys_scim_provider' });
  });

  it('a database still holding the retired sys_notification_subscription plans, listing it as fate 4', async () => {
    // The table every database that booted before the retirement still holds,
    // in its last declared shape (the 18.0.0 upgrade-harness fixture's DDL).
    db.exec(`
      CREATE TABLE sys_notification_subscription (
        id TEXT PRIMARY KEY, created_at TEXT, updated_at TEXT, organization_id TEXT,
        created_by TEXT, updated_by TEXT, topic TEXT, principal TEXT, enabled INTEGER
      );
      INSERT INTO sys_notification_subscription VALUES
        ('sub_1', '2026-07-01', '2026-07-01', 'org_b', 'usr_1', 'usr_1', 'billing.invoice', 'role:admin', 1),
        ('sub_2', '2026-07-02', '2026-07-02', NULL, NULL, NULL, 'crm.lead', 'user:usr_1', 1);
    `);

    for (const posture of ['isolated', 'single']) {
      const sub = table(await plan(posture), 'sys_notification_subscription');
      expect(sub, posture).toMatchObject({
        source: 'inventory',
        fate: 'report',
        physical: 'present',
        organizationColumn: 'present',
        rows: { total: 2, organizationNull: 1, stamped: 1 },
        fateCounts: { reportedRows: 1 },
        // Reported, never attributed — not even to the Default Organization under single.
        unattributable: [{ id: 'sub_2', reason: 'fate 4: reported, never guessed' }],
        notNull: { willReceive: false, reason: expect.stringContaining('left in place untouched') },
      });
      expect(sub.census, posture).toEqual(['platform-census-2026-08-31']);
      expect(sub.citation, posture).toContain('sys-notification-subscription-retired');
    }

    // Control: without its row the same database is refused, by name.
    const r = await refusal(
      buildOrganizationOwnershipPlan({
        reader: reader(),
        posture: 'isolated',
        database: file,
        inventory: ORGANIZATION_OWNERSHIP_INVENTORY.filter((e) => e.object !== 'sys_notification_subscription'),
      }),
    );
    expect(r).toMatchObject({ reason: 'uninventoried-platform-table', table: 'sys_notification_subscription' });
  });

  it('under single with no Default Organization (two organizations, none of them default), nothing is assigned and the reason says why', async () => {
    db.exec("UPDATE sys_organization SET slug = 'renamed' WHERE id = 'org_default'");
    const p = await plan('single');
    expect(p.defaultOrganization).toBeNull();
    expect(table(p, 'crm_deal').unattributable).toEqual([
      { id: 'deal_2', reason: expect.stringContaining("no Default Organization exists to fall back to (no organization has slug 'default', and the database does not hold exactly one)") },
    ]);
  });

  it('⭐ under single, the sole organization is the Default Organization whatever its slug, as the boot names it', async () => {
    db.exec("DELETE FROM sys_organization WHERE id = 'org_b'; UPDATE sys_organization SET slug = 'renamed' WHERE id = 'org_default'");
    const p = await plan('single');
    expect(p.defaultOrganization).toEqual({ id: 'org_default', slug: 'renamed' });
    expect(table(p, 'crm_deal').attribution).toEqual({ 'default-organization': 1 });
    expect(table(p, 'crm_deal').unattributable).toEqual([]);
    expect(p.defaultOrganizationCreatedByApply).toBe(false);
  });
});

describe('ADR-0131 D10 preflight — it refuses a table it cannot enumerate, naming it', () => {
  it('a platform table carrying the column that the inventory gives no fate', async () => {
    db.exec('CREATE TABLE sys_mystery (id TEXT PRIMARY KEY, organization_id TEXT)');
    const r = await refusal(plan('isolated'));
    expect(r).toMatchObject({ reason: 'uninventoried-platform-table', table: 'sys_mystery' });
  });

  it('a table whose read fails', async () => {
    const r = await refusal(plan('isolated', reader({ failOn: /FROM "sys_approval_action"/ })));
    expect(r).toMatchObject({ reason: 'unreadable-table', table: 'sys_approval_action' });
  });

  it('a table lacking a column its fate reads', async () => {
    db.exec('DROP TABLE sys_position; CREATE TABLE sys_position (id TEXT PRIMARY KEY, organization_id TEXT, name TEXT)');
    const r = await refusal(plan('isolated'));
    expect(r).toMatchObject({ reason: 'missing-column', table: 'sys_position' });
    expect(r.message).toContain('managed_by');
  });

  it('a driver with no catalog statement: its dialect is refused before the plan issues one', async () => {
    const r = await refusal((async () => plan('isolated', { ...reader(), dialect: ceremonyDialectOf({ config: { client: 'oracledb' } }) }))());
    expect(r.reason).toBe('driver-unsupported');
    expect(statements).toEqual([]);
  });

  it('a database that is not an ObjectStack one (the wrong --database-url)', async () => {
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'sys%'").all() as Array<{ name: string }>) {
      db.exec(`DROP TABLE "${name}"`);
    }
    const r = await refusal(plan('isolated'));
    expect(r.reason).toBe('not-an-objectstack-database');
  });

  it('a table whose name cannot be quoted', async () => {
    db.exec('CREATE TABLE "sys bad" (id TEXT, organization_id TEXT)');
    const r = await refusal(plan('isolated'));
    expect(r).toMatchObject({ reason: 'unsafe-identifier', table: 'sys bad' });
  });
});

describe('ADR-0131 D10 preflight — the control: it writes nothing', () => {
  it('leaves the database byte-identical and issues SELECT statements only', async () => {
    db.pragma('wal_checkpoint(TRUNCATE)');
    const digest = (): string => createHash('sha256').update(readFileSync(file)).digest('hex');
    const dump = (): unknown =>
      (db.prepare("SELECT name, sql FROM sqlite_master ORDER BY name").all() as Array<{ name: string }>).map((t) => ({
        ...t,
        rows: /^sqlite_/.test(t.name) || !/^[a-z_]+$/.test(t.name) ? null : db.prepare(`SELECT * FROM "${t.name}" ORDER BY 1`).all(),
      }));
    const before = { bytes: digest(), dump: dump() };

    await plan('isolated');
    await plan('single');

    expect({ bytes: digest(), dump: dump() }).toEqual(before);
    expect(statements.length).toBeGreaterThan(20);
    expect(statements.filter((s) => !/^SELECT\b/.test(s.trim()))).toEqual([]);
  });
});

/**
 * [#32540, ruling C4] `@objectstack/metadata`'s `DatabaseLoader` keeps a row
 * per binding of one package's action name, the bound object in
 * `bundle_member` (NULL: object-less). The ceremony reads the column as a
 * generic part of the overlay key, never as a locale: one package's `digest`
 * on o1, on o2 and object-less are three keys, not a reported duplicate; a
 * second row of one binding still is one. (`stored-package-references.ts`'s
 * pair-member walk reads `ITEM_KEY_DISCRIMINATORS` types only, so never an
 * action row; its package-less walk carries the column as a finding's label.)
 */
describe('[#32540] an action\'s bindings, its object in `bundle_member`, are distinct overlay keys', () => {
  it('one package\'s action on o1, o2 and object-less is no duplicate; a second o1 row is one', async () => {
    const duplicates = async () =>
      table(await plan('isolated'), 'sys_metadata').categories.find((c) => c.id === 'environment-overlay-duplicates')?.groups;
    db.exec(`ALTER TABLE sys_metadata ADD COLUMN bundle_member TEXT;
      UPDATE sys_metadata SET bundle_member = 'en-US' WHERE id = 'md_2';
      UPDATE sys_metadata SET bundle_member = 'fr-FR' WHERE id = 'md_3';
      INSERT INTO sys_metadata (id, organization_id, type, name, state, package_id, bundle_member) VALUES
        ('act_o1', NULL, 'action', 'digest', 'active', 'com.acme.alpha', 'o1'),
        ('act_o2', NULL, 'action', 'digest', 'active', 'com.acme.alpha', 'o2'),
        ('act_global', NULL, 'action', 'digest', 'active', 'com.acme.alpha', NULL);`);
    expect(await duplicates()).toBe(0);
    db.exec(`INSERT INTO sys_metadata (id, organization_id, type, name, state, package_id, bundle_member)
      VALUES ('act_o1_again', NULL, 'action', 'digest', 'active', 'com.acme.alpha', 'o1');`);
    expect(await duplicates()).toBe(1);
  });
});

describe('[#46141] a stored file only an attachment version names', () => {
  const seedFiles = (): void => {
    db.exec(`
      CREATE TABLE sys_file (id TEXT PRIMARY KEY, organization_id TEXT, ref_object TEXT, ref_id TEXT);
      INSERT INTO sys_file VALUES ('file_old', NULL, NULL, NULL), ('file_split', NULL, NULL, NULL), ('file_free', NULL, NULL, NULL), ('file_agreed', NULL, NULL, NULL), ('file_crossed', NULL, NULL, NULL);
      CREATE TABLE sys_attachment (id TEXT PRIMARY KEY, organization_id TEXT, file_id TEXT, parent_object TEXT, parent_id TEXT);
      INSERT INTO sys_attachment VALUES
        ('att_1', 'org_b', 'file_now', 'crm_deal', 'deal_1'),
        ('att_2', 'org_b', 'file_split', 'crm_deal', 'deal_1'),
        ('att_3', 'org_default', 'file_split', 'crm_deal', 'deal_1'),
        ('att_4', 'org_b', 'file_agreed', 'crm_deal', 'deal_1'),
        ('att_5', 'org_b', 'file_crossed', 'crm_deal', 'deal_1');
    `);
  };

  it('the inventory asks its field, then its attachments and their versions together', () => {
    expect(inventoryEntryFor('sys_file')?.anchors).toEqual([
      { kind: 'subject', objectColumn: 'ref_object', idColumn: 'ref_id' },
      { kind: 'holder', holderObject: 'sys_attachment', holderKey: 'file_id' },
      { kind: 'holder', holderObject: 'sys_attachment_version', holderKey: 'file_id' },
    ]);
    expect(JOINTLY_HELD_OBJECTS.has('sys_file')).toBe(true);
    expect(inventoryEntryFor('sys_attachment_version')).toMatchObject({
      fate: 'attribution', anchors: [{ kind: 'parent', childKey: 'attachment_id', parentObject: 'sys_attachment' }],
    });
  });

  it('takes the organization of its version row, and the version row that of its attachment', async () => {
    seedFiles();
    db.exec(`
      CREATE TABLE sys_attachment_version (id TEXT PRIMARY KEY, organization_id TEXT, attachment_id TEXT, file_id TEXT);
      INSERT INTO sys_attachment_version VALUES
        ('ver_1', 'org_b', 'att_1', 'file_old'),
        ('ver_2', NULL, 'att_1', 'file_now'),
        ('ver_3', 'org_b', 'att_2', 'file_split'),
        ('ver_4', 'org_b', 'att_1', 'file_agreed'),
        ('ver_5', 'org_default', 'att_3', 'file_crossed');
    `);
    const p = await plan('isolated');
    expect(table(p, 'sys_file').attribution).toEqual({ 'holder:sys_attachment_version.file_id': 1, 'holder:sys_attachment.file_id': 1 });
    // A version row does not settle what two attachments leave open (file_split),
    // and an attachment does not settle what a version of another one contradicts (file_crossed).
    expect(table(p, 'sys_file').unattributable).toEqual([
      { id: 'file_crossed', reason: 'sys_attachment and sys_attachment_version holders disagree (2 organizations)' },
      { id: 'file_free', reason: 'no stamped sys_attachment holder' },
      { id: 'file_split', reason: 'sys_attachment and sys_attachment_version holders disagree (2 organizations)' },
    ]);
    expect(table(p, 'sys_attachment_version')).toMatchObject({
      fate: 'attribution', attribution: { 'parent:attachment_id->sys_attachment': 1 }, unattributable: [],
    });
  });

  it('a stamped version row whose attachment is gone still gives its file an organization, unlike the sys_file backfill', async () => {
    seedFiles();
    db.exec(`
      CREATE TABLE sys_attachment_version (id TEXT PRIMARY KEY, organization_id TEXT, attachment_id TEXT, file_id TEXT);
      INSERT INTO sys_attachment_version VALUES ('ver_1', 'org_b', 'att_gone', 'file_old'), ('ver_2', NULL, 'att_gone', 'file_free');
    `);
    const p = await plan('isolated');
    expect(table(p, 'sys_file').attribution).toMatchObject({ 'holder:sys_attachment_version.file_id': 1 });
    const open = table(p, 'sys_file').unattributable.map((row) => row.id);
    expect(open).not.toContain('file_old');
    // An unstamped one gives nothing, and is itself listed.
    expect(open).toContain('file_free');
    expect(table(p, 'sys_attachment_version').unattributable.map((row) => row.id)).toEqual(['ver_2']);
  });

  it('a database from before attachment versions plans as it did, and lists the table as absent', async () => {
    seedFiles();
    const p = await plan('isolated');
    expect(table(p, 'sys_file').attribution).toEqual({ 'holder:sys_attachment.file_id': 2 });
    expect(table(p, 'sys_file').unattributable).toEqual([
      { id: 'file_free', reason: 'no stamped sys_attachment holder' },
      { id: 'file_old', reason: 'no stamped sys_attachment holder' },
      { id: 'file_split', reason: 'sys_attachment holders disagree (2 organizations)' },
    ]);
    expect(table(p, 'sys_attachment_version')).toMatchObject({ physical: 'absent', rows: null });
  });
});
