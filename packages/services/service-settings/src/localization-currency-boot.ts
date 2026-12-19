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
 *  - **Ahead of every write of a home amount or a rate**, while a write can
 *    still convert under a code that differs from a record: a `beforeInsert`
 *    / `beforeUpdate` hook on the engine (the guard) judges once and refuses
 *    the write on a mismatch. Before the settings engine binds, only a pin
 *    converts anything (no stored value is in force and the setting has no
 *    default), so the guard is raised in `init()`, where the engine is up,
 *    only under a pin, and a writer that starts before this plugin is held
 *    whatever the plugin order. A pin answers every organization alike,
 *    before the settings engine binds and after, so once it is judged and
 *    differs from no record the guard leaves the engine: in `start()`, or at
 *    the first write of any object on a boot that never starts this plugin.
 *    Unpinned, the guard is raised when the settings engine binds, judges
 *    against every value in force, and leaves once `kernel:bootstrapped` has
 *    judged. On a mismatch it stays, refusing those writes, and so does the
 *    refusal.
 *
 * A refusal found in `start()` is thrown there and, before that, handed to a
 * `kernel:bootstrapped` handler that throws it again; a refusal the guard
 * finds is kept and thrown at `kernel:bootstrapped` too. A throw there fails
 * `bootstrap()` before `kernel:listening`, so a kernel that tolerates a
 * failed `start()` (`ObjectKernel` with `rollbackOnFailure: false`) still
 * never serves. Two boots complete all the same, each with the guard still
 * refusing the writes it holds: one that tolerates a failed `start()` and
 * also withholds its boot-phase hooks (`bootPhaseHooks: false`), and one in
 * which the read the judgement makes in `start()` fails, which is that
 * read's error and not a refusal, so it is not handed on (the guard asks
 * again at each write it holds, and refuses that write while the read
 * fails).
 *
 * The CLI composes this plugin for a schema command's declarations
 * (`os migrate plan`, `apply` and their siblings) with `start()` suppressed
 * and its lifecycle hooks withheld. There nothing binds the settings engine,
 * so nothing converts but under a pin: under one, the guard has it judged at
 * the first write and leaves, or stays and refuses every write of a home
 * amount or a rate when it differs from a record; unpinned, no guard is
 * raised. The boot itself is not refused there.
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
  /** A verdict the pin decides found nothing: no write in this process can differ, so the guard is not raised again. */
  private cleared = false;
  /** Before the settings engine binds, a verdict found no pin in force: nothing converts until it binds. */
  private quietUntilBound = false;
  /** The guard is on the engine's hook set. */
  private guardRaised = false;
  /** `start()` asked for its refusal: this boot is judged at `kernel:bootstrapped`. */
  private started = false;
  private refusal: Error | undefined;
  /**
   * The judgement of the current binding state: the first to answer, or else
   * the latest started. `answered`: its read has answered, so it costs no wait.
   */
  private early: { bound: boolean; answered: boolean; verdict: Promise<Error | undefined> } | undefined;
  private unsubscribe: (() => void) | undefined;
  /** Keys whose change the settings door admitted, read again at the next change event ({@link noteAdmitted}). */
  private readonly admitted = new Set<string | null>();
  private admittedEverywhere = false;

  constructor(private readonly opts: HomeCurrencyBootSetup) {}

  /**
   * `init()`, `start()`, or `kernel:ready` for an engine published after this
   * plugin started: take the engine, and raise the guard ahead of every write
   * of a home amount or a rate where a write can convert under a code that
   * differs from a record: under a pin from the start, and once the settings
   * engine binds, under a stored value too. Before it binds, an unpinned boot
   * converts nothing (no code is in force), so it holds nothing. Idempotent;
   * nothing is raised once the boot has been judged.
   */
  arm(engine: unknown): void {
    if (this.settled || this.engineUnjudgeable) return;
    if (!this.engine) {
      if (!isRecord(engine)) return;
      if (!judgeable(engine)) {
        this.engineUnjudgeable = true;
        return;
      }
      this.engine = engine;
    }
    if (this.cleared || (!this.bound && (this.quietUntilBound || !this.pinned()))) return;
    this.raiseGuard();
  }

  /**
   * `start()`: the refusal when a pin in force differs from a record, kept so
   * `kernel:bootstrapped` throws it again; `undefined` when none does. A pin
   * that differs from no record takes the guard off the engine here.
   */
  async refusalBeforeBind(): Promise<Error | undefined> {
    this.started = true;
    return this.earlyVerdict();
  }

  /**
   * `kernel:bootstrapped` of a boot whose `start()` never ran (a boot that
   * suppresses it and still dispatches the phase): nothing else judges there,
   * so the pin is judged now. On a pin that differs from a record, or a
   * refusal the guard already found, the guard stays and keeps refusing the
   * writes it holds; otherwise it leaves the engine. Never fails the boot: a
   * read that fails leaves the guard in place, and the guard asks again at
   * the next write it holds.
   *
   * The CLI's declaration boot withholds this phase from the settings plugin
   * (every hook, or the phases after the declarations), so there the guard
   * itself has the pin judged at the first write of any object
   * ({@link raiseGuard}), and leaves the same way.
   */
  async standDownUnjudged(): Promise<void> {
    if (this.started || this.refusal) return;
    if (!this.guardRaised) {
      this.settled = true;
      return;
    }
    try {
      await this.earlyVerdict();
    } catch {
      // Not kept: the guard asks again at the next write it holds.
    }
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
    this.arm(this.engine);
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
    this.lowerGuard();
  }

  /** Teardown: stop listening for changes of the currency, and take every hook this boot registered. */
  dispose(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.lowerGuard();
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

  /** Is `OS_LOCALIZATION_CURRENCY` set at all (whether its value is a currency is the verdict's to read)? */
  private pinned(): boolean {
    return typeof this.opts.env[HOME_CURRENCY_ENV] === 'string';
  }

  /**
   * The guard: an object-wide `beforeInsert` / `beforeUpdate` hook that
   * refuses a write of a home amount or a rate while the verdict finds a
   * record that differs. Before the settings engine binds it is raised only
   * under a pin, and any write it sees has that pin judged, so the guard
   * leaves the engine at the first write once nothing differs, on a boot
   * that never reaches `kernel:bootstrapped` too. A write of an object that
   * uses no currency does not wait for that judgement: the write goes on,
   * and the judgement's read is started outside every unit open then
   * (`runOutsideOpenUnits`), so it neither joins the write's unit nor fails
   * when that unit commits under it. On an engine without
   * `runOutsideOpenUnits` that read starts where the write is, and joins its
   * unit when one is ambient. A write of a home amount or a rate awaits
   * either a judgement that has already answered or a read it starts itself,
   * where it stands, so inside its unit that read runs on the unit's handle.
   * It is never handed a read still pending, whoever started it: on a pool of
   * one connection (SQLite) a read started outside the write's unit (by
   * `start()`, the stand-down, a write with no unit, or the detached read
   * above) waits for the connection that unit holds.
   */
  private raiseGuard(): void {
    const engine = this.engine;
    if (this.guardRaised || !engine || typeof engine.registerHook !== 'function') return;
    engine.unregisterHooksByPackage?.(HOME_CURRENCY_GUARD_HOOK_PACKAGE);
    const guard = async (context: unknown) => {
      if (!this.guardRaised) return;
      const object = isRecord(context) ? context.object : undefined;
      if (!usesHomeCurrency(engine, object)) {
        if (!this.bound) this.earlyVerdict(true).catch(() => undefined);
        return;
      }
      const refusal = await this.earlyVerdict();
      if (refusal) throw refusal;
    };
    engine.registerHook('beforeInsert', guard, { packageId: HOME_CURRENCY_GUARD_HOOK_PACKAGE });
    engine.registerHook('beforeUpdate', guard, { packageId: HOME_CURRENCY_GUARD_HOOK_PACKAGE });
    this.guardRaised = true;
  }

  private lowerGuard(): void {
    this.guardRaised = false;
    this.engine?.unregisterHooksByPackage?.(HOME_CURRENCY_GUARD_HOOK_PACKAGE);
  }

  /**
   * The refusal half, judged once per binding state: before the settings
   * engine binds, against a pin alone (asked only where the variable is set,
   * so an unpinned boot reads no setting early); after, against every value in
   * force. A refusal is kept, and the guard with it. Nothing differing takes
   * the guard off the engine for good where the pin decided (no write in this
   * process can then differ), and until the settings engine binds where no pin
   * is in force before it binds. A read that throws is that read's error, not
   * a verdict: it is answered to whoever awaits it and not kept, so the next
   * held write or `start()` asks again. `detached`: the caller does not await
   * it; it shares any judgement of this binding state, answered or not, and
   * when there is none its read starts outside every open unit. A caller that
   * awaits shares only a judgement that has answered; while none has, it
   * starts its own read where it stands. The guard cannot tell whether that
   * caller is in a unit, so every caller that awaits starts its own. The cost:
   * one read per concurrent awaiting caller until the first answer lands;
   * then every caller shares that answer, or the guard is gone. The first read
   * to answer is the judgement from then on: a later answer of another read
   * does not replace it, and a read that throws clears only itself.
   */
  private earlyVerdict(detached = false): Promise<Error | undefined> {
    if (this.refusal) return Promise.resolve(this.refusal);
    const engine = this.engine;
    if (!engine) return Promise.resolve(undefined);
    const early = this.early;
    if (early && early.bound === this.bound && (detached || early.answered)) return early.verdict;
    const bound = this.bound;
    const judge = async (): Promise<Error | undefined> => {
      if (!bound && !this.pinned()) return undefined;
      const { mismatches, pinDecides } = await findHomeCurrencyMismatches(this.opts.host, engine, { pinOnly: !bound });
      if (mismatches.length > 0) return this.keep(new HomeCurrencyChangedError(mismatches));
      if (pinDecides) {
        this.cleared = true;
        this.lowerGuard();
      } else if (!bound) {
        this.quietUntilBound = true;
        // Raised again by `bind()`, unless it has bound while this was read.
        if (!this.bound) this.lowerGuard();
      }
      return undefined;
    };
    const outside = detached && typeof engine.runOutsideOpenUnits === 'function';
    const started = outside ? engine.runOutsideOpenUnits!(judge) : judge();
    const entry: { bound: boolean; answered: boolean; verdict: Promise<Error | undefined> } = {
      bound,
      answered: false,
      verdict: started.then(
        (refusal) => {
          entry.answered = true;
          // The first answer of this binding state is the one shared from now on.
          const held = this.early;
          if (bound === this.bound && !(held?.answered && held.bound === bound)) this.early = entry;
          return refusal;
        },
        (err: unknown) => {
          if (this.early === entry) this.early = undefined;
          throw err;
        },
      ),
    };
    this.early = entry;
    return entry.verdict;
  }
}
