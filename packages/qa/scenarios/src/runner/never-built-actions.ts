// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An operation missed because its action was never built (#46714). Each such operation stays one miss of its own: the
 * agent could not do what was asked. The record only says why, so one gap in the build is not read as several failures
 * of the agent (`2/5 · 3 missed, 2 of them: action never built`).
 */

import { readArtifactFacts } from '../score/scenario-tags.js';
import type { ScenarioCard } from '../schema.js';
import type { OperationResult } from './orchestrate.js';

type Operation = ScenarioCard['run']['operations'][number];

/**
 * The card's agent actions operation `op` goes through that the build `built` declares none of, or `undefined` when it
 * declares one, when the card routes the operation through no action, or when the artifact cannot be read.
 *
 * The card's routes are those the persona grant check reads (`designedRoutes` in `score/scenario-tags.ts`): the action
 * the operation names (`via`), or, where the write waits on a person's confirmation, the card's confirm-gated actions on
 * the operation's object. Another card action on that object is no route: an update no `via` names may be made without one.
 */
export function neverBuiltActions(built: unknown, card: Pick<ScenarioCard, 'run'>, op: Operation): string[] | undefined {
  if (built === undefined) return undefined;
  const routes =
    op.via !== undefined
      ? [op.via]
      : op.outcome.kind === 'pending_confirmation'
        ? (card.run.agentActions ?? []).filter((a) => a.confirm && a.object === op.object).map((a) => a.name)
        : [];
  if (routes.length === 0) return undefined;
  try {
    const declared = readArtifactFacts(built).actions.filter((a) => a.object === op.object).map((a) => String(a.action.name));
    return routes.some((r) => declared.includes(r)) ? undefined : routes;
  } catch {
    return undefined;
  }
}

/**
 * Whether the missing action is why a missed operation missed: the build declares none of its routes
 * ({@link OperationResult.neverBuilt}), no turn of it errored, and the agent wrote nothing. An agent that wrote the wrong
 * thing, or wrote without asking, missed by what it did.
 */
export function missedForNeverBuilt(o: OperationResult): boolean {
  if (o.neverBuilt === undefined || o.error !== undefined || o.confirmTurn?.error !== undefined) return false;
  return o.observation !== undefined && (o.observation.writes ?? 0) === 0 && (o.confirmTurn?.observation?.writes ?? 0) === 0;
}

/** ` · 3 missed, 2 of them: action never built`: the Run-operations cell's reason; empty when no miss has it. */
export const neverBuiltText = (t: { passed: number; total: number; neverBuilt?: number }): string =>
  t.neverBuilt ? ` · ${t.total - t.passed} missed, ${t.neverBuilt} of them: action never built` : '';
