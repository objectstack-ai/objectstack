// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  SqlDriver,
  buildIndexName,
  classifyIndexKeyPart,
  diffManagedIndexes,
  isManagedIndexName,
  parseIndexDdl,
} from '../src/index.js';
import { RETIRED_GENERATED_INDEXES } from './retired-generated-indexes.js';

/**
 * Index-dimension managed-schema drift (#3728).
 *
 * The gap this closes: `detectManagedDrift` was column-only, so the #3696
 * unique-scope migration had nowhere to surface. It compensated by executing
 * its DROP + CREATE inline during `initObjects` — in every environment,
 * production included — leaving one log line and nothing for `os migrate plan`
 * to show. An operator who wanted to eyeball the DDL before it hit the database
 * had no way to.
 *
 * The contract now:
 *   - `syncTableIndexes` is ADDITIVE ONLY. It never drops or rewrites an index.
 *   - The legacy retirement is a `replace_unique_index` drift entry: visible in
 *     `os migrate plan`, applied by `os migrate apply`, and auto-applied at boot
 *     only under the same dev `autoMigrate: 'safe'` policy that governs every
 *     other safe drift (#2186).
 *   - Declared-index drift (missing / redefined / orphaned) is detected too.
 */
describe('SqlDriver index drift (#3728)', () => {
  let knexInstance: any;

  const makeDriver = (opts: any = {}) => {
    const d = new SqlDriver({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
      ...opts,
    });
    knexInstance = (d as any).knex;
    (d as any).logger = { warn: vi.fn(), info: vi.fn() };
    return d;
  };

  afterEach(async () => {
    await knexInstance?.destroy();
    knexInstance = undefined;
  });

  /** The pre-#3696 physical shape: a global unique index on a tenant-scoped field. */
  const seedLegacyGlobalUnique = async (indexName = 'product_code_unique') => {
    await knexInstance.schema.createTable('product', (t: any) => {
      t.string('id').primary();
      t.string('organization_id');
      t.string('code');
    });
    await knexInstance.raw(`CREATE UNIQUE INDEX ${indexName} ON product (code)`);
    await knexInstance('product').insert([
      { id: 'r1', organization_id: 'org_a', code: 'PROD-00001' },
      { id: 'r2', organization_id: 'org_a', code: 'PROD-00002' },
    ]);
  };

  const productMeta = [
    {
      name: 'product',
      fields: {
        organization_id: { type: 'string' },
        code: { type: 'string', unique: true },
      },
    },
  ];

  /**
   * Unique index name → canonical key parts, read from the index DDL so
   * expression keys are visible (`PRAGMA index_info` reports a NULL name for
   * them). A plain column reads as its name; a legacy NULL-safe organization
   * key part (ADR-0120 D3) reads as `COALESCE(<column>)` — literal elided, the
   * same literal-agnostic identity the drift differ compares on. New DDL keys
   * the plain organization column (ADR-0131 D1), so the pins below expect none.
   */
  const uniqueIndexColumns = async (table: string): Promise<Record<string, string[]>> => {
    const list: any = await knexInstance.raw(`PRAGMA index_list(${table})`);
    const master: any = await knexInstance.raw(
      `SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ?`,
      [table],
    );
    const ddlByName = new Map<string, string>();
    for (const r of Array.isArray(master) ? master : (master?.rows ?? [])) {
      if (typeof r?.sql === 'string' && r.sql) ddlByName.set(r.name, r.sql);
    }
    const out: Record<string, string[]> = {};
    for (const idx of list) {
      if (idx.origin === 'pk' || idx.unique !== 1) continue;
      const parsed = parseIndexDdl(ddlByName.get(idx.name) ?? '');
      if (parsed) {
        out[idx.name] = parsed.keyParts.map((p) => {
          const part = classifyIndexKeyPart(p);
          if (part.kind === 'column') return part.column;
          return part.column === null ? p : `COALESCE(${part.column})`;
        });
      } else {
        const info: any = await knexInstance.raw(`PRAGMA index_info("${idx.name}")`);
        out[idx.name] = info.map((c: any) => c.name);
      }
    }
    return out;
  };

  // ── The issue: the migration is now VISIBLE before it runs ────────────────

  describe('the legacy unique migration is planned, not silently executed', () => {
    it('boot leaves the legacy index in place (autoMigrate off) and reports it as safe drift', async () => {
      const driver = makeDriver(); // autoMigrate defaults to 'off' — i.e. production
      await seedLegacyGlobalUnique();
      await driver.initObjects(productMeta);

      // The DDL did NOT happen behind the operator's back...
      const uniques = await uniqueIndexColumns('product');
      expect(uniques['product_code_unique']).toEqual(['code']);

      // ...and `os migrate plan` can see exactly what it would do.
      const drift = await driver.detectManagedDrift();
      const entry = drift.find((d) => d.op.type === 'replace_unique_index');
      expect(entry).toBeDefined();
      expect(entry!.kind).toBe('index_mismatch');
      expect(entry!.category).toBe('safe');
      expect(entry!.table).toBe('product');
      expect(entry!.op).toMatchObject({
        dropIndexNames: ['product_code_unique'],
        createColumns: ['organization_id', 'code'],
      });
      expect(entry!.message).toMatch(/os migrate apply/);
    });

    it('warns at boot with an actionable hint instead of running the DDL', async () => {
      const driver = makeDriver();
      await seedLegacyGlobalUnique();
      await driver.initObjects(productMeta);

      const warned = ((driver as any).logger.warn as ReturnType<typeof vi.fn>).mock.calls
        .map((c: any[]) => String(c[0]))
        .join('\n');
      expect(warned).toMatch(/os migrate/);
      expect(warned).toMatch(/product\.code/);
    });

    it('detects the `uniq_<table>_<col>` spelling the old rebuild path emitted', async () => {
      const driver = makeDriver();
      await seedLegacyGlobalUnique('uniq_product_code');
      await driver.initObjects(productMeta);

      const drift = await driver.detectManagedDrift();
      const entry = drift.find((d) => d.op.type === 'replace_unique_index');
      expect((entry!.op as any).dropIndexNames).toEqual(['uniq_product_code']);
    });

    it("does NOT report a unique: 'global' field's single-column index", async () => {
      const driver = makeDriver();
      await knexInstance.schema.createTable('runtime', (t: any) => {
        t.string('id').primary();
        t.string('organization_id');
        t.string('hostname');
      });
      await knexInstance.raw('CREATE UNIQUE INDEX uniq_runtime_hostname ON runtime (hostname)');

      await driver.initObjects([
        {
          name: 'runtime',
          fields: {
            organization_id: { type: 'string' },
            hostname: { type: 'string', unique: 'global' },
          },
        },
      ]);

      expect(await driver.detectManagedDrift()).toHaveLength(0);
    });

    it('reports nothing once the composite is the only unique index', async () => {
      const driver = makeDriver();
      await driver.initObjects(productMeta); // fresh table, built to spec
      expect(await driver.detectManagedDrift()).toHaveLength(0);
    });
  });

  // ── #3955: a DECLARED single-column unique is not legacy debt ─────────────
  //
  // An object may declare both a tenant-scoped field-level `unique: true` and
  // an object-level single-column unique index on the same column (HotCRM's
  // `crm_contact` does exactly this: `email: { unique: true }` plus
  // `indexes: [{ fields: ['email'], unique: true }]`). The declared index
  // materializes under `buildIndexName` — `uniq_<table>_<col>` — which is also
  // one of the two spellings the legacy detector looks for. It was therefore
  // reported as pre-#3696 debt to be dropped, and the plan never converged.
  describe('a currently-declared single-column unique index is never called legacy (#3955)', () => {
    const contactMeta = [
      {
        name: 'hp_contact',
        fields: {
          organization_id: { type: 'string' },
          email: { type: 'string', unique: true },
          last_name: { type: 'string' },
        },
        indexes: [
          { fields: ['email'], unique: true },
          { fields: ['last_name'] },
        ],
      },
    ];

    it('builds both indexes and then reports NO drift on a fresh table', async () => {
      const driver = makeDriver();
      await driver.initObjects(contactMeta);

      // Both are current intent: the plain tenant composite from the
      // field-level `unique: true` (ADR-0131 D1), and the verbatim declared
      // global unique.
      const uniques = await uniqueIndexColumns('hp_contact');
      expect(uniques['uniq_hp_contact_organization_id_email']).toEqual(['organization_id', 'email']);
      expect(uniques['uniq_hp_contact_email']).toEqual(['email']);

      // Before the fix this reported `replace_unique_index` — proposing to drop
      // the index the very same sync had just created from metadata.
      expect(await driver.detectManagedDrift()).toHaveLength(0);
    });

    it('does not ping-pong: applying the plan converges instead of recreating work', async () => {
      const driver = makeDriver();
      await driver.initObjects(contactMeta);

      // Round 1: nothing to do. Round 2 (the old loop's second half) likewise —
      // the declared index is still there, so nothing reports it missing.
      for (let round = 0; round < 3; round++) {
        const drift = await driver.detectManagedDrift();
        expect(drift, `round ${round + 1} should be clean`).toHaveLength(0);
        await driver.applyMigrationEntries(drift, { allowDestructive: false });
      }

      const uniques = await uniqueIndexColumns('hp_contact');
      expect(Object.keys(uniques).sort()).toEqual([
        'uniq_hp_contact_email',
        'uniq_hp_contact_organization_id_email',
      ]);
    });

    it('still retires a genuinely legacy index when metadata declares no such index', async () => {
      // The #3728 behaviour must survive the filter: the same `uniq_<table>_<col>`
      // spelling IS legacy when nothing in metadata declares it.
      const driver = makeDriver();
      await seedLegacyGlobalUnique('uniq_product_code');
      await driver.initObjects(productMeta); // no declared `indexes[]`

      const drift = await driver.detectManagedDrift();
      const entry = drift.find((d) => d.op.type === 'replace_unique_index');
      expect(entry, 'a legacy index nobody declares must still be retired').toBeDefined();
      expect((entry!.op as any).dropIndexNames).toEqual(['uniq_product_code']);
    });

    it('retires the knex-spelled legacy index even when the buildIndexName spelling is declared', async () => {
      // Only the declared spelling is exempt. A pre-#3696 `<table>_<col>_unique`
      // left over from the old createColumn path is still debt.
      const driver = makeDriver();
      await knexInstance.schema.createTable('hp_contact', (t: any) => {
        t.string('id').primary();
        t.string('organization_id');
        t.string('email');
        t.string('last_name');
      });
      await knexInstance.raw('CREATE UNIQUE INDEX hp_contact_email_unique ON hp_contact (email)');
      await driver.initObjects(contactMeta);

      const drift = await driver.detectManagedDrift();
      const entry = drift.find((d) => d.op.type === 'replace_unique_index');
      expect(entry).toBeDefined();
      expect((entry!.op as any).dropIndexNames).toEqual(['hp_contact_email_unique']);
    });
  });

  // ── Applying it through `os migrate apply` ────────────────────────────────

  describe('applyMigrationEntries', () => {
    it('replaces the legacy global unique WITHOUT --allow-destructive, preserving data', async () => {
      const driver = makeDriver();
      await seedLegacyGlobalUnique();
      await driver.initObjects(productMeta);

      const drift = await driver.detectManagedDrift();
      const { applied, skipped } = await driver.applyMigrationEntries(drift, { allowDestructive: false });
      expect(applied.some((d) => d.op.type === 'replace_unique_index')).toBe(true);
      expect(skipped).toHaveLength(0);

      const uniques = await uniqueIndexColumns('product');
      expect(uniques['product_code_unique']).toBeUndefined();
      // The replacement is the plain composite (ADR-0131 D1).
      expect(Object.values(uniques)).toContainEqual(['organization_id', 'code']);

      // Existing rows survived, and the cross-tenant insert the issue is about works.
      expect(await driver.count('product', {})).toBe(2);
      const b = await driver.create('product', { organization_id: 'org_b', code: 'PROD-00001' });
      expect(b.code).toBe('PROD-00001');

      // Converged: re-running finds nothing.
      expect(await driver.detectManagedDrift()).toHaveLength(0);
    });

    it('is idempotent — applying twice is a no-op the second time', async () => {
      const driver = makeDriver();
      await seedLegacyGlobalUnique();
      await driver.initObjects(productMeta);

      const drift = await driver.detectManagedDrift();
      await driver.applyMigrationEntries(drift, { allowDestructive: false });
      const again = await driver.applyMigrationEntries(drift, { allowDestructive: false });
      expect(again.skipped).toHaveLength(0);
      expect(Object.values(await uniqueIndexColumns('product'))).toContainEqual(['organization_id', 'code']);
    });
  });

  // ── Boot-time self-heal still exists, under the #2186 policy ──────────────

  describe("dev auto-reconcile (autoMigrate: 'safe')", () => {
    it('self-heals the legacy unique on restart, so the cross-tenant insert succeeds', async () => {
      const driver = makeDriver({ autoMigrate: 'safe' });
      await seedLegacyGlobalUnique();

      await driver.initObjects(productMeta); // simulates restart after pull+rebuild

      const uniques = await uniqueIndexColumns('product');
      expect(uniques['product_code_unique']).toBeUndefined();
      expect(Object.values(uniques)).toContainEqual(['organization_id', 'code']);
      expect(await driver.detectManagedDrift()).toHaveLength(0);

      const b = await driver.create('product', { organization_id: 'org_b', code: 'PROD-00001' });
      expect(b.code).toBe('PROD-00001');
    });

    it('is force-disabled under NODE_ENV=production — the index survives untouched', async () => {
      const prev = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        const driver = makeDriver({ autoMigrate: 'safe' });
        await seedLegacyGlobalUnique();
        await driver.initObjects(productMeta);

        expect((await uniqueIndexColumns('product'))['product_code_unique']).toEqual(['code']);
        expect(
          (await driver.detectManagedDrift()).some((d) => d.op.type === 'replace_unique_index'),
        ).toBe(true);
      } finally {
        process.env.NODE_ENV = prev;
      }
    });
  });

  // ── Declared `indexes[]` drift (the issue's "附带发现") ────────────────────

  describe('declared index drift', () => {
    it('flags a declared index the database is missing (safe / create_index)', async () => {
      const driver = makeDriver();
      await knexInstance.schema.createTable('slug_reservation', (t: any) => {
        t.string('id').primary();
        t.string('slug');
      });
      // Register the metadata without letting the additive sync materialize it,
      // so we observe what an operator sees when a create was skipped or failed.
      (driver as any).managedObjectFields.set('slug_reservation', { slug: { type: 'string' } });
      (driver as any).managedObjectIndexes.set('slug_reservation', [
        { fields: ['slug'], unique: true },
      ]);

      const drift = await driver.detectManagedDrift();
      const entry = drift.find((d) => d.op.type === 'create_index');
      expect(entry).toBeDefined();
      expect(entry!.category).toBe('safe');
      expect((entry!.op as any).indexName).toBe('uniq_slug_reservation_slug');

      await driver.applyMigrationEntries(drift, { allowDestructive: false });
      expect(Object.values(await uniqueIndexColumns('slug_reservation'))).toContainEqual(['slug']);
    });

    it('flags an index whose definition no longer matches the declaration (recreate_index)', async () => {
      const driver = makeDriver();
      await driver.initObjects([
        {
          name: 'domain',
          fields: { organization_id: { type: 'string' }, host: { type: 'string' } },
          indexes: [{ name: 'domain_host_idx', fields: ['host'] }],
        } as any,
      ]);

      // Metadata now wants (organization_id, host) under the SAME name — the
      // additive sync skips by name, so this can never self-heal.
      const drift = await driver.detectManagedDrift([
        {
          name: 'domain',
          fields: { organization_id: { type: 'string' }, host: { type: 'string' } },
          indexes: [{ name: 'domain_host_idx', fields: ['organization_id', 'host'] }],
        } as any,
      ]);
      const entry = drift.find((d) => d.op.type === 'recreate_index');
      expect(entry).toBeDefined();
      expect(entry!.category).toBe('needs_confirm'); // non-unique → cannot fail
      expect(entry!.actual).toBe('(host)');
      expect(entry!.expected).toBe('(organization_id, host)');

      await driver.applyMigrationEntries(drift, { allowDestructive: false });
      const list: any = await knexInstance.raw(`PRAGMA index_info("domain_host_idx")`);
      expect(list.map((c: any) => c.name)).toEqual(['organization_id', 'host']);
    });

    it('rates a redefinition that TIGHTENS to UNIQUE as destructive', async () => {
      const driver = makeDriver();
      await driver.initObjects([
        {
          name: 'domain',
          fields: { host: { type: 'string' } },
          indexes: [{ name: 'domain_host_idx', fields: ['host'] }],
        } as any,
      ]);

      const drift = await driver.detectManagedDrift([
        {
          name: 'domain',
          fields: { host: { type: 'string' } },
          indexes: [{ name: 'domain_host_idx', fields: ['host'], unique: true }],
        } as any,
      ]);
      const entry = drift.find((d) => d.op.type === 'recreate_index');
      expect(entry!.category).toBe('destructive');

      // Skipped without the flag — the CREATE can fail on existing duplicates.
      const r = await driver.applyMigrationEntries(drift, { allowDestructive: false });
      expect(r.skipped.some((d) => d.op.type === 'recreate_index')).toBe(true);
    });

    it('flags an orphaned index we generated as destructive, and drops it with the flag', async () => {
      const driver = makeDriver();
      await driver.initObjects([
        {
          name: 'domain',
          fields: { organization_id: { type: 'string' }, host: { type: 'string' } },
          indexes: [{ fields: ['host'] }],
        } as any,
      ]);
      expect(await (driver as any).getExistingIndexNames('domain')).toContain('idx_domain_host');

      // The declaration is gone from metadata; the index is not.
      const objects = [
        { name: 'domain', fields: { organization_id: { type: 'string' }, host: { type: 'string' } } },
      ];
      const drift = await driver.detectManagedDrift(objects);
      const entry = drift.find((d) => d.op.type === 'drop_index');
      expect(entry).toBeDefined();
      expect(entry!.kind).toBe('unmapped_index');
      expect(entry!.category).toBe('destructive');

      expect(
        (await driver.applyMigrationEntries(drift, { allowDestructive: false })).skipped,
      ).toHaveLength(1);
      await driver.applyMigrationEntries(drift, { allowDestructive: true });
      expect(await (driver as any).getExistingIndexNames('domain')).not.toContain('idx_domain_host');
    });

    it("leaves a DBA's hand-rolled index alone — only our naming is orphan-eligible", async () => {
      const driver = makeDriver();
      await driver.initObjects([{ name: 'domain', fields: { host: { type: 'string' } } }]);
      await knexInstance.raw('CREATE INDEX host_lookup_covering ON domain (host)');

      expect(await driver.detectManagedDrift()).toHaveLength(0);
    });
  });

  // ── Pure differ units ─────────────────────────────────────────────────────

  describe('diffManagedIndexes / isManagedIndexName', () => {
    it('ignores a legacy NAME whose definition is not the legacy shape', async () => {
      // Same name, but it indexes a different column — dropping it would be a
      // pure mistake, so name matching alone must not be enough.
      const entries = diffManagedIndexes({
        table: 'product',
        expected: [{ name: 'uniq_product_organization_id_code', columns: ['organization_id', 'code'], unique: true }],
        legacy: [
          {
            column: 'code',
            legacyColumns: ['code'],
            legacyNames: ['product_code_unique'],
            replacement: { name: 'uniq_product_organization_id_code', columns: ['organization_id', 'code'], unique: true },
          },
        ],
        physical: [
          { name: 'product_code_unique', columns: ['sku'], unique: true },
          { name: 'uniq_product_organization_id_code', columns: ['organization_id', 'code'], unique: true },
        ],
      });
      expect(entries.filter((e) => e.op.type === 'replace_unique_index')).toHaveLength(0);
    });

    it('never treats the primary key index as drift', () => {
      const entries = diffManagedIndexes({
        table: 'product',
        expected: [],
        legacy: [],
        physical: [{ name: 'uniq_product_id', columns: ['id'], unique: true, primary: true }],
      });
      expect(entries).toHaveLength(0);
    });

    it('recognises the hash-suffixed long form of a generated name', () => {
      const table = 'a_very_long_table_name_that_forces_the_hash_suffix_path_here';
      expect(
        isManagedIndexName(table, {
          name: `uniq_${table}`.slice(0, 51) + '_deadbeef',
          columns: ['x'],
          unique: true,
        }),
      ).toBe(true);
      expect(isManagedIndexName(table, { name: 'ops_custom_idx', columns: ['x'], unique: false })).toBe(false);
    });
  });
});

/**
 * The generated index a platform release stopped declaring: `sys_assignment_rule`'s
 * single-column `organization_id` index. Since 19.0 the column is the platform's
 * tenant column, indexed by the platform only on a walled deployment, so every
 * unwalled database created before that release keeps an index nothing declares.
 * Its drop is `safe` — a plain `os migrate apply` takes it and the boot stops
 * warning — while every other orphan keeps the general arm's `destructive`.
 */
describe('a retired generated index is a safe drop; every other orphan stays destructive', () => {
  const TABLE = 'sys_assignment_rule';
  const RETIRED = 'idx_sys_assignment_rule_organization_id';
  /** The table as 19.0 declares it on an unwalled deployment: the tenant column, no index on it. */
  const assignmentRule = [
    {
      name: TABLE,
      fields: {
        organization_id: { type: 'string' },
        name: { type: 'string' },
        object_name: { type: 'string' },
      },
    },
  ];

  let dir: string | undefined;
  const drivers: SqlDriver[] = [];
  afterEach(async () => {
    while (drivers.length) await (drivers.pop() as any).knex.destroy();
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  /** A driver over one on-disk SQLite file, so a second driver is a second boot of the same database. */
  const boot = (file: string, opts: Record<string, unknown> = {}) => {
    const d = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true, ...opts });
    (d as any).logger = { warn: vi.fn(), info: vi.fn() };
    drivers.push(d);
    return d;
  };
  const warned = (d: SqlDriver): string[] =>
    ((d as any).logger.warn as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));

  /** The database an earlier release left: the table, its rows, and the index it declared then. */
  const seedPre19 = async (extraIndexes: string[] = []) => {
    dir = mkdtempSync(join(tmpdir(), 'retired-index-'));
    const file = join(dir, 'db.sqlite');
    const seed = boot(file);
    const knex = (seed as any).knex;
    await knex.schema.createTable(TABLE, (t: any) => {
      t.string('id').primary();
      t.string('organization_id');
      t.string('name');
      t.string('object_name');
    });
    await knex.raw(`CREATE INDEX ${RETIRED} ON ${TABLE} (organization_id)`);
    for (const ddl of extraIndexes) await knex.raw(ddl);
    await knex(TABLE).insert([
      { id: 'r1', organization_id: 'org_a', name: 'route_a', object_name: 'ticket' },
      { id: 'r2', organization_id: 'org_b', name: 'route_b', object_name: 'ticket' },
    ]);
    return file;
  };

  it('names exactly the index the sync generated, and nothing UNIQUE', () => {
    for (const r of RETIRED_GENERATED_INDEXES) {
      expect(r.unique).toBe(false);
      expect(r.indexName).toBe(buildIndexName(r.table, [...r.columns], false));
    }
    expect(RETIRED_GENERATED_INDEXES.map((r) => `${r.table}.${r.indexName}`)).toContain(`${TABLE}.${RETIRED}`);
  });

  it('a pre-19 database: the plan shows the drop as safe, a plain apply takes it, and the next boot is silent', async () => {
    const file = await seedPre19();

    const first = boot(file); // autoMigrate off: the production posture
    await first.initObjects(assignmentRule);
    const drift = await first.detectManagedDrift();
    expect(drift).toHaveLength(1);
    expect(drift[0]).toMatchObject({
      kind: 'unmapped_index',
      table: TABLE,
      category: 'safe',
      op: { type: 'drop_index', table: TABLE, indexName: RETIRED },
    });
    expect(drift[0].message).toContain('"os migrate apply" drops it');
    expect(drift[0].message).not.toContain('--allow-destructive');
    // The boot's line before the apply is that finding, not the orphan remedy.
    const before = warned(first).filter((m) => m.startsWith('[schema-drift]'));
    expect(before).toEqual([`[schema-drift] ${drift[0].message}`]);

    // `os migrate apply --yes` without --allow-destructive.
    const { applied, skipped } = await first.applyMigrationEntries(drift, { allowDestructive: false });
    expect(applied).toHaveLength(1);
    expect(skipped).toHaveLength(0);
    expect(await (first as any).getExistingIndexNames(TABLE)).not.toContain(RETIRED);
    expect(await first.count(TABLE, {})).toBe(2);
    expect(await first.detectManagedDrift()).toHaveLength(0);

    const second = boot(file);
    await second.initObjects(assignmentRule);
    expect(warned(second).filter((m) => m.startsWith('[schema-drift]'))).toEqual([]);
  });

  it("dev autoMigrate: 'safe' drops it at boot", async () => {
    const file = await seedPre19();
    const dev = boot(file, { autoMigrate: 'safe' });
    await dev.initObjects(assignmentRule);
    expect(await (dev as any).getExistingIndexNames(TABLE)).not.toContain(RETIRED);
    expect(warned(dev).filter((m) => m.startsWith('[schema-drift]'))).toEqual([]);
    expect(await dev.detectManagedDrift()).toHaveLength(0);
  });

  it('control: another orphaned generated index on the same table, and a UNIQUE one, stay destructive', async () => {
    const file = await seedPre19([
      `CREATE INDEX idx_${TABLE}_object_name ON ${TABLE} (object_name)`,
      `CREATE UNIQUE INDEX uniq_${TABLE}_organization_id_name ON ${TABLE} (organization_id, name)`,
    ]);
    const driver = boot(file);
    await driver.initObjects(assignmentRule);
    const byName = new Map((await driver.detectManagedDrift()).map((d) => [(d.op as any).indexName, d]));

    expect(byName.get(RETIRED)?.category).toBe('safe');
    for (const name of [`idx_${TABLE}_object_name`, `uniq_${TABLE}_organization_id_name`]) {
      expect(byName.get(name)).toMatchObject({ kind: 'unmapped_index', category: 'destructive' });
      expect(byName.get(name)!.message).toContain('"os migrate apply --allow-destructive" to drop it');
    }
    const { skipped } = await driver.applyMigrationEntries([...byName.values()], { allowDestructive: false });
    expect(skipped.map((d) => (d.op as any).indexName).sort()).toEqual([`idx_${TABLE}_object_name`, `uniq_${TABLE}_organization_id_name`]);
  });

  it('control: the retired NAME over any other shape, or on another table, is an ordinary orphan', () => {
    const orphan = (table: string, physical: Parameters<typeof diffManagedIndexes>[0]['physical'][number]) =>
      diffManagedIndexes({ table, expected: [], legacy: [], physical: [physical] });

    expect(orphan(TABLE, { name: RETIRED, columns: ['organization_id'], unique: false })[0].category).toBe('safe');
    // UNIQUE under the retired name: a constraint, never declared safe.
    expect(orphan(TABLE, { name: RETIRED, columns: ['organization_id'], unique: true })[0].category).toBe('destructive');
    // A different key under the retired name.
    expect(orphan(TABLE, { name: RETIRED, columns: ['organization_id', 'name'], unique: false })[0].category).toBe('destructive');
    // A partial index under the retired name is one the sync never built: not offered at all.
    expect(orphan(TABLE, { name: RETIRED, columns: ['organization_id'], unique: false, partial: true })).toHaveLength(0);
    // The same shape on another table.
    expect(
      orphan('sys_queue', { name: 'idx_sys_queue_organization_id', columns: ['organization_id'], unique: false })[0].category,
    ).toBe('destructive');
  });

  it("a 19.0 database's three-column amendment index: the boot builds the two-column one, and a plain apply drops the old", async () => {
    const AMENDMENT = 'sys_audit_amendment';
    const OLD = 'idx_sys_audit_amendment_sealed_object_chain_key_kind';
    const NEW = 'idx_sys_audit_amendment_sealed_object_chain_key';
    const amendment = (key: string[]) => [
      {
        name: AMENDMENT,
        fields: {
          sealed_object: { name: 'sealed_object', type: 'text', maxLength: 255 },
          chain_key: { name: 'chain_key', type: 'text', maxLength: 259 },
          kind: { name: 'kind', type: 'select' },
        },
        indexes: [{ fields: key }],
      },
    ];
    dir = mkdtempSync(join(tmpdir(), 'retired-index-'));
    const file = join(dir, 'db.sqlite');
    const old = boot(file);
    await old.initObjects(amendment(['sealed_object', 'chain_key', 'kind']));
    await old.create(AMENDMENT, { id: 'a1', sealed_object: 'sys_audit_log', chain_key: 'org:o1', kind: 'expiry' });
    expect(await (old as any).getExistingIndexNames(AMENDMENT)).toContain(OLD);

    const next = boot(file);
    await next.initObjects(amendment(['sealed_object', 'chain_key']));
    expect([...(await (next as any).getExistingIndexNames(AMENDMENT))]).toEqual(expect.arrayContaining([OLD, NEW]));
    const drift = await next.detectManagedDrift();
    expect(drift).toHaveLength(1);
    expect(drift[0]).toMatchObject({ category: 'safe', op: { type: 'drop_index', table: AMENDMENT, indexName: OLD } });

    await next.applyMigrationEntries(drift, { allowDestructive: false });
    const names = await (next as any).getExistingIndexNames(AMENDMENT);
    expect(names).toContain(NEW);
    expect(names).not.toContain(OLD);
    expect(await next.count(AMENDMENT, {})).toBe(1);
    expect(await next.detectManagedDrift()).toHaveLength(0);
  });

  it('a walled deployment declares the index again under the same name: no drift at all', () => {
    expect(
      diffManagedIndexes({
        table: TABLE,
        expected: [{ name: buildIndexName(TABLE, ['organization_id'], false), columns: ['organization_id'], unique: false }],
        legacy: [],
        physical: [{ name: RETIRED, columns: ['organization_id'], unique: false }],
      }),
    ).toEqual([]);
  });
});
