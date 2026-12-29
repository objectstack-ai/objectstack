// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The home currency a database's amounts were converted into, recorded in
 * the database and read from there (ADR-0144 D4 at the environment layer;
 * ruling record 7878579097 on objectstack#41036, 「改成数据库为准」, refining
 * 7838036799 / 7854053853).
 *
 *  - **The record decides.** Once recorded, `localization.currency` answers
 *    the recorded code for its organization (or the deployment, for rows that
 *    belong to none) ABOVE the settings cascade, `OS_LOCALIZATION_CURRENCY`
 *    included (`SettingsService.registerRecordedValue`). Every reader takes
 *    it: the write-time home-amount projection (through the engine's settings
 *    bridge), a boot-window write, a one-shot CLI command, the settings page.
 *    A caller that names no organization (a job) is answered the deployment's
 *    record, else the record of the one organization the cascade reads its
 *    stored rows as; with several, it is never told the record of one.
 *  - **First use.** Nothing recorded: the cascade answers, and the first row
 *    of an exchange rate or of an object declaring a home amount records the
 *    code in force then, once (`recordOnce`, an `internal:` row of
 *    `sys_platform_setting` no door writes). A declaration alone records
 *    nothing (ruling record 8142681234 on objectstack#46460): a boot records
 *    the code in force for every organization that holds such a row, the
 *    recycle bin included, or an exchange rate, and has nothing recorded.
 *  - **The first row and its record are one unit.** While nothing is recorded,
 *    a change of the currency is accepted until data holds it, and a writer's
 *    open unit is data the save cannot see. So an insert into the rate table or
 *    an object declaring a home amount runs in a unit of work
 *    (`requireTransaction`). The first read of the currency in that unit holds
 *    the organization's key until the unit ends, by locking the key's lock row
 *    (a row of `internal:home-currency-hold`, made ahead of the unit, never
 *    deleted, and saying nothing); the record itself is written in the unit
 *    once a row is in fact stored, with the code read again under that lock.
 *    It is remembered here only from the committed table, because a caller's
 *    savepoint can undo the row and its record in a unit that commits. So
 *    the row and its record commit or roll back together, a unit that read
 *    the currency and stored no row leaves nothing, and no record is ever
 *    taken back. Another first writer of the same organization waits on the
 *    lock row until that unit ends, then reads the record that was committed
 *    or holds the key in turn. The key is a row every unit UPDATES: units that
 *    insert one key and take it back lock each other on MySQL once several
 *    wait (measured, #46460).
 *  - **A save and a first writer exclude each other.** Before the lock lets a
 *    change through it waits for every unit that holds the key, and refuses
 *    the change, whole, where one of them committed a record
 *    ({@link HomeCurrencyRecord.recordedAfterWaiting}): no key of that save is
 *    stored. The row of a saved currency is then written in a unit too, which
 *    first locks the same row ({@link HomeCurrencyRecord.holdSave}), for a
 *    first writer that began in between; a first writer that meets an open
 *    save waits for it and reads the currency after it. The engine opens its
 *    units at READ COMMITTED, which that read relies on. A wait is as long as
 *    the unit that holds the key: a long first import holds a save and other
 *    first writers of its organization until it ends, or until the
 *    database's lock wait runs out (50 s by default on MySQL), which fails
 *    the waiter with the engine's lock-conflict error. Two units that write
 *    first rows of two organizations in opposite orders can lock each other;
 *    the database ends one of them with the same error.
 *  - **An app that arrives after the boot** has its objects bound when its
 *    registration ends (`SchemaRegistry#onPackageInstalled`), before a row of
 *    theirs can be written. An object registered through another door is
 *    bound at its first stored row, whose record is written after the row.
 *  - **What it costs, and until when.** The unit is a `BEGIN` and a `COMMIT`
 *    for each insert. Once every organization has its record (the deployment,
 *    where there is no organization object) the first-use hooks are taken
 *    away, and an insert sends the statements it sent without them; a dropped
 *    record or a new organization binds them again. An organization another
 *    process adds is seen here at its first row, whose record is then written
 *    after the row.
 *  - **Where no unit can cover the write** (a driver without transactions, as
 *    the remote Turso transport; an object on another datasource): no hook asks
 *    for a unit, the insert is the insert it was, and the record is written
 *    after the row with the code in force then. A change of the currency that
 *    races that one first write is not held apart there: the row keeps the
 *    code it was converted into, and the record may name the new one.
 *  - **The boot refusal.** At `kernel:bootstrapped` an `OS_LOCALIZATION_CURRENCY`
 *    pin is compared with every record, once; a pin that differs refuses the
 *    boot ({@link HomeCurrencyChangedError}). No pin: nothing to compare.
 *  - **The lift.** A record is dropped when the change that ends its use is
 *    made: the organization's last exchange rate deleted with nothing else
 *    using the currency, or an uninstall that withdraws objects declaring a
 *    home amount and leaves no row in their tables, with nothing else using
 *    the currency
 *    ({@link HomeCurrencyRecord.afterUninstall}). The record follows the data:
 *    an uninstall that keeps those tables with their rows keeps the record,
 *    and a pin that differs is still refused at the next boot.
 *  - **No save ends it.** While a record stands, a change of
 *    `localization.currency` is refused (`localization-currency-lock.ts`),
 *    used or not (ruling record 7957706910 on objectstack#42881).
 *
 * A record is remembered once read; this process's own writes and drops keep
 * that memory. "Nothing recorded" is remembered for {@link NONE_REMEMBERED_MS}
 * only, so a record another process wrote is read here that soon. Outside a
 * unit of work that read goes together with the cascade's own, so no settings
 * read waits a round trip more for it (#46566); inside one the cascade is read
 * after the record and the lock. A record another process dropped is seen at
 * this one's next boot (a known limit).
 */

import { storedHookRow } from '@objectstack/core';
import { runInSavepoint } from '@objectstack/objectql';
import type { HookContext } from '@objectstack/spec/data';
import { SystemObjectName } from '@objectstack/spec/system';
import type { ResolvedSettingValue } from '@objectstack/spec/system';
import { isMissingTableError } from '@objectstack/types';
import {
  EXCHANGE_RATE_OBJECT,
  RECYCLE_BIN_OBJECT,
  binAncestorsOf,
  declaresHomeAmount,
  currencyLockCopy,
  isCurrencyUsed,
  isUnset,
  readCurrencyUsage,
  type CurrencyUsageEngine,
} from './localization-currency-lock.js';
import { SettingsValidationError, envKeyOf, type SettingsContext } from './settings-service.types.js';

/** The `internal:` namespace the record lives under (`SettingsService.recordOnce`). */
export const HOME_CURRENCY_RECORD_NAMESPACE = 'internal:home-currency';
/**
 * The `internal:` namespace of the lock rows: one per key, the row a unit of
 * work locks to hold the key (`lockSlot`). It records nothing and is never
 * deleted.
 */
export const HOME_CURRENCY_HOLD_NAMESPACE = 'internal:home-currency-hold';
/** The variable that pins the home currency for every organization. */
export const HOME_CURRENCY_ENV = envKeyOf('localization', 'currency');
/** The hook registry's package id for the hooks that record after a write and lift. */
export const HOME_CURRENCY_RECORD_HOOK_PACKAGE = 'service-settings:home-currency-record';
/** The package id of the hooks that put a first row in a unit of work; taken away while every key has its record. */
export const HOME_CURRENCY_FIRST_USE_HOOK_PACKAGE = 'service-settings:home-currency-first-use';
/** The name of the uninstall cleanup that lifts a record whose use the uninstall ended. */
export const HOME_CURRENCY_UNINSTALL_CLEANUP = 'settings.home-currency-record';

const PLATFORM_SETTING_OBJECT = 'sys_platform_setting';
const SETTING_OBJECT = 'sys_setting';
const SETTINGS_TABLES = [PLATFORM_SETTING_OBJECT, SETTING_OBJECT];
const LISTED = 5;
/** How long "nothing recorded" is remembered before the database is asked again. */
export const NONE_REMEMBERED_MS = 2_000;
/** A first use whose organization is not known before the write: any key may be its. */
const ANY_KEY = '*';
const SYSTEM_CONTEXT = Object.freeze({ isSystem: true as const });

type AnyRecord = Record<string, unknown>;
const isRecord = (v: unknown): v is AnyRecord => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The record's key: an organization's id, or the deployment itself for rows of no organization. */
export function homeCurrencyRecordKey(organizationId: string | null): string {
  return organizationId === null ? 'deployment' : `organization:${organizationId}`;
}

/** The organization a record's key names: an id, `null` for the deployment, `undefined` for no record key. */
function organizationOfKey(key: string): string | null | undefined {
  return key === 'deployment' ? null : key.startsWith('organization:') ? key.slice(13) : undefined;
}

/** The engine surface the record reads and writes. */
export interface HomeCurrencyRecordEngine extends CurrencyUsageEngine {
  find(objectName: string, query?: Record<string, unknown>): Promise<unknown[]>;
  aggregate?(objectName: string, query: Record<string, unknown>): Promise<unknown[]>;
  delete?(objectName: string, options?: Record<string, unknown>): Promise<unknown>;
  insert?(objectName: string, data: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
  update?(objectName: string, data: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
  transaction?<T>(body: () => Promise<T>): Promise<T>;
  registerHook?(event: string, handler: (context: unknown) => Promise<void> | void, options?: { object?: string; packageId?: string; requireTransaction?: boolean }): void;
  unregisterHooksByPackage?(packageId: string): number;
  runAfterOpenUnitsCommit?(body: () => void): void;
  /** Whether a hook on the object may ask for a unit of work around every write of it. */
  canRequireTransaction?(objectName: string): boolean;
  /** Told how the unit of work open at the call ended; at once, within the call, when none is open. */
  runWhenOpenUnitSettles?(settled: (outcome: 'committed' | 'rolled-back' | 'unknown') => void): void;
  /** Run a read outside every open unit, on a connection that sees what has committed. */
  runOutsideOpenUnits?<T>(body: () => T): T;
  /** The datasource an object is bound to, read while it is registered. */
  resolveEffectiveDatasource?(objectName: string): string | undefined;
  /** A datasource's driver: the table of an object no longer registered is read through it. */
  getDriverByName?(name: string): HomeCurrencyTableReader | undefined;
  getDriverForObject?(objectName: string): HomeCurrencyTableReader | undefined;
}

/** The driver surface that counts the rows left in a table no registered object names any more. */
export interface HomeCurrencyTableReader {
  count(objectName: string, query?: Record<string, unknown>): Promise<number>;
}

/** The protocol surface that runs a cleanup at the end of every uninstall. */
export interface HomeCurrencyUninstallRegistry {
  registerUninstallCleanup?(name: string, cleanup: (args: { packageId: string }) => Promise<{ success: boolean; removed: number }>): void;
}

/** The settings service surface the record uses. */
export interface HomeCurrencyRecordHost {
  /** The value in force: a recorded one, else the cascade. */
  get(namespace: string, key: string, ctx?: SettingsContext): Promise<{ value: unknown }>;
  getCascade(namespace: string, key: string, ctx?: SettingsContext): Promise<{ value: unknown; source?: string }>;
  recordOnce(namespace: string, key: string, value: unknown): Promise<unknown>;
  registerRecordedValue(namespace: string, key: string, provider: (ctx: SettingsContext, organization: () => Promise<string | null | undefined>, alongside?: () => void) => Promise<ResolvedSettingValue | undefined>): void;
}

export interface HomeCurrencyRecordLogger {
  error?(message: string): void;
  warn(message: string): void;
  info?(message: string): void;
}

/** One record a pin in force differs from. */
export interface HomeCurrencyMismatch {
  organizationId: string | null;
  recorded: string;
  inForce: string;
}

/** A host whose settings carry no `localization.currency` (a host that replaced the built-in manifests). */
const isUnregisteredSetting = (error: unknown): boolean =>
  isRecord(error) && (error.code === 'SETTINGS_UNKNOWN_NAMESPACE' || error.code === 'SETTINGS_UNKNOWN_KEY');

/** One read; a table not created yet (a boot that defers its DDL) holds nothing, so it reads `empty`. */
async function absentReadsAs<T>(tables: string[], empty: T, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (tables.some((table) => isMissingTableError(error, table))) return empty;
    throw error;
  }
}

const whoOf = (organizationId: string | null): string =>
  organizationId === null ? 'The rows of no organization' : `Organization ${organizationId}`;

/**
 * The boot refusal: an `OS_LOCALIZATION_CURRENCY` pin differs from the home
 * currency this database's amounts were converted into. A boot refusal reaches
 * no HTTP caller, so it carries no error-code ledger entry.
 */
export class HomeCurrencyChangedError extends Error {
  constructor(readonly mismatches: HomeCurrencyMismatch[]) {
    const codes = [...new Set(mismatches.map((m) => m.recorded))];
    const lines = mismatches.slice(0, LISTED)
      .map((m) => `  ${whoOf(m.organizationId)}: amounts converted into ${m.recorded}; ${m.inForce} is in force now (${HOME_CURRENCY_ENV}).`);
    if (mismatches.length > LISTED) lines.push(`  …and ${mismatches.length - LISTED} more.`);
    const fix = codes.length === 1
      ? `Fix: set ${HOME_CURRENCY_ENV}=${codes[0]}, or remove it (the recorded ${codes[0]} applies without it), and restart.`
      : `Fix: remove ${HOME_CURRENCY_ENV} (each organization keeps its recorded currency) and restart.`;
    super(
      '[SettingsServicePlugin] Refusing to start: the home currency in force is not the one this database\'s ' +
        `amounts were converted into (${codes.join(', ')}).\n${lines.join('\n')}\n` +
        '  Starting would not apply it: this database converts and shows amounts in its recorded home currency ' +
        'whatever the variable says.\n' +
        `  ${fix} The home currency of a database in use cannot be changed by configuration; to run ` +
        'in another home currency, start on a fresh database.',
    );
    this.name = 'HomeCurrencyChangedError';
  }
}

/** One boot's home-currency record: the recorded answer, the boot judgement, and the hooks. */
export class HomeCurrencyRecord {
  /** Each key's record as last read or written here. */
  private readonly known = new Map<string, string>();
  /** Until when "nothing recorded" is remembered for a key ({@link NONE_REMEMBERED_MS}). */
  private readonly noneUntil = new Map<string, number>();
  /**
   * The keys a first use may be under way for: each insert into the rate table
   * or an object declaring a home amount names its key (or {@link ANY_KEY})
   * while its unit is open, counted.
   */
  private readonly firstUses = new Map<string, number>();
  /** The objects whose inserts are bound to run in a unit ({@link bindFirstUse}). */
  private readonly inUnit = new Set<string>();
  /** A key being recorded: uses that land meanwhile share it. */
  private readonly recording = new Map<string, Promise<string | undefined>>();
  /**
   * The objects declaring a home amount seen registered here, each with the
   * datasource it was bound to: once an uninstall withdraws one, its table is
   * read through that datasource's driver, since the engine no longer serves it.
   */
  private readonly declaringTables = new Map<string, string | undefined>();
  private hooked: HomeCurrencyRecordEngine | undefined;
  /** Ends the listening for apps registered after the boot ({@link bindHooks}). */
  private unsubscribeInstalled: (() => void) | undefined;
  /** The first-use hooks were taken away: every key had its record ({@link standAside}). */
  private aside = false;
  /** A {@link standAside} check is running; `'again'` when another was asked for meanwhile. */
  private standing: boolean | 'again' = false;
  /** The language of the save the lock last let through for a key ({@link saveAdmitted}). */
  private readonly saveLocales = new Map<string, string | undefined>();
  /** How many times each key's record was dropped: a recording that began before a drop remembers nothing after it. */
  private readonly dropped = new Map<string, number>();
  /** The keys whose row is known to exist ({@link ensureSlot}). */
  private readonly slots = new Set<string>();

  constructor(
    private readonly host: HomeCurrencyRecordHost,
    private readonly engineOf: () => HomeCurrencyRecordEngine | undefined,
    private readonly opts: { write: boolean; logger?: HomeCurrencyRecordLogger },
  ) {
    host.registerRecordedValue('localization', 'currency', (ctx, organization, alongside) => this.answer(ctx, organization, alongside));
  }

  /**
   * The settings read's answer where a record exists: the recorded code,
   * locked, saying why. A caller that names no organization is answered the
   * deployment's own record first (rows of no organization were converted into
   * it), else the record of the organization the cascade names for it.
   *
   * `alongside` is called when a record is asked of the database outside a unit
   * of work: the caller sends the cascade's reads with it. The organization's
   * record is then asked at the same time as the deployment's, whose answer
   * still comes first.
   */
  private async answer(ctx: SettingsContext, organization: () => Promise<string | null | undefined>, alongside?: () => void): Promise<ResolvedSettingValue | undefined> {
    let organizationId = ctx.tenantId || null;
    let sent = false;
    const sending = () => {
      sent = true;
      alongside?.();
    };
    const own = this.recorded(organizationId, sending);
    const ofNamed = async () => {
      const id = (await organization()) ?? null;
      return { id, code: id === null ? undefined : await this.recorded(id, sending) };
    };
    const early = organizationId === null && sent ? ofNamed() : undefined;
    // Left unread where the deployment's record answers, or its read fails.
    early?.catch(() => {});
    let code = await own;
    if (code === undefined && organizationId === null) ({ id: organizationId, code } = await (early ?? ofNamed()));
    if (code === undefined) {
      // Nothing is recorded. Inside the unit of a first row, hold the record's
      // key: the cascade then answers the code that row is recorded with.
      organizationId = ctx.tenantId || null;
      code = await this.holdInUnit(organizationId);
    }
    if (code === undefined) return undefined;
    const scope = organizationId === null ? 'global' : 'tenant';
    const lockedReason = `Recorded in this database: its home-currency amounts were converted into ${code}, so ` +
      `${HOME_CURRENCY_ENV} and the saved setting no longer change it. To run in another home currency, start on a ` +
      'fresh database.';
    return { value: code, source: scope, locked: true, lockedReason, cascadeChain: [{ scope, value: code, locked: true, lockedReason, effective: true }] };
  }

  /**
   * The code recorded for one key, `undefined` for none (or no engine to read it
   * with). `sending` is called, before anything is awaited, when the database is
   * asked outside a unit of work.
   */
  async recorded(organizationId: string | null, sending?: () => void): Promise<string | undefined> {
    const key = homeCurrencyRecordKey(organizationId);
    const known = this.known.get(key);
    if (known !== undefined) return known;
    if ((this.noneUntil.get(key) ?? 0) > Date.now() && !this.firstUseOpen(key)) return undefined;
    const engine = this.engineOf();
    if (!engine) return undefined;
    const reading = this.readRow(engine, organizationId);
    if (sending && !this.unitOpen(engine)) sending();
    const row = await reading;
    if (row === null) return undefined;
    // A row read inside an open unit may be that unit's own and roll back with
    // it: it is remembered at the commit (`recordInUnit`), never here.
    if (row !== undefined && !this.unitOpen(engine)) this.remember(key, row.value);
    else if (row === undefined) {
      this.noneUntil.set(key, Date.now() + NONE_REMEMBERED_MS);
      // Nothing recorded for a key met outside a unit: its row is made ready for the unit that will lock it.
      if (this.hooked && !this.unitOpen(engine)) this.ensureSlotLater(engine, organizationId);
    }
    return row?.value;
  }

  private remember(key: string, code: string): void {
    this.known.set(key, code);
    this.noneUntil.delete(key);
    this.standAside();
  }

  private forget(key: string): void {
    this.dropped.set(key, (this.dropped.get(key) ?? 0) + 1);
    this.known.delete(key);
    this.noneUntil.delete(key);
    this.standBack();
  }

  /**
   * Take the first-use hooks away once no key can be a first use any more, so
   * that an insert costs what it cost without them (a `BEGIN` and a `COMMIT`
   * each, measured). Every key: the deployment's where no organization object
   * is registered, else every organization's. The rows of no organization are
   * not waited for there, since most deployments never store one: their record
   * is then written after the row, as on a driver with no transaction.
   */
  private standAside(): void {
    const engine = this.hooked;
    if (!engine || this.aside || this.inUnit.size === 0) return;
    if (this.standing) {
      this.standing = 'again';
      return;
    }
    this.standing = true;
    const settle = async () => {
      for (;;) {
        const all = await this.everyKeyRecorded(engine).catch(() => false);
        if (this.standing !== 'again') {
          if (all && this.hooked === engine) {
            engine.unregisterHooksByPackage?.(HOME_CURRENCY_FIRST_USE_HOOK_PACKAGE);
            this.inUnit.clear();
            this.aside = true;
          }
          break;
        }
        this.standing = true;
      }
      this.standing = false;
    };
    // Asked from the end of a unit too: the read must not join that unit.
    if (typeof engine.runOutsideOpenUnits === 'function') engine.runOutsideOpenUnits(() => void settle());
    else void settle();
  }

  /** A key may be a first use again (a record dropped, an organization added): bind the first-use hooks again. */
  private standBack(): void {
    const engine = this.hooked;
    if (!engine || !this.aside) return;
    this.aside = false;
    this.bindFirstUse(engine, EXCHANGE_RATE_OBJECT);
    for (const schema of this.declaring(engine)) this.bindFirstUse(engine, String(schema.name));
  }

  private async everyKeyRecorded(engine: HomeCurrencyRecordEngine): Promise<boolean> {
    if (!engine.registry?.getObject?.(SystemObjectName.ORGANIZATION)) return this.known.has(homeCurrencyRecordKey(null));
    const rows = await absentReadsAs([SystemObjectName.ORGANIZATION], [] as unknown[], () =>
      engine.find(SystemObjectName.ORGANIZATION, { fields: ['id'], context: SYSTEM_CONTEXT }));
    const ids = rows.flatMap((row) => (isRecord(row) && !isUnset(row.id) ? [String(row.id)] : []));
    return ids.length > 0 && ids.every((id) => this.known.has(homeCurrencyRecordKey(id)));
  }

  /**
   * The lock is about to let a change of the currency through: wait for a
   * first writer whose unit is open and answer the code it recorded
   * ({@link recordedAfterWaiting}); with none, remember the caller's
   * language for {@link holdSave}.
   */
  async saveAdmitted(organizationId: string | null, locale: string | undefined): Promise<string | undefined> {
    const recorded = await this.recordedAfterWaiting(organizationId);
    if (recorded !== undefined) return recorded;
    this.saveLocales.set(homeCurrencyRecordKey(organizationId), locale);
    return undefined;
  }

  /** Is a unit of work open at this call? An engine that cannot say has none. */
  private unitOpen(engine: HomeCurrencyRecordEngine): boolean {
    if (typeof engine.runWhenOpenUnitSettles !== 'function') return false;
    let settledInCall = false;
    engine.runWhenOpenUnitSettles(() => { settledInCall = true; });
    return !settledInCall;
  }

  private firstUseOpen(key: string): boolean {
    return (this.firstUses.get(key) ?? 0) > 0 || (this.firstUses.get(ANY_KEY) ?? 0) > 0;
  }

  /**
   * Inside the unit of an insert that may be a first use of this key, at a
   * read of the currency: answer the record this unit can see, else HOLD the
   * key until the unit ends, by locking the key's row ({@link lockSlot}).
   * Nothing is recorded here: a unit that stores no row leaves nothing. While
   * the row is locked, another first writer and a save of the currency wait,
   * so the code the cascade answers this unit is the code
   * {@link recordInUnit} records with its row.
   */
  private async holdInUnit(organizationId: string | null): Promise<string | undefined> {
    const key = homeCurrencyRecordKey(organizationId);
    const engine = this.engineOf();
    if (!this.opts.write || !engine || !this.firstUseOpen(key) || !this.unitOpen(engine)) return undefined;
    // Read in the unit: its own record, or one committed since the last ask.
    const own = await this.readRow(engine, organizationId);
    if (own) return own.value;
    if (!(await this.lockSlot(engine, organizationId))) return undefined;
    // Under the lock: a unit that held the key has ended, and what it recorded or saved is committed.
    const since = await this.readRow(engine, organizationId);
    if (since) return since.value;
    // The cascade answers, and answers the same until this unit ends or gives the lock back.
    return undefined;
  }

  /** The id of one key's lock row. `undefined`: none yet. `null`: no table yet. */
  private async readSlot(engine: HomeCurrencyRecordEngine, organizationId: string | null): Promise<unknown> {
    const rows = await absentReadsAs([PLATFORM_SETTING_OBJECT], null, () => engine.find(PLATFORM_SETTING_OBJECT, {
      where: { namespace: HOME_CURRENCY_HOLD_NAMESPACE, key: homeCurrencyRecordKey(organizationId) },
      fields: ['id'], limit: 1, context: SYSTEM_CONTEXT,
    }));
    if (rows === null) return null;
    const row = rows[0];
    return isRecord(row) && !isUnset(row.id) ? row.id : undefined;
  }

  private insertSlot(engine: HomeCurrencyRecordEngine, organizationId: string | null): Promise<unknown> {
    return engine.insert!(PLATFORM_SETTING_OBJECT, {
      namespace: HOME_CURRENCY_HOLD_NAMESPACE, key: homeCurrencyRecordKey(organizationId), value: 'hold', value_enc: null, encrypted: false,
      updated_at: new Date().toISOString(), updated_by: null,
    }, { context: SYSTEM_CONTEXT });
  }

  /** Can units of work exclude each other on a key's lock row? Only where a unit covers the settings table. */
  private slotsServe(engine: HomeCurrencyRecordEngine): boolean {
    return engine.canRequireTransaction?.(PLATFORM_SETTING_OBJECT) === true
      && typeof engine.update === 'function' && typeof engine.insert === 'function';
  }

  /**
   * Make a key's lock row exist. Called outside every unit (a boot, a new
   * organization, a read with nothing recorded), so that a unit only ever
   * UPDATES the row. Units that insert one key and take it back lock each
   * other on MySQL once several wait (measured); units that update one row
   * wait in line. The row is never deleted and says nothing: the record
   * stays the row it was, in its own namespace.
   */
  private async ensureSlot(engine: HomeCurrencyRecordEngine, organizationId: string | null): Promise<void> {
    const key = homeCurrencyRecordKey(organizationId);
    if (this.slots.has(key) || !this.slotsServe(engine)) return;
    const slot = await this.readSlot(engine, organizationId);
    if (slot === null) return;
    if (slot === undefined) {
      try {
        await this.insertSlot(engine, organizationId);
      } catch (error) {
        // Another process made it: one row per key.
        if ((await this.readSlot(engine, organizationId)) == null) throw error;
      }
    }
    this.slots.add(key);
  }

  /** {@link ensureSlot} for work nobody waits for; on a failure the unit that needs the row makes it. */
  private ensureSlotLater(engine: HomeCurrencyRecordEngine, organizationId: string | null): void {
    if (this.slots.has(homeCurrencyRecordKey(organizationId)) || !this.slotsServe(engine)) return;
    const run = () => void this.ensureSlot(engine, organizationId).catch((err: any) => this.opts.logger?.warn(
      `SettingsServicePlugin: could not prepare the home-currency lock row of ${whoOf(organizationId).toLowerCase()} (${err?.message ?? err}).`));
    if (typeof engine.runOutsideOpenUnits === 'function') engine.runOutsideOpenUnits(run);
    else run();
  }

  /**
   * In a unit: lock the key's lock row until the unit ends. Every other unit
   * that asks for the key waits here: a first writer, a save of the currency.
   * `false` where no unit can hold it. A key with no lock row yet (an
   * organization another process added a moment ago) gets it here, in a
   * savepoint, so that a row another unit made first costs this one nothing.
   */
  private async lockSlot(engine: HomeCurrencyRecordEngine, organizationId: string | null): Promise<boolean> {
    if (!this.slotsServe(engine)) return false;
    let slot = await this.readSlot(engine, organizationId);
    if (slot === null) return false;
    if (slot === undefined) {
      let refused: unknown;
      await runInSavepoint(engine, () => this.insertSlot(engine, organizationId)).catch((error: unknown) => { refused = error; });
      slot = await this.readSlot(engine, organizationId);
      if (slot == null) {
        if (refused !== undefined) throw refused;
        return false;
      }
    }
    await engine.update!(PLATFORM_SETTING_OBJECT, { updated_at: new Date().toISOString() }, { where: { id: slot }, context: SYSTEM_CONTEXT });
    return true;
  }

  /**
   * A row of an object declaring a home amount, or an exchange rate, was
   * stored in a unit and no record is known: write the record in that unit,
   * so both commit or roll back together. The code is the one this unit's
   * read held ({@link holdInUnit}), which its row was converted into. A row
   * that was not converted (an empty amount, a rate) had no such read: the
   * row is locked here, and the code is read under the lock.
   */
  private async recordInUnit(organizationId: string | null): Promise<void> {
    const key = homeCurrencyRecordKey(organizationId);
    const engine = this.engineOf();
    if (!this.opts.write || !engine || this.known.get(key) || !this.unitOpen(engine)) return;
    await this.lockSlot(engine, organizationId);
    if (await this.readRow(engine, organizationId)) return;
    // Read now, under the lock this insert's own read took and still holds: the
    // code its row was converted into. A code kept from an earlier read could
    // predate a lock that a caller's savepoint gave back. For rows of no
    // organization this is the only organization's record, as every conversion reads.
    const code = (await this.host.get('localization', 'currency', organizationId === null ? {} : { tenantId: organizationId })).value;
    if (isUnset(code)) return;
    await runInSavepoint(engine, () => this.host.recordOnce(HOME_CURRENCY_RECORD_NAMESPACE, key, String(code)));
    const drops = this.dropped.get(key) ?? 0;
    engine.runWhenOpenUnitSettles?.((outcome) => {
      if (outcome !== 'committed') return;
      // The unit committed, but a caller's savepoint may have undone this row and
      // its record inside it: remember what the table holds, never what was written.
      // Until that read answers, "none" is not assumed either: the next ask reads the table.
      this.noneUntil.delete(key);
      const read = async () => {
        const row = await this.readRow(engine, organizationId);
        if (row && (this.dropped.get(key) ?? 0) === drops) this.remember(key, row.value);
      };
      const run = () => void read().catch((err: any) => this.opts.logger?.warn(
        `SettingsServicePlugin: could not read the home-currency record of ${whoOf(organizationId).toLowerCase()} after its first use (${err?.message ?? err}); the next read does.`));
      if (typeof engine.runOutsideOpenUnits === 'function') engine.runOutsideOpenUnits(run);
      else run();
    });
  }

  /**
   * Outside a unit: record the code unless one is recorded, in a unit of its
   * own that holds the key's lock row, so a first writer or a save whose unit
   * is open is waited for. Answers what the record holds.
   */
  private async recordUnderSlot(engine: HomeCurrencyRecordEngine, organizationId: string | null, read: () => Promise<string | undefined>): Promise<string | undefined> {
    const key = homeCurrencyRecordKey(organizationId);
    const record = async () => {
      const code = await read();
      return code === undefined ? undefined : String(await this.host.recordOnce(HOME_CURRENCY_RECORD_NAMESPACE, key, code));
    };
    if (!this.slotsServe(engine) || typeof engine.transaction !== 'function' || this.unitOpen(engine)) return record();
    await this.ensureSlot(engine, organizationId);
    return engine.transaction(async () => {
      await this.lockSlot(engine, organizationId);
      return (await this.readRow(engine, organizationId))?.value ?? record();
    });
  }

  /**
   * For a save the lock is about to let through, outside any unit: wait for
   * every unit that holds the key, and answer the record one of them
   * committed. So a save that meets a first writer is refused before any key
   * of its batch is written ({@link holdSave} covers what starts after this).
   */
  async recordedAfterWaiting(organizationId: string | null): Promise<string | undefined> {
    const engine = this.hooked;
    const key = homeCurrencyRecordKey(organizationId);
    if (this.known.get(key) !== undefined) return this.known.get(key);
    if (!engine || !this.slotsServe(engine) || typeof engine.transaction !== 'function' || this.unitOpen(engine)) return undefined;
    await this.ensureSlot(engine, organizationId);
    return engine.transaction(async () => {
      await this.lockSlot(engine, organizationId);
      return (await this.readRow(engine, organizationId))?.value;
    });
  }

  /**
   * A save of `localization.currency` and a first writer exclude each other
   * on the key's row. The save's row is written in a unit (the hook asks for
   * one), and before it this locks the key's row for that unit. A unit that
   * holds the key is waited for: the save is refused with the lock's own
   * refusal once that unit has committed a record, where it would have
   * answered a success for a currency the record then overrules. A first
   * writer that arrives during the save waits for the save, and reads the
   * currency after it ({@link holdInUnit}).
   */
  private async holdSave(engine: HomeCurrencyRecordEngine, context: unknown): Promise<void> {
    const input = isRecord(context) && isRecord(context.input) ? context.input : {};
    const named = { ...(isRecord(input.where) ? input.where : {}), ...(isRecord(input.data) ? input.data : {}) };
    if (named.namespace !== 'localization' || named.key !== 'currency') return;
    if ('scope' in named && named.scope !== 'tenant' && named.scope !== 'global') return;
    const organizationId = isUnset(named.organization_id) ? null : String(named.organization_id);
    const key = homeCurrencyRecordKey(organizationId);
    const locale = this.saveLocales.get(key);
    this.saveLocales.delete(key);
    const refuseUnless = (recorded: string) => {
      // The record's own code saved again changes nothing, as at the lock.
      if (named.value === recorded || named.value === JSON.stringify(recorded)) return;
      throw new SettingsValidationError('localization', [{
        field: 'currency', code: 'invalid_value', message: currencyLockCopy(locale).recorded(recorded), constraint: { lockedBy: 'recorded' },
      }]);
    };
    const known = this.known.get(key);
    if (known !== undefined) return refuseUnless(known);
    if (!this.unitOpen(engine)) return;
    await this.lockSlot(engine, organizationId);
    const recorded = await this.readRow(engine, organizationId);
    if (recorded) refuseUnless(recorded.value);
  }

  /** Bind {@link holdSave} to the two tables a saved currency is a row of, where a unit can cover their writes. */
  private bindSaveHold(engine: HomeCurrencyRecordEngine): void {
    if (typeof engine.registerHook !== 'function' || typeof engine.runWhenOpenUnitSettles !== 'function') return;
    for (const object of SETTINGS_TABLES) {
      if (!engine.registry?.getObject?.(object) || engine.canRequireTransaction?.(object) !== true) continue;
      for (const event of ['beforeInsert', 'beforeUpdate']) {
        engine.registerHook(event, (context) => this.holdSave(engine, context), { object, packageId: HOME_CURRENCY_RECORD_HOOK_PACKAGE, requireTransaction: true });
      }
    }
  }

  /** One key's row; `null` when the table is not there yet (not remembered: it may be created later). */
  private async readRow(engine: HomeCurrencyRecordEngine, organizationId: string | null): Promise<{ id: unknown; value: string } | undefined | null> {
    const rows = await absentReadsAs([PLATFORM_SETTING_OBJECT], null, () => engine.find(PLATFORM_SETTING_OBJECT, {
      where: { namespace: HOME_CURRENCY_RECORD_NAMESPACE, key: homeCurrencyRecordKey(organizationId) },
      fields: ['id', 'value'], limit: 1, context: SYSTEM_CONTEXT,
    }));
    if (rows === null) return null;
    const row = rows[0];
    return isRecord(row) && !isUnset(row.value) ? { id: row.id, value: String(row.value) } : undefined;
  }

  /**
   * `kernel:bootstrapped`: refuse a pin that differs from a record, then, on a
   * boot that writes, bind the hooks and record every used key with nothing
   * recorded.
   */
  async judgeAtBoot(): Promise<void> {
    const engine = this.engineOf();
    if (!engine) return;
    let pin: string | null;
    try {
      const inForce = await absentReadsAs(SETTINGS_TABLES, { value: null } as { value: unknown; source?: string },
        () => this.host.getCascade('localization', 'currency'));
      pin = inForce.source === 'env' && !isUnset(inForce.value) ? String(inForce.value) : null;
    } catch (error) {
      if (isUnregisteredSetting(error)) return;
      throw error;
    }
    const rows = await absentReadsAs([PLATFORM_SETTING_OBJECT], [] as unknown[], () => engine.find(PLATFORM_SETTING_OBJECT, {
      where: { namespace: HOME_CURRENCY_RECORD_NAMESPACE }, fields: ['key', 'value'], context: SYSTEM_CONTEXT,
    }));
    const mismatches: HomeCurrencyMismatch[] = [];
    for (const row of rows) {
      if (!isRecord(row) || typeof row.key !== 'string' || isUnset(row.value)) continue;
      const organizationId = organizationOfKey(row.key);
      if (organizationId === undefined) continue;
      this.remember(row.key, String(row.value));
      if (pin !== null && String(row.value) !== pin) mismatches.push({ organizationId, recorded: String(row.value), inForce: pin });
    }
    if (mismatches.length > 0) throw new HomeCurrencyChangedError(mismatches);
    if (!this.opts.write) return;
    this.bindHooks(engine);
    const recorded: string[] = [];
    for (const organizationId of await this.heldKeys(engine)) {
      if (this.known.get(homeCurrencyRecordKey(organizationId))) continue;
      const code = await this.recordFirstUse(organizationId);
      if (code !== undefined) recorded.push(`${whoOf(organizationId)} (${code})`);
    }
    await this.prepareSlots(engine);
    this.standAside();
    if (recorded.length > 0) {
      this.opts.logger?.info?.(`SettingsServicePlugin: recorded the home currency of ${recorded.slice(0, LISTED).join(', ')}` +
        `${recorded.length > LISTED ? ` and ${recorded.length - LISTED} more` : ''}: in use with nothing recorded.`);
    }
  }

  /** The rows a unit locks, made at boot for the deployment and every organization with nothing recorded. */
  private async prepareSlots(engine: HomeCurrencyRecordEngine): Promise<void> {
    if (!this.slotsServe(engine)) return;
    try {
      const ids: Array<string | null> = [null];
      if (engine.registry?.getObject?.(SystemObjectName.ORGANIZATION)) {
        const rows = await absentReadsAs([SystemObjectName.ORGANIZATION], [] as unknown[], () =>
          engine.find(SystemObjectName.ORGANIZATION, { fields: ['id'], context: SYSTEM_CONTEXT }));
        for (const row of rows) if (isRecord(row) && !isUnset(row.id)) ids.push(String(row.id));
      }
      // One read for every key's lock row, whatever the number of organizations.
      const made = await absentReadsAs([PLATFORM_SETTING_OBJECT], null, () => engine.find(PLATFORM_SETTING_OBJECT, {
        where: { namespace: HOME_CURRENCY_HOLD_NAMESPACE }, fields: ['key'], context: SYSTEM_CONTEXT,
      }));
      if (made === null) return;
      for (const row of made) if (isRecord(row) && typeof row.key === 'string') this.slots.add(row.key);
      for (const id of ids) if (!this.known.has(homeCurrencyRecordKey(id))) await this.ensureSlot(engine, id);
    } catch (err: any) {
      this.opts.logger?.warn(`SettingsServicePlugin: could not prepare the home-currency rows (${err?.message ?? err}); a first writer makes its own.`);
    }
  }

  /** Record the code in force for one key, once; answers the recorded code, `undefined` when none is in force. */
  private recordFirstUse(organizationId: string | null): Promise<string | undefined> {
    const key = homeCurrencyRecordKey(organizationId);
    let running = this.recording.get(key);
    if (!running) {
      running = this.recordOnce(organizationId).finally(() => this.recording.delete(key));
      this.recording.set(key, running);
    }
    return running;
  }

  private async recordOnce(organizationId: string | null): Promise<string | undefined> {
    const existing = await this.recorded(organizationId);
    if (existing !== undefined) return existing;
    // Nothing is recorded for this key, so `get` answers its cascade, or, for
    // rows of no organization, the only organization's record they convert into.
    const inForce = await this.host.get('localization', 'currency', organizationId === null ? {} : { tenantId: organizationId });
    if (isUnset(inForce.value)) return undefined;
    const engine = this.engineOf();
    const drops = this.dropped.get(homeCurrencyRecordKey(organizationId)) ?? 0;
    // Read again once the key is held: a save whose unit was open has committed by then.
    const read = async () => {
      const now = await this.host.get('localization', 'currency', organizationId === null ? {} : { tenantId: organizationId });
      return isUnset(now.value) ? undefined : String(now.value);
    };
    const stored = engine
      ? await this.recordUnderSlot(engine, organizationId, read)
      : String(await this.host.recordOnce(HOME_CURRENCY_RECORD_NAMESPACE, homeCurrencyRecordKey(organizationId), String(inForce.value)));
    if (stored === undefined) return undefined;
    if ((this.dropped.get(homeCurrencyRecordKey(organizationId)) ?? 0) === drops) this.remember(homeCurrencyRecordKey(organizationId), stored);
    return stored;
  }

  /** Drop one key's record: the change that ends its use was made. */
  async lift(organizationId: string | null, why: string): Promise<void> {
    const engine = this.engineOf();
    if (!engine || typeof engine.delete !== 'function') return;
    const row = await this.readRow(engine, organizationId);
    this.forget(homeCurrencyRecordKey(organizationId));
    if (!row) return;
    await engine.delete(PLATFORM_SETTING_OBJECT, { where: { id: row.id }, context: SYSTEM_CONTEXT });
    this.opts.logger?.info?.(`SettingsServicePlugin: dropped the home-currency record (${row.value}) of ` +
      `${whoOf(organizationId).toLowerCase()}: ${why}; its next use records the currency in force then.`);
  }

  /**
   * The end of an uninstall (the protocol's uninstall cleanup, which every
   * uninstall door runs after the package's tables are dropped or kept and
   * its objects withdrawn): drop each record nothing uses any more, judged
   * as the rate lift judges it, once the objects declaring a home amount
   * that the uninstall withdrew hold no row. A withdrawn table that still
   * holds rows (an uninstall that kept its data) keeps every record, and
   * stays remembered, so a later uninstall judges it again. An uninstall
   * that withdrew no such object lifts nothing. Answers how many records
   * were dropped; a boot that does not write (no hooks bound) drops none.
   */
  async afterUninstall(packageId: string): Promise<number> {
    const engine = this.hooked;
    if (!engine) return 0;
    const withdrawn = [...this.declaringTables].filter(([name]) => !engine.registry?.getObject?.(name));
    if (withdrawn.length === 0) return 0;
    const kept: string[] = [];
    for (const [name, datasource] of withdrawn) {
      if (await this.holdsRows(engine, name, datasource)) kept.push(name);
      else this.declaringTables.delete(name);
    }
    if (kept.length > 0) {
      this.opts.logger?.info?.(`SettingsServicePlugin: kept the home-currency records after package ${packageId} was ` +
        `uninstalled: the table${kept.length === 1 ? '' : 's'} of ${kept.slice(0, LISTED).join(', ')} still ` +
        `${kept.length === 1 ? 'holds' : 'hold'} rows whose amounts were converted into the recorded currency.`);
      return 0;
    }
    const rows = await absentReadsAs([PLATFORM_SETTING_OBJECT], [] as unknown[], () => engine.find(PLATFORM_SETTING_OBJECT, {
      where: { namespace: HOME_CURRENCY_RECORD_NAMESPACE }, fields: ['key', 'value'], context: SYSTEM_CONTEXT,
    }));
    let dropped = 0;
    for (const row of rows) {
      if (!isRecord(row) || typeof row.key !== 'string' || isUnset(row.value)) continue;
      const organizationId = organizationOfKey(row.key);
      if (organizationId === undefined || (await this.isKeyUsed(engine, organizationId))) continue;
      await this.lift(organizationId, `package ${packageId} was uninstalled and no stored amount uses the currency any more`);
      dropped += 1;
    }
    return dropped;
  }

  /** Remember an object declaring a home amount, with the datasource it is bound to now. */
  private rememberDeclaring(engine: HomeCurrencyRecordEngine, name: string): void {
    if (!this.declaringTables.has(name)) this.declaringTables.set(name, engine.resolveEffectiveDatasource?.(name));
  }

  /**
   * Does the table of a withdrawn object still hold rows? Read through the
   * driver it was bound to; a dropped table holds none. No driver to read it
   * with answers yes: the record is kept where the data cannot be judged.
   */
  private async holdsRows(engine: HomeCurrencyRecordEngine, name: string, datasource: string | undefined): Promise<boolean> {
    const driver = (datasource !== undefined ? engine.getDriverByName?.(datasource) : undefined) ?? engine.getDriverForObject?.(name);
    if (!driver || typeof driver.count !== 'function') return true;
    return (await absentReadsAs([name], 0, () => driver.count(name, { object: name }))) > 0;
  }

  /**
   * The keys that hold data in the currency now, `null` for the rows of no
   * organization: an exchange rate, or a row of an object declaring a home
   * amount, live or in the recycle bin (`readCurrencyHold` in
   * `localization-currency-lock.ts` judges one organization the same way). A
   * declaration with no row holds nothing. One `limit 1` read for each table
   * first, and one for each organization with nothing recorded only where that
   * found a row. A table that cannot be read holds no key here and is reported:
   * the save stays refused while it cannot be read.
   */
  private async heldKeys(engine: HomeCurrencyRecordEngine): Promise<Array<string | null>> {
    const held = new Set<string | null>();
    const organizations = Boolean(engine.registry?.getObject?.(SystemObjectName.ORGANIZATION));
    if (engine.registry?.getObject?.(EXCHANGE_RATE_OBJECT) && typeof engine.aggregate === 'function') {
      const groups = await absentReadsAs([EXCHANGE_RATE_OBJECT], [] as unknown[], () => engine.aggregate!(EXCHANGE_RATE_OBJECT, {
        groupBy: ['organization_id'], aggregations: [{ function: 'count', alias: 'rates' }], context: SYSTEM_CONTEXT,
      }));
      for (const g of groups) if (isRecord(g)) held.add(!organizations || isUnset(g.organization_id) ? null : String(g.organization_id));
    }
    const declaring = this.declaring(engine);
    if (declaring.length === 0) return [...held];
    const names = declaring.map((schema) => String(schema.name));
    const sources: Array<{ table: string; where: Record<string, unknown>; scoped: boolean }> = declaring.map((schema) =>
      ({ table: String(schema.name), where: {}, scoped: organizations && isRecord(schema.fields) && 'organization_id' in schema.fields }));
    if (engine.registry?.getObject?.(RECYCLE_BIN_OBJECT)) {
      sources.push({ table: RECYCLE_BIN_OBJECT, where: { object_name: { $in: names } }, scoped: organizations });
      const ancestors = binAncestorsOf((name) => engine.registry?.getObject?.(name), names);
      if (ancestors.length > 0) {
        sources.push({ table: RECYCLE_BIN_OBJECT, where: { object_name: { $in: ancestors }, record_count: { $gt: 1 } }, scoped: organizations });
      }
    }
    let unrecorded: string[] | undefined;
    const unread = new Set<string>();
    for (const { table, where, scoped } of sources) {
      const has = (scope: Record<string, unknown>) => absentReadsAs([table], false, async () =>
        (await engine.find(table, { where: { ...where, ...scope }, fields: ['id'], limit: 1, context: SYSTEM_CONTEXT })).length > 0);
      try {
        if (!(await has({}))) continue;
        if (!scoped) {
          held.add(null);
          continue;
        }
        if (!held.has(null) && (await has({ organization_id: null }))) held.add(null);
        unrecorded ??= (await absentReadsAs([SystemObjectName.ORGANIZATION], [] as unknown[], () =>
          engine.find(SystemObjectName.ORGANIZATION, { fields: ['id'], context: SYSTEM_CONTEXT })))
          .flatMap((row) => (isRecord(row) && !isUnset(row.id) ? [String(row.id)] : []))
          .filter((id) => !this.known.get(homeCurrencyRecordKey(id)));
        for (const id of unrecorded) if (!held.has(id) && (await has({ organization_id: id }))) held.add(id);
      } catch {
        unread.add(table);
      }
    }
    if (unread.size > 0) {
      this.opts.logger?.warn(`SettingsServicePlugin: could not read ${[...unread].slice(0, LISTED).join(', ')} to tell whether ` +
        'amounts are stored in the home currency, so no home currency was recorded for it at this boot. A change of the ' +
        'default currency stays refused while it cannot be read.');
    }
    return [...held];
  }

  /** Does any row of an object declaring a home amount belong to no organization? */
  private async organizationlessRows(engine: HomeCurrencyRecordEngine): Promise<boolean> {
    for (const schema of this.declaring(engine)) {
      const name = String(schema.name);
      const where = isRecord(schema.fields) && 'organization_id' in schema.fields ? { where: { organization_id: null } } : {};
      if ((await absentReadsAs([name], 0, () => engine.count(name, { ...where, context: SYSTEM_CONTEXT }))) > 0) return true;
    }
    return false;
  }

  /** Is one key's currency still used? */
  private async isKeyUsed(engine: HomeCurrencyRecordEngine, organizationId: string | null): Promise<boolean> {
    if (organizationId === null && engine.registry?.getObject?.(SystemObjectName.ORGANIZATION)) {
      return (await engine.count(EXCHANGE_RATE_OBJECT, { where: { organization_id: null }, context: SYSTEM_CONTEXT })) > 0
        || this.organizationlessRows(engine);
    }
    return isCurrencyUsed(await readCurrencyUsage(this.rateSafe(engine), organizationId));
  }

  private declaring(engine: CurrencyUsageEngine): AnyRecord[] {
    return (engine.registry?.getAllObjects?.() ?? []).filter((s): s is AnyRecord => isRecord(s) && typeof s.name === 'string' && declaresHomeAmount(s));
  }

  /** The usage reader over an engine whose rate table may not exist yet. */
  private rateSafe(engine: HomeCurrencyRecordEngine, rows = false): CurrencyUsageEngine {
    return {
      registry: engine.registry,
      count: (o, q) => absentReadsAs([EXCHANGE_RATE_OBJECT], 0, () => engine.count(o, q)),
      ...(rows ? { find: (o: string, q?: Record<string, unknown>) => engine.find(o, q) } : {}),
    };
  }

  /**
   * After a row of a rate or of an object declaring a home amount is inserted,
   * record its organization's currency (a key already recorded costs no read);
   * after a rate row is deleted, drop the record when nothing uses it any more.
   * The work runs once the writer's unit commits, so it never fails the
   * business write; a failure is reported at `error`, the record left to the
   * next boot.
   */
  private bindHooks(engine: HomeCurrencyRecordEngine): void {
    if (typeof engine.registerHook !== 'function') return;
    engine.unregisterHooksByPackage?.(HOME_CURRENCY_RECORD_HOOK_PACKAGE);
    engine.unregisterHooksByPackage?.(HOME_CURRENCY_FIRST_USE_HOOK_PACKAGE);
    this.hooked = engine;
    this.inUnit.clear();
    this.aside = false;
    // An app that arrives after this boot: its objects are bound when its
    // registration ends, before a row of theirs can be written.
    this.unsubscribeInstalled?.();
    this.unsubscribeInstalled = engine.registry?.onPackageInstalled?.(() => {
      if (this.hooked !== engine || this.aside) return;
      for (const schema of this.declaring(engine)) {
        this.rememberDeclaring(engine, String(schema.name));
        this.bindFirstUse(engine, String(schema.name));
      }
    });
    this.bindSaveHold(engine);
    this.bindFirstUse(engine, EXCHANGE_RATE_OBJECT);
    for (const schema of this.declaring(engine)) {
      this.rememberDeclaring(engine, String(schema.name));
      this.bindFirstUse(engine, String(schema.name));
    }
    const later = (work: () => Promise<void>, failed: string) => {
      const run = () => work().catch((err: any) => (this.opts.logger?.error ?? this.opts.logger?.warn)?.call(this.opts.logger,
        `SettingsServicePlugin: ${failed} (${err?.message ?? err}); the next boot records or drops it.`));
      if (typeof engine.runAfterOpenUnitsCommit !== 'function') return run();
      engine.runAfterOpenUnitsCommit(() => void run());
      return Promise.resolve();
    };
    const organizationOf = (row: unknown): string | null | undefined =>
      !isRecord(row) || !('organization_id' in row) ? undefined : isUnset(row.organization_id) ? null : String(row.organization_id);
    // The stored row decides, whatever an app's hook answers. The next source is
    // asked only where the one before has no such key: a row of no organization
    // is an answer.
    const firstOrganizationOf = (...rows: unknown[]): string | null => {
      for (const row of rows) {
        const organizationId = organizationOf(row);
        if (organizationId !== undefined) return organizationId;
      }
      return null;
    };
    if (engine.registry?.getObject?.(SystemObjectName.ORGANIZATION)) {
      // A new organization has no record: its first row is a first use again.
      engine.registerHook('afterInsert', (context) => {
        this.standBack();
        const row = storedHookRow(context as HookContext).result;
        if (isRecord(row) && !isUnset(row.id)) {
          const id = String(row.id);
          const make = () => this.ensureSlotLater(engine, id);
          if (typeof engine.runAfterOpenUnitsCommit === 'function') engine.runAfterOpenUnitsCommit(make);
          else make();
        }
      }, { object: SystemObjectName.ORGANIZATION, packageId: HOME_CURRENCY_RECORD_HOOK_PACKAGE });
    }
    engine.registerHook('afterInsert', async (context) => {
      const ctx = isRecord(context) ? context : {};
      const object = ctx.object;
      const schema = typeof object === 'string' ? engine.registry?.getObject?.(object) : undefined;
      if (object !== EXCHANGE_RATE_OBJECT && !(isRecord(schema) && declaresHomeAmount(schema))) return;
      if (object !== EXCHANGE_RATE_OBJECT) this.rememberDeclaring(engine, object as string);
      // An object that came to declare a home amount after this boot bound its hooks.
      this.bindFirstUse(engine, object as string);
      const organizationId = firstOrganizationOf(storedHookRow(context as HookContext).result, isRecord(ctx.input) ? ctx.input.data : undefined);
      if (this.known.get(homeCurrencyRecordKey(organizationId))) return;
      // A key with no record after the hooks stood aside (an organization another process added).
      this.standBack();
      // Written with the row, in its unit ({@link recordInUnit}).
      if (this.inUnit.has(object as string) && this.slotsServe(engine) && this.unitOpen(engine)) return;
      await later(async () => void (await this.recordFirstUse(organizationId)), `the home currency of ${whoOf(organizationId).toLowerCase()} was not recorded at its first use`);
    }, { packageId: HOME_CURRENCY_RECORD_HOOK_PACKAGE });
    engine.registerHook('afterDelete', async (context) => {
      const stored = storedHookRow(context as HookContext);
      // A deleted row that names no organization belongs to none.
      const organizationId = firstOrganizationOf(stored.previous, stored.result);
      await later(async () => {
        if (!(await this.isKeyUsed(engine, organizationId))) await this.lift(organizationId, 'its last exchange rate was deleted');
      }, `the home-currency record of ${whoOf(organizationId).toLowerCase()} was not dropped after its last exchange rate was deleted`);
    }, { object: EXCHANGE_RATE_OBJECT, packageId: HOME_CURRENCY_RECORD_HOOK_PACKAGE });
  }

  /**
   * Bind the first-use hook of one object, once, where a unit of work can
   * cover its inserts (see the header): every insert of the object then runs
   * in a unit, and names the key its row may be the first use of while that
   * unit is open, so the first read of the currency inside it records. The
   * row's organization is the row's own, else the writer's; where neither is
   * known before the write, any key may be its. A rate is not converted, so
   * nothing reads the currency for it: its record is written here.
   */
  private bindFirstUse(engine: HomeCurrencyRecordEngine, object: string): void {
    if (this.aside || this.inUnit.has(object) || typeof engine.registerHook !== 'function') return;
    if (typeof engine.runWhenOpenUnitSettles !== 'function' || engine.canRequireTransaction?.(object) !== true) return;
    this.inUnit.add(object);
    engine.registerHook('beforeInsert', async (context) => {
      const ctx = isRecord(context) ? context : {};
      const data = isRecord(ctx.input) ? ctx.input.data : undefined;
      const session = isRecord(ctx.session) ? ctx.session : {};
      const own = isRecord(data) && !isUnset(data.organization_id) ? String(data.organization_id)
        : !isUnset(session.organizationId) ? String(session.organizationId) : undefined;
      const organizations = Boolean(engine.registry?.getObject?.(SystemObjectName.ORGANIZATION));
      const key = own !== undefined ? homeCurrencyRecordKey(own) : organizations && object !== EXCHANGE_RATE_OBJECT ? ANY_KEY : homeCurrencyRecordKey(null);
      if (this.known.get(key)) return;
      this.firstUses.set(key, (this.firstUses.get(key) ?? 0) + 1);
      engine.runWhenOpenUnitSettles!(() => {
        const left = (this.firstUses.get(key) ?? 1) - 1;
        if (left > 0) this.firstUses.set(key, left);
        else this.firstUses.delete(key);
      });
    }, { object, packageId: HOME_CURRENCY_FIRST_USE_HOOK_PACKAGE, requireTransaction: true });
    // The row is stored: its record is written in the same unit.
    engine.registerHook('afterInsert', async (context) => {
      const row = storedHookRow(context as HookContext).result;
      const data = isRecord(context) && isRecord(context.input) ? context.input.data : undefined;
      const of = (source: unknown): string | null | undefined =>
        !isRecord(source) || !('organization_id' in source) ? undefined : isUnset(source.organization_id) ? null : String(source.organization_id);
      const stored = of(row);
      await this.recordInUnit(stored !== undefined ? stored : of(data) ?? null);
    }, { object, packageId: HOME_CURRENCY_FIRST_USE_HOOK_PACKAGE });
  }

  /** Teardown: take the hooks this boot bound; an uninstall after it lifts nothing. */
  dispose(): void {
    this.hooked?.unregisterHooksByPackage?.(HOME_CURRENCY_RECORD_HOOK_PACKAGE);
    this.hooked?.unregisterHooksByPackage?.(HOME_CURRENCY_FIRST_USE_HOOK_PACKAGE);
    this.unsubscribeInstalled?.();
    this.unsubscribeInstalled = undefined;
    this.hooked = undefined;
  }
}

/**
 * Register the record's lift on the protocol's uninstall-cleanup registry: the
 * step every uninstall door (`deletePackage`, install-local's `DELETE`) runs
 * last, after the package's tables are dropped or kept and its objects
 * withdrawn, so the record is judged on the data the uninstall left. Not the
 * general `metadata:reloaded` signal: a reload says nothing about the rows.
 * A kernel with no protocol, or one without the registry, registers nothing.
 */
export function offerHomeCurrencyUninstallCleanup(protocol: HomeCurrencyUninstallRegistry | undefined, record: () => HomeCurrencyRecord | null): void {
  if (typeof protocol?.registerUninstallCleanup !== 'function') return;
  protocol.registerUninstallCleanup(HOME_CURRENCY_UNINSTALL_CLEANUP, async ({ packageId }) =>
    ({ success: true, removed: (await record()?.afterUninstall(packageId)) ?? 0 }));
}
