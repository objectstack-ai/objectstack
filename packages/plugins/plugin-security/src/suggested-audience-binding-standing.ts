// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether an accepted audience-binding suggestion is in force, and why not
 * (ADR-0090 D5/D7) — what the suggestion list says beside the decision on
 * record (objectstack#45238).
 *
 * A row records the DECISION. What `everyone` holds is the derived definition,
 * and the derivation judges an accepted set again each time it runs: an app
 * upgrade that adds a forbidden bit, drops `isDefault` or no longer ships the
 * set leaves the row accepted and the set out. The derivation logs its reason
 * (`readAcceptedEveryoneSets`); this module puts the same verdict on the row,
 * as a code a client words in its own language.
 *
 * It judges nothing itself. The cause comes from the derivation's own reading,
 * so the row and the log line never disagree.
 */

import type { AnchorForbiddenBit } from '@objectstack/spec/security';

/**
 * Why the derivation leaves an accepted set out of the `everyone` definition.
 *
 * - `forbidden_bit` — the set now carries `bit`, which the anchor forbids
 *   (ADR-0090 D7): the first one the high-risk gate names.
 * - `not_default` — the set no longer declares `isDefault: true`.
 * - `not_served` — the security catalog serves no set of that name: its
 *   package is uninstalled or disabled, or no longer ships it.
 * - `other_package` — the name is declared by `package_id` now, or by no
 *   package (`null`), not by the package the acceptance names.
 * - `name_refused` — the accepted set is gone and the name has another holder,
 *   or several: ADR-0150 D3 reads none of them in its place.
 */
export type AcceptanceNotInForce =
  | { kind: 'forbidden_bit'; bit: AnchorForbiddenBit }
  | { kind: 'not_default' }
  | { kind: 'not_served' }
  | { kind: 'other_package'; package_id: string | null }
  | { kind: 'name_refused' };

/** What the derivation and the definition say now, as {@link withAcceptanceStanding} reads them. */
export interface EveryoneStanding {
  /** The accepted sets the derivation takes, by name. */
  accepted: readonly string[];
  /** The ones it leaves out, each naming the row that accepted it. */
  withheld: ReadonlyArray<{ suggestionId?: string; cause: AcceptanceNotInForce }>;
  /** The sets the `everyone` definition names: what the authorization resolver reads. */
  definitionSets: ReadonlySet<string>;
}

/**
 * `row`, an acceptance, with `in_force` and — when the derivation left it out —
 * `not_in_force`, its cause.
 *
 * `in_force` is asked of the DEFINITION. A withheld set the definition still
 * names is in force, because the deployment's baseline gives it, with two
 * exceptions. The name may be there for another row's acceptance (two packages
 * may each ship a set of one name). And a reference that reaches no set now
 * (`not_served`, `name_refused`) grants nothing, whatever the definition names:
 * switching a package off does not derive `everyone` again, so the definition
 * names its set until the next derivation while the resolver already finds
 * none. `in_force: false` with no cause is an acceptance the
 * derivation takes and the definition does not name yet: the derivation did
 * not complete, and the server log says why.
 */
export function withAcceptanceStanding<R extends Record<string, unknown>>(
  row: R,
  standing: EveryoneStanding,
): R & { in_force: boolean; not_in_force?: AcceptanceNotInForce } {
  const set = String(row.permission_set_name);
  const cause = standing.withheld.find((w) => w.suggestionId !== undefined && w.suggestionId === String(row.id))?.cause;
  const named = standing.definitionSets.has(set);
  if (cause === undefined) return { ...row, in_force: named };
  const reachesNoSet = cause.kind === 'not_served' || cause.kind === 'name_refused';
  if (named && !reachesNoSet && !standing.accepted.includes(set)) return { ...row, in_force: true };
  return { ...row, in_force: false, not_in_force: cause };
}
