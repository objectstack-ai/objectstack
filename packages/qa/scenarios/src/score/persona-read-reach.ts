// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether a read a persona's set grants reaches any seeded row of the object,
 * as far as the artifact and the card can say: the row half of the
 * `persona-grant:<persona>:<object>:read` Build check (`gradePersonaGrants` in
 * `scenario-tags.ts`), whose object grant alone says nothing about the rows.
 *
 * Read off the platform, not guessed:
 *
 *  - the sharing service narrows a member's read to the rows it owns (and
 *    those shared with it) only on an object whose org-wide default is
 *    private (`effectiveSharingModel`, plugin-sharing: an object that declares
 *    none is private too) and that has an owner (`ownership` is `user`). On
 *    any other object the grant reaches every row;
 *  - View All or Modify All on the object (`holdsSuperuserBypass`,
 *    `@objectstack/core`) or a read depth of `org` (`readScope`) lifts that
 *    narrowing: the grant reaches every row;
 *  - otherwise the persona reads the rows it owns. The runner loads each seed
 *    row owned by the persona the card makes its owner (`rowOwner`), the
 *    admin when the row names no persona, so the seeded rows the persona owns
 *    are counted from the card. None ⇒ not reached: whether the persona reads
 *    any row (a share, a sharing rule the build declares) depends on rows and
 *    shares the artifact does not carry, which only the run can observe.
 *
 * A row policy that narrows a read further is not read here: it can only
 * take rows away. A card that seeds no row of the object, or an artifact
 * that does not carry the object, is answered `reached`: there is nothing to
 * judge, and the grant check answers what it can.
 */

import { holdsSuperuserBypass } from '@objectstack/core';
import { defaultVisibilityOf, defaultVisibilityReach } from '@objectstack/spec/data';

import { rowOwner } from '../row-owner.js';
import type { ScenarioArtifactCard } from './scenario-tags.js';

type Bag = Record<string, unknown>;

const isBag = (value: unknown): value is Bag => !!value && typeof value === 'object' && !Array.isArray(value);

/** `reached` with `owned` when only the persona's own seeded rows are reached; not `reached` with the count of seeded rows none of which it owns. */
export type PersonaReadReach = { reached: true; owned?: number } | { reached: false; seeded: number };

/**
 * Does the default visibility of `schema` keep a record to its owner? An "own
 * company" read does not: a run has one company, or none, and there it is
 * everyone's.
 */
export const defaultKeepsReadsToOwner = (schema: Bag): boolean => defaultVisibilityReach(defaultVisibilityOf(schema)).read === 0;

export function personaReadReach(card: ScenarioArtifactCard, schema: Bag | undefined, set: Bag, object: string, persona: string): PersonaReadReach {
  if (!schema) return { reached: true };
  if ((schema.ownership ?? 'user') !== 'user' || !defaultKeepsReadsToOwner(schema)) return { reached: true };
  if (holdsSuperuserBypass(set as { objects?: Record<string, unknown> }, object, 'view')) return { reached: true };
  const objects = isBag(set.objects) ? set.objects : {};
  const entry = objects[object] ?? objects['*'];
  if (isBag(entry) && entry.readScope === 'org') return { reached: true };
  const rows = card.run.seed?.[object] ?? [];
  if (rows.length === 0) return { reached: true };
  const owned = rows.filter((row) => rowOwner(card, object, row) === persona).length;
  return owned > 0 ? { reached: true, owned } : { reached: false, seeded: rows.length };
}
