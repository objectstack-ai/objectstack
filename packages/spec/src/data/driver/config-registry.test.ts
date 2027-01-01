// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, expectTypeOf } from 'vitest';
import { z } from 'zod';

import { DatasourceSchema, DriverType } from '../datasource.zod';
import {
  BUILTIN_DRIVER_IDS,
  type BuiltinDriverId,
  DATABASE_DRIVER_SELECTION_ALIASES,
  DATABASE_DRIVER_SELECTION_IDS,
  DRIVER_CONFIG_SCHEMAS,
  DRIVER_ID_ALIASES,
  driverHasLocalDefault,
  FEDERATION_ONLY_DRIVER_IDS,
  getDriverConfigJsonSchemaById,
  getDriverConfigSchema,
  isFederationOnlyDriver,
  resolveDatabaseDriverId,
  resolveDriverId,
  RETIRED_DRIVER_ID_GUIDANCE,
  validateDriverConfig,
  type DatabaseSelectionDriverId,
  type FederationOnlyDriverId,
} from './config-registry.zod';

describe('driver config registry', () => {
  it('ships a schema and a JSON-Schema projection for every canonical id', () => {
    for (const id of BUILTIN_DRIVER_IDS) {
      expect(DRIVER_CONFIG_SCHEMAS[id], id).toBeTruthy();
      const json = getDriverConfigJsonSchemaById(id) as { type?: string; properties?: object };
      expect(json.type, id).toBe('object');
      expect(json.properties, id).toBeTruthy();
    }
  });

  it.each([
    ['postgres', { database: 'app' }],
    ['mysql', { database: 'app' }],
    ['mongodb', { database: 'app' }],
    ['mssql', { host: 'db.internal', database: 'app' }],
    ['oracle', { host: 'db.internal', serviceName: 'APP' }],
  ] as const)('%s: `port` is a whole number from 1 to 65535', (id, target) => {
    const issues = (port: number) => {
      const verdict = validateDriverConfig(id, { ...target, port });
      return verdict.known ? verdict.issues.map((issue) => issue.path.join('.')) : ['unknown driver'];
    };
    for (const port of [1, 65535]) expect(issues(port), String(port)).toEqual([]);
    for (const port of [0, -1, 65536, 1.5]) expect(issues(port), String(port)).toEqual(['port']);
    const { port } = (getDriverConfigJsonSchemaById(id) as { properties: Record<string, object> }).properties;
    expect(port).toMatchObject({ minimum: 1, maximum: 65535 });
  });

  it('memoizes each projection so the form and the gate share one object', () => {
    expect(getDriverConfigJsonSchemaById('postgres')).toBe(getDriverConfigJsonSchemaById('postgres'));
  });

  it('resolves every alias onto a canonical id that has a contract', () => {
    for (const [alias, canonical] of Object.entries(DRIVER_ID_ALIASES)) {
      expect(resolveDriverId(alias), alias).toBe(canonical);
      expect(BUILTIN_DRIVER_IDS).toContain(canonical);
    }
  });

  it('resolves case- and whitespace-insensitively', () => {
    expect(resolveDriverId('  PostgreSQL ')).toBe('postgres');
    // `mongodb`, not `mongo`, since commit e2798fab7 renamed the canonical id;
    // `mongo` is retired at 18 but still resolves the CONTRACT (see the row's describe).
    expect(resolveDriverId('MongoDB')).toBe('mongodb');
    expect(resolveDriverId(' Mongo ')).toBe('mongodb');
  });

  /**
   * The distinction the whole gate rests on: "nothing to check against" is not
   * the same answer as "checked and clean", and a caller that conflates them
   * reintroduces the silence #4410 removed.
   */
  it('reports an unknown driver as unknown rather than as valid', () => {
    expect(resolveDriverId('com.vendor.snowflake')).toBeUndefined();
    expect(getDriverConfigSchema('com.vendor.snowflake')).toBeUndefined();
    expect(validateDriverConfig('com.vendor.snowflake', { whatever: 1 })).toEqual({ known: false });
  });

  it('validates a known driver and returns path-relative issues', () => {
    const result = validateDriverConfig('pg', { database: 'app', hostname: 'db.internal' });

    expect(result.known).toBe(true);
    expect(result).toHaveProperty('issues');
    const issues = (result as { issues: Array<{ path: unknown[]; message: string }> }).issues;
    expect(issues).toHaveLength(1);
    expect(issues[0]!.message).toContain('`hostname` → `host`');
  });
});

describe('DatasourceSchema × driver config — parsed against the contract its driver ships', () => {
  const base = { name: 'warehouse', driver: 'postgres' };

  /**
   * The reported bug, verbatim: the correct key is `host`, `hostname` was
   * accepted in silence, and the datasource then connected to localhost while
   * reporting success — which for an AI author is indistinguishable from having
   * configured it.
   */
  it('rejects a misspelled connection key inside config, pathed at the key', () => {
    const result = DatasourceSchema.safeParse({
      ...base,
      config: { hostname: 'db.internal', database: 'analytics' },
    });

    expect(result.success).toBe(false);
    expect(result.error!.issues[0]!.path).toEqual(['config']);
    expect(result.error!.issues[0]!.message).toContain('`hostname` → `host`');
  });

  it('accepts the corrected config', () => {
    const result = DatasourceSchema.safeParse({
      ...base,
      config: { host: 'db.internal', database: 'analytics' },
    });

    expect(result.success).toBe(true);
  });

  it('leaves a plugin-contributed driver`s config alone', () => {
    const result = DatasourceSchema.safeParse({
      name: 'warehouse',
      driver: 'com.vendor.snowflake',
      config: { account: 'xy12345', warehouse: 'COMPUTE_WH' },
    });

    expect(result.success).toBe(true);
  });

  it('validates every driver id alias the same way', () => {
    for (const alias of ['pg', 'postgresql', 'POSTGRES']) {
      const result = DatasourceSchema.safeParse({
        name: 'warehouse',
        driver: alias,
        config: { hostname: 'db.internal', database: 'analytics' },
      });
      expect(result.success, alias).toBe(false);
    }
  });

  /**
   * #4410 extended this gate over `readReplicas` too. #4468 retired the key —
   * nothing ever opened a replica connection — so the parse must now REJECT the
   * slot rather than check what goes in it. Pinned here, next to the config
   * cases, because the two are easy to re-conflate: both are per-driver record
   * shapes, and only one of them has a consumer.
   */
  it('rejects readReplicas outright, with the retirement prescription', () => {
    const result = DatasourceSchema.safeParse({
      ...base,
      config: { host: 'db.internal', database: 'analytics' },
      readReplicas: [{ host: 'replica-1.internal', database: 'analytics' }],
    });

    expect(result.success).toBe(false);
    // A well-formed replica block: the rejection is about the key existing at
    // all, not about anything being wrong inside it.
    expect(result.error!.issues[0]!.message).toMatch(
      /`datasource\.readReplicas` was removed.*no query path separates reads from writes.*Delete the key/s,
    );
  });

  it('rejects a sqlite datasource whose filename is misspelled', () => {
    const result = DatasourceSchema.safeParse({
      name: 'local',
      driver: 'sqlite',
      config: { file: './data.db' },
    });

    expect(result.success).toBe(false);
    expect(result.error!.issues[0]!.message).toContain('`file` → `filename`');
  });

  it('still reports the schemaMode/external coherence rule alongside a config problem', () => {
    const result = DatasourceSchema.safeParse({
      name: 'warehouse',
      driver: 'postgres',
      config: { hostname: 'db.internal', database: 'analytics' },
      schemaMode: 'external',
    });

    expect(result.success).toBe(false);
    const paths = result.error!.issues.map((i) => i.path.join('.'));
    expect(paths).toContain('config');
    expect(paths).toContain('external');
  });
});

/**
 * `DATABASE_DRIVER_SELECTION_IDS` — the boot-flag face (#6969).
 *
 * These are PROPERTIES of the projection, not a restatement of it: re-deriving
 * the same `.filter()` here and asserting equality would only pin that the table
 * equals itself. What each case pins is a way the projection could be wrong, and
 * the first one is the way that actually matters — reading the CONFIG-CONTRACT
 * column instead of the SELECTION column silently widens every boot host's flag.
 */
describe('DATABASE_DRIVER_SELECTION_IDS — what a boot flag may offer, derived from the one driver table', () => {
  it('offers no contract-only spelling, whatever the derivation is rewritten to read', () => {
    // The wrong-column guard. `sqlite3` / `better-sqlite3` / `mariadb` /
    // `inmemory` resolve a config CONTRACT and are refused as a SELECTION, so a
    // projection built from `DRIVER_ID_ALIASES` (or from `resolveDriverId`) would
    // pass every other case in this file while widening `--database-driver` on
    // both hosts. Derived from the same two functions the hosts use, so a fifth
    // contract-only alias added to the table is covered the day it lands.
    const contractOnly = Object.keys(DRIVER_ID_ALIASES).filter(
      (alias) => resolveDriverId(alias) !== undefined && resolveDatabaseDriverId(alias) === undefined,
    );
    expect(contractOnly.length, 'the table must still HAVE contract-only aliases for this to test anything')
      .toBeGreaterThan(0);
    for (const alias of contractOnly) {
      expect(DATABASE_DRIVER_SELECTION_IDS, `${alias} must not be offered as a boot selection`)
        .not.toContain(alias);
    }
  });

  it('lists only canonical spellings — every entry resolves to itself', () => {
    expect(DATABASE_DRIVER_SELECTION_IDS.length).toBeGreaterThan(0);
    for (const id of DATABASE_DRIVER_SELECTION_IDS) {
      expect(resolveDatabaseDriverId(id), id).toBe(id);
    }
    expect(new Set(DATABASE_DRIVER_SELECTION_IDS).size).toBe(DATABASE_DRIVER_SELECTION_IDS.length);
  });

  it('withholds no driver a boot host can select', () => {
    // The other direction: every selection alias collapses onto a canonical id,
    // and every one of those ids is offered. An id reachable through
    // `OS_DATABASE_DRIVER=pg` but missing from the flag is #6860 exactly.
    const canonicalFromAliases = new Set(
      DATABASE_DRIVER_SELECTION_ALIASES.map((alias) => resolveDatabaseDriverId(alias)),
    );
    expect(canonicalFromAliases).toEqual(new Set(DATABASE_DRIVER_SELECTION_IDS));
  });

  it('is the selectable subset of the ids the platform ships a contract for', () => {
    // Different questions (see the export's docstring), and now different
    // contents: the two retired drivers are withheld from the flag — `memory`,
    // the in-memory (mingo) engine, and `mongodb`, each withdrawn on its row —
    // and so are `oracle` and `mssql`, the federation-only dialects, which were
    // never a platform store. Stated out loud so a further withheld id is a
    // deliberate, visible change here rather than something inferred from a diff.
    const withheld = BUILTIN_DRIVER_IDS.filter((id) => !(DATABASE_DRIVER_SELECTION_IDS as readonly string[]).includes(id));
    expect(withheld).toEqual(['memory', 'mongodb', 'oracle', 'mssql']);
    for (const id of DATABASE_DRIVER_SELECTION_IDS) expect(BUILTIN_DRIVER_IDS).toContain(id);
  });

  it('is frozen, so a consumer cannot mutate the vocabulary it was handed', () => {
    expect(Object.isFrozen(DATABASE_DRIVER_SELECTION_IDS)).toBe(true);
  });
});
/**
 * The in-memory (mingo) engine's withdrawal from the SELECTION face.
 *
 * The engine refuses every tenant-scoped read, so a boot on it answered 503 to
 * data requests; it was retired as a boot store at its declaration — this
 * table's `memory` row — rather than narrowed at a consumer. The row keeps all
 * four spellings on the CONTRACT face, so a stored `datasource.driver: memory`
 * still parses (the boot hosts refuse it, naming the replacement); it offers
 * none of them as a selection. These pin that row, and that it is the only row
 * that moved.
 */
describe('the `memory` row: contract face kept, selection face withdrawn', () => {
  const MEMORY_SPELLINGS = ['memory', 'mingo', 'in-memory', 'inmemory'] as const;

  it('offers none of the engine\'s spellings as a boot selection', () => {
    for (const spelling of MEMORY_SPELLINGS) {
      expect(DATABASE_DRIVER_SELECTION_ALIASES, spelling).not.toContain(spelling);
      expect(resolveDatabaseDriverId(spelling), spelling).toBeUndefined();
    }
    expect(DATABASE_DRIVER_SELECTION_IDS).not.toContain('memory');
  });

  it('keeps every spelling on the contract face, so a stored memory datasource still parses', () => {
    for (const spelling of MEMORY_SPELLINGS) {
      expect(resolveDriverId(spelling), spelling).toBe('memory');
      expect(getDriverConfigSchema(spelling), spelling).toBe(DRIVER_CONFIG_SCHEMAS.memory);
      const parsed = DatasourceSchema.safeParse({ name: 'scratch', driver: spelling, config: {} });
      expect(parsed.success, spelling).toBe(true);
    }
  });

  it('moved no other row: the selection face is exactly the five drivers a server can run on', () => {
    // `mongodb` left this face at 19.2 with its driver, `mongo` at 18
    // (both pinned in the describe below); no other spelling moved.
    expect([...DATABASE_DRIVER_SELECTION_ALIASES]).toEqual([
      'sqlite', 'sql',
      'sqlite-wasm', 'wasm-sqlite', 'wasm',
      'postgres', 'postgresql', 'pg',
      'mysql', 'mysql2',
      'turso', 'libsql',
    ]);
    expect([...DATABASE_DRIVER_SELECTION_IDS]).toEqual(['sqlite', 'sqlite-wasm', 'postgres', 'mysql', 'turso']);
    expect([...BUILTIN_DRIVER_IDS]).toEqual([
      'memory', 'sqlite', 'sqlite-wasm', 'postgres', 'mysql', 'mongodb', 'turso', 'oracle', 'mssql',
    ]);
  });
});

/**
 * The `oracle` row: a federation-only dialect (ADR-0015 §4.6). Its spellings
 * resolve a config contract and are never a boot selection, and a datasource
 * that names it on the default `managed` mode is refused where it is authored.
 */
describe('the `oracle` row: federation only', () => {
  const EXTERNAL = { allowWrites: false };
  const CONFIG = { host: 'erp-db.internal', serviceName: 'ERPPDB1', username: 'erp_ro' };

  it('is a federation-only id, and both spellings resolve it on the contract face only', () => {
    expect([...FEDERATION_ONLY_DRIVER_IDS]).toEqual(['oracle', 'mssql']);
    expect(Object.isFrozen(FEDERATION_ONLY_DRIVER_IDS)).toBe(true);
    for (const spelling of ['oracle', 'oracledb', ' OracleDB ']) {
      expect(resolveDriverId(spelling), spelling).toBe('oracle');
      expect(isFederationOnlyDriver(spelling), spelling).toBe(true);
      expect(resolveDatabaseDriverId(spelling), spelling).toBeUndefined();
    }
    expect(DATABASE_DRIVER_SELECTION_ALIASES).not.toContain('oracle');
    expect(driverHasLocalDefault('oracle')).toBe(false);
    for (const other of ['postgres', 'mysql', 'sqlite', 'mongodb', 'turso', 'com.vendor.snowflake', 42]) {
      expect(isFederationOnlyDriver(other), String(other)).toBe(false);
    }
  });

  it('refuses a managed oracle datasource — the default mode included — naming the scope and the fix', () => {
    for (const ds of [
      { name: 'erp', driver: 'oracle', config: CONFIG },
      { name: 'erp', driver: 'oracledb', schemaMode: 'managed', config: CONFIG },
    ]) {
      const parsed = DatasourceSchema.safeParse(ds);
      expect(parsed.success, ds.driver).toBe(false);
      const issue = parsed.error!.issues.find((i) => i.path.join('.') === 'schemaMode');
      expect(issue?.message, ds.driver).toContain("the 'oracle' driver serves federation only");
      expect(issue?.message, ds.driver).toContain("schemaMode: 'external'");
      // The managed alternatives are the boot-selection face, derived — every
      // selectable id is named, and no federation-only one.
      const managed = /can be managed \(([^)]*)\)/.exec(issue?.message ?? '')?.[1] ?? '';
      expect(managed.split(/, | or /).sort()).toEqual([...DATABASE_DRIVER_SELECTION_IDS].sort());
    }
  });

  it('accepts it on an external or validate-only datasource', () => {
    for (const schemaMode of ['external', 'validate-only'] as const) {
      const parsed = DatasourceSchema.safeParse({
        name: 'erp', driver: 'oracle', schemaMode, external: EXTERNAL, config: CONFIG,
      });
      expect(parsed.success, schemaMode).toBe(true);
    }
  });

  it('refuses a datasource `ssl` block that turns TLS on — TLS to Oracle is chosen by the connect string', () => {
    for (const ssl of [{ enabled: true }, { ca: 'CA-PEM' }, { enabled: true, rejectUnauthorized: false }]) {
      const parsed = DatasourceSchema.safeParse({
        name: 'erp', driver: 'oracle', schemaMode: 'external', external: EXTERNAL, config: CONFIG, ssl,
      });
      expect(parsed.success, JSON.stringify(ssl)).toBe(false);
      const issue = parsed.error!.issues.find((i) => i.path.join('.') === 'ssl');
      expect(issue?.message).toContain('tcps://');
    }
    // A block that turns TLS off asks for nothing the driver would drop.
    const off = DatasourceSchema.safeParse({
      name: 'erp', driver: 'oracle', schemaMode: 'external', external: EXTERNAL, config: CONFIG, ssl: { enabled: false },
    });
    expect(off.success).toBe(true);
  });

  it('judges the config against the oracle contract: a connection target is required, a password is refused', () => {
    expect(getDriverConfigSchema('oracledb')).toBe(DRIVER_CONFIG_SCHEMAS.oracle);
    const clean = { known: true, issues: [] };
    expect(validateDriverConfig('oracle', { connectString: 'erp-db.internal:1521/ERPPDB1' })).toEqual(clean);
    expect(validateDriverConfig('oracle', CONFIG)).toEqual(clean);

    const noTarget = validateDriverConfig('oracle', { host: 'erp-db.internal' });
    expect(noTarget).toMatchObject({ known: true, issues: [{ path: ['serviceName'] }] });

    const password = validateDriverConfig('oracle', { ...CONFIG, password: 'hunter2' });
    expect(password).toMatchObject({ known: true, issues: [{ path: ['password'] }] });
    // An Oracle connect string is not a URL; the key that would suggest one is
    // refused with the spelling that works.
    const url = validateDriverConfig('oracle', { url: 'oracle://erp-db.internal/ERPPDB1' });
    expect(url.known && url.issues.length).toBeGreaterThan(0);
    expect(JSON.stringify(url)).toContain('connectString');
  });

  it('publishes a JSON-Schema projection of the contract', () => {
    const json = getDriverConfigJsonSchemaById('oracle') as { properties: Record<string, unknown> };
    expect(Object.keys(json.properties)).toEqual(
      expect.arrayContaining(['connectString', 'host', 'port', 'serviceName', 'username', 'password']),
    );
  });
});

/**
 * The `mongodb` row's retired spelling `mongo` (#23543, ruling F1 A): refused
 * at authoring by name, offered by no boot selection, and kept on the CONTRACT
 * face — the half a raw stored legacy row's credential redaction rests on
 * (`datasource-credential-redaction.test.ts`).
 */
describe('the retired `mongo` spelling: authoring refused, selection withdrawn, contract kept', () => {
  const VALID_CONFIG = { url: 'mongodb://db.internal:27017/events' };

  it('is refused at authoring with the prescription naming the databases to use, as the only issue', () => {
    for (const driver of ['mongo', 'Mongo', '  MONGO ']) {
      const result = DatasourceSchema.safeParse({ name: 'events', driver, config: VALID_CONFIG });
      expect(result.success, driver).toBe(false);
      expect(result.error!.issues, driver).toHaveLength(1);
      const [issue] = result.error!.issues;
      // A `pattern`-shaped refusal, not a refinement: it survives the JSON
      // Schema projection (pinned below), so zod reports it as a format issue.
      expect(issue!.code, driver).toBe('invalid_format');
      expect(issue!.path, driver).toEqual(['driver']);
      expect(issue!.message, driver).toMatch(
        /^Datasource `driver: 'mongo'` was removed in @objectstack\/spec 18 \(ADR-0087 D2\)/,
      );
      expect(issue!.message, driver).toContain("use `driver: 'postgres'` or `driver: 'mysql'`");
      expect(issue!.message, driver).toContain('https://objectstack.ai/docs/deployment/move-from-mongodb');
    }
  });

  it('still judges the config of a refused `mongo` datasource — the driver refusal hides nothing', () => {
    const result = DatasourceSchema.safeParse({ name: 'events', driver: 'mongo', config: { hostname: 'db.internal' } });
    expect(result.success).toBe(false);
    // The config gate still runs against the mongodb contract and reports the
    // misspelled key (unknown keys are reported at the record they sit in).
    expect(result.error!.issues.map((i) => i.path.join('.'))).toEqual(['driver', 'config']);
    expect(result.error!.issues[1]!.message).toContain('hostname');
  });

  it('is offered by no boot selection, and neither is `mongodb`', () => {
    for (const spelling of ['mongo', 'mongodb']) {
      expect(DATABASE_DRIVER_SELECTION_ALIASES).not.toContain(spelling);
      expect(resolveDatabaseDriverId(spelling), spelling).toBeUndefined();
      // …and keeps its contract, which a stored row is read by.
      expect(resolveDriverId(spelling), spelling).toBe('mongodb');
    }
  });

  it('keeps the contract face, so a stored legacy row is judged, redacted and converged as `mongodb`', () => {
    expect(resolveDriverId('mongo')).toBe('mongodb');
    expect(getDriverConfigSchema('mongo')).toBe(DRIVER_CONFIG_SCHEMAS.mongodb);
    expect(validateDriverConfig('mongo', VALID_CONFIG)).toEqual({ known: true, issues: [] });
  });

  it('refuses the retired spelling only — never a live id, a plugin id that merely contains it, or a prototype word', () => {
    for (const value of ['mongodb', 'pg', 'memory', 'com.vendor.mongolike', 'mongo.v2', 'xmongo', 'constructor', '__proto__', '']) {
      expect(DriverType.safeParse(value).success, value).toBe(true);
    }
    for (const value of ['mongo', 'MONGO', '\tmongo\n']) {
      expect(DriverType.safeParse(value).success, JSON.stringify(value)).toBe(false);
    }
  });

  it('publishes the refusal in the JSON Schema projection — a validator of the published file refuses it too', () => {
    const json = z.toJSONSchema(DriverType) as { type?: string; pattern?: string };
    expect(json.type).toBe('string');
    const pattern = new RegExp(json.pattern!);
    expect(pattern.test('mongo')).toBe(false);
    expect(pattern.test(' Mongo ')).toBe(false);
    expect(pattern.test('mongodb')).toBe(true);
    expect(pattern.test('com.vendor.snowflake')).toBe(true);
  });

  it('a retired spelling is no live spelling of any row — the refusal could never fire on a legal value', () => {
    const live = new Set([...DATABASE_DRIVER_SELECTION_ALIASES, ...BUILTIN_DRIVER_IDS]);
    const retired = Object.keys(RETIRED_DRIVER_ID_GUIDANCE);
    for (const spelling of retired) {
      expect(spelling, 'stored the way resolveDriverId reads a spelling').toBe(spelling.trim().toLowerCase());
      expect(live.has(spelling), spelling).toBe(false);
      // …and every retired spelling still resolves a contract (the kept half).
      expect(resolveDriverId(spelling), spelling).toBeDefined();
    }
    // Anti-vacuity: the loop above judged the one retirement the table carries.
    expect(retired).toEqual(['mongo']);
  });
});

/**
 * The OFF-VOCABULARY population — the one the pins above cannot reach (#16903).
 *
 * ⚠ Every existing case in this file iterates `BUILTIN_DRIVER_IDS`,
 * `DRIVER_ID_ALIASES` or a hand-written canonical spelling: exactly the
 * population that behaves. They were all green while
 * `getDriverConfigJsonSchemaById('constructor')` returned `{}` — an EMPTY JSON
 * Schema that accepts every config it is asked to judge — and while
 * `resolveDriverId('constructor')` returned the `Object` FUNCTION out of a
 * signature that says `BuiltinDriverId | undefined`. A pin over canonical ids
 * alone would be green before and after the guard and would prove nothing, so
 * the population is the point of this describe.
 */
describe('driver lookups — an OFF-vocabulary id is refused, never answered with a non-schema', () => {
  /**
   * The consumer that actually reaches these, spelled as the cast it is.
   * `getDriverConfigJsonSchemaById` and both resolvers are published
   * (`packages/spec/api-surface/data.json`), so "unreachable in-repo" is not
   * "unreachable": a plain-JS consumer arrives with zero type checking, and for
   * the resolvers the id can also arrive from `OS_DATABASE_DRIVER` or from
   * authored `datasource.driver` metadata — which is exactly where
   * `constructor` and `toString` show up.
   */
  const untypedJsonSchema = (id: string): unknown => getDriverConfigJsonSchemaById(id as BuiltinDriverId);

  /**
   * Words that resolve an INHERITED member, grouped by what the bare lookup did
   * with each before the own-property guard. Measured against the built
   * artifact (`dist/data/index.mjs`) on the Node 22 baseline (v22.22.2).
   */
  const PROTOTYPE_RESOLVABLE_CALLABLE = [
    // Returned a truthy NON-schema — the silent wrong answers, and the reason
    // this is a bug rather than a tidy-up. `constructor` ran `Object()` and gave
    // `{}`; `toString` gave the STRING '[object Object]'; `valueOf` gave the
    // registry object itself.
    'constructor',
    'toString',
    'valueOf',
    // Returned a `boolean` (each called with no argument, receiver = the
    // registry) where the signature promises an object — which is why a
    // truthiness assertion alone cannot catch this family either.
    'hasOwnProperty',
    'isPrototypeOf',
    'propertyIsEnumerable',
  ];

  /**
   * Words with no own key AND nothing callable behind them: `__proto__`
   * resolved `Object.prototype`, the rest resolved `undefined`. Both spellings
   * already threw a `TypeError` off a non-callable, so these are the CONTROLS —
   * the guard must not invent a new failure for input that already failed.
   */
  const ALREADY_THREW = ['__proto__', 'nope', '', 'com.vendor.snowflake'];

  const OFF_VOCABULARY = [...PROTOTYPE_RESOLVABLE_CALLABLE, ...ALREADY_THREW];

  it('holds this population HONEST — every word above is outside the vocabulary', () => {
    // Without this, a spelling promoted into the table would leave every pin
    // below asserting a refusal for a LEGAL id, and they would go on passing
    // while meaning the opposite of what they say.
    for (const word of OFF_VOCABULARY) {
      expect(BUILTIN_DRIVER_IDS as readonly string[], word).not.toContain(word);
      expect(Object.prototype.hasOwnProperty.call(DRIVER_ID_ALIASES, word), word).toBe(false);
    }
  });

  it('throws for an id naming a callable Object.prototype member, instead of returning a non-schema', () => {
    for (const id of PROTOTYPE_RESOLVABLE_CALLABLE) {
      expect(() => untypedJsonSchema(id), id).toThrow(TypeError);
    }
  });

  it('still throws for a plainly absent id, exactly as it always did', () => {
    // The control: `__proto__` and an unknown word threw a `TypeError` before
    // the guard too. The guard is a narrowing, so this assertion must be green
    // on both sides of it — if it moves, the change did more than close a hole.
    for (const id of ALREADY_THREW) {
      expect(() => untypedJsonSchema(id), id).toThrow(TypeError);
    }
  });

  it('names the offending id and the legal vocabulary in every refusal', () => {
    // A bare `.toThrow()` is not a refusal assertion here: two of these words
    // already threw. What distinguishes a REFUSAL from the old incidental
    // `… is not a function` is that the message names the subject and what was
    // expected instead.
    for (const id of OFF_VOCABULARY) {
      let message = '';
      try {
        untypedJsonSchema(id);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message, id).toContain('getDriverConfigJsonSchemaById');
      expect(message, id).toContain(JSON.stringify(id));
      for (const canonical of BUILTIN_DRIVER_IDS) {
        expect(message, `${id} → ${canonical}`).toContain(canonical);
      }
    }
  });

  it('still answers every canonical id with its own JSON Schema, unmoved', () => {
    // The narrowing must stop at the vocabulary edge: the guard refuses more and
    // accepts nothing new, so every in-vocabulary answer is byte-identical.
    for (const id of BUILTIN_DRIVER_IDS) {
      const json = getDriverConfigJsonSchemaById(id) as { type?: string; properties?: object };
      expect(json.type, id).toBe('object');
      expect(json.properties, id).toBeTruthy();
    }
    // …and the memoised identity survives the guard.
    expect(getDriverConfigJsonSchemaById('postgres')).toBe(getDriverConfigJsonSchemaById('postgres'));
  });

  it('resolves an off-vocabulary spelling to `undefined`, never to a truthy non-id', () => {
    // `resolveDriverId('constructor')` returned the `Object` FUNCTION and
    // `resolveDriverId('__proto__')` returned `Object.prototype` — both truthy,
    // neither a `BuiltinDriverId`, out of a signature that admits only
    // `BuiltinDriverId | undefined`.
    for (const word of OFF_VOCABULARY) {
      expect(resolveDriverId(word), word).toBeUndefined();
      expect(resolveDatabaseDriverId(word), word).toBeUndefined();
    }
  });

  it('answers `true` for an off-vocabulary driver in driverHasLocalDefault, never `undefined`', () => {
    // The declared return is `boolean` and the doc promises `true` for an id the
    // table does not know. A truthy non-id from `resolveDriverId` used to index
    // `DRIVER_LOCAL_DEFAULT` to `undefined`, so `constructor` and `__proto__`
    // came back `undefined` out of a function declared `boolean`.
    for (const word of OFF_VOCABULARY) {
      expect(typeof driverHasLocalDefault(word), word).toBe('boolean');
      expect(driverHasLocalDefault(word), word).toBe(true);
    }
  });

  it('still answers every canonical id from the vocabulary table, unmoved', () => {
    // The other side of the same edge, for the resolvers: every contract id on
    // the contract face, every selectable id on the selection face — and the one
    // withdrawn id (`memory`) on the contract face only.
    for (const id of BUILTIN_DRIVER_IDS) {
      expect(resolveDriverId(id), id).toBe(id);
    }
    for (const id of DATABASE_DRIVER_SELECTION_IDS) {
      expect(resolveDatabaseDriverId(id), id).toBe(id);
    }
    expect(resolveDatabaseDriverId('memory')).toBeUndefined();
    expect(resolveDriverId('  PostgreSQL ')).toBe('postgres');
    expect(resolveDriverId('sqlite3')).toBe('sqlite');
    expect(resolveDatabaseDriverId('sqlite3')).toBeUndefined();
  });
});

/**
 * The Studio connection form labels each config row with the JSON-Schema
 * `title` and falls back to the raw key, so an untitled `autoMigrate` showed
 * the machine key `autoMigrate` as its field label on the New datasource form.
 */
describe('SQL driver `autoMigrate` carries a form title', () => {
  it.each(['sqlite', 'postgres', 'mysql'] as const)('%s', (id) => {
    const json = getDriverConfigJsonSchemaById(id) as { properties: Record<string, { title?: string }> };
    expect(json.properties.autoMigrate?.title).toBe('Auto-migrate schema');
  });
});

/**
 * The `mssql` row: SQL Server, served for FEDERATION only. The row's
 * `federationOnly` column is read on three faces — the boot flag (no selection
 * alias), the authoring parse (a managed datasource is refused) and the config
 * contract (kept, so an external datasource's `config` is judged).
 */
describe('the `mssql` row: a federation-only driver', () => {
  it('derives the federation-only id TYPE from the row, and keeps it off the selection type', () => {
    expectTypeOf<FederationOnlyDriverId>().toEqualTypeOf<'oracle' | 'mssql'>();
    expectTypeOf<(typeof DATABASE_DRIVER_SELECTION_IDS)[number]>().toEqualTypeOf<DatabaseSelectionDriverId>();
    expectTypeOf<'mssql'>().not.toMatchTypeOf<DatabaseSelectionDriverId>();
    expectTypeOf(FEDERATION_ONLY_DRIVER_IDS).toEqualTypeOf<readonly FederationOnlyDriverId[]>();
    expect([...DATABASE_DRIVER_SELECTION_IDS]).not.toContain('mssql');
  });

  it('withholds every federation-only id from the selection face, by the column', () => {
    // Table-wide: whatever spelling of a federation-only row any face knows,
    // the selection resolver answers nothing and the selection aliases omit it.
    const federationOnly = new Set<string>(FEDERATION_ONLY_DRIVER_IDS);
    const spellings = Object.entries(DRIVER_ID_ALIASES)
      .filter(([, id]) => federationOnly.has(id))
      .map(([spelling]) => spelling);
    expect(spellings.length).toBeGreaterThan(0);
    for (const spelling of spellings) {
      expect(resolveDatabaseDriverId(spelling), spelling).toBeUndefined();
      expect(DATABASE_DRIVER_SELECTION_ALIASES, spelling).not.toContain(spelling);
    }
    for (const id of DATABASE_DRIVER_SELECTION_IDS) expect(federationOnly.has(id), id).toBe(false);
  });

  const external = { allowWrites: false };
  const target = { host: 'erp.internal', database: 'ERP', username: 'ro_reader' };

  it('is a federation-only id, projected from the row', () => {
    expect([...FEDERATION_ONLY_DRIVER_IDS]).toContain('mssql');
    for (const spelling of ['mssql', 'sqlserver', 'tedious', ' SQLServer ']) {
      expect(resolveDriverId(spelling), spelling).toBe('mssql');
      expect(isFederationOnlyDriver(spelling), spelling).toBe(true);
    }
    // CONTROL: a builtin that keeps its own schema, and a plugin driver.
    expect(isFederationOnlyDriver('postgres')).toBe(false);
    expect(isFederationOnlyDriver('com.vendor.snowflake')).toBe(false);
    expect(isFederationOnlyDriver(undefined)).toBe(false);
  });

  it('is offered by no boot flag, and needs a target when selected anyway', () => {
    for (const spelling of ['mssql', 'sqlserver', 'tedious']) {
      expect(resolveDatabaseDriverId(spelling), spelling).toBeUndefined();
      expect(DATABASE_DRIVER_SELECTION_ALIASES).not.toContain(spelling);
    }
    expect(driverHasLocalDefault('mssql')).toBe(false);
  });

  it('parses as an external datasource, its config judged by the mssql contract', () => {
    const ok = DatasourceSchema.safeParse({ name: 'erp', driver: 'mssql', schemaMode: 'external', external, config: target });
    expect(ok.success, JSON.stringify(ok.error?.issues)).toBe(true);
    const validateOnly = DatasourceSchema.safeParse({ name: 'erp', driver: 'sqlserver', schemaMode: 'validate-only', external, config: target });
    expect(validateOnly.success, JSON.stringify(validateOnly.error?.issues)).toBe(true);
  });

  it('refuses a managed datasource — the default mode — naming the federation-only scope', () => {
    for (const ds of [
      { name: 'erp', driver: 'mssql', config: target },
      { name: 'erp', driver: 'tedious', schemaMode: 'managed', config: target },
    ]) {
      const result = DatasourceSchema.safeParse(ds);
      expect(result.success).toBe(false);
      const hits = (result.error?.issues ?? []).filter((i) => i.path.join('.') === 'schemaMode');
      expect(hits, JSON.stringify(result.error?.issues)).toHaveLength(1);
      expect(hits[0]!.message).toContain("the 'mssql' driver serves federation only");
      expect(hits[0]!.message).toContain("schemaMode: 'external'");
      // The drivers offered for platform-owned tables are the selection face,
      // derived — never a hand list that a new selectable driver would miss.
      const managed = /can be managed \(([^)]*)\)/.exec(hits[0]!.message)?.[1] ?? '';
      expect(managed.split(/, | or /).sort()).toEqual([...DATABASE_DRIVER_SELECTION_IDS].sort());
    }
  });

  it('refuses an inline password, a connection URL and an unknown key, by name', () => {
    const issues = (config: Record<string, unknown>) => {
      const r = validateDriverConfig('mssql', config);
      return r.known ? r.issues.map((i) => i.message).join('\n') : '';
    };
    expect(issues({ ...target, password: 'hunter2' })).toContain('is a credential and is not accepted inline');
    expect(issues({ ...target, url: 'mssql://erp.internal/ERP' })).toContain('SQL Server takes no connection URL');
    expect(issues({ ...target, autoMigrate: 'safe' })).toContain('federation-only');
    expect(issues({ host: 'erp.internal' })).not.toBe('');
    // Aliases are renamed with a hint, not silently accepted.
    expect(issues({ server: 'erp.internal', database: 'ERP' })).toContain('host');
  });
});
