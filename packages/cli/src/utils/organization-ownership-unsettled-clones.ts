// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The clones an interrupted ceremony left with their declaration still on.
 *
 * `declared-webhooks` and `declared-rule-copies` turn an edited copy of a
 * declared item into the administrator's own item under a new name, and switch
 * the declaration off. An earlier release renamed first and switched second.
 * On MySQL the switch then failed, so the database holds the clone, no copy
 * under the declared name, and no switch row: a re-run found nothing to do and
 * left the declaration on beside its clone. This names those clones, so the
 * re-run writes the switch the stopped run owed.
 */

/** The `name` column's length on `sys_webhook` and `sys_sharing_rule`. */
const NAME_MAX = 100;

/** The `n`th name a clone of `base` is offered: `<base>_custom`, then `_custom_2`, … */
export function cloneNameOf(base: string, n: number): string {
  const suffix = n === 1 ? '_custom' : `_custom_${n}`;
  return `${base.slice(0, NAME_MAX - suffix.length)}${suffix}`;
}

export interface UnsettledClone {
  id: string;
  /** The name the row holds now. */
  clone: string;
  /** The declared name it was cloned from. */
  declared: string;
}

/**
 * The rows of `owned` (the administrator's own) that hold a clone's name of a
 * `candidates` name with no switch row (`switched`). A `declared` name that is
 * itself a clone's name of another is that item's own, never a clone.
 */
export function unsettledClones(
  owned: ReadonlyArray<{ id: string; name: string }>,
  candidates: readonly string[],
  switched: ReadonlySet<string>,
  declared: readonly string[] = candidates,
): UnsettledClone[] {
  const names = new Set(declared);
  const out: UnsettledClone[] = [];
  for (const { id, name } of owned) {
    const suffix = /_custom(?:_([2-9]|[1-9]\d+))?$/.exec(name);
    if (!suffix || names.has(name)) continue;
    const n = suffix[1] ? Number(suffix[1]) : 1;
    const from = candidates.filter((base) => cloneNameOf(base, n) === name);
    // Two declared names cut to one clone name: which one it was is not known, so each is named.
    for (const base of from) if (!switched.has(base)) out.push({ id, clone: name, declared: base });
  }
  return out.sort((a, b) => (`${a.declared} ${a.id}` < `${b.declared} ${b.id}` ? -1 : 1));
}
