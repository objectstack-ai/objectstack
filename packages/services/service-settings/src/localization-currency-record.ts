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
 *    (`requireTransaction`), and the first read of the currency inside it
 *    writes the record in that unit, then answers the record: the row is
 *    converted into the code that was recorded, and both commit or roll back
 *    together. Once that unit commits, the record decides over a change that
 *    was saved meanwhile. Another first writer of the same organization waits
 *    on the record's unique key until that unit ends, and then reads the record
 *    that won; the insert runs in a savepoint, so a lost key costs the writer
 *    nothing. This holds for the first row only: with a record known, the hook
 *    and the read cost no statement and wait for nobody. Where no unit can
 *    cover the write (a driver without transactions, an object on another
 *    datasource), the record is written after the row as before, with the code
 *    in force then, and a change that races that one write is not held apart.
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
 * only, so a record another process wrote is read here that soon. A record
 * another process dropped is seen at this one's next boot (a known limit).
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
  isCurrencyUsed,
  isUnset,
  readCurrencyUsage,
  type CurrencyUsageEngine,
} from './localization-currency-lock.js';
import { envKeyOf, type SettingsContext } from './settings-service.types.js';

/** The `internal:` namespace the record lives under (`SettingsService.recordOnce`). */
export const HOME_CURRENCY_RECORD_NAMESPACE = 'internal:home-currency';
/** The variable that pins the home currency for every organization. */
export const HOME_CURRENCY_ENV = envKeyOf('localization', 'currency');
/** The hook registry's package id for the first-use and lift hooks. */
export const HOME_CURRENCY_RECORD_HOOK_PACKAGE = 'service-settings:home-currency-record';
/** The name of the uninstall cleanup that lifts a record whose use the uninstall ended. */
export const HOME_CURRENCY_UNINSTALL_CLEANUP = 'settings.home-currency-record';

const PLATFORM_SETTING_OBJECT = 'sys_platform_setting';
const SETTINGS_TABLES = [PLATFORM_SETTING_OBJECT, 'sys_setting'];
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
  registerRecordedValue(namespace: string, key: string, provider: (ctx: SettingsContext, organization: () => Promise<string | null | undefined>) => Promise<ResolvedSettingValue | undefined>): void;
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

  constructor(
    private readonly host: HomeCurrencyRecordHost,
    private readonly engineOf: () => HomeCurrencyRecordEngine | undefined,
    private readonly opts: { write: boolean; logger?: HomeCurrencyRecordLogger },
  ) {
    host.registerRecordedValue('localization', 'currency', (ctx, organization) => this.answer(ctx, organization));
  }

  /**
   * The settings read's answer where a record exists: the recorded code,
   * locked, saying why. A caller that names no organization is answered the
   * deployment's own record first (rows of no organization were converted into
   * it), else the record of the organization the cascade names for it.
   */
  private async answer(ctx: SettingsContext, organization: () => Promise<string | null | undefined>): Promise<ResolvedSettingValue | undefined> {
    let organizationId = ctx.tenantId || null;
    let code = await this.recorded(organizationId);
    if (code === undefined && organizationId === null) {
      organizationId = (await organization()) ?? null;
      if (organizationId !== null) code = await this.recorded(organizationId);
    }
    if (code === undefined) {
      // Nothing is recorded. Inside the unit of a first row, record now and
      // answer the record, so the row is converted into what was recorded.
      organizationId = ctx.tenantId || null;
      code = await this.firstUseInUnit(organizationId);
    }
    if (code === undefined) return undefined;
    const scope = organizationId === null ? 'global' : 'tenant';
    const lockedReason = `Recorded in this database: its home-currency amounts were converted into ${code}, so ` +
      `${HOME_CURRENCY_ENV} and the saved setting no longer change it. To run in another home currency, start on a ` +
      'fresh database.';
    return { value: code, source: scope, locked: true, lockedReason, cascadeChain: [{ scope, value: code, locked: true, lockedReason, effective: true }] };
  }

  /** The code recorded for one key, `undefined` for none (or no engine to read it with). */
  async recorded(organizationId: string | null): Promise<string | undefined> {
    const key = homeCurrencyRecordKey(organizationId);
    const known = this.known.get(key);
    if (known !== undefined) return known;
    if ((this.noneUntil.get(key) ?? 0) > Date.now() && !this.firstUseOpen(key)) return undefined;
    const engine = this.engineOf();
    if (!engine) return undefined;
    const row = await this.readRow(engine, organizationId);
    if (row === null) return undefined;
    // A row read inside an open unit may be that unit's own and roll back with
    // it: it is remembered at the commit (`firstUseInUnit`), never here.
    if (row !== undefined && !this.unitOpen(engine)) this.remember(key, row.value);
    else if (row === undefined) this.noneUntil.set(key, Date.now() + NONE_REMEMBERED_MS);
    return row?.value;
  }

  private remember(key: string, code: string): void {
    this.known.set(key, code);
    this.noneUntil.delete(key);
  }

  private forget(key: string): void {
    this.known.delete(key);
    this.noneUntil.delete(key);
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
   * Inside the unit of an insert that may be a first use of this key: write
   * the record in that unit and answer it (see the header). `undefined` where
   * this is no such unit, or no currency is in force to record.
   */
  private async firstUseInUnit(organizationId: string | null): Promise<string | undefined> {
    const key = homeCurrencyRecordKey(organizationId);
    const engine = this.engineOf();
    if (!this.opts.write || !engine || !this.firstUseOpen(key) || !this.unitOpen(engine)) return undefined;
    // Read in the unit: its own record, or one committed since the last ask.
    const own = await this.readRow(engine, organizationId);
    if (own) return own.value;
    const inForce = await this.host.getCascade('localization', 'currency', organizationId === null ? {} : { tenantId: organizationId });
    if (isUnset(inForce.value)) return undefined;
    let stored: string;
    try {
      // In a savepoint: a key another first writer took is a refused statement,
      // which must not cost this writer its unit (PostgreSQL).
      stored = String(await runInSavepoint(engine, () => this.host.recordOnce(HOME_CURRENCY_RECORD_NAMESPACE, key, String(inForce.value))));
    } catch (error) {
      // The insert waited for another first writer's unit and lost the key to
      // it: that record is committed. Read here, else outside the unit, where
      // a snapshot taken before that commit cannot hide it.
      const winner = (await this.readRow(engine, organizationId))
        ?? (await engine.runOutsideOpenUnits?.(() => this.readRow(engine, organizationId)));
      if (!winner) throw error;
      return winner.value;
    }
    engine.runWhenOpenUnitSettles?.((outcome) => {
      if (outcome === 'committed') this.remember(key, stored);
    });
    return stored;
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
    if (recorded.length > 0) {
      this.opts.logger?.info?.(`SettingsServicePlugin: recorded the home currency of ${recorded.slice(0, LISTED).join(', ')}` +
        `${recorded.length > LISTED ? ` and ${recorded.length - LISTED} more` : ''}: in use with nothing recorded.`);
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
    const stored = String(await this.host.recordOnce(HOME_CURRENCY_RECORD_NAMESPACE, homeCurrencyRecordKey(organizationId), String(inForce.value)));
    this.remember(homeCurrencyRecordKey(organizationId), stored);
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
  private rateSafe(engine: HomeCurrencyRecordEngine): CurrencyUsageEngine {
    return { registry: engine.registry, count: (o, q) => absentReadsAs([EXCHANGE_RATE_OBJECT], 0, () => engine.count(o, q)) };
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
    this.hooked = engine;
    this.inUnit.clear();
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
    if (this.inUnit.has(object) || typeof engine.registerHook !== 'function') return;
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
      let over = false;
      engine.runWhenOpenUnitSettles!(() => {
        over = true;
        const left = (this.firstUses.get(key) ?? 1) - 1;
        if (left > 0) this.firstUses.set(key, left);
        else this.firstUses.delete(key);
      });
      if (!over && object === EXCHANGE_RATE_OBJECT) await this.firstUseInUnit(own ?? null);
    }, { object, packageId: HOME_CURRENCY_RECORD_HOOK_PACKAGE, requireTransaction: true });
  }

  /** Teardown: take the hooks this boot bound; an uninstall after it lifts nothing. */
  dispose(): void {
    this.hooked?.unregisterHooksByPackage?.(HOME_CURRENCY_RECORD_HOOK_PACKAGE);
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
