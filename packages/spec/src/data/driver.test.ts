import { describe, it, expect } from 'vitest';
import {
  DriverCapabilitiesSchema,
  DriverInterfaceSchema,
  DriverOptionsSchema,
  type DriverCapabilities,
  type DriverInterface,
  type DriverOptions,
  driverSupportsShortTransactions,
  driverSupportsTransactions,
} from './driver.zod';
import { FIXED_READ_LEAF_NAMES } from './fixed-read-leaf';

/**
 * The 31 capability bits retired in 17.0.0 (#4634, ADR-0049 enforce-or-remove).
 * Kept as a literal list so the pins below cannot drift from the PR's audit
 * table silently — adding a 32nd tombstone (or resurrecting one of these)
 * must touch this file.
 */
const RETIRED_BITS = [
  'create',
  'read',
  'update',
  'delete',
  'bulkCreate',
  'bulkUpdate',
  'bulkDelete',
  'transactions',
  'savepoints',
  'isolationLevels',
  'queryFilters',
  'queryAggregations',
  'querySorting',
  'queryPagination',
  'queryWindowFunctions',
  'querySubqueries',
  'queryCTE',
  'joins',
  'fullTextSearch',
  'jsonQuery',
  'geospatialQuery',
  'streaming',
  'jsonFields',
  'arrayFields',
  'vectorSearch',
  'schemaSync',
  'migrations',
  'indexes',
  'connectionPooling',
  'preparedStatements',
  'queryCache',
] as const;

/**
 * The bits that survive — each with a named engine reader.
 *
 * [#18063] `transactionsUnsupported` is the fourth, and it arrived under the
 * SAME rule that removed thirty-one: a bit exists here only where method
 * presence cannot carry the signal, and only WITH the reader that dispatches on
 * it. `transactions` was retired because no code read it; this one is read by
 * `driverSupportsTransactions`, which every transaction entrance in the engine
 * now calls. It is not that key revived — see the tombstone pin below.
 *
 * `aggregationFilter` is the fifth, under the same rule: `engine.aggregate`
 * reads it (with method presence) to send a per-measure filter to the driver.
 *
 * `lockRows` is the sixth: a predicate delete's cascade arm reads it (with an
 * open transaction) to send its matched-row read with `DriverOptions.lockRows`.
 * [#33697] `zonedDateBucketing` is the seventh, under the same rule:
 * `engine.aggregate` reads it (with method presence) to send a date bucket in
 * a non-UTC reference zone to the driver (ADR-0053 Phase 2 D2 as amended).
 *
 * [#33876] `readableIdsLeaf` is the eighth, under the same rule: no method
 * says whether a driver's filter compiler understands a composed `ReadableIds`
 * leaf (every driver has `find()`), and the engine's nested-relation lowering
 * reads it to plan the semi-join or refuse the condition up front.
 *
 * [ADR-0155 D4] `fixedReadLeaves` is the ninth, and a list rather than a bit:
 * the names of the fixed-read leaves the filter compiler evaluates. No method
 * says that either, and the engine's executor seam reads it to hand such a
 * leaf to the driver or refuse the operation before calling it.
 *
 * [#44542] `shortTransactions` is the latest: `beginShortTransaction` is there
 * whether or not a database is switched on for it, so its presence cannot say.
 * The engine's save doors read it through `driverSupportsShortTransactions`.
 *
 * `skipLockedRows` follows it, for a caller of the driver's own `find()`. The
 * engine's driver-option hop (`buildDriverOptions`) passes the request on to no
 * driver, and reads the bit to say whether the driver could have kept it.
 *
 * [#48213] `lockRowsInShortTransaction` is read by the engine's gate for a
 * caller's held read, beside `lockRows`: no method says what an open short
 * transaction holds.
 *
 * `phoneDigitsMatch` is read by the engine's `$search` expansion, which writes
 * a `PhoneDigits` comparand only for a driver that declares it.
 */
const LIVE_BITS = [
  'queryDateGranularity',
  'autonumber',
  'batchSchemaSync',
  'transactionsUnsupported',
  'shortTransactions',
  'aggregationFilter',
  'lockRows',
  'lockRowsInShortTransaction',
  'skipLockedRows',
  'atomicIncrement',
  'zonedDateBucketing',
  'readableIdsLeaf',
  'fixedReadLeaves',
  'phoneDigitsMatch',
] as const;

describe('DriverCapabilitiesSchema', () => {
  it('accepts the live capability bits', () => {
    const capabilities: DriverCapabilities = {
      queryDateGranularity: { day: true, week: false, month: true, quarter: true, year: true },
      autonumber: true,
      batchSchemaSync: true,
      transactionsUnsupported: true,
      aggregationFilter: true,
      lockRows: true,
      lockRowsInShortTransaction: true,
      skipLockedRows: true,
      atomicIncrement: true,
      zonedDateBucketing: true,
      readableIdsLeaf: true,
      fixedReadLeaves: ['SharedRecordIds'],
      phoneDigitsMatch: true,
    };

    expect(() => DriverCapabilitiesSchema.parse(capabilities)).not.toThrow();
  });

  it('accepts an empty capabilities object — every live bit is opt-in (absence = false)', () => {
    const parsed = DriverCapabilitiesSchema.parse({});
    // `batchSchemaSync` dropped its `.default(false)` in #4634: absence already
    // meant false at both readers (`supports?.batchSchemaSync` truthiness), and
    // the default forced every capability object to spell out dead weight.
    expect(parsed).not.toHaveProperty('batchSchemaSync');
    expect(parsed).not.toHaveProperty('autonumber');
    // [#18063] Absence is the whole point for `transactionsUnsupported`: a
    // driver that declares nothing keeps the transactions it has today.
    expect(parsed).not.toHaveProperty('transactionsUnsupported');
    // Absent = the engine aggregates a filtered measure in memory, as before the bit.
    expect(parsed).not.toHaveProperty('aggregationFilter');
    // Absent = the engine sends no lock request with a predicate delete's read.
    expect(parsed).not.toHaveProperty('lockRows');
    // [#48213] Absent = a held read is refused on a driver without row locks.
    expect(parsed).not.toHaveProperty('lockRowsInShortTransaction');
    // Absent = a direct caller must not send the request: the driver does not know it.
    expect(parsed).not.toHaveProperty('skipLockedRows');
    // [#33697] Absent = the engine buckets a non-UTC zone in memory, as before the bit.
    expect(parsed).not.toHaveProperty('zonedDateBucketing');
    // [#33876] Absent = no semi-join leaf: the engine refuses a nested-relation
    // condition on a read verb up front.
    expect(parsed).not.toHaveProperty('readableIdsLeaf');
    // [ADR-0155 D4] Absent = no fixed-read leaf: the engine's seam refuses an
    // operation carrying one before calling the driver.
    expect(parsed).not.toHaveProperty('fixedReadLeaves');
    // Absent = a `phone` field is searched as plain text, as before the bit.
    expect(parsed).not.toHaveProperty('phoneDigitsMatch');
  });

  it('refuses a non-boolean phoneDigitsMatch', () => {
    expect(DriverCapabilitiesSchema.safeParse({ phoneDigitsMatch: 'yes' }).success).toBe(false);
  });

  it('refuses a non-boolean aggregationFilter', () => {
    expect(DriverCapabilitiesSchema.safeParse({ aggregationFilter: 'yes' }).success).toBe(false);
  });

  it('refuses a non-boolean lockRows', () => {
    expect(DriverCapabilitiesSchema.safeParse({ lockRows: 'yes' }).success).toBe(false);
  });

  it('refuses a non-boolean lockRowsInShortTransaction', () => {
    expect(DriverCapabilitiesSchema.safeParse({ lockRowsInShortTransaction: 'yes' }).success).toBe(false);
  });

  it('refuses a non-boolean skipLockedRows', () => {
    expect(DriverCapabilitiesSchema.safeParse({ skipLockedRows: 'yes' }).success).toBe(false);
  });

  it('refuses a non-boolean zonedDateBucketing', () => {
    expect(DriverCapabilitiesSchema.safeParse({ zonedDateBucketing: 'postgres' }).success).toBe(false);
  });

  it('refuses a non-boolean readableIdsLeaf', () => {
    expect(DriverCapabilitiesSchema.safeParse({ readableIdsLeaf: 'yes' }).success).toBe(false);
  });

  it('accepts every fixed-read leaf name and an empty list, and keeps the names it was given', () => {
    expect(DriverCapabilitiesSchema.parse({ fixedReadLeaves: [...FIXED_READ_LEAF_NAMES] }).fixedReadLeaves)
      .toEqual([...FIXED_READ_LEAF_NAMES]);
    expect(DriverCapabilitiesSchema.parse({ fixedReadLeaves: [] }).fixedReadLeaves).toEqual([]);
  });

  it('refuses a fixedReadLeaves that is not a list of fixed-read leaf names', () => {
    // A bit is not the declaration: the key names the leaves it covers.
    expect(DriverCapabilitiesSchema.safeParse({ fixedReadLeaves: true }).success).toBe(false);
    // `ReadableIds` is not a fixed-read leaf, and a brand's symbol key is not its name.
    expect(DriverCapabilitiesSchema.safeParse({ fixedReadLeaves: ['ReadableIds'] }).success).toBe(false);
    expect(DriverCapabilitiesSchema.safeParse({ fixedReadLeaves: ['objectstack.filter.sharedRecordIds'] }).success).toBe(false);
  });

  it('declares exactly the audited shape: the live bits + 31 tombstones', () => {
    const shape = (DriverCapabilitiesSchema as unknown as { shape: Record<string, unknown> }).shape;
    const keys = Object.keys(shape).sort();
    expect(keys).toEqual([...RETIRED_BITS, ...LIVE_BITS].slice().sort());
  });
});

// ===========================================================================
// Retired capability bits (#4634, ADR-0049 enforce-or-remove)
// ===========================================================================

describe('the 31 inert capability bits are tombstoned, not stripped', () => {
  it.each(RETIRED_BITS)('REJECTS an authored `%s`, with the prescription in the message', (bit) => {
    const value = bit === 'isolationLevels' ? ['read-committed'] : true;
    expect(() => DriverCapabilitiesSchema.parse({ [bit]: value })).toThrow(
      new RegExp(`DriverCapabilities\\.${bit}.*removed.*Delete the key`, 's'),
    );
  });

  it('the streaming prescription names the removed findStream and the paged-find fix', () => {
    expect(() => DriverCapabilitiesSchema.parse({ streaming: true })).toThrow(
      /DriverCapabilities\.streaming.*removed.*findStream.*`find\(\)` with `limit`\/`offset`.*Delete the key/s,
    );
  });

  it('the queryFilters prescription names the real mechanism — find() executes the full QueryAST', () => {
    expect(() => DriverCapabilitiesSchema.parse({ queryFilters: false })).toThrow(
      /DriverCapabilities\.queryFilters.*removed.*full QueryAST.*never built.*Delete the key/s,
    );
  });

  it('the transactions prescription points at the DECLARATION gate, not method presence alone, and says the live bit is not it restored', () => {
    // [#18996] Anchored on what #18890 made load-bearing: the NEGATION and the
    // predicate that replaced method presence. An anchor on `METHOD PRESENCE`
    // alone matched this prescription's PREVIOUS, now-false opening ('gated on
    // METHOD PRESENCE — `driver.beginTransaction`') exactly as happily as the
    // true one, so it could not fail on the one shape it exists to catch. ⛔ Not
    // a ban on the phrase — `schemaSync`'s own 'gated on METHOD PRESENCE'
    // sentence is true of the runtime and stays.
    expect(() => DriverCapabilitiesSchema.parse({ transactions: true })).toThrow(
      /DriverCapabilities\.transactions.*removed.*no longer on METHOD PRESENCE.*driverSupportsTransactions.*beginTransaction.*Delete the key/s,
    );
    // [#18063] The trap this sentence exists to close: a reader who sees a live
    // `transactionsUnsupported` and concludes the retired key came back. It did
    // not — the retired one CLAIMED support nothing checked, the live one
    // DENIES support the engine checks — and the tombstone still refuses, so
    // the two cannot be confused by writing one and getting the other.
    expect(() => DriverCapabilitiesSchema.parse({ transactions: false })).toThrow(
      /transactionsUnsupported.*NOT this key restored/s,
    );
  });

  it('still parses the live bits cleanly — the tombstones reject a key, not the record', () => {
    const parsed = DriverCapabilitiesSchema.parse({
      // z.record over the DateGranularity enum parses exhaustively — a partial
      // advertisement is expressed with explicit `false`, as SqlDriver does.
      queryDateGranularity: { day: true, week: false, month: true, quarter: true, year: true },
      autonumber: true,
      batchSchemaSync: false,
    });
    expect(parsed.autonumber).toBe(true);
    expect(parsed.batchSchemaSync).toBe(false);
    for (const bit of RETIRED_BITS) {
      expect(parsed).not.toHaveProperty(bit);
    }
  });
});

// #4642 established that a compile-time conditional-type pin in this package was
// a no-op until #5286 (tsconfig excluded `**/*.test.ts`; vitest never enables `typecheck`),
// so the load-bearing tsc-channel proof is the compiler-API test below, with
// anti-vacuity guards; sabotage-verified in the PR (S1: re-adding a live
// `streaming: z.boolean()` turns it red).
describe('tsc channel: the retired bits are unwritable in DriverCapabilities', () => {
  it('types every retired bit as authored-unwritable and every live bit as writable', async () => {
    const ts = (await import('typescript')).default;
    const { resolve, dirname } = await import('node:path');
    const { fileURLToPath } = await import('node:url');

    const dataEntry = resolve(dirname(fileURLToPath(import.meta.url)), './index.ts');
    const program = ts.createProgram([dataEntry], {
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      skipLibCheck: true,
      noEmit: true,
      strict: true,
    });
    const checker = program.getTypeChecker();
    const sf = program.getSourceFile(dataEntry);
    const moduleSym = sf && checker.getSymbolAtLocation(sf);
    // Anti-vacuity: a resolution failure must fail loudly, not pass everything.
    expect(moduleSym, './data module symbol must resolve').toBeTruthy();

    const exports = checker.getExportsOfModule(moduleSym!);
    const capsAlias = exports.find((e) => e.getName() === 'DriverCapabilities');
    expect(capsAlias, 'DriverCapabilities must stay exported from ./data').toBeTruthy();

    const capsType = checker.getDeclaredTypeOfSymbol(capsAlias!);
    const props = new Map(capsType.getProperties().map((p) => [p.getName(), p]));

    // Anti-vacuity: the walked shape is the audited key set — 31 tombstones
    // plus the live bits (`LIVE_BITS`).
    expect([...props.keys()].sort()).toEqual([...RETIRED_BITS, ...LIVE_BITS].slice().sort());

    const decl = capsAlias!.declarations?.[0];
    expect(decl, 'DriverCapabilities alias declaration must exist').toBeTruthy();
    const typeAt = (name: string) =>
      checker.typeToString(checker.getTypeOfSymbolAtLocation(props.get(name)!, decl!));

    // `retiredKey()` types the property as its tombstone mark or `undefined`:
    // an object whose one property is named by the `[REMOVED]` sentence and
    // typed `never`, so there is no value an author can write. A resurrected
    // live bit reads `boolean` (or wider) here and turns this red.
    const TOMBSTONE = /^\{ '\[REMOVED\] [^']*': never; \} \| undefined$/;
    for (const bit of RETIRED_BITS) {
      expect(typeAt(bit), `retired bit ${bit} must be unwritable`).toMatch(TOMBSTONE);
    }
    for (const bit of LIVE_BITS) {
      expect(typeAt(bit), `live bit ${bit} must stay writable`).not.toBe('undefined');
      expect(typeAt(bit), `live bit ${bit} must not be a tombstone`).not.toMatch(TOMBSTONE);
    }
  });
});

// ===========================================================================
// DriverInterfaceSchema — the structural contract
// ===========================================================================

/** A minimal, contract-complete driver object for the structural tests. */
const baseDriver = {
  name: 'test-driver',
  version: '1.0.0',
  connect: async () => {},
  disconnect: async () => {},
  checkHealth: async () => true,
  execute: async () => ({}),
  find: async () => [],
  findOne: async () => null,
  create: async () => ({}),
  update: async () => ({}),
  upsert: async () => ({}),
  delete: async () => true,
  count: async () => 0,
  bulkCreate: async () => [],
  bulkUpdate: async () => [],
  bulkDelete: async () => {},
  beginTransaction: async () => ({}),
  commit: async () => {},
  rollback: async () => {},
  syncSchema: async () => {},
  dropTable: async () => {},
  supports: {},
};

describe('DriverInterfaceSchema', () => {
  describe('Basic Properties', () => {
    it('should require name and version', () => {
      const incomplete = {
        name: 'postgresql',
        // missing version and other required fields
      };

      const result = DriverInterfaceSchema.safeParse(incomplete);
      expect(result.success).toBe(false);
    });

    it('should accept a contract-complete driver', () => {
      expect(() => DriverInterfaceSchema.parse(baseDriver)).not.toThrow();
    });
  });

  describe('CRUD Operations', () => {
    it('should validate find method signature', () => {
      const driver = {
        ...baseDriver,
        find: async (object: string, query: any) => [
          { id: '1', name: 'Record 1' },
          { id: '2', name: 'Record 2' },
        ],
      };

      expect(() => DriverInterfaceSchema.parse(driver)).not.toThrow();
    });

    it('should validate create method signature', () => {
      const driver = {
        ...baseDriver,
        create: async (object: string, data: any) => ({
          ...data,
          id: 'generated-id',
          created_at: new Date(),
        }),
      };

      expect(() => DriverInterfaceSchema.parse(driver)).not.toThrow();
    });

    it('should validate update method signature', () => {
      const driver = {
        ...baseDriver,
        update: async (object: string, id: any, data: any) => ({
          id,
          ...data,
          updated_at: new Date(),
        }),
      };

      expect(() => DriverInterfaceSchema.parse(driver)).not.toThrow();
    });
  });

  describe('Bulk Operations', () => {
    it('should validate bulk method signatures', () => {
      const driver = {
        ...baseDriver,
        bulkCreate: async (object: string, data: any[]) =>
          data.map((item, i) => ({ ...item, id: `generated-${i}` })),
        bulkUpdate: async (object: string, updates: any[]) =>
          updates.map((u) => ({ ...u.data, id: u.id, updated_at: new Date() })),
        bulkDelete: async (object: string, ids: any[]) => {},
      };

      expect(() => DriverInterfaceSchema.parse(driver)).not.toThrow();
    });
  });

  describe('DDL Operations', () => {
    it('should validate syncSchema and dropTable methods', () => {
      const driver = {
        ...baseDriver,
        syncSchema: async (object: string, schema: any) => {},
        dropTable: async (object: string) => {},
      };

      expect(() => DriverInterfaceSchema.parse(driver)).not.toThrow();
    });
  });

  describe('Capability advertisement', () => {
    it('accepts a driver that advertises the live bits', () => {
      // The shape SqlDriver actually returns after #4634: native date buckets,
      // driver-owned autonumber, no batched DDL.
      const sqlLike: DriverInterface = {
        ...baseDriver,
        name: 'sql-like',
        supports: {
          queryDateGranularity: { day: true, week: true, month: true, quarter: true, year: true },
          autonumber: true,
          batchSchemaSync: false,
        },
      };
      expect(() => DriverInterfaceSchema.parse(sqlLike)).not.toThrow();
    });

    it('accepts a driver that advertises nothing — capability bits are opt-in', () => {
      // The shape InMemoryDriver returns after #4634. "Supports transactions"
      // etc. is expressed by the methods it implements, not by booleans.
      const memoryLike: DriverInterface = { ...baseDriver, name: 'memory-like', supports: {} };
      expect(() => DriverInterfaceSchema.parse(memoryLike)).not.toThrow();
    });

    it('REJECTS a driver whose supports still authors a retired bit', () => {
      const legacy = {
        ...baseDriver,
        supports: { transactions: true, streaming: true },
      };
      expect(() => DriverInterfaceSchema.parse(legacy)).toThrow(/removed.*Delete the key/s);
    });
  });

  // ===========================================================================
  // Retired surface (#4484, ADR-0049 enforce-or-remove)
  // ===========================================================================

  describe('findStream (retired in 17.0.0)', () => {
    it('is no longer part of the declared driver shape', () => {
      expect(DriverInterfaceSchema.shape).not.toHaveProperty('findStream');
    });

    it('deliberately carries no tombstone — nothing ever parsed a driver with it', () => {
      // The other retirements in this major tombstone their key so authoring it
      // fails loudly. That would be noise here: `DriverInterfaceSchema` describes
      // a TypeScript contract that drivers IMPLEMENT, and nothing in either
      // repository ever ran a driver object through `.parse()` — the prescription
      // would have no one to reach. The enforced channel is tsc on `IDataDriver`
      // (see contracts/data-driver.test.ts), which breaks callers, and there were
      // none. A stray `findStream` on a driver object therefore just parses and
      // is dropped, exactly as any other non-contract method on it always has.
      // (Contrast `DriverCapabilities`, whose keys ARE tombstoned: capability
      // records DO get parsed, via DriverConfigSchema.capabilities.)
      const withLegacyMethod = {
        ...baseDriver,
        name: 'legacy',
        findStream: async function* () {},
      };

      const parsed = DriverInterfaceSchema.parse(withLegacyMethod);
      expect(parsed).not.toHaveProperty('findStream');
    });
  });
});

// #14478 — `DriverOptions.timeout` said "Timeout in ms" in prose and nothing
// else; the unit now lives in the key name. Tombstoned (the shape is not
// strict, so a bare deletion would strip the old key in silence) and
// registered as `data/DriverOptions:timeout` under protocol 18.
describe('DriverOptions.timeout → DriverOptions.timeoutMs: the key carries its unit', () => {
  it('REFUSES the retired `timeout` spelling with the rename in the message', () => {
    const result = DriverOptionsSchema.safeParse({ timeout: 5000 });
    expect(result.success).toBe(false);
    const issue = result.error!.issues.find((i) => i.path.join('.') === 'timeout');
    expect(issue).toBeDefined();
    expect(issue!.message).toMatch(/`DriverOptions\.timeout` was removed.*Rename the key to `timeoutMs`/s);
  });

  it('accepts `timeoutMs` at the same magnitude, and strips nothing silently', () => {
    const parsed = DriverOptionsSchema.parse({ timeoutMs: 5000, skipCache: true });
    expect(parsed.timeoutMs).toBe(5000);
    expect(parsed.skipCache).toBe(true);
    expect(parsed).not.toHaveProperty('timeout');
  });

  it('tsc channel: `timeout` is unwritable on the DriverOptions input type', () => {
    // @ts-expect-error — `timeout` is a tombstone (input type `never`); the key is `timeoutMs`
    const bad: DriverOptions = { timeout: 5000 };
    expect(bad).toBeDefined();
    const good: DriverOptions = { timeoutMs: 5000 };
    expect(good.timeoutMs).toBe(5000);
  });
});

// ===========================================================================
// [#18063] driverSupportsTransactions — the one definition of the gate
// ===========================================================================

describe('driverSupportsTransactions — a driver that cannot honour transactions says so', () => {
  const withMethod = { beginTransaction: async () => ({}) };

  it('is false for a driver with no beginTransaction — the pre-existing gate, unchanged', () => {
    expect(driverSupportsTransactions({})).toBe(false);
    expect(driverSupportsTransactions(undefined)).toBe(false);
    expect(driverSupportsTransactions(null)).toBe(false);
    // A non-callable member is not a door: the old gate was truthiness on the
    // property, which a stray string would have passed.
    expect(driverSupportsTransactions({ beginTransaction: 'yes' as unknown as () => void })).toBe(false);
  });

  it('is true for a driver with the method and no declaration — every driver today', () => {
    expect(driverSupportsTransactions(withMethod)).toBe(true);
    expect(driverSupportsTransactions({ ...withMethod, supports: {} })).toBe(true);
    expect(driverSupportsTransactions({ ...withMethod, supports: { transactionsUnsupported: false } })).toBe(true);
  });

  it('is FALSE for a driver that inherited the method and declared it cannot honour it', () => {
    // The shape this bit exists for: the method IS present — it is inherited —
    // so the old method-presence gate answered `true` and the engine opened a
    // transaction the transport could not carry.
    expect(driverSupportsTransactions({ ...withMethod, supports: { transactionsUnsupported: true } })).toBe(false);
  });

  it('only the literal `true` denies — an absent or undefined bit is not a denial', () => {
    expect(driverSupportsTransactions({ ...withMethod, supports: { transactionsUnsupported: undefined } })).toBe(true);
  });
});

describe('[#44542] driverSupportsShortTransactions', () => {
  const driver = { beginShortTransaction: async () => ({}) };

  it('needs both the method and the bit, and is no answer to driverSupportsTransactions', () => {
    const on = { ...driver, supports: { shortTransactions: true, transactionsUnsupported: true } };
    expect([driverSupportsShortTransactions(on), driverSupportsTransactions(on)]).toEqual([true, false]);
    for (const off of [undefined, null, {}, driver, { ...driver, supports: { shortTransactions: false } }, { supports: { shortTransactions: true } }]) {
      expect(driverSupportsShortTransactions(off)).toBe(false);
    }
  });
});

// `DriverOptions.lockRows` — the lock request a predicate delete's matched-row
// read carries to a driver declaring `supports.lockRows`. A declared key, so the
// engine's closed driver-option hop (`pickDeclaredDriverOptions`) passes it.
describe('DriverOptions.lockRows', () => {
  it('keeps a boolean lockRows', () => {
    expect(DriverOptionsSchema.parse({ lockRows: true }).lockRows).toBe(true);
  });

  it('refuses a non-boolean lockRows', () => {
    expect(DriverOptionsSchema.safeParse({ lockRows: 'yes' }).success).toBe(false);
  });
});

// `DriverOptions.skipLockedRows` — what a locked read does with a row another
// transaction holds. The schema judges the value only: the pairing with
// `lockRows` is refused where the transaction is known, in the driver.
describe('DriverOptions.skipLockedRows', () => {
  it('keeps a boolean skipLockedRows beside lockRows', () => {
    expect(DriverOptionsSchema.parse({ lockRows: true, skipLockedRows: true })).toEqual({ lockRows: true, skipLockedRows: true });
  });

  it('refuses a non-boolean skipLockedRows', () => {
    expect(DriverOptionsSchema.safeParse({ skipLockedRows: 'yes' }).success).toBe(false);
  });
});
