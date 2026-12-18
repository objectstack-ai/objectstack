// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * WHEN the home-currency record (`localization-currency-record.ts`, ruling
 * record 7838036799 on objectstack#41036) is judged during a boot of
 * `SettingsServicePlugin`, and what holds until it has been.
 *
 * The full judgement (record what is used and unrecorded, refuse what
 * differs) reads stored settings, so it waits for the settings engine to bind
 * and for every `kernel:ready` handler to register its objects:
 * `kernel:bootstrapped`. Writers run before that: `start()` seeds, and
 * `kernel:ready` handlers. Under a pin they already convert with the pinned
 * code, because a pin is answered without the store. So the refusal half is
 * also judged before them:
 *
 *  - **In `start()`**, against a pin in force: one read of the records. This
 *    holds on a kernel that withholds its boot-phase hooks, too: such a kernel
 *    never binds the settings engine, so no stored value is ever in force there
 *    and a pin is the only code a write can convert with.
 *  - **Ahead of every write of a home amount or a rate** until the boot has
 *    been judged: a `beforeInsert` / `beforeUpdate` hook on the engine, armed
 *    in `init()` where the engine is up, judges once (against a pin before the
 *    settings engine binds, against every value in force after) and refuses
 *    the write on a mismatch. So a writer that starts before this plugin is
 *    held too, whatever the plugin order. The guard is the boot's alone: it is
 *    unregistered once `kernel:bootstrapped` has judged, so no write after the
 *    boot passes through it.
 *
 * A refusal found in `start()` is thrown there and, before that, handed to a
 * `kernel:bootstrapped` handler that throws it again; a refusal the guard
 * finds is kept and thrown at `kernel:bootstrapped` too. A throw there fails
 * `bootstrap()` before `kernel:listening` on every kernel, so a kernel that
 * tolerates a failed `start()` (`ObjectKernel` with `rollbackOnFailure:
 * false`) still never serves.
 *
 * An engine that is published after this plugin's `start()` is armed when
 * `kernel:ready` finds it, and judged at `kernel:bootstrapped` like any other.
 *
 * Only where the home currency is a setting: a host that replaced the built-in
 * manifests carries no `localization.currency` and is not judged (the lock in
 * `localization-currency-lock.ts` steps aside for it the same way).
 */

import {
  HOME_CURRENCY_ENV,
  HOME_CURRENCY_RECORD_HOOK_PACKAGE,
  HomeCurrencyChangedError,
  bindHomeCurrencyRecordHooks,
  findHomeCurrencyMismatches,
  judgeHomeCurrencyAtBoot,
  liftChangedHomeCurrencies,
  liftChangedHomeCurrency,
  usesHomeCurrency,
  type HomeCurrencyRecordEngine,
  type HomeCurrencyRecordHost,
  type HomeCurrencyRecordLogger,
} from './localization-currency-record.js';

/** The hook registry's package id for the guard ahead of writes. */
export const HOME_CURRENCY_GUARD_HOOK_PACKAGE = 'service-settings:home-currency-guard';

/** The settings service surface the boot uses. */
export interface HomeCurrencyBootHost extends HomeCurrencyRecordHost {
  subscribe(namespace: string, handler: (event: { key: string }) => void): () => void;
}

export interface HomeCurrencyBootSetup {
  host: HomeCurrencyBootHost;
  /** The environment the settings service reads, asked only whether a pin is set at all. */
  env: Record<string, string | undefined>;
  /** May this boot write the record (`runPlatformMigrations`)? */
  write: boolean;
  logger?: HomeCurrencyRecordLogger;
}

type AnyRecord = Record<string, unknown>;
const isRecord = (v: unknown): v is AnyRecord => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The engine verbs judging needs: without them nothing stored can be judged. */
function judgeable(engine: unknown): engine is HomeCurrencyRecordEngine {
  return isRecord(engine) && typeof engine.find === 'function' && typeof engine.count === 'function'
    && typeof engine.aggregate === 'function';
}

/**
 * The boot refusal for an engine that cannot be judged: one that offers no
 * `find`, `count` or `aggregate` (all three are `IDataEngine` contract). Its
 * writes can still convert under a pin, so the boot does not go ahead blind.
 */
export class HomeCurrencyUnjudgeableError extends Error {
  constructor() {
    super(
      '[SettingsServicePlugin] Refusing to start: the objectql engine offers no find / count / aggregate, so the ' +
        'home currency the stored amounts were converted into cannot be read, and a changed ' +
        `${HOME_CURRENCY_ENV} could not be refused. Compose an engine that implements the IDataEngine contract.`,
    );
    this.name = 'HomeCurrencyUnjudgeableError';
  }
}

/** One plugin boot's home-currency judgement. */
export class HomeCurrencyBoot {
  private engine: HomeCurrencyRecordEngine | null = null;
  private engineUnjudgeable = false;
  /** The settings engine is bound and the lock registered: stored values can be read. */
  private bound = false;
  /** `kernel:bootstrapped` has judged and found nothing: the guard stands down. */
  private settled = false;
  /** `start()` asked for its refusal: this boot is judged at `kernel:bootstrapped`. */
  private started = false;
  private refusal: Error | undefined;
  private early: { bound: boolean; verdict: Promise<Error | undefined> } | undefined;
  private unsubscribe: (() => void) | undefined;
  /** Keys whose change the settings door admitted, read again at the next change event ({@link noteAdmitted}). */
  private readonly admitted = new Set<string | null>();
  private admittedEverywhere = false;

  constructor(private readonly opts: HomeCurrencyBootSetup) {}

  /**
   * `init()`, `start()`, or `kernel:ready` for an engine published after this
   * plugin started: arm the guard ahead of every write of a home amount or a
   * rate. Idempotent; nothing is armed once the boot has been judged.
   */
  arm(engine: unknown): void {
    if (this.settled || this.engine || this.engineUnjudgeable || !isRecord(engine)) return;
    if (!judgeable(engine)) {
      this.engineUnjudgeable = true;
      return;
    }
    this.engine = engine;
    if (typeof engine.registerHook !== 'function') return;
    engine.unregisterHooksByPackage?.(HOME_CURRENCY_GUARD_HOOK_PACKAGE);
    const guard = async (context: unknown) => {
      if (this.settled) return;
      const object = isRecord(context) ? context.object : undefined;
      if (!usesHomeCurrency(engine, object)) return;
      const refusal = await this.earlyVerdict();
      if (refusal) throw refusal;
    };
    engine.registerHook('beforeInsert', guard, { packageId: HOME_CURRENCY_GUARD_HOOK_PACKAGE });
    engine.registerHook('beforeUpdate', guard, { packageId: HOME_CURRENCY_GUARD_HOOK_PACKAGE });
  }

  /**
   * `start()`: the refusal when a pin in force differs from a record, kept so
   * `kernel:bootstrapped` throws it again; `undefined` when none does.
   */
  async refusalBeforeBind(): Promise<Error | undefined> {
    this.started = true;
    return this.earlyVerdict();
  }

  /**
   * `kernel:bootstrapped` of a boot whose `start()` never ran (the CLI's
   * declaration boot suppresses it): nothing judges there, so the guard
   * leaves the engine as it does after a judgement.
   */
  standDownUnjudged(): void {
    if (this.started) return;
    this.settled = true;
    this.engine?.unregisterHooksByPackage?.(HOME_CURRENCY_GUARD_HOOK_PACKAGE);
  }

  /**
   * `kernel:ready`, once the settings engine is bound and the lock registered
   * (`lockRegistered`: the host carries `localization`): stored values can be
   * read, and on a boot that writes, a change the settings door admits lifts
   * the record it ends. `engine` is the one `kernel:ready` found, armed here
   * when no earlier phase saw it.
   */
  bind(lockRegistered: boolean, engine?: unknown): void {
    if (!lockRegistered) return;
    this.arm(engine);
    if (this.engineUnjudgeable) throw this.keep(new HomeCurrencyUnjudgeableError());
    if (!this.engine) return;
    this.bound = true;
    if (!this.opts.write) return;
    this.unsubscribe?.();
    this.unsubscribe = this.opts.host.subscribe('localization', (event) => {
      if (event.key !== 'currency') return;
      void this.liftAdmitted();
    });
  }

  /**
   * The lock's write predicate admitted a change of `localization.currency`
   * for `organizationId` with nothing using the currency (`undefined`: a
   * change with no organization to name, which reaches every organization).
   * The change event that follows names no organization, so the keys are kept
   * here and only they are read again then.
   */
  readonly noteAdmitted = (organizationId: string | null | undefined): void => {
    if (!this.opts.write) return;
    if (organizationId === undefined) {
      this.admittedEverywhere = true;
      return;
    }
    this.admitted.add(organizationId);
    // The rows of no organization read the only organization's value while
    // there is exactly one, so its change can end their record too.
    this.admitted.add(null);
  };

  /** `kernel:bootstrapped`: the full judgement. Throws the refusal. */
  async judgeAtBoot(): Promise<void> {
    if (this.refusal) throw this.refusal;
    if (this.engine && this.bound) {
      // Bound before the judgement reads, so a first use that lands while it
      // reads is recorded by the hook rather than missed by both.
      if (this.opts.write) bindHomeCurrencyRecordHooks(this.engine, this.opts.host, this.opts.logger);
      const mismatches = await judgeHomeCurrencyAtBoot(this.opts.host, this.engine, {
        write: this.opts.write,
        logger: this.opts.logger,
      });
      if (mismatches.length > 0) throw this.keep(new HomeCurrencyChangedError(mismatches));
    }
    this.settled = true;
    // The guard held the boot's own writers and would pass every later write
    // untouched, so it leaves the engine's hook set now: an object-wide
    // update hook sends every predicate update down the per-row path.
    this.engine?.unregisterHooksByPackage?.(HOME_CURRENCY_GUARD_HOOK_PACKAGE);
  }

  /** Teardown: stop listening for changes of the currency, and take every hook this boot registered. */
  dispose(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.engine?.unregisterHooksByPackage?.(HOME_CURRENCY_GUARD_HOOK_PACKAGE);
    this.engine?.unregisterHooksByPackage?.(HOME_CURRENCY_RECORD_HOOK_PACKAGE);
  }

  /** Re-read the record of each key the settings door admitted a change of since the last event. */
  private async liftAdmitted(): Promise<void> {
    const engine = this.engine;
    if (!engine) return;
    const everywhere = this.admittedEverywhere;
    const keys = [...this.admitted];
    this.admittedEverywhere = false;
    this.admitted.clear();
    if (!everywhere && keys.length === 0) return;
    try {
      if (everywhere) await liftChangedHomeCurrencies(this.opts.host, engine, this.opts.logger);
      else for (const organizationId of keys) await liftChangedHomeCurrency(this.opts.host, engine, organizationId, this.opts.logger);
    } catch (err: any) {
      (this.opts.logger?.error ?? this.opts.logger?.warn)?.call(
        this.opts.logger,
        'SettingsServicePlugin: the home-currency records were not re-read after localization.currency changed ' +
          `(${err?.message ?? err}). A record the change ended stays, and a boot under the new currency is refused ` +
          'until the next change of the currency in Settings drops it.',
      );
    }
  }

  private keep(refusal: Error): Error {
    this.refusal ??= refusal;
    return this.refusal;
  }

  /**
   * The refusal half, judged once per binding state: before the settings
   * engine binds, against a pin alone (asked only where the variable is set,
   * so an unpinned boot reads no setting early); after, against every value in
   * force.
   */
  private earlyVerdict(): Promise<Error | undefined> {
    if (this.refusal) return Promise.resolve(this.refusal);
    const engine = this.engine;
    if (!engine) return Promise.resolve(undefined);
    if (this.early && this.early.bound === this.bound) return this.early.verdict;
    const bound = this.bound;
    const verdict = (async (): Promise<Error | undefined> => {
      if (!bound && typeof this.opts.env[HOME_CURRENCY_ENV] !== 'string') return undefined;
      const mismatches = await findHomeCurrencyMismatches(this.opts.host, engine, { pinOnly: !bound });
      return mismatches.length > 0 ? this.keep(new HomeCurrencyChangedError(mismatches)) : undefined;
    })();
    this.early = { bound, verdict };
    return verdict;
  }
}
