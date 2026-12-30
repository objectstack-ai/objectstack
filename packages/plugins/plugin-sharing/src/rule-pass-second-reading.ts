// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * How a sharing-rule pass confirms the grants it wrote.
 *
 * ## The invariant
 *
 * A pass reads the rule, its recipients and the records it matches, and writes
 * the grants they imply one by one. A pass that wrote grants reads the rule,
 * its people and its records AGAIN, and withdraws what the rule no longer
 * gives. So a grant stands when the pass settles only if a reading made after
 * the grant was written still gives it. A pass that wrote no grant has nothing
 * to confirm and reads nothing twice.
 *
 * ## The runs
 *
 *  1. The first run is the pass itself.
 *  2. When at least one grant landed, the same pass runs again with everything
 *     read afresh, the rule included. A rule that is gone, switched off or no
 *     longer served where the pass works gives nothing, so the pass's scope
 *     (the rule, one record of it, or one user of it) is withdrawn. This run
 *     also writes a grant the rule owes by then.
 *  3. When the second run wrote grants too, a last run only withdraws and
 *     lowers: it writes no grant and raises no level, so nothing is left to
 *     confirm after it. The runs therefore always end, however busy the
 *     object, and always end on a reading made after the last grant.
 *
 * A pass that failed midway after some grants landed is confirmed the same
 * way, and then fails with the error it failed with.
 *
 * A run whose declared rule stopped or changed under it (`declared-rule-gate.ts`)
 * ends there, and the runs from the second on start over: they read the rule as it
 * is now, whether or not a grant landed. That is no failure, and each start over
 * needs another change of what is declared.
 *
 * A run that took or lowered a row did so by the rule as it had read it. When the rule reads
 * differently once the run is over, a pass of the rule as it is now may have written that
 * row, so the runs from the second on follow, or start over, and give it back. That costs a
 * pass which withdrew one more reading of the rule, and each start over needs another change
 * of it.
 *
 * A run from the second on that the database refuses because of another transaction is made
 * again, a few times (`lock-conflict-retry.ts`), and reads the rule again too. What the refused
 * one did is not known, so it counts as one that took rows by the rule as it had read it; the
 * answer's counts leave it out.
 *
 * A rule that shares with a business unit by a later reading is not this pass's to write:
 * its rows name the unit (`unit-rule-pass.ts`). A pass over the whole rule then starts over
 * with that writer, and one over a record or a user withdraws the rows that name people.
 *
 * ## After the commit, outside the transaction
 *
 * A grant takes effect when the transaction it was written in commits, so a
 * reading that confirms it is made after that commit, and outside the
 * transaction, where it reads the committed state rather than the transaction's
 * own. So with a unit of work open the runs after the first wait for its commit
 * and run outside every transaction
 * (`ObjectQL.runAwaitedAfterOpenUnitsCommit`), awaited by the unit's owner; a
 * rollback takes the grants with it and drops them. With none open they run in
 * place, and the pass answers when they are done.
 *
 * The one exception is the engine's own (`runAwaitedAfterOpenUnitsCommit` in
 * objectql's `unit-detach.ts`): a transaction opened on the driver directly,
 * whose end the engine is never told of, and one the engine opened whose
 * handle was passed on from another async context. Neither gives a commit to
 * wait for here, so the later runs run where they are, before it commits.
 *
 * Every read of a rule pass is an ordinary engine read, and a datasource has
 * one connection for its reads and its writes, so a reading outside the
 * transaction sees what is committed.
 *
 * ## A read that failed is not an answer
 *
 * In the runs after the first every read must succeed. One that fails
 * withdraws nothing and confirms nothing, and a write that fails there ends
 * the run as well. Either way the pass rejects with
 * {@link RulePassUnconfirmedError} where its caller can still hear it, and it
 * is logged at `error`, naming the rule and the remedy, because grants then
 * stand that no reading has confirmed. After a commit nobody else hears it, so a
 * pass over the whole rule, in one organization or across them, tells the
 * service as well, which leaves the rule owed a whole pass
 * (`rule-pass-progress.ts`). So does a pass over one record or one user when the
 * rule shares with a business unit by then, or could not be read; every other one
 * has only the log line.
 */

import { DeclaredRuleOvertaken } from './declared-rule-gate.js';
import type { SharingRuleRow } from '@objectstack/spec/contracts';
import { reportError, runAfterCommit, type AfterCommitEngine } from './after-commit-repeat.js';
import type { OptionalSharingLogger } from './logger-shapes.js';

/** One run of a pass. */
export interface RulePassRun {
  /** The first run: the rule as the caller resolved it, reads as the caller asked. Every later run reads all of it afresh. */
  readonly first: boolean;
  /** The last run: withdraw and lower only, write no grant. */
  readonly withdrawOnly: boolean;
  /** Grants this run wrote, counted as each one lands, so a run that fails midway still answers it. */
  landed: number;
  /** What the rule stood for where the run read it, as `seams.standsFor` says it. */
  as?: string;
  /** What a run after the first would warn of: told once the run is over, and not when it is made again. */
  readonly held: Array<() => void>;
  /** What the pass has already said in the log, shared by its runs: a later run does not repeat the first one's lines. */
  readonly said: Set<string>;
}

/** What {@link runRulePass} needs of the engine. */
export interface RulePassEngine {
  runAwaitedAfterOpenUnitsCommit?(body: () => Promise<void>): Promise<void>;
}

/** Where and by whom a rule is evaluated: the route covers the organizations its caller administers. */
const EVALUATE_ROUTE =
  '(POST /api/v1/sharing/rules/:idOrName/evaluate), as a platform operator or as a sharing administrator of each ' +
  'organization it is served in';

/**
 * What an administrator does when a pass could not confirm its grants. It holds
 * for every rule: one declared in code cannot be saved, and a restart reads its
 * records again only when it was left owed a whole pass
 * (`declared-rule-backfill.ts`).
 */
export const RULE_PASS_REMEDY = `evaluate the rule again ${EVALUATE_ROUTE}`;

/** {@link RULE_PASS_REMEDY} for a message about several rules. */
export const RULE_PASSES_REMEDY = `evaluate each of those rules again ${EVALUATE_ROUTE}`;

/**
 * A pass wrote grants of `rule`, and a later run of it, which confirms them,
 * failed. The remedy stands before the cause: the evaluate route cuts a long
 * message at its end, and a cause has any length.
 */
export class RulePassUnconfirmedError extends Error {
  /** The rule's name. */
  readonly rule: string;
  /** What the later run failed with: a read or a write of it. */
  readonly cause: unknown;
  constructor(rule: Pick<SharingRuleRow, 'id' | 'name'>, cause: unknown) {
    const name = String(rule.name ?? rule.id);
    super(
      `[sharing-rule] the grants of sharing rule '${name}' may not match the rule: a pass wrote grants and could not ` +
        `confirm them. Remedy: ${RULE_PASS_REMEDY}. Cause: ${messageOf(cause)}`,
    );
    this.name = 'RulePassUnconfirmedError';
    this.rule = name;
    this.cause = cause;
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The counts a pass answers with. */
interface PassCounts {
  grantsCreated: number;
  grantsUpdated: number;
  grantsRevoked: number;
  changedDuringPass?: number;
}

/** Did a run withdraw a grant, or change the level of one? */
const tookRows = (counts: PassCounts | null): boolean => counts !== null && counts.grantsRevoked + counts.grantsUpdated > 0;

/**
 * The answer of a pass whose later runs ran in place: what stands now. The
 * second run read everything afresh, so what it matched and expanded is the
 * answer's. Withdrawals add up, and a grant withdrawn by a later run is not
 * also reported as created.
 */
function standingAnswer<T extends PassCounts>(first: T, later: readonly T[]): T {
  const second = later[0];
  if (!second) return first;
  const withdrawnLater = later.reduce((sum, run) => sum + run.grantsRevoked, 0);
  const created = later.reduce((sum, run) => sum + run.grantsCreated, first.grantsCreated);
  return {
    ...second,
    grantsCreated: Math.max(0, created - withdrawnLater),
    grantsUpdated: later.reduce((sum, run) => sum + run.grantsUpdated, first.grantsUpdated),
    grantsRevoked: first.grantsRevoked + withdrawnLater,
    ...(first.changedDuringPass === undefined
      ? {}
      : { changedDuringPass: later.reduce((sum, run) => sum + (run.changedDuringPass ?? 0), first.changedDuringPass) }),
  };
}

/**
 * Run one pass of `rule` and confirm what it wrote (the module header).
 *
 * `run` is the pass: called once with `first` set, and again, reading
 * everything afresh, while grants land. It answers `null` when the pass does
 * not apply, which writes nothing. `endsUnconfirmed` names the errors that end
 * a pass on purpose (a server shutting down): they pass through as they are,
 * and the next boot's own pass confirms what they left. `seams.unconfirmed`
 * hears of every run that was ended so, and of every later run that failed.
 * `seams.nothing` is the answer of a first run that was overtaken, and `seams.standsFor`
 * says what the rule stands for by a reading made now. `seams.mayTryAgain` is asked whether a later
 * run that failed so many times in a row is made again, and waits before it says so. `seams.repeated`: the pass is run
 * again after the commit whatever it did, so one that only took rows reads nothing more.
 */
export async function runRulePass<T extends PassCounts>(
  seams: { engine: RulePassEngine; logger?: OptionalSharingLogger; unconfirmed?: () => Promise<void>; nothing: () => T; standsFor: () => Promise<string>; mayTryAgain?: (error: unknown, tried: number) => Promise<boolean>; repeated?: boolean },
  rule: Pick<SharingRuleRow, 'id' | 'name' | 'object_name'>,
  run: (run: RulePassRun) => Promise<T | null>,
  endsUnconfirmed: (error: unknown) => boolean = () => false,
): Promise<T | null> {
  const first: RulePassRun = { first: true, withdrawOnly: false, landed: 0, said: new Set(), held: [] };
  let answer: T | null = null;
  let failure: { error: unknown } | undefined;
  let overtaken = false;
  try {
    answer = await run(first);
  } catch (error) {
    if (error instanceof DeclaredRuleOvertaken) {
      overtaken = true;
      answer = seams.nothing();
    } else if (endsUnconfirmed(error)) {
      await seams.unconfirmed?.();
      throw error;
    } else failure = { error };
  }
  const confirms = first.landed > 0 || overtaken;
  if (!confirms) {
    if (failure) throw failure.error;
    if (seams.repeated || !tookRows(answer)) return answer;
  }
  /** Did `run` take rows by a rule that has changed since it was read? */
  const isPast = async (run: RulePassRun, counts: PassCounts | null): Promise<boolean> =>
    tookRows(counts) && (await seams.standsFor()) !== run.as;
  /** The same of the refused runs that read the rule as one of `as`. */
  const isPastRefused = async (as: ReadonlySet<string>): Promise<boolean> => {
    if (as.size === 0) return false;
    const now = await seams.standsFor();
    return [...as].some((each) => each !== now);
  };

  const later: T[] = [];
  let unconfirmed: { error: unknown } | undefined;
  const confirm = async (): Promise<void> => {
    try {
      if (!confirms && !(await isPast(first, answer))) return;
      // What the rule stood for in each refused run since the last whole one, and how many were refused in a row.
      const refusedAs = new Set<string>();
      let refused = 0;
      for (let withdrawOnly = false; ;) {
        const next: RulePassRun = { first: false, withdrawOnly, landed: 0, said: first.said, held: [] };
        const tell = () => { for (const line of next.held) line(); };
        let pass: T | null;
        try {
          pass = await run(next);
          if (pass) later.push(pass);
        } catch (error) {
          if (error instanceof DeclaredRuleOvertaken) {
            tell();
            withdrawOnly = false;
            continue;
          }
          refused += 1;
          if (endsUnconfirmed(error) || !(await seams.mayTryAgain?.(error, refused))) {
            tell();
            throw error;
          }
          if (next.as !== undefined) refusedAs.add(next.as);
          continue;
        }
        tell();
        refused = 0;
        // A whole run read the rule after them and gave back what it owes.
        if (!withdrawOnly) refusedAs.clear();
        if (next.landed > 0 && !withdrawOnly) withdrawOnly = true;
        else if ((await isPast(next, pass)) || (await isPastRefused(refusedAs))) withdrawOnly = false;
        else return;
      }
    } catch (error) {
      await seams.unconfirmed?.();
      if (endsUnconfirmed(error)) {
        unconfirmed = { error };
        return;
      }
      const refusal = new RulePassUnconfirmedError(rule, error);
      reportError(seams.logger, refusal.message, {
        rule: refusal.rule,
        object: rule.object_name,
        error: messageOf(error),
      });
      unconfirmed = { error: refusal };
    }
  };
  if (typeof seams.engine.runAwaitedAfterOpenUnitsCommit === 'function') {
    await runAfterCommit(seams.engine as AfterCommitEngine, confirm);
  } else {
    await confirm();
  }
  // With a unit of work open nothing has run yet, and the first run's answer stands.
  if (failure) throw failure.error;
  if (unconfirmed) throw unconfirmed.error;
  return answer && standingAnswer(answer, later);
}
