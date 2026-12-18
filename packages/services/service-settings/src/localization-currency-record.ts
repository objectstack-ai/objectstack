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
 *    `sys_platform_setting`, which no manifest, the settings door nor Setup can
 *    reach). A boot that finds the currency used and nothing recorded records
 *    the code in force then: for a database already in use when this arrives,
 *    the first boot records what is in force at that boot, and a relabel that
 *    happened before it cannot be detected.
 *  - **The boot check.** At `kernel:bootstrapped`, for every organization whose
 *    currency is used ({@link readCurrencyUsage}, the lock's own reader), the
 *    code in force must equal the recorded one. Any difference stops the boot
 *    with {@link HomeCurrencyChangedError}, naming the recorded code and the
 *    way back. Nothing is served under a mismatched value.
 *  - **The lift.** D4's lock lifts by itself once nothing uses the currency.
 *    The record follows it: an organization found unused (at boot, or once its
 *    last rate row is deleted) has its record dropped, so its next first use
 *    records afresh. A fresh database, unused, is never refused.
 *
 *  - **A boot that repairs nothing.** The CLI's one-shot boot (every `os
 *    migrate …` run, dry run and `--apply` alike) declares
 *    `runPlatformMigrations: false`, the signal the platform's boot repairs
 *    and the activation-ledger backfill already key on: it writes only the
 *    change its operator confirmed. There the check still judges, and still
 *    refuses a mismatch against a record that exists, but it records and
 *    drops nothing ({@link HomeCurrencyBootOptions.write}), and the first-use
 *    hooks are not bound: the next serving boot records and lifts as above.
 *
 *  - **A table not there yet.** A boot that defers its DDL (the CLI's
 *    read-only commands) meets a database whose `sys_platform_setting`,
 *    `sys_organization` or `sys_exchange_rate` table does not exist. Such a
 *    database holds no record and no rate, so nothing in it can disagree with
 *    the value in force: that table's own missing-table refusal
 *    (`isMissingTableError`, naming the table read) reads as empty, the way
 *    `MigrationRecoveryPlugin` reads an absent journal. Any other refusal
 *    still propagates and stops the boot.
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

/** How many organizations a refusal lists before it elides the rest. */
const LISTED_MISMATCHES = 5;

const SYSTEM_CONTEXT = Object.freeze({ isSystem: true as const });

type AnyRecord = Record<string, unknown>;
const isRecord = (v: unknown): v is AnyRecord => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The record's key for one organization: its id, or the deployment itself in
 * a composition with no organization object (whose rate rows carry none).
 */
export function homeCurrencyRecordKey(organizationId: string | null): string {
  return organizationId === null ? 'deployment' : `organization:${organizationId}`;
}

/** The engine surface the record reads and writes, beside the lock's own. */
export interface HomeCurrencyRecordEngine extends CurrencyUsageEngine {
  find(
    objectName: string,
    query?: { where?: Record<string, unknown>; fields?: string[]; limit?: number; context?: Record<string, unknown> },
  ): Promise<unknown[]>;
  delete(objectName: string, options?: { where?: Record<string, unknown>; context?: Record<string, unknown> }): Promise<unknown>;
  registerHook?(
    event: string,
    handler: (context: unknown) => Promise<void> | void,
    options?: { object?: string; packageId?: string },
  ): void;
  unregisterHooksByPackage?(packageId: string): number;
  runAfterOpenUnitsCommit?(body: () => void): void;
}

/** The settings service surface the record uses. */
export interface HomeCurrencyRecordHost {
  get(namespace: string, key: string, ctx?: { tenantId?: string }): Promise<{ value: unknown; source?: string }>;
  recordOnce(namespace: string, key: string, value: unknown): Promise<unknown>;
}

/** Where the boot check and the hooks report what they cannot do. */
export interface HomeCurrencyRecordLogger {
  error?(message: string): void;
  /** Guaranteed: what an `error` report falls back to on a sink without one. */
  warn(message: string): void;
}

/** Report at `error`, or at `warn` on a sink that has no `error`. */
function reportError(logger: HomeCurrencyRecordLogger | undefined, message: string): void {
  if (!logger) return;
  if (typeof logger.error === 'function') logger.error(message);
  else logger.warn(message);
}

/** One organization whose home currency in force is not the one its amounts were converted into. */
export interface HomeCurrencyMismatch {
  /** The organization, or `null` in a composition with no organization object. */
  organizationId: string | null;
  /** The code the stored amounts were converted into. */
  recorded: string;
  /** The code in force now, or `null` when none is. */
  inForce: string | null;
  /** Where the value in force comes from (`env` when `OS_LOCALIZATION_CURRENCY` pins it). */
  source?: string;
}

/**
 * The organizations whose home currency is judged: every `sys_organization`
 * row, or the deployment itself (`null`) in a composition with no organization
 * object. A failed read propagates: the check does not guess.
 */
async function organizationsOf(engine: HomeCurrencyRecordEngine): Promise<Array<string | null>> {
  const registered = typeof engine.registry?.getObject === 'function'
    && Boolean(engine.registry.getObject(SystemObjectName.ORGANIZATION));
  if (!registered) return [null];
  const rows = await absentReadsAs(SystemObjectName.ORGANIZATION, [] as unknown[], () =>
    engine.find(SystemObjectName.ORGANIZATION, { fields: ['id'], context: SYSTEM_CONTEXT }));
  const ids: string[] = [];
  for (const row of rows) {
    const id = isRecord(row) ? row.id : undefined;
    if (id !== undefined && id !== null && String(id) !== '') ids.push(String(id));
  }
  return ids;
}

/**
 * Run one read of `object`; when the table itself does not exist yet (a boot
 * that deferred its DDL), answer `empty`. Only that table's own missing-table
 * refusal is read so; every other failure propagates.
 */
async function absentReadsAs<T>(object: string, empty: T, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (isMissingTableError(error, object)) return empty;
    throw error;
  }
}

/** {@link readCurrencyUsage}, with an exchange-rate table not created yet read as holding no rate. */
function usageOf(engine: HomeCurrencyRecordEngine, organizationId: string | null) {
  return readCurrencyUsage({
    registry: engine.registry,
    count: (object, query) =>
      object === EXCHANGE_RATE_OBJECT
        ? absentReadsAs(object, 0, () => engine.count(object, query))
        : engine.count(object, query),
  }, organizationId);
}

/** The home currency in force for one organization, the way the write-time projection reads it. */
async function inForceOf(
  host: HomeCurrencyRecordHost,
  organizationId: string | null,
): Promise<{ value: string | null; source?: string }> {
  const resolved = await host.get('localization', 'currency', organizationId !== null ? { tenantId: organizationId } : {});
  const value = isUnset(resolved?.value) ? null : String(resolved.value);
  return { value, ...(resolved?.source !== undefined ? { source: resolved.source } : {}) };
}

/** The recorded row of one organization, if any. */
async function recordRowOf(engine: HomeCurrencyRecordEngine, key: string): Promise<AnyRecord | undefined> {
  const rows = await absentReadsAs(PLATFORM_SETTING_OBJECT, [] as unknown[], () => engine.find(PLATFORM_SETTING_OBJECT, {
    where: { namespace: HOME_CURRENCY_RECORD_NAMESPACE, key },
    limit: 1,
    context: SYSTEM_CONTEXT,
  }));
  const row = rows[0];
  return isRecord(row) ? row : undefined;
}

/**
 * Drop one organization's record, once nothing uses its currency (D4's lift).
 * `sys_platform_setting` is a platform object, so its delete is permanent and
 * the next first use's `recordOnce` inserts afresh.
 */
async function forgetRecord(engine: HomeCurrencyRecordEngine, key: string): Promise<void> {
  const row = await recordRowOf(engine, key);
  if (!row || row.id === undefined || row.id === null) return;
  await engine.delete(PLATFORM_SETTING_OBJECT, { where: { id: row.id }, context: SYSTEM_CONTEXT });
}

/** How one boot judges the home currency. */
export interface HomeCurrencyBootOptions {
  /**
   * May this boot write the record? Default `true`. `false` on a boot that
   * repairs nothing behind its operator's back (the CLI's one-shot boot,
   * `runPlatformMigrations: false`): every organization is still judged
   * against the record that exists, and a mismatch still refuses the boot,
   * but nothing is recorded where nothing is, and no record is dropped.
   */
  write?: boolean;
}

/**
 * Judge every organization at boot: record the code in force where the
 * currency is used and nothing is recorded, drop the record where nothing uses
 * it, and answer every organization whose code in force differs from its
 * record (a removed pin that leaves no code in force included).
 */
export async function judgeHomeCurrencyAtBoot(
  host: HomeCurrencyRecordHost,
  engine: HomeCurrencyRecordEngine,
  options: HomeCurrencyBootOptions = {},
): Promise<HomeCurrencyMismatch[]> {
  const write = options.write !== false;
  const mismatches: HomeCurrencyMismatch[] = [];
  for (const organizationId of await organizationsOf(engine)) {
    const key = homeCurrencyRecordKey(organizationId);
    const usage = await usageOf(engine, organizationId);
    if (!isCurrencyUsed(usage)) {
      if (write) await forgetRecord(engine, key);
      continue;
    }
    // The settings cascade reads the table the record lives in: absent, nothing
    // is stored there, and nothing is recorded either.
    const inForce = await absentReadsAs(PLATFORM_SETTING_OBJECT, { value: null } as Awaited<ReturnType<typeof inForceOf>>, () =>
      inForceOf(host, organizationId));
    let recorded: unknown;
    if (inForce.value === null || !write) {
      // Nothing to record (no code in force), or a boot that writes no record:
      // judge against the record that exists, if any.
      recorded = (await recordRowOf(engine, key))?.value;
      if (recorded === undefined || recorded === null || recorded === inForce.value) continue;
    } else {
      // No record table yet: nothing is recorded, so nothing disagrees.
      recorded = await absentReadsAs<unknown>(PLATFORM_SETTING_OBJECT, inForce.value, () =>
        host.recordOnce(HOME_CURRENCY_RECORD_NAMESPACE, key, inForce.value));
      if (recorded === inForce.value) continue;
    }
    mismatches.push({
      organizationId,
      recorded: String(recorded),
      inForce: inForce.value,
      ...(inForce.source !== undefined ? { source: inForce.source } : {}),
    });
  }
  return mismatches;
}

/** One organization's line in the refusal. */
function mismatchLine(m: HomeCurrencyMismatch): string {
  const who = m.organizationId === null ? 'This deployment' : `Organization ${m.organizationId}`;
  const now = m.inForce === null
    ? 'no home currency is in force now'
    : `${m.inForce} is in force now${m.source === 'env' ? ` (${HOME_CURRENCY_ENV})` : ''}`;
  return `${who}: amounts converted into ${m.recorded}; ${now}.`;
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
    const listed = mismatches.slice(0, LISTED_MISMATCHES).map((m) => `  ${mismatchLine(m)}`);
    if (mismatches.length > LISTED_MISMATCHES) listed.push(`  …and ${mismatches.length - LISTED_MISMATCHES} more.`);
    const fix = recordedCodes.length === 1
      ? `Fix: set ${HOME_CURRENCY_ENV}=${recordedCodes[0]} and restart.`
      : `Fix: restore the home-currency configuration that was in force before this restart; ${HOME_CURRENCY_ENV} ` +
        'pins one currency for every organization.';
    super(
      '[SettingsServicePlugin] Refusing to start: the home currency in force is not the one this database\'s ' +
        `amounts were converted into (${recordedCodes.join(', ')}).\n` +
        `${listed.join('\n')}\n` +
        '  Starting would show every stored home-currency amount and total under the new code without converting ' +
        'it, and convert new amounts with exchange rates stated against the old one.\n' +
        `  ${fix} The home currency of a database in use cannot be changed by configuration; to run in another ` +
        'home currency, start on a fresh database.',
    );
    this.name = 'HomeCurrencyChangedError';
  }
}

/** Judge at boot, and refuse the boot on any mismatch. */
export async function enforceHomeCurrencyAtBoot(
  host: HomeCurrencyRecordHost,
  engine: HomeCurrencyRecordEngine,
  options: HomeCurrencyBootOptions = {},
): Promise<void> {
  const mismatches = await judgeHomeCurrencyAtBoot(host, engine, options);
  if (mismatches.length > 0) throw new HomeCurrencyChangedError(mismatches);
}

/** The organization a written row belongs to: its own `organization_id`, else none. */
function organizationOfRow(row: unknown): string | null | undefined {
  if (!isRecord(row)) return undefined;
  const id = row.organization_id;
  if (id === undefined) return undefined;
  return id === null || String(id) === '' ? null : String(id);
}

/**
 * Bind the first-use hooks: after a row of an exchange rate or of an object
 * declaring a home amount is inserted, record the organization's home currency
 * in force (once: `recordOnce` keeps the first); after an exchange rate row is
 * deleted, drop the record if nothing uses the currency any more.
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
  // The organizations recorded by this process: past the first, a write pays one lookup.
  const recordedHere = new Set<string>();
  const usesHomeCurrency = (objectName: unknown): boolean => {
    if (objectName === EXCHANGE_RATE_OBJECT) return true;
    if (typeof objectName !== 'string') return false;
    const schema = engine.registry?.getObject?.(objectName);
    return isRecord(schema) && declaresHomeAmount(schema);
  };
  const afterCommit = async (work: () => Promise<void>): Promise<void> => {
    if (typeof engine.runAfterOpenUnitsCommit === 'function') {
      engine.runAfterOpenUnitsCommit(() => {
        void work();
      });
      return;
    }
    await work();
  };

  const recordFirstUse = async (organizationId: string | null): Promise<void> => {
    const key = homeCurrencyRecordKey(organizationId);
    try {
      const inForce = await inForceOf(host, organizationId);
      // No code in force: nothing can be converted, so there is nothing to record.
      if (inForce.value === null) return;
      const recorded = await host.recordOnce(HOME_CURRENCY_RECORD_NAMESPACE, key, inForce.value);
      recordedHere.add(key);
      if (recorded !== inForce.value) {
        reportError(logger, 
          `SettingsServicePlugin: ${mismatchLine({ organizationId, recorded: String(recorded), inForce: inForce.value, source: inForce.source })} ` +
            'The next boot will refuse to start until the two agree.',
        );
      }
    } catch (err: any) {
      reportError(logger, 
        `SettingsServicePlugin: the home currency of ${organizationId === null ? 'this deployment' : `organization ${organizationId}`} ` +
          `was not recorded (${err?.message ?? err}). Until the next boot records it, a change of ${HOME_CURRENCY_ENV} ` +
          'would not be refused at boot.',
      );
    }
  };

  const liftIfUnused = async (organizationId: string | null): Promise<void> => {
    const key = homeCurrencyRecordKey(organizationId);
    try {
      if (isCurrencyUsed(await readCurrencyUsage(engine, organizationId))) return;
      await forgetRecord(engine, key);
      recordedHere.delete(key);
    } catch (err: any) {
      reportError(logger, 
        `SettingsServicePlugin: the home-currency record of ${organizationId === null ? 'this deployment' : `organization ${organizationId}`} ` +
          `was not dropped after its last exchange rate was deleted (${err?.message ?? err}). The next boot drops it.`,
      );
    }
  };

  engine.registerHook(
    'afterInsert',
    async (context: unknown) => {
      const ctx = isRecord(context) ? context : {};
      const organizationId = organizationOfRow(ctx.result) ?? organizationOfRow(isRecord(ctx.input) ? ctx.input.data : undefined);
      if (organizationId === undefined) return;
      if (recordedHere.has(homeCurrencyRecordKey(organizationId))) return;
      if (!usesHomeCurrency(ctx.object)) return;
      await afterCommit(() => recordFirstUse(organizationId));
    },
    { packageId: HOME_CURRENCY_RECORD_HOOK_PACKAGE },
  );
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
  return true;
}
