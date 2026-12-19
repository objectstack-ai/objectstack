// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The home currency a database's amounts were converted into, recorded at
 * first use and held against the value in force at every boot (ADR-0144 D4,
 * at the environment layer: ruling record 7838036799 on objectstack#41036,
 * 「不一致就拒绝启动」).
 *
 * D4 locks `localization.currency` once it is used, and the lock in
 * `localization-currency-lock.ts` judges SETTINGS WRITES. The value in force
 * can also change without a write: `OS_LOCALIZATION_CURRENCY` is read before
 * any stored value (ADR-0007 D6, "env wins"), so a changed pin, a removed pin
 * or a pin added over a different stored value relabels every stored home
 * amount and total under the new code, unconverted, and converts new amounts
 * with rate rows stated against the old one. Nothing stored says which code
 * the amounts are in, so after the fact nobody can tell. So:
 *
 *  - **The record.** The first time an organization's home currency is used
 *    (an exchange rate row, or a row of an object declaring
 *    `currencyConfig.homeAmount`, is written), the code in force is recorded
 *    once ({@link SettingsService.recordOnce}: an `internal:` row of
 *    `sys_platform_setting`, which no manifest, the settings door, Setup nor
 *    the data API can write). Rows that belong to no organization are recorded
 *    under the deployment's own key, in every composition. A boot that finds
 *    the currency used and nothing recorded records the code in force then:
 *    for a database already in use when this arrives, the first boot records
 *    what is in force at that boot, and a relabel that happened before it
 *    cannot be detected. It says so in the boot log.
 *  - **The refusal.** A record whose code differs from the code in force stops
 *    the boot with {@link HomeCurrencyChangedError}, naming the recorded code
 *    and the way back. The record decides, not this boot's reading of usage: a
 *    boot that composes fewer packages sees fewer objects declaring a home
 *    amount, while their tables still hold the converted amounts.
 *  - **The lift.** D4's lock lifts by itself once nothing uses the currency.
 *    The record follows it only at an act that makes the change: the last
 *    exchange rate row of an organization deleted, or the settings door
 *    admitting a new `localization.currency`, with nothing using the currency
 *    then. The lock's predicate names the organization it admitted, and only
 *    that record (with the deployment's) is read again when the change lands
 *    ({@link liftChangedHomeCurrency}); a change with no organization to name
 *    reads every record. A boot never drops a record (see the refusal).
 *  - **The rows of no organization.** Their value in force is the one a
 *    reader that names no organization gets, the way the write-time
 *    projection reads it: the only organization's while the deployment has
 *    exactly one, the deployment-wide value once it has several (ADR-0131
 *    D9). So adding a second organization can change it with no change of
 *    configuration, and the refusal says so; a pin holds it fixed.
 *
 *  - **A boot that repairs nothing.** The CLI's one-shot boot that starts
 *    the settings service declares `runPlatformMigrations: false`: it writes
 *    only the change its operator confirmed. There the check still judges,
 *    and still refuses a mismatch against a record that exists, but it
 *    records nothing ({@link HomeCurrencyJudgeOptions.write}), and the
 *    first-use hooks are not bound: the next serving boot records. The
 *    schema commands (`os migrate plan`, `apply` and their siblings) compose
 *    the service without starting it: there only a pin converts, and a write
 *    of a rate or a home amount is refused under one that differs from a
 *    record (`localization-currency-boot.ts`).
 *
 *  - **A table not there yet.** A boot that defers its DDL (the CLI's
 *    read-only commands) meets a database whose `sys_platform_setting`,
 *    `sys_setting`, `sys_organization` or `sys_exchange_rate` table does not
 *    exist. Such a
 *    database holds no record and no rate, so nothing in it can disagree with
 *    the value in force: that table's own missing-table refusal
 *    (`isMissingTableError`, naming the table read) reads as empty, the way
 *    `MigrationRecoveryPlugin` reads an absent journal. Any other refusal
 *    still propagates and stops the boot.
 *
 * The number of reads a pinned boot makes does not grow with the number of
 * organizations: one read of the records, one of the organization ids, and
 * one count per object declaring a home amount; only an organization used and
 * not yet recorded costs a write. The rows those reads return do grow with
 * it (every record, and every organization id where an object declares a
 * home amount), and the records are compared with the value in force here,
 * not in the query: the value in force is the settings cascade's answer,
 * which no query over the record table can state. With no pin, each recorded
 * organization's value in force is one settings read.
 *
 * When the boot judges is `localization-currency-boot.ts`.
 *
 * Not here, by the same ruling: no override lets a mismatched boot proceed,
 * and the recorded code never wins over the value in force. Changing the home
 * currency of a database in use is a conversion of every stored amount, which
 * no configuration change performs.
 */

import { SystemObjectName } from '@objectstack/spec/system';
import { isMissingTableError } from '@objectstack/types';
import {
  EXCHANGE_RATE_OBJECT,
  declaresHomeAmount,
  isCurrencyUsed,
  isUnset,
  readCurrencyUsage,
  type CurrencyUsageEngine,
} from './localization-currency-lock.js';
import { envKeyOf } from './settings-service.types.js';

/** The `internal:` namespace the record lives under (`SettingsService.recordOnce`). */
export const HOME_CURRENCY_RECORD_NAMESPACE = 'internal:home-currency';

/** The table `recordOnce` keeps its rows in. */
const PLATFORM_SETTING_OBJECT = 'sys_platform_setting';

/** The variable that pins the home currency for every organization. */
export const HOME_CURRENCY_ENV = envKeyOf('localization', 'currency');

/** The hook registry's package id for the first-use hooks. */
export const HOME_CURRENCY_RECORD_HOOK_PACKAGE = 'service-settings:home-currency-record';

/** How many organizations a refusal or a boot line lists before it elides the rest. */
const LISTED = 5;

const DEPLOYMENT_KEY = 'deployment';
const ORGANIZATION_KEY_PREFIX = 'organization:';

const SYSTEM_CONTEXT = Object.freeze({ isSystem: true as const });

type AnyRecord = Record<string, unknown>;
const isRecord = (v: unknown): v is AnyRecord => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The record's key for one organization: its id, or the deployment itself for
 * rows that belong to no organization.
 */
export function homeCurrencyRecordKey(organizationId: string | null): string {
  return organizationId === null ? DEPLOYMENT_KEY : `${ORGANIZATION_KEY_PREFIX}${organizationId}`;
}

/** The organization a record key names, `null` for the deployment, `undefined` for no key of ours. */
function organizationOfKey(key: unknown): string | null | undefined {
  if (key === DEPLOYMENT_KEY) return null;
  if (typeof key === 'string' && key.startsWith(ORGANIZATION_KEY_PREFIX) && key.length > ORGANIZATION_KEY_PREFIX.length) {
    return key.slice(ORGANIZATION_KEY_PREFIX.length);
  }
  return undefined;
}

/** The engine surface the record reads and writes, beside the lock's own. */
export interface HomeCurrencyRecordEngine extends CurrencyUsageEngine {
  find(
    objectName: string,
    query?: { where?: Record<string, unknown>; fields?: string[]; limit?: number; context?: Record<string, unknown> },
  ): Promise<unknown[]>;
  /** Grouped counts (`IDataEngine.aggregate`): which organizations hold a rate row, in one read. */
  aggregate(
    objectName: string,
    query: { where?: Record<string, unknown>; groupBy?: string[]; aggregations?: Array<Record<string, unknown>>; context?: Record<string, unknown> },
  ): Promise<unknown[]>;
  /** Absent: a record is never dropped, so a lift is refused at the next change of the currency. */
  delete?(objectName: string, options?: { where?: Record<string, unknown>; context?: Record<string, unknown> }): Promise<unknown>;
  registerHook?(
    event: string,
    handler: (context: unknown) => Promise<void> | void,
    options?: { object?: string; packageId?: string },
  ): void;
  unregisterHooksByPackage?(packageId: string): number;
  runAfterOpenUnitsCommit?(body: () => void): void;
  /** Start work the caller does not await outside every open unit (`ObjectQL.runOutsideOpenUnits`). */
  runOutsideOpenUnits?<T>(body: () => T): T;
}

/** The settings service surface the record uses. */
export interface HomeCurrencyRecordHost {
  get(namespace: string, key: string, ctx?: { tenantId?: string }): Promise<{ value: unknown; source?: string }>;
  recordOnce(namespace: string, key: string, value: unknown): Promise<unknown>;
}

/** Where the boot check and the hooks report. */
export interface HomeCurrencyRecordLogger {
  error?(message: string): void;
  /** Guaranteed: what an `error` report falls back to on a sink without one. */
  warn(message: string): void;
  info?(message: string): void;
}

/** Report at `error`, or at `warn` on a sink that has no `error`. */
function reportError(logger: HomeCurrencyRecordLogger | undefined, message: string): void {
  if (!logger) return;
  if (typeof logger.error === 'function') logger.error(message);
  else logger.warn(message);
}

/** Report at `info`, where the sink has one. */
function reportInfo(logger: HomeCurrencyRecordLogger | undefined, message: string): void {
  logger?.info?.(message);
}

/** One organization whose home currency in force is not the one its amounts were converted into. */
export interface HomeCurrencyMismatch {
  /** The organization, or `null` for the rows that belong to none. */
  organizationId: string | null;
  /** The code the stored amounts were converted into. */
  recorded: string;
  /** The code in force now, or `null` when none is. */
  inForce: string | null;
  /** Where the value in force comes from (`env` when `OS_LOCALIZATION_CURRENCY` pins it). */
  source?: string;
}

/**
 * Run one read of `object`; when the table itself does not exist yet (a boot
 * that deferred its DDL), answer `empty`. Only that table's own missing-table
 * refusal is read so; every other failure propagates.
 */
async function absentReadsAs<T>(object: string | readonly string[], empty: T, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    for (const table of typeof object === 'string' ? [object] : object) {
      if (isMissingTableError(error, table)) return empty;
    }
    throw error;
  }
}

/** The tables the settings cascade reads: the global rung, and the organization and user rungs. */
const SETTINGS_TABLES = [PLATFORM_SETTING_OBJECT, 'sys_setting'] as const;

/** A host whose settings carry no `localization.currency` (a host that replaced the built-in manifests). */
export function isUnregisteredSetting(error: unknown): boolean {
  const code = isRecord(error) ? error.code : undefined;
  return code === 'SETTINGS_UNKNOWN_NAMESPACE' || code === 'SETTINGS_UNKNOWN_KEY';
}

type InForce = { value: string | null; source?: string };

/**
 * The home currency in force for one organization, the way the write-time
 * projection reads it. For `null` (the rows of no organization) that is the
 * answer to a reader that names no organization: the only organization's
 * while the deployment has exactly one, the deployment-wide value otherwise.
 */
async function inForceOf(host: HomeCurrencyRecordHost, organizationId: string | null): Promise<InForce> {
  // The settings cascade reads these tables: absent, nothing is stored there.
  return absentReadsAs(SETTINGS_TABLES, { value: null } as InForce, async () => {
    const resolved = await host.get('localization', 'currency', organizationId !== null ? { tenantId: organizationId } : {});
    const value = isUnset(resolved?.value) ? null : String(resolved.value);
    return { value, ...(resolved?.source !== undefined ? { source: resolved.source } : {}) };
  });
}

/**
 * The code `OS_LOCALIZATION_CURRENCY` pins, when the pin is in force (a value
 * outside ISO 4217 is not), else `null`. The pin answers every organization
 * alike, without touching the store.
 */
export async function pinnedHomeCurrency(host: HomeCurrencyRecordHost): Promise<string | null> {
  const resolved = await host.get('localization', 'currency');
  return resolved?.source === 'env' && !isUnset(resolved.value) ? String(resolved.value) : null;
}

/** One stored record. */
interface StoredRecord {
  id: unknown;
  organizationId: string | null;
  value: string;
}

/** Every record, in one read. */
async function readRecords(engine: HomeCurrencyRecordEngine): Promise<StoredRecord[]> {
  const rows = await absentReadsAs(PLATFORM_SETTING_OBJECT, [] as unknown[], () => engine.find(PLATFORM_SETTING_OBJECT, {
    where: { namespace: HOME_CURRENCY_RECORD_NAMESPACE },
    fields: ['id', 'key', 'value'],
    context: SYSTEM_CONTEXT,
  }));
  const records: StoredRecord[] = [];
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const organizationId = organizationOfKey(row.key);
    if (organizationId === undefined || isUnset(row.value)) continue;
    records.push({ id: row.id, organizationId, value: String(row.value) });
  }
  return records;
}

/** The objects that declare a home amount, read off the registry. */
function declaringObjects(engine: CurrencyUsageEngine): AnyRecord[] {
  return (engine.registry?.getAllObjects?.() ?? []).filter(
    (schema): schema is AnyRecord => isRecord(schema) && typeof schema.name === 'string' && declaresHomeAmount(schema),
  );
}

const isRegistered = (engine: CurrencyUsageEngine, object: string): boolean =>
  typeof engine.registry?.getObject === 'function' ? Boolean(engine.registry.getObject(object)) : true;

const hasOrganizationObject = (engine: CurrencyUsageEngine): boolean =>
  typeof engine.registry?.getObject === 'function' && Boolean(engine.registry.getObject(SystemObjectName.ORGANIZATION));

/**
 * Does any row that belongs to no organization use the home currency: a rate
 * row with no organization, or a row of a declaring object with none (every
 * row of a declaring object that has no organization column)?
 */
async function organizationlessUse(engine: HomeCurrencyRecordEngine, declaring: AnyRecord[]): Promise<boolean> {
  if (isRegistered(engine, EXCHANGE_RATE_OBJECT)) {
    const rates = await absentReadsAs(EXCHANGE_RATE_OBJECT, 0, () =>
      engine.count(EXCHANGE_RATE_OBJECT, { where: { organization_id: null }, context: SYSTEM_CONTEXT }));
    if (rates > 0) return true;
  }
  for (const schema of declaring) {
    const name = String(schema.name);
    const fields = isRecord(schema.fields) ? schema.fields : {};
    const where = 'organization_id' in fields ? { organization_id: null } : undefined;
    // A declared object whose table a deferred migration has not created yet holds no row.
    const rows = await absentReadsAs(name, 0, () =>
      engine.count(name, { ...(where ? { where } : {}), context: SYSTEM_CONTEXT }));
    if (rows > 0) return true;
  }
  return false;
}

/** Is one record's currency used now, as the lock judges it for that key? */
async function isKeyUsed(engine: HomeCurrencyRecordEngine, organizationId: string | null): Promise<boolean> {
  if (organizationId === null && hasOrganizationObject(engine)) {
    return organizationlessUse(engine, declaringObjects(engine));
  }
  return isCurrencyUsed(await readCurrencyUsage({
    registry: engine.registry,
    count: (object, query) =>
      object === EXCHANGE_RATE_OBJECT ? absentReadsAs(object, 0, () => engine.count(object, query)) : engine.count(object, query),
  }, organizationId));
}

/**
 * The organizations whose home currency is used, `null` standing for the rows
 * that belong to none. An object declaring a home amount uses every
 * organization's; otherwise an organization uses it once it holds a rate row,
 * read in one grouped count. A failed read propagates: the check does not
 * guess.
 */
async function usedOrganizations(engine: HomeCurrencyRecordEngine): Promise<Array<string | null>> {
  const declaring = declaringObjects(engine);
  if (!hasOrganizationObject(engine)) {
    return (await isKeyUsed(engine, null)) ? [null] : [];
  }
  const ids = new Set<string>();
  const addId = (id: unknown) => {
    if (id !== undefined && id !== null && String(id) !== '') ids.add(String(id));
  };
  if (declaring.length > 0) {
    const rows = await absentReadsAs(SystemObjectName.ORGANIZATION, [] as unknown[], () =>
      engine.find(SystemObjectName.ORGANIZATION, { fields: ['id'], context: SYSTEM_CONTEXT }));
    for (const row of rows) if (isRecord(row)) addId(row.id);
  } else if (isRegistered(engine, EXCHANGE_RATE_OBJECT)) {
    const groups = await absentReadsAs(EXCHANGE_RATE_OBJECT, [] as unknown[], () => engine.aggregate(EXCHANGE_RATE_OBJECT, {
      groupBy: ['organization_id'],
      aggregations: [{ function: 'count', alias: 'rates' }],
      context: SYSTEM_CONTEXT,
    }));
    for (const group of groups) if (isRecord(group)) addId(group.organization_id);
  }
  const used: Array<string | null> = [...ids];
  if (await organizationlessUse(engine, declaring)) used.push(null);
  return used;
}

/** Who a line names. */
function whoOf(organizationId: string | null, capital: boolean): string {
  if (organizationId === null) return capital ? 'The rows of no organization' : 'the rows of no organization';
  return `${capital ? 'Organization' : 'organization'} ${organizationId}`;
}

/** At most {@link LISTED} names, then how many more. */
function listed(names: string[]): string {
  const shown = names.slice(0, LISTED).join(', ');
  return names.length > LISTED ? `${shown} and ${names.length - LISTED} more` : shown;
}

/**
 * The pin in force, `null` for none, or `undefined` on a host whose settings
 * carry no `localization.currency` (a host that replaced the built-in
 * manifests), where nothing is converted into one.
 */
async function pinOrNoSetting(host: HomeCurrencyRecordHost): Promise<string | null | undefined> {
  try {
    // Unpinned, the cascade reads its tables: absent, nothing is stored there.
    return await absentReadsAs(SETTINGS_TABLES, null, () => pinnedHomeCurrency(host));
  } catch (error) {
    if (isUnregisteredSetting(error)) return undefined;
    throw error;
  }
}

/** The records whose code differs from the value in force. */
async function mismatchesOf(
  host: HomeCurrencyRecordHost,
  records: StoredRecord[],
  pin: string | null,
): Promise<HomeCurrencyMismatch[]> {
  const mismatches: HomeCurrencyMismatch[] = [];
  for (const record of records) {
    const inForce: InForce = pin !== null ? { value: pin, source: 'env' } : await inForceOf(host, record.organizationId);
    if (inForce.value === record.value) continue;
    mismatches.push({
      organizationId: record.organizationId,
      recorded: record.value,
      inForce: inForce.value,
      ...(inForce.source !== undefined ? { source: inForce.source } : {}),
    });
  }
  return mismatches;
}

/** The refusal half's answer ({@link findHomeCurrencyMismatches}). */
export interface HomeCurrencyRefusalVerdict {
  mismatches: HomeCurrencyMismatch[];
  /**
   * A pin in force answered every record, or the host carried no
   * `localization.currency` when this verdict read it: the same answer
   * before the settings engine binds and after, so it holds for the rest of
   * the process (only a record can change it, and this process records
   * nothing but the pin). Read once: a `localization` namespace registered
   * after this verdict is judged at `kernel:bootstrapped` alone.
   */
  pinDecides: boolean;
}

/**
 * Judge every record against the value in force: the refusal half, which
 * reads no usage. `pinOnly`: judge only against a pin in force (before the
 * settings engine binds, when a stored value cannot be read yet and no write
 * can convert under one).
 */
export async function findHomeCurrencyMismatches(
  host: HomeCurrencyRecordHost,
  engine: HomeCurrencyRecordEngine,
  options: { pinOnly?: boolean } = {},
): Promise<HomeCurrencyRefusalVerdict> {
  const pin = await pinOrNoSetting(host);
  if (pin === undefined) return { mismatches: [], pinDecides: true };
  if (pin === null && options.pinOnly) return { mismatches: [], pinDecides: false };
  return { mismatches: await mismatchesOf(host, await readRecords(engine), pin), pinDecides: pin !== null };
}

/** How one boot judges the home currency. */
export interface HomeCurrencyJudgeOptions {
  /**
   * May this boot write the record? Default `true`. `false` on a boot that
   * repairs nothing behind its operator's back (the CLI's one-shot boot,
   * `runPlatformMigrations: false`): every record is still judged, and a
   * mismatch still refuses the boot, but nothing is recorded where nothing is.
   */
  write?: boolean;
  /** Where the boot names the currencies it records. */
  logger?: HomeCurrencyRecordLogger;
}

/**
 * Judge at boot: answer every record whose code differs from the code in force
 * (a removed pin that leaves no code in force included), and, on a boot that
 * writes, record the code in force for every organization whose currency is
 * used and nothing is recorded.
 */
export async function judgeHomeCurrencyAtBoot(
  host: HomeCurrencyRecordHost,
  engine: HomeCurrencyRecordEngine,
  options: HomeCurrencyJudgeOptions = {},
): Promise<HomeCurrencyMismatch[]> {
  const pin = await pinOrNoSetting(host);
  if (pin === undefined) return [];
  const records = await readRecords(engine);
  const mismatches = await mismatchesOf(host, records, pin);
  if (options.write === false) return mismatches;
  const recorded = new Set(records.map((r) => homeCurrencyRecordKey(r.organizationId)));
  const missing = (await usedOrganizations(engine)).filter((id) => !recorded.has(homeCurrencyRecordKey(id)));
  const written: Array<{ organizationId: string | null; value: string }> = [];
  for (const organizationId of missing) {
    const inForce: InForce = pin !== null ? { value: pin, source: 'env' } : await inForceOf(host, organizationId);
    // No code in force: nothing can be converted, so there is nothing to record.
    if (inForce.value === null) continue;
    // No record table yet: nothing is recorded, so nothing disagrees.
    const stored = await absentReadsAs<unknown>(PLATFORM_SETTING_OBJECT, inForce.value, () =>
      host.recordOnce(HOME_CURRENCY_RECORD_NAMESPACE, homeCurrencyRecordKey(organizationId), inForce.value));
    if (stored === inForce.value) {
      written.push({ organizationId, value: inForce.value });
      continue;
    }
    // Another replica recorded a different code first.
    mismatches.push({
      organizationId,
      recorded: String(stored),
      inForce: inForce.value,
      ...(inForce.source !== undefined ? { source: inForce.source } : {}),
    });
  }
  if (written.length > 0) {
    const codes = [...new Set(written.map((w) => w.value))];
    reportInfo(
      options.logger,
      `SettingsServicePlugin: recorded the home currency (${codes.join(', ')}) of ` +
        `${listed(written.map((w) => whoOf(w.organizationId, false)))}: it is in use and nothing was recorded ` +
        '(a database in use before the record existed, an organization whose first use was not recorded, or a ' +
        'record removed from the store). From now on a boot under another home currency is refused.',
    );
  }
  return mismatches;
}

/** Where a mismatch's value in force comes from, as its line names it. */
function sourceOf(m: HomeCurrencyMismatch): string {
  if (m.source === 'env') return ` (${HOME_CURRENCY_ENV})`;
  return m.organizationId === null ? ' (read with no organization)' : ' (the saved setting)';
}

/** One organization's line in the refusal. */
function mismatchLine(m: HomeCurrencyMismatch): string {
  const now = m.inForce === null
    ? `no home currency is in force now${m.source === 'env' ? '' : sourceOf(m)}`
    : `${m.inForce} is in force now${sourceOf(m)}`;
  return `${whoOf(m.organizationId, true)}: amounts converted into ${m.recorded}; ${now}.`;
}

/** What the rows of no organization are judged against, said where one of their records refuses. */
const NO_ORGANIZATION_IN_FORCE =
  'The rows of no organization are read in the home currency a reader that names no organization gets: the ' +
  'only organization\'s while the deployment has exactly one, the deployment-wide value once it has several, so ' +
  `adding or removing an organization can change it with no change of configuration; ${HOME_CURRENCY_ENV} holds ` +
  'it fixed.';

/**
 * The way back, worded by where the value in force comes from: a pin is set
 * back or removed; a value read from the store (or none, once a pin was
 * removed) is pinned back.
 */
function fixOf(mismatches: HomeCurrencyMismatch[]): string {
  const recordedCodes = [...new Set(mismatches.map((m) => m.recorded))];
  const noOrganization = mismatches.some((m) => m.organizationId === null && m.source !== 'env')
    ? ` ${NO_ORGANIZATION_IN_FORCE}`
    : '';
  if (recordedCodes.length > 1) {
    return `Fix: restore the home-currency configuration that was in force before this restart; ${HOME_CURRENCY_ENV} ` +
      'pins one currency for every organization, so with several recorded currencies leave it unset and keep each ' +
      `organization's saved setting.${noOrganization}`;
  }
  const code = recordedCodes[0];
  if (mismatches.every((m) => m.source === 'env')) {
    return `Fix: set ${HOME_CURRENCY_ENV}=${code} (or remove it, if the saved setting is ${code}) and restart.`;
  }
  return `Fix: set ${HOME_CURRENCY_ENV}=${code}, which pins ${code} for every organization, and restart.${noOrganization}`;
}

/**
 * The boot refusal: the home currency in force differs from the one the
 * stored amounts were converted into. Its message names, per organization, the
 * recorded code and the code in force, what serving would do, and how to
 * change it back. A boot refusal reaches no HTTP caller, so it carries no
 * error-code ledger entry (the `DataKeyOpensNothingError` precedent).
 */
export class HomeCurrencyChangedError extends Error {
  constructor(readonly mismatches: HomeCurrencyMismatch[]) {
    const recordedCodes = [...new Set(mismatches.map((m) => m.recorded))];
    const lines = mismatches.slice(0, LISTED).map((m) => `  ${mismatchLine(m)}`);
    if (mismatches.length > LISTED) lines.push(`  …and ${mismatches.length - LISTED} more.`);
    super(
      '[SettingsServicePlugin] Refusing to start: the home currency in force is not the one this database\'s ' +
        `amounts were converted into (${recordedCodes.join(', ')}).\n` +
        `${lines.join('\n')}\n` +
        '  Starting would show every stored home-currency amount and total under the new code without converting ' +
        'it, and convert new amounts with exchange rates stated against the old one.\n' +
        `  ${fixOf(mismatches)} The home currency of a database in use cannot be changed by configuration; to run ` +
        'in another home currency, start on a fresh database.',
    );
    this.name = 'HomeCurrencyChangedError';
  }
}

/** Judge at boot, and refuse the boot on any mismatch. */
export async function enforceHomeCurrencyAtBoot(
  host: HomeCurrencyRecordHost,
  engine: HomeCurrencyRecordEngine,
  options: HomeCurrencyJudgeOptions = {},
): Promise<void> {
  const mismatches = await judgeHomeCurrencyAtBoot(host, engine, options);
  if (mismatches.length > 0) throw new HomeCurrencyChangedError(mismatches);
}

/**
 * Drop the record of every key whose code differs from the one in force and
 * whose currency nothing uses: the settings door has admitted a change it
 * could not name an organization for. A key still used keeps its record, and
 * the next boot refuses the change.
 */
export async function liftChangedHomeCurrencies(
  host: HomeCurrencyRecordHost,
  engine: HomeCurrencyRecordEngine,
  logger?: HomeCurrencyRecordLogger,
): Promise<void> {
  if (typeof engine.delete !== 'function') return;
  const pin = await pinOrNoSetting(host);
  if (pin === undefined) return;
  const records = await readRecords(engine);
  const changed = new Set((await mismatchesOf(host, records, pin)).map((m) => homeCurrencyRecordKey(m.organizationId)));
  for (const record of records) {
    if (!changed.has(homeCurrencyRecordKey(record.organizationId))) continue;
    if (await isKeyUsed(engine, record.organizationId)) continue;
    await dropRecord(engine, record, logger, 'its home currency was changed in Settings');
  }
}

/**
 * The same for one key, whose change the lock admitted with nothing using
 * the currency (`CurrencyLockOptions.onChangeAdmitted`): one keyed read of
 * its record and, only when there is one, its value in force and its usage.
 */
export async function liftChangedHomeCurrency(
  host: HomeCurrencyRecordHost,
  engine: HomeCurrencyRecordEngine,
  organizationId: string | null,
  logger?: HomeCurrencyRecordLogger,
): Promise<void> {
  if (typeof engine.delete !== 'function') return;
  const record = await readRecord(engine, organizationId);
  if (!record) return;
  const pin = await pinOrNoSetting(host);
  if (pin === undefined || (await mismatchesOf(host, [record], pin)).length === 0) return;
  if (await isKeyUsed(engine, organizationId)) return;
  await dropRecord(engine, record, logger, 'its home currency was changed in Settings');
}

/** One key's record, in one keyed read. */
async function readRecord(engine: HomeCurrencyRecordEngine, organizationId: string | null): Promise<StoredRecord | undefined> {
  const rows = await engine.find(PLATFORM_SETTING_OBJECT, {
    where: { namespace: HOME_CURRENCY_RECORD_NAMESPACE, key: homeCurrencyRecordKey(organizationId) },
    fields: ['id', 'value'],
    limit: 1,
    context: SYSTEM_CONTEXT,
  });
  const row = rows[0];
  if (!isRecord(row) || row.id === undefined || row.id === null || isUnset(row.value)) return undefined;
  return { id: row.id, organizationId, value: String(row.value) };
}

/** Delete one record; the next first use records afresh. */
async function dropRecord(
  engine: HomeCurrencyRecordEngine,
  record: StoredRecord,
  logger: HomeCurrencyRecordLogger | undefined,
  why: string,
): Promise<void> {
  if (typeof engine.delete !== 'function') return;
  // `sys_platform_setting` is a platform object: the delete is permanent.
  await engine.delete(PLATFORM_SETTING_OBJECT, { where: { id: record.id }, context: SYSTEM_CONTEXT });
  reportInfo(
    logger,
    `SettingsServicePlugin: dropped the home-currency record (${record.value}) of ${whoOf(record.organizationId, false)}: ` +
      `${why} and nothing uses the currency, so its next use records the currency in force then.`,
  );
}

/** The organization a written row belongs to: its own `organization_id`; `undefined` when the row does not say. */
function organizationOfRow(row: unknown): string | null | undefined {
  if (!isRecord(row) || !('organization_id' in row)) return undefined;
  const id = row.organization_id;
  return id === null || id === undefined || String(id) === '' ? null : String(id);
}

/** Does this object use the home currency: the rate object, or one declaring a home amount? */
export function usesHomeCurrency(engine: CurrencyUsageEngine, objectName: unknown): boolean {
  if (objectName === EXCHANGE_RATE_OBJECT) return true;
  if (typeof objectName !== 'string') return false;
  const schema = engine.registry?.getObject?.(objectName);
  return isRecord(schema) && declaresHomeAmount(schema);
}

/**
 * Bind the first-use hooks: after a row of an exchange rate or of an object
 * declaring a home amount is inserted, record the organization's home
 * currency in force (once: `recordOnce` keeps the first); after an exchange
 * rate row is deleted, drop the record if nothing uses the currency any more.
 *
 * No update hook: an object-wide update hook would send every predicate
 * update of every object down the engine's per-row path and its row ceiling.
 * So an update that is itself the first use is recorded at that
 * organization's next insert, or at the next boot: an object that comes to
 * declare a home amount at run time over rows it already holds, and rows
 * inserted while no currency was in force and updated after one was set. The
 * insert hook is object-wide because an object can come to declare a home
 * amount after the boot; the insert path reads no row set for a hook.
 *
 * Each use reads the organization's record by key, and records only where
 * there is none: a record is dropped from outside these hooks too (the
 * Settings lift, another replica), so nothing this process remembers can
 * stand in for the read. Uses of one organization that land while its read
 * runs share it, and one more read follows them.
 *
 * The work runs once the writer's unit commits (`runAfterOpenUnitsCommit`), so
 * it never joins, waits on or fails the business write. A failure leaves the
 * record to the next boot, which records whatever is in force then: reported
 * at `error`, because until then a changed pin would not be caught. Answers
 * whether the engine takes hooks.
 */
export function bindHomeCurrencyRecordHooks(
  engine: HomeCurrencyRecordEngine,
  host: HomeCurrencyRecordHost,
  logger?: HomeCurrencyRecordLogger,
): boolean {
  if (typeof engine.registerHook !== 'function') return false;
  engine.unregisterHooksByPackage?.(HOME_CURRENCY_RECORD_HOOK_PACKAGE);
  // The record each key's existing row was last held against the value in
  // force, by row id: a row dropped and recorded again has a new id.
  const heldAgainst = new Map<string, unknown>();
  // The key whose use is being judged, and whether another landed meanwhile.
  const judging = new Map<string, { again: boolean; done: Promise<void> }>();
  const afterCommit = async (work: () => Promise<void>): Promise<void> => {
    if (typeof engine.runAfterOpenUnitsCommit === 'function') {
      engine.runAfterOpenUnitsCommit(() => {
        void work();
      });
      return;
    }
    await work();
  };

  const reportDiffering = (organizationId: string | null, recorded: string, inForce: InForce): void => {
    reportError(
      logger,
      `SettingsServicePlugin: ${mismatchLine({ organizationId, recorded, inForce: inForce.value, source: inForce.source })} ` +
        'The next boot will refuse to start until the two agree.',
    );
  };

  const recordFirstUse = async (organizationId: string | null): Promise<void> => {
    const key = homeCurrencyRecordKey(organizationId);
    try {
      const inForce = await inForceOf(host, organizationId);
      // No code in force: nothing can be converted, so there is nothing to record.
      if (inForce.value === null) return;
      const recorded = await host.recordOnce(HOME_CURRENCY_RECORD_NAMESPACE, key, inForce.value);
      if (recorded !== inForce.value) reportDiffering(organizationId, String(recorded), inForce);
    } catch (err: any) {
      reportError(
        logger,
        `SettingsServicePlugin: the home currency of ${whoOf(organizationId, false)} was not recorded ` +
          `(${err?.message ?? err}). Until the next boot records it, a change of ${HOME_CURRENCY_ENV} would not be refused at boot.`,
      );
    }
  };

  /** One use: read the key's record; record where there is none, and hold a row not yet held against the value in force. */
  const judgeUse = async (organizationId: string | null): Promise<void> => {
    const key = homeCurrencyRecordKey(organizationId);
    let record: StoredRecord | undefined;
    try {
      record = await readRecord(engine, organizationId);
      if (record && heldAgainst.get(key) === record.id) return;
      if (record) {
        const inForce = await inForceOf(host, organizationId);
        if (inForce.value !== null && inForce.value !== record.value) reportDiffering(organizationId, record.value, inForce);
        heldAgainst.set(key, record.id);
        return;
      }
    } catch (err: any) {
      reportError(
        logger,
        `SettingsServicePlugin: the home-currency record of ${whoOf(organizationId, false)} was not read at its use ` +
          `(${err?.message ?? err}). Until the next boot records it, a change of ${HOME_CURRENCY_ENV} would not be refused at boot.`,
      );
      return;
    }
    await recordFirstUse(organizationId);
  };

  const onUse = (organizationId: string | null): Promise<void> => {
    const key = homeCurrencyRecordKey(organizationId);
    const running = judging.get(key);
    if (running) {
      running.again = true;
      return running.done;
    }
    const entry = { again: false, done: Promise.resolve() };
    entry.done = (async () => {
      try {
        do {
          entry.again = false;
          await judgeUse(organizationId);
        } while (entry.again);
      } finally {
        judging.delete(key);
      }
    })();
    judging.set(key, entry);
    return entry.done;
  };

  const liftIfUnused = async (organizationId: string | null): Promise<void> => {
    try {
      if (await isKeyUsed(engine, organizationId)) return;
      const record = await readRecord(engine, organizationId);
      if (!record) return;
      await dropRecord(engine, record, logger, 'its last exchange rate was deleted');
      // A use that landed while the record was read and dropped found it still
      // there and recorded nothing: if the currency is used again, record it.
      if (await isKeyUsed(engine, organizationId)) await recordFirstUse(organizationId);
    } catch (err: any) {
      reportError(
        logger,
        `SettingsServicePlugin: the home-currency record of ${whoOf(organizationId, false)} was not dropped after its ` +
          `last exchange rate was deleted (${err?.message ?? err}). It stays: a boot under another home currency is ` +
          'refused until it is dropped, which the next deletion of an exchange rate, or a change of the currency in ' +
          'Settings, retries.',
      );
    }
  };

  const onInsert = async (context: unknown) => {
    const ctx = isRecord(context) ? context : {};
    const said = organizationOfRow(ctx.result) ?? organizationOfRow(isRecord(ctx.input) ? ctx.input.data : undefined);
    // An inserted row that names no organization belongs to none.
    const organizationId = said === undefined ? null : said;
    if (!usesHomeCurrency(engine, ctx.object)) return;
    await afterCommit(() => onUse(organizationId));
  };
  engine.registerHook('afterInsert', onInsert, { packageId: HOME_CURRENCY_RECORD_HOOK_PACKAGE });
  if (typeof engine.delete === 'function') {
    engine.registerHook(
      'afterDelete',
      async (context: unknown) => {
        const ctx = isRecord(context) ? context : {};
        const organizationId = organizationOfRow(ctx.previous) ?? organizationOfRow(ctx.result);
        if (organizationId === undefined) return;
        await afterCommit(() => liftIfUnused(organizationId));
      },
      { object: EXCHANGE_RATE_OBJECT, packageId: HOME_CURRENCY_RECORD_HOOK_PACKAGE },
    );
  }
  return true;
}
