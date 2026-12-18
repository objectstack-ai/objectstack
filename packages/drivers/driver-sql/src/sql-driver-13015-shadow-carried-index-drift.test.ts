// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Commit cd1348802 — a healthy #11627 hash-shadow UNIQUE is not drift, and the remedy the
 * differ used to propose would have DROPPED the constraint it was reconciling.
 *
 * ## The defect
 *
 * `diffManagedIndexes` compared the declared key against the columns the index
 * physically KEYS. A shadow-carried UNIQUE keys exactly one driver-owned
 * VARBINARY(32) generated column, so that comparison could never match: a clean
 * `initObjects` reported the index the same boot had just created as
 * `index_mismatch` / `destructive` / `recreate_index`.
 *
 * ## Why the remedy was worse than the defect
 *
 * `recreate_index` drops the UNIQUE by name and re-runs the sync. The sync
 * retakes the shadow route — and the shadow `ALTER TABLE ... ADD COLUMN` then
 * failed on the SURVIVING generated column (dropping an index does not drop the
 * column it keys). That failure is matched by neither the "already exists"
 * absorb (which spells INDEX names) nor the unique-violation branch, so the
 * apply ended with the constraint dropped and not re-created. An operator
 * following `os migrate apply --allow-destructive`, as the finding's own
 * message instructed, removed a live uniqueness guarantee.
 *
 * ## What is pinned here
 *
 * Half the vocabulary was already taught: the ORPHAN-column pass guards the
 * shadow via `isHashShadowColumn` while the index it carries was proposed for
 * destructive rebuild. The fix makes both passes read one vocabulary — so the
 * pins below are as much about the differ NOT going quiet as about it going
 * quiet in the right place. Every "no finding" assertion carries a COLOCATED
 * positive control in the same `diffManagedIndexes` call: a genuinely drifted
 * index that must still be reported. A fix that simply skipped every shadow
 * would pass the first half and fail the stale-shadow pins.
 *
 * The live-MySQL cell reads the PHYSICAL catalog (`information_schema`) rather
 * than the differ's own report about itself, and runs opt-in:
 *
 *   OS_TEST_MYSQL_URL=mysql://root:root@127.0.0.1:3306/conformance \
 *     pnpm --filter @objectstack/driver-sql test
 */

import { describe, it, expect, afterEach } from 'vitest';
import { SqlDriver, diffManagedIndexes } from '../src/index.js';
// The shadow vocabulary stays INTERNAL to this package — nothing outside it
// consumes a hash shadow, so commit cd1348802 deliberately did not widen the published
// surface. Imported from the module, exactly as the #11627 and commit df1c75c4b suites do.
import {
  enforcedIndexKey,
  hashShadowColumnFor,
  isHashShadowCarrier,
  isHashShadowColumn,
  parseHashShadowKeyParts,
  type ExpectedIndex,
  type LegacyUniqueReplacement,
  type PhysicalIndex,
} from './schema-drift.js';
import { MYSQL_CELL, declareDialectCell } from './live-dialect-matrix.testkit.js';
import { asPre18TenantColumn } from './pre-18-tenant-column.testkit.js';

// ─────────────────────────────────────────────────────────────────────────
// Fixtures — the shapes `introspectIndexes` produces on MySQL
// ─────────────────────────────────────────────────────────────────────────

const TABLE = 'os13015_probe';
/** The org-scoped declared unique whose key MySQL cannot express directly. */
const DECLARED_NAME = 'uniq_os13015_probe_organization_id_v';
const SHADOW = hashShadowColumnFor(DECLARED_NAME);

const declaredOrgUnique: ExpectedIndex = {
  name: DECLARED_NAME,
  columns: ['organization_id', 'v'],
  unique: true,
  nullSafeColumns: ['organization_id'],
};

/**
 * A shadow-carried index as the catalog reports it: ONE plain generated column
 * as the whole key. `expressions` is empty — the shadow is a real column, not
 * an EXPRESSION key part, which is precisely why `isRuntimeManagedIndex` never
 * covered this case.
 */
const carrier = (shadowKey?: PhysicalIndex['shadowKey']): PhysicalIndex => ({
  name: DECLARED_NAME,
  columns: [SHADOW],
  unique: true,
  ...(shadowKey ? { shadowKey } : {}),
});

/** What a HEALTHY (since commit df1c75c4b) shadow hashes: the declared NULL-safe key. */
const healthyKey = [
  { column: 'organization_id', nullSafe: true },
  { column: 'v', nullSafe: false },
];

/** What a shadow from BEFORE commit df1c75c4b hashes: the same columns, RAW. */
const staleKey = [
  { column: 'organization_id', nullSafe: false },
  { column: 'v', nullSafe: false },
];

/**
 * The colocated POSITIVE CONTROL, present in every call below: an ordinary
 * declared unique that really has drifted (declared NULL-safe, physically
 * bare). It must keep producing a finding, so an empty result for the shadow
 * can never be read as "the differ stopped reporting".
 *
 * Deliberately shares no key column and no name fragment with the shadow
 * fixtures — the control must not be a substring of the term under test.
 */
const CONTROL_NAME = 'uniq_os13015_probe_organization_id_ctl';
const declaredControl: ExpectedIndex = {
  name: CONTROL_NAME,
  columns: ['organization_id', 'ctl'],
  unique: true,
  nullSafeColumns: ['organization_id'],
};
const physicalControl: PhysicalIndex = {
  name: CONTROL_NAME,
  columns: ['organization_id', 'ctl'],
  unique: true,
};

const diff = (expected: ExpectedIndex[], physical: PhysicalIndex[]) =>
  diffManagedIndexes({
    table: TABLE,
    expected,
    legacy: [],
    physical,
    tenantField: 'organization_id',
  });

describe('shadow-carried UNIQUE is not index drift (#13015)', () => {
  it('derives the shadow column from the index name, and recognises the carrier', () => {
    expect(SHADOW).toBe(`${DECLARED_NAME}__hash`);
    expect(isHashShadowColumn(SHADOW)).toBe(true);
    expect(isHashShadowCarrier(carrier())).toBe(true);
    // Not a carrier: an ordinary index, and a shadow-named column keyed by an
    // index it does NOT belong to (the name binds shadow to index, #11627).
    expect(isHashShadowCarrier(physicalControl)).toBe(false);
    expect(isHashShadowCarrier({ name: 'uniq_other', columns: [SHADOW], unique: true })).toBe(false);
  });

  it('reports NO drift for a healthy shadow-carried unique, while still reporting real drift', () => {
    const entries = diff([declaredOrgUnique, declaredControl], [carrier(healthyKey), physicalControl]);
    // The positive control fired — the differ is awake.
    expect(entries.map((e) => e.op.type)).toEqual(['recreate_index']);
    expect((entries[0]!.op as any).indexName).toBe(CONTROL_NAME);
    // …and said nothing at all about the shadow-carried one.
    expect(entries.filter((e) => (e.op as any).indexName === DECLARED_NAME)).toEqual([]);
  });

  it('reports no drift for an UNRESOLVED carrier rather than proposing a destructive drop', () => {
    // The catalog read that resolves the generation expression can fail. The
    // carrier is still recognisable by name, so the differ must decline to
    // reason about it — never propose dropping a constraint on a guess.
    const entries = diff([declaredOrgUnique, declaredControl], [carrier(), physicalControl]);
    expect(entries.map((e) => (e.op as any).indexName)).toEqual([CONTROL_NAME]);
  });

  it('STILL reports a pre-#12998 shadow that hashes the RAW columns', () => {
    // The case a blind skip would have made permanently invisible: same
    // columns, no COALESCE, so every NULL-organization row is unconstrained
    // (#5030's shape) while the boot log calls the constraint carried.
    const entries = diff([declaredOrgUnique], [carrier(staleKey)]);
    expect(entries.length).toBe(1);
    const [entry] = entries;
    expect(entry!.op.type).toBe('recreate_index');
    // Recognised as the ADR-0120 D4 pure tightening, so the duplicate
    // pre-flight runs before anything is dropped.
    expect((entry!.op as any).tightenNullSafeOnly).toBe(true);
    // The report names the key the index ENFORCES, not the digest column it
    // stores — the old message read `UNIQUE (uniq_..._v__hash)`, which told an
    // operator nothing about the constraint at risk.
    expect(entry!.actual).toBe('UNIQUE (organization_id, v)');
    expect(entry!.actual).not.toContain('__hash');
    expect(entry!.expected).toBe("UNIQUE (COALESCE(organization_id, '__global__'), v)");
  });

  it('describes an ORPHANED carrier by the key it enforced, not by its digest column', () => {
    // Declaration gone: `drop_index` is still the right remedy, but the report
    // must be readable.
    const entries = diff([], [carrier(healthyKey)]);
    expect(entries.length).toBe(1);
    expect(entries[0]!.op.type).toBe('drop_index');
    expect(entries[0]!.actual).toBe("UNIQUE (COALESCE(organization_id, '__global__'), v)");
    expect(entries[0]!.message).not.toContain('__hash');
  });

  it('resolves the enforced key from the stored generation expression', () => {
    // The spellings MySQL 8 stores, verbatim: single column, plain composite,
    // and the NULL-safe composite commit df1c75c4b introduced.
    expect(parseHashShadowKeyParts('unhex(sha2(`v`,256))')).toEqual([
      { column: 'v', nullSafe: false },
    ]);
    expect(parseHashShadowKeyParts('unhex(sha2(concat(`a`,0x1f,`b`),256))')).toEqual([
      { column: 'a', nullSafe: false },
      { column: 'b', nullSafe: false },
    ]);
    expect(
      parseHashShadowKeyParts(
        "unhex(sha2(concat(coalesce(`organization_id`,_utf8mb4'__global__'),0x1f,`v`),256))",
      ),
    ).toEqual(healthyKey);
    // An unreadable expression resolves to nothing — which is what keeps the
    // carrier in the "declines to reason about it" branch above.
    expect(parseHashShadowKeyParts('')).toEqual([]);
    expect(enforcedIndexKey(carrier())).toEqual({ columns: [SHADOW], nullSafeColumns: undefined });
    expect(enforcedIndexKey(carrier(healthyKey))).toEqual({
      columns: ['organization_id', 'v'],
      nullSafeColumns: ['organization_id'],
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Live MySQL: the PHYSICAL catalog, before and after the remedy runs
// ─────────────────────────────────────────────────────────────────────────

/**
 * An org-scoped unique over a field too long for a MySQL key part, so the sync
 * is forced down the #11627 shadow route — the same route the live platform
 * members take.
 */
const orgUniqueOn = (name: string) => ({
  name,
  fields: {
    organization_id: { type: 'string' },
    v: { type: 'text', maxLength: 1024 },
  },
  indexes: [{ fields: ['v'], unique: 'organization' as const, name: `uniq_${name}_org_v` }],
});

/**
 * The same unique in its NULL-safe (18.0) form. ADR-0131 D1: a
 * `unique: 'organization'` declaration now keys the PLAIN tenant column, so a
 * COALESCE shadow — and a raw one reported against it — exists only where an
 * input already carries `nullSafeColumns` (honoured verbatim): a database
 * built before 18.x, whose tenant column is also nullable
 * (`asPre18TenantColumn`).
 */
const pre18OrgUniqueOn = (name: string) => ({
  ...orgUniqueOn(name),
  indexes: [
    {
      fields: ['organization_id', 'v'],
      unique: true as const,
      nullSafeColumns: ['organization_id'],
      name: `uniq_${name}_org_v`,
    },
  ],
});

declareDialectCell(MYSQL_CELL, 'shadow-carried index drift (#13015)', (cell) => {
  describe('shadow-carried UNIQUE against the live MySQL catalog (#13015)', () => {
    let driver: SqlDriver;
    afterEach(async () => {
      await driver?.disconnect().catch(() => {});
    });

    /** Physical truth, read from the catalog — never from the DDL we emitted. */
    const catalog = async (table: string) => {
      const knex = (driver as any).knex;
      const cols = await knex
        .select('COLUMN_NAME', 'GENERATION_EXPRESSION')
        .from('information_schema.COLUMNS')
        .where({ TABLE_SCHEMA: knex.client.database(), TABLE_NAME: table });
      const idx = await knex
        .select('INDEX_NAME', 'NON_UNIQUE', 'COLUMN_NAME')
        .from('information_schema.STATISTICS')
        .where({ TABLE_SCHEMA: knex.client.database(), TABLE_NAME: table });
      return { cols, idx };
    };

    /**
     * Is the declared UNIQUE physically present and carried by its shadow?
     * Read as a positive claim from `STATISTICS`, so "no drift" can never be
     * satisfied by an index that simply is not there.
     */
    const carriedUniquePresent = async (table: string, indexName: string) => {
      const { idx } = await catalog(table);
      const parts = idx.filter((i: any) => i.INDEX_NAME === indexName);
      return (
        parts.length === 1 &&
        Number(parts[0].NON_UNIQUE) === 0 &&
        parts[0].COLUMN_NAME === hashShadowColumnFor(indexName)
      );
    };

    // ── Why the 4 it() blocks below carry an explicit 60_000 budget (#13902) ──
    // Each constructs a FRESH `new SqlDriver(...)` against this cell's live
    // server inside their own body — so the live connect cycle, and the
    // schema-sync DDL and catalog read-back that all but the cheapest of these
    // drive through it, are paid PER TEST rather than once in a beforeAll.
    // With no third argument vitest applies its own 5000ms default — a number
    // nobody chose for that work, and one that reddens unrelated PRs when the
    // runner is merely a bit slow (#13688 measured exactly this shape: a timeout,
    // no MySQL error in the logs, on a diff that touched no driver). Sized like
    // this package's siblings — 60_000 is 7 of its 9 explicit budgets — and NOT
    // an assertion that these tests are normally anywhere near that slow.
    it('a freshly synced shadow-carried unique reports no destructive index drift', async () => {
      driver = new SqlDriver(cell.config());
      const obj = orgUniqueOn('os13015_fresh');
      await driver.initObjects([obj]);

      // POSITIVE CONTROL first: the constraint really exists, carried by the
      // shadow. Without this, an empty drift list proves nothing.
      expect(await carriedUniquePresent('os13015_fresh', 'uniq_os13015_fresh_org_v')).toBe(true);

      const drift = await driver.detectManagedDrift([obj]);
      const onIndex = drift.filter((d) => d.kind === 'index_mismatch' || d.kind === 'unmapped_index');
      expect(onIndex).toEqual([]);
      // And the shadow COLUMN is still protected from the orphan-column pass —
      // the half of the vocabulary that was already taught.
      expect(drift.filter((d) => d.kind === 'unmapped_column')).toEqual([]);
    }, 60_000);

    /**
     * The remedy pin. Even on a second boot — the runtime ledger empty again,
     * which is the state the card measured — applying every entry the differ
     * produces WITH `--allow-destructive` must leave the constraint standing.
     * Before the fix this ran `recreate_index`: it dropped the UNIQUE, the
     * re-sync failed on the surviving generated column, and the catalog read
     * below found nothing.
     */
    it('survives "os migrate apply --allow-destructive" over every reported entry', async () => {
      driver = new SqlDriver(cell.config());
      const obj = pre18OrgUniqueOn('os13015_apply');
      await driver.initObjects([obj]);
      await asPre18TenantColumn(driver, 'os13015_apply');
      await driver.disconnect();

      // A SECOND driver: `runtimeCreatedIndexes` starts empty, so the ledger
      // escape hatch cannot mask the differ's verdict.
      driver = new SqlDriver(cell.config());
      await driver.initObjects([obj]);
      const drift = await driver.detectManagedDrift([obj]);
      await driver.applyMigrationEntries(drift, { allowDestructive: true });

      expect(await carriedUniquePresent('os13015_apply', 'uniq_os13015_apply_org_v')).toBe(true);
      // …and it still ENFORCES: two NULL-organization rows with one payload.
      const knex = (driver as any).knex;
      const V = 'q'.repeat(900);
      await knex('os13015_apply').insert({ id: 'a', v: V, organization_id: null });
      await expect(
        knex('os13015_apply').insert({ id: 'b', v: V, organization_id: null }),
      ).rejects.toThrow(/duplicate/i);
    }, 60_000);

    /**
     * The surviving generated column, isolated: drop the index by name (exactly
     * what `recreate_index` does) and re-sync. The shadow column is still
     * there, and the re-sync must RE-KEY it rather than fail on a duplicate
     * column name.
     */
    it('re-keys a surviving shadow column instead of failing the rebuild', async () => {
      driver = new SqlDriver(cell.config());
      const obj = orgUniqueOn('os13015_survive');
      await driver.initObjects([obj]);
      const knex = (driver as any).knex;
      const indexName = 'uniq_os13015_survive_org_v';

      await knex.raw(`ALTER TABLE \`os13015_survive\` DROP INDEX \`${indexName}\``);
      // The column OUTLIVES the index — the whole mechanism of the defect.
      const { cols } = await catalog('os13015_survive');
      expect(cols.filter((c: any) => isHashShadowColumn(c.COLUMN_NAME)).length).toBe(1);
      expect(await carriedUniquePresent('os13015_survive', indexName)).toBe(false);

      await driver.initObjects([obj]);
      expect(await carriedUniquePresent('os13015_survive', indexName)).toBe(true);
    }, 60_000);

    /**
     * The direction a blind skip would have lost: a shadow hashing the RAW
     * columns (what shipped before commit df1c75c4b) must still be reported AND must be
     * repairable — the stale column is re-generated, not reused.
     */
    it('reports and repairs a shadow that hashes the raw columns', async () => {
      driver = new SqlDriver(cell.config());
      const obj = pre18OrgUniqueOn('os13015_stale');
      await driver.initObjects([obj]);
      await asPre18TenantColumn(driver, 'os13015_stale');
      const knex = (driver as any).knex;
      const indexName = 'uniq_os13015_stale_org_v';
      const shadow = hashShadowColumnFor(indexName);

      // Reproduce the physical state from before commit df1c75c4b: raw CONCAT, no COALESCE.
      await knex.raw(`ALTER TABLE \`os13015_stale\` DROP INDEX \`${indexName}\``);
      await knex.raw(`ALTER TABLE \`os13015_stale\` DROP COLUMN \`${shadow}\``);
      await knex.raw(
        `ALTER TABLE \`os13015_stale\` ` +
          `ADD COLUMN \`${shadow}\` VARBINARY(32) GENERATED ALWAYS AS ` +
          `(UNHEX(SHA2(CONCAT(\`organization_id\`, 0x1f, \`v\`), 256))) STORED, ` +
          `ADD UNIQUE KEY \`${indexName}\` (\`${shadow}\`)`,
      );
      const before = await catalog('os13015_stale');
      const staleCol = before.cols.find((c: any) => c.COLUMN_NAME === shadow);
      expect(String(staleCol.GENERATION_EXPRESSION).toLowerCase()).not.toContain('coalesce');

      // The differ must SEE it — a blind skip would report nothing here.
      const drift = await driver.detectManagedDrift([obj]);
      const found = drift.find((d) => (d.op as any).indexName === indexName);
      expect(found, 'a raw-column shadow is real drift and must be reported').toBeTruthy();
      expect(found!.op.type).toBe('recreate_index');

      await driver.applyMigrationEntries(drift, { allowDestructive: true });

      // Repaired in the catalog: the constraint stands and now folds NULL.
      expect(await carriedUniquePresent('os13015_stale', indexName)).toBe(true);
      const after = await catalog('os13015_stale');
      const fixed = after.cols.find((c: any) => c.COLUMN_NAME === shadow);
      expect(String(fixed.GENERATION_EXPRESSION).toLowerCase()).toContain('coalesce');
    }, 60_000);

    /**
     * A shadow-carried unique whose NEW declaration fits a plain key: the
     * rebuild creates a plain index, and the old shadow — keyed by nothing,
     * still reading the retired key column — is collected with it. Left
     * behind, MySQL refuses to drop the column it reads ("has a generated
     * column dependency"): the 17.x `sys_metadata` overlay shadow over
     * `organization_id` that stopped the organization-ownership ceremony.
     */
    it('a rebuild to a plain key collects the old shadow, so the column it read can be dropped', async () => {
      const table = 'os13015_replain';
      const indexName = `idx_${table}_overlay`;
      const shadow = hashShadowColumnFor(indexName);
      const fields = {
        // varchar columns: the old key's 1,010 characters pass MySQL's
        // 3,072-byte key limit only through a shadow, the new key's 355 do not need one.
        kind: { type: 'string', maxLength: 255 },
        org_ref: { type: 'string', maxLength: 255 },
        body: { type: 'string', maxLength: 500 },
        member: { type: 'string', maxLength: 100 },
      };
      const before = { name: table, tenancy: { enabled: false }, fields, indexes: [{ name: indexName, fields: ['kind', 'org_ref', 'body'], unique: true as const }] };
      const after = { ...before, indexes: [{ name: indexName, fields: ['kind', 'member'], unique: true as const }] };
      driver = new SqlDriver(cell.config());
      await (driver as any).knex.schema.dropTableIfExists(table);
      await driver.initObjects([before]);
      expect(await carriedUniquePresent(table, indexName)).toBe(true);
      await driver.disconnect();

      driver = new SqlDriver(cell.config());
      await driver.initObjects([after]);
      const rebuild = (await driver.detectManagedDrift([after])).filter((d) => (d.op as any).indexName === indexName);
      expect(rebuild.map((d) => d.op.type)).toEqual(['recreate_index']);
      expect((await driver.applyMigrationEntries(rebuild, { allowDestructive: true })).applied).toHaveLength(1);

      const { cols, idx } = await catalog(table);
      expect(idx.filter((i: any) => i.INDEX_NAME === indexName).map((i: any) => i.COLUMN_NAME)).toEqual(['kind', 'member']);
      expect(cols.map((c: any) => c.COLUMN_NAME)).not.toContain(shadow);
      // The column the old shadow read drops cleanly now.
      await (driver as any).knex.raw(`ALTER TABLE \`${table}\` DROP COLUMN \`org_ref\``);
    }, 60_000);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// The orphan arm: an UNRESOLVED carrier is kept, never offered as a drop
// ─────────────────────────────────────────────────────────────────────────

/**
 * `isHashShadowCarrier`'s promise — a carrier "is never a thing this differ may
 * propose destroying on a guess" — held on the redefinition arm (above: an
 * unresolved carrier under a DECLARED name reports nothing) and, since the
 * widening arm learnt it, under a superseded narrower key's name. It did not
 * hold on the orphan arm: an unresolved carrier under any OTHER generated name
 * was offered as `drop_index`, categorized `destructive`. Its key could not be
 * read, so what that drop would remove is unknown.
 *
 * The orphan arm now gives the widening arm's answer: kept, nothing offered.
 * Every "nothing" below sits beside a colocated control in the same call — the
 * drifted ordinary unique, and a RESOLVED orphan carrier that is still offered
 * as the drop it really is — so an empty answer for the subject cannot be read
 * as a differ that stopped reporting orphans, or shadows, altogether.
 */
describe('the orphan arm keeps an unresolved carrier and offers no drop', () => {
  /** A carrier under a generated name no declaration and no widening entry names. */
  const ORPHAN_NAME = 'uniq_os13015_probe_retired';
  const orphanCarrier = (shadowKey?: PhysicalIndex['shadowKey']): PhysicalIndex => ({
    name: ORPHAN_NAME,
    columns: [hashShadowColumnFor(ORPHAN_NAME)],
    unique: true,
    ...(shadowKey ? { shadowKey } : {}),
  });
  /** The CONTROL carrier: retired too, but its key was read. */
  const RESOLVED_NAME = 'uniq_os13015_probe_gone';
  const resolvedOrphanCarrier: PhysicalIndex = {
    name: RESOLVED_NAME,
    columns: [hashShadowColumnFor(RESOLVED_NAME)],
    unique: true,
    shadowKey: [
      { column: 'organization_id', nullSafe: false },
      { column: 'gone', nullSafe: false },
    ],
  };
  const forName = (entries: ReturnType<typeof diff>, name: string) =>
    entries.filter((e) => (e.op as any).indexName === name || (e.op as any).dropIndexNames?.includes(name));

  it('is a carrier the orphan arm would otherwise reach: a generated name, plain and unique', () => {
    expect(isHashShadowCarrier(orphanCarrier())).toBe(true);
    expect(orphanCarrier().shadowKey).toBeUndefined();
  });

  it('an unresolved carrier no declaration names: nothing offered, while the resolved one is still a destructive drop', () => {
    const entries = diff([declaredControl], [orphanCarrier(), resolvedOrphanCarrier, physicalControl]);
    // The subject: no drop_index, no entry of any kind.
    expect(forName(entries, ORPHAN_NAME)).toEqual([]);
    // CONTROL 1 — the resolved orphan carrier is still the orphan arm's.
    const gone = forName(entries, RESOLVED_NAME);
    expect(gone.map((e) => [e.kind, e.op.type, e.category])).toEqual([['unmapped_index', 'drop_index', 'destructive']]);
    expect(gone[0]!.actual).toBe('UNIQUE (organization_id, gone)');
    // CONTROL 2 — the ordinary drifted unique.
    expect(forName(entries, CONTROL_NAME).map((e) => e.op.type)).toEqual(['recreate_index']);
    expect(entries.length).toBe(2);
  });

  it('outside the widening arm: an unresolved carrier under a tenant-arm legacy name is kept, not dropped', () => {
    // The field-level tenant retirement (no `widenedBy`) excludes every carrier
    // from its `present` set and claims none, so the carrier fell through to
    // the orphan arm.
    const legacy: LegacyUniqueReplacement = {
      column: 'v',
      legacyNames: [ORPHAN_NAME],
      replacement: declaredOrgUnique,
      legacyColumns: ['v'],
    };
    const entries = diffManagedIndexes({
      table: TABLE,
      expected: [declaredOrgUnique],
      legacy: [legacy],
      physical: [orphanCarrier(), carrier(healthyKey)],
      tenantField: 'organization_id',
    });
    expect(forName(entries, ORPHAN_NAME)).toEqual([]);
    expect(entries).toEqual([]);
  });

  it('CONTROL: the same carrier with its key read is still offered as the orphan drop', () => {
    const entries = diff([], [orphanCarrier(healthyKey)]);
    expect(entries.map((e) => [e.op.type, e.category, (e.op as any).indexName])).toEqual([
      ['drop_index', 'destructive', ORPHAN_NAME],
    ]);
  });

  it('the widening arm\'s unresolved-carrier answer is unchanged: kept, nothing offered', () => {
    const NARROW = 'uniq_os13015_probe_organization_id';
    const narrower: PhysicalIndex = { name: NARROW, columns: [hashShadowColumnFor(NARROW)], unique: true };
    const legacy: LegacyUniqueReplacement = {
      column: 'organization_id',
      legacyNames: [NARROW],
      replacement: declaredOrgUnique,
      legacyColumns: ['organization_id'],
      widenedBy: ['v'],
    };
    const entries = diffManagedIndexes({
      table: TABLE,
      expected: [declaredOrgUnique],
      legacy: [legacy],
      physical: [narrower, carrier(healthyKey)],
      tenantField: 'organization_id',
    });
    expect(entries).toEqual([]);
  });
});

/**
 * Two retired full-value UNIQUEs over columns MySQL cannot key directly, so both
 * take the #11627 shadow route; one shadow is then rebuilt with a generation
 * expression that names no column, which is what an unreadable carrier looks
 * like to `resolveHashShadowKeys` (it resolves to nothing).
 */
const twoRetiredCarriers = (name: string, indexes: Array<'unreadable' | 'resolved'>) => ({
  name,
  fields: {
    unreadable: { type: 'text', maxLength: 1024 },
    resolved: { type: 'text', maxLength: 1024 },
  },
  indexes: indexes.map((f) => ({ fields: [f], unique: true as const, name: `uniq_${name}_${f}` })),
});

declareDialectCell(MYSQL_CELL, 'unresolved carrier on the orphan arm', (cell) => {
  describe('an unresolved orphan carrier against the live catalog', () => {
    let driver: SqlDriver;
    afterEach(async () => {
      await driver?.disconnect().catch(() => {});
    });

    const indexNames = async (table: string): Promise<string[]> => {
      const knex = (driver as any).knex;
      const idx = await knex
        .select('INDEX_NAME')
        .from('information_schema.STATISTICS')
        .where({ TABLE_SCHEMA: knex.client.database(), TABLE_NAME: table });
      return idx.map((i: any) => String(i.INDEX_NAME));
    };

    it('is never offered as drop_index and survives "os migrate apply --allow-destructive"; the resolved one is dropped', async () => {
      const TABLE = 'os32399_orphan';
      const unreadable = `uniq_${TABLE}_unreadable`;
      const resolved = `uniq_${TABLE}_resolved`;
      const shadow = hashShadowColumnFor(unreadable);

      driver = new SqlDriver(cell.config());
      await driver.initObjects([twoRetiredCarriers(TABLE, ['unreadable', 'resolved'])]);
      const knex = (driver as any).knex;
      await knex.raw(`ALTER TABLE \`${TABLE}\` DROP INDEX \`${unreadable}\``);
      await knex.raw(`ALTER TABLE \`${TABLE}\` DROP COLUMN \`${shadow}\``);
      await knex.raw(
        `ALTER TABLE \`${TABLE}\` ` +
          `ADD COLUMN \`${shadow}\` VARBINARY(32) GENERATED ALWAYS AS (UNHEX(SHA2('unreadable', 256))) STORED, ` +
          `ADD UNIQUE KEY \`${unreadable}\` (\`${shadow}\`)`,
      );
      await driver.disconnect();

      // A FRESH driver (empty runtime ledger), metadata declaring neither index.
      const retired = twoRetiredCarriers(TABLE, []);
      driver = new SqlDriver(cell.config());
      await driver.initObjects([retired]);
      expect(await indexNames(TABLE)).toEqual(expect.arrayContaining([unreadable, resolved]));

      const drift = await driver.detectManagedDrift([retired]);
      // CONTROL: the resolved carrier is read and offered as the orphan drop.
      const gone = drift.filter((d) => (d.op as any).indexName === resolved);
      expect(gone.map((d) => d.op.type)).toEqual(['drop_index']);
      // The subject: nothing offered for the carrier whose key could not be read.
      expect(drift.filter((d) => (d.op as any).indexName === unreadable)).toEqual([]);

      await driver.applyMigrationEntries(drift, { allowDestructive: true });
      const after = await indexNames(TABLE);
      expect(after).toContain(unreadable);
      expect(after).not.toContain(resolved);
    }, 60_000);
  });
});
