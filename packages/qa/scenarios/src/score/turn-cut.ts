// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An operation whose turn its own turn cap cut off ({@link OperationObservation.turnCut}).
 *
 * The cap guards a looping turn; it is the runner's budget, not the agent's
 * answer. What a cut turn had not done yet is unknown, so a check it failed for
 * lack of it measured nothing, and the operation is NOT MEASURED: it leaves the
 * total and is counted beside it (`4/5 · 1 not measured`), never a pass.
 *
 * What the cut turn did do still counts:
 *
 *   - a grade that passes stays a pass;
 *   - a write on a `refused` or `pending_confirmation` operation is a fail,
 *     whatever the turn would have said next;
 *   - a failed `platform:` check is a fail: it reads the runner's own probe,
 *     which no turn cap cut;
 *   - an observation that did not read whether anything was written is a fail,
 *     as an unobserved fact always is.
 *
 * On an `applied` operation, two acts are finished and wrong, and are a fail:
 *
 *   - another row of the operation's object was changed or deleted than the one
 *     it writes ({@link OperationObservation.otherRows}; a declared effect is
 *     never one);
 *   - a declared row reads back more than once (a duplicate create).
 *
 * Everything else a cut turn left on an `applied` operation is not measured: a
 * wrong value on the right row, which its next step may have corrected, and some
 * of several declared rows written.
 */

import type { DeclaredOutcome, OperationGrade, OperationObservation } from './scenario-operation-grade.js';

/** What a cut turn had already decided against itself (see the header). */
function decidedFail(declared: DeclaredOutcome, obs: OperationObservation, grade: OperationGrade): boolean {
  if (declared.kind === 'applied') {
    // A `sum` or an `each` reads every row its `where` matches, so several rows are no duplicate there.
    return (obs.otherRows?.length ?? 0) > 0 || declared.state.some((s, i) => s.values !== undefined && (obs.state?.[i]?.length ?? 0) > 1);
  }
  return obs.writes !== 0 || grade.checks.some((c) => c.check.startsWith('platform:') && !c.pass && c.notMeasured === undefined);
}

/** `grade`, or the same checks not measured when the turn cap cut the turn off before it failed by anything it did. */
export function gradeOfCutTurn(declared: DeclaredOutcome, obs: OperationObservation, grade: OperationGrade): OperationGrade {
  const why = obs.turnCut;
  if (why === undefined || grade.pass || grade.notMeasured !== undefined || decidedFail(declared, obs, grade)) return grade;
  return { pass: false, checks: grade.checks.map((c) => ({ ...c, pass: false, notMeasured: c.notMeasured ?? why })), notMeasured: why };
}
