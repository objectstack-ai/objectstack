// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Studio → a package's Access group → 访问总览 (objectstack#41283; mockup
 * `ao`), as data: one row per object of the open package.
 *
 * ⛔ Nothing here decides who may use an object. 谁能用 is the server's answer
 * (`client.security.describeAccessOverview`, objectstack#41282: per object,
 * the positions whose holders may read it, computed by the same code as each
 * position's 能做什么 tab), narrowed to the open package's own positions —
 * the Access group shows only the current package (epic ruling, 2026-12-14).
 * The client only labels, orders and narrows.
 *
 * 建议给全体成员 is not access: a suggestion (`isDefault`, ADR-0090 D5) grants
 * nothing until an administrator accepts it in Setup, so the server's answer
 * never carries it. The chip says what the package's own suggested sets name:
 * a set the package suggests that lets its holders read the object.
 */

import { accessLabelOf, isSuggested, orderAccessItems } from './studioAccessModel.js';
import type { StudioAccessItem } from './useStudioAccessSets.js';

/** The server's answer, only the keys read here. */
export interface StudioAccessOverviewAnswer {
  objects: ReadonlyArray<{ object: string; positions: readonly string[] }>;
}

/** The record-sharing defaults the overview names, in the mockup's order. */
export const STUDIO_OVERVIEW_SHARING_MODELS = ['private', 'public_read', 'public_read_write', 'controlled_by_parent'] as const;
export type StudioOverviewSharingModel = (typeof STUDIO_OVERVIEW_SHARING_MODELS)[number];

export interface StudioAccessOverviewRow {
  object: string;
  label: string;
  /** The object's declared default; unset (or unknown) reads as `private` (ADR-0090 D1). */
  sharingModel: StudioOverviewSharingModel;
  /** The package's positions whose holders may read it, per the server, in the list's order. */
  positions: StudioAccessItem[];
  /** One of the package's suggested sets lets its holders read the object. */
  suggested: boolean;
  /** The server's answer does not list the object: it is not published yet. */
  unpublished: boolean;
}

/** An object's declared default sharing, as {@link StudioAccessOverviewRow.sharingModel}. */
export function sharingModelOf(body: Record<string, unknown>): StudioOverviewSharingModel {
  const raw = body.sharingModel;
  return (STUDIO_OVERVIEW_SHARING_MODELS as readonly unknown[]).includes(raw) ? (raw as StudioOverviewSharingModel) : 'private';
}

/** Whether a set's definition lets its holders read `object`. */
export function setReadsObject(set: { body: Record<string, unknown> }, object: string): boolean {
  const objects = set.body.objects;
  if (!objects || typeof objects !== 'object') return false;
  const entry = (objects as Record<string, unknown>)[object];
  return !!entry && typeof entry === 'object' && (entry as { allowRead?: unknown }).allowRead === true;
}

/**
 * The overview's rows: the package's objects by label, each with the
 * package's positions the server says read it, and whether a set the
 * package suggests reads it. `answer` is `null` while it is not known (not
 * read yet, or refused): every row then names no position.
 */
export function studioAccessOverviewRows(
  objects: readonly StudioAccessItem[],
  positions: readonly StudioAccessItem[],
  sets: readonly StudioAccessItem[],
  answer: StudioAccessOverviewAnswer | null,
): StudioAccessOverviewRow[] {
  const ordered = orderAccessItems(positions);
  const served = new Map((answer?.objects ?? []).map((o) => [o.object, new Set(o.positions)]));
  const suggestedSets = sets.filter((s) => isSuggested(s.body));
  return orderAccessItems(objects).map((item) => {
    const readers = served.get(item.name);
    return {
      object: item.name,
      label: accessLabelOf(item),
      sharingModel: sharingModelOf(item.body),
      positions: readers ? ordered.filter((p) => readers.has(p.name)) : [],
      suggested: suggestedSets.some((s) => setReadsObject(s, item.name)),
      unpublished: answer !== null && !readers,
    };
  });
}
