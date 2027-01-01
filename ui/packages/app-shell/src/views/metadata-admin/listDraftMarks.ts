// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The metadata list's 「有未发布的改动」 mark (objectstack#36898, epic
 * objectstack#36890 decisions 2 and 14): a listed item with a pending draft
 * on the existing ledger, `GET /api/v1/meta/_drafts`, whoever wrote it and
 * whenever — a draft that existed before the list drew marks is marked too.
 *
 * ## The ledger
 *
 * Read through the list's own metadata client (`listDrafts`, the read the
 * client's draft reads already ask first), so it is scoped exactly as the
 * list's items are. Re-read with the list, which reads again on the publish
 * pulse (`listRefreshPulse.ts`), so a publish takes the mark away from
 * whichever door it came. The list may sit outside
 * Studio's `StudioPendingDraftsContext` (Setup's lists do), and that
 * context's rows carry no package or bundle member, so the list does not
 * read it.
 *
 * A ledger that cannot be read (no authoring grant, a kernel without drafts)
 * marks nothing: the list does not know, and says nothing.
 *
 * ## AI or a person
 *
 * Who drafted it is the draft's own per-key provenance (`draftChanges`, the
 * strict draft read), judged by the rule the item pages' AI line uses
 * (`StudioAiDraftNotice`, `isAgentDraftSurface`): a draft with any entry
 * written by the AI copilot or through the MCP build door is the AI's; any
 * other draft — a person's, one that recorded no provenance, or one whose
 * read failed — carries the plain mark. The draft of each marked item of the
 * type is read once per ledger read.
 *
 * ## Which row
 *
 * A ledger row marks a listed row of the same type (stored spellings folded
 * as every `/meta` reader folds them) and name; where both name a package,
 * the same app's — a base and its `.custom` pair are one app, since an edit
 * to a code-shipped item is drafted into the pair (`appPackageOf`); where
 * both name a bundle member, the same member.
 *
 * ## A draft that no row is there for
 *
 * objectstack#47294 — the list read answers published items only, so an item
 * that was saved as a draft and never published is on the ledger alone. It is
 * a row too ({@link ListDrafts.unlisted}), drawn from its draft's body.
 */

import * as React from 'react';
import { canonicalMetaUrlType } from '@objectstack/spec/browser-safe';
import { extractDraftBody, readDraftChanges, type DraftChange, type MetadataClient } from '@object-ui/data-objectstack';
import { appPackageOf } from '../../preview/usePendingDrafts.js';
import { isAgentDraftSurface } from '../studio-design/StudioDraftMark.js';

/** The mark a row carries: an AI tool's unpublished draft, or anyone else's. */
export type ListDraftMarkKind = 'ai' | 'human';

/** A ledger row, as far as matching reads it. */
export interface ListDraftEntry {
  type: string;
  name: string;
  packageId: string | null;
  member?: string;
}

/** What the list knows of a row, for matching it to a ledger row. */
export interface ListDraftRow {
  name: string;
  packageId?: string;
  member?: string;
}

/** The kind a draft's provenance gives: `ai` when any entry is an AI tool's. */
export function draftMarkKindOf(changes: readonly DraftChange[] | null | undefined): ListDraftMarkKind {
  return (changes ?? []).some((change) => isAgentDraftSurface(change.by)) ? 'ai' : 'human';
}

function samePackage(entry: string | null, row: string | undefined): boolean {
  if (!entry || !row || row === 'sys_metadata') return true;
  return appPackageOf(entry) === appPackageOf(row);
}

/** The ledger row that marks `row` of `type`, or `null` — see the module docblock. */
export function draftEntryOf<E extends ListDraftEntry>(entries: readonly E[], type: string, row: ListDraftRow): E | null {
  return (
    entries.find(
      (entry) =>
        entry.name === row.name &&
        canonicalMetaUrlType(entry.type) === type &&
        (!entry.member || !row.member || entry.member === row.member) &&
        samePackage(entry.packageId, row.packageId),
    ) ?? null
  );
}

/** A ledger row of the list's type, with what its own draft read answered. */
export interface JudgedDraft extends ListDraftEntry {
  kind: ListDraftMarkKind;
  /** When the draft was last saved, as the ledger says it. */
  updatedAt?: string;
  /** The draft's body, with its load-time findings; `null` when its read failed. */
  body: Record<string, unknown> | null;
  diagnostics?: unknown;
}

/** What the ledger says about one type's list. */
export interface ListDrafts {
  /** The row's mark; `null` for a row with no pending draft. */
  markOf: (row: ListDraftRow) => ListDraftMarkKind | null;
  /** The drafts of the type that none of `rows` is: never published (objectstack#47294). */
  unlisted: (rows: readonly ListDraftRow[]) => JudgedDraft[];
  /** `false` until the ledger has answered for this type, or could not be read. */
  settled: boolean;
}

/** The entries that no listed row answers for — see the module docblock. */
export function unlistedDrafts<E extends ListDraftEntry>(entries: readonly E[], type: string, rows: readonly ListDraftRow[]): E[] {
  if (entries.length === 0) return [];
  const named = new Set(entries.map((entry) => entry.name));
  const listed = new Set<E>();
  for (const row of rows) {
    if (!named.has(row.name)) continue;
    for (const entry of entries) if (draftEntryOf([entry], type, row)) listed.add(entry);
  }
  return entries.filter((entry) => !listed.has(entry));
}

/** The item a never-published draft's row draws: its body, under the ledger's own name, package and member. */
export function unlistedDraftItem(draft: JudgedDraft, primaryKey: string, memberField: string | undefined): Record<string, unknown> {
  return {
    [primaryKey]: draft.name,
    ...(memberField && draft.member ? { [memberField]: draft.member } : {}),
    ...draft.body,
    name: draft.name,
    ...(draft.packageId ? { _packageId: draft.packageId } : {}),
  };
}

/**
 * The pending drafts of `type`'s list: each row's mark, and the drafts no row
 * is there for. `refreshKey` re-reads the ledger with the list.
 */
export function useListDraftMarks(
  client: MetadataClient,
  type: string,
  refreshKey: unknown,
): ListDrafts {
  const [judged, setJudged] = React.useState<{ type: string; entries: JudgedDraft[] } | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      let ofType: Array<ListDraftEntry & { updatedAt?: string | null }>;
      try {
        ofType = (await client.listDrafts()).filter((entry) => canonicalMetaUrlType(entry.type) === type);
      } catch {
        ofType = [];
      }
      const entries = await Promise.all(
        ofType.map(async ({ updatedAt, ...entry }): Promise<JudgedDraft> => {
          const header = { ...entry, ...(updatedAt ? { updatedAt } : {}) };
          try {
            const answer = await client.getDraft(type, entry.name, {
              ...(entry.packageId ? { packageId: entry.packageId } : {}),
              ...(entry.member ? { member: entry.member } : {}),
            });
            const served = (answer as { item?: { _diagnostics?: unknown } | null } | null)?.item;
            return {
              ...header,
              kind: draftMarkKindOf(readDraftChanges(answer)),
              body: extractDraftBody(answer),
              ...(served?._diagnostics ? { diagnostics: served._diagnostics } : {}),
            };
          } catch {
            return { ...header, kind: 'human', body: null };
          }
        }),
      );
      if (!cancelled) setJudged({ type, entries });
    })();
    return () => {
      cancelled = true;
    };
  }, [client, type, refreshKey]);

  const settled = judged?.type === type;
  const entries = settled ? judged.entries : NONE;
  return React.useMemo(
    () => ({
      markOf: (row) => draftEntryOf(entries, type, row)?.kind ?? null,
      unlisted: (rows) => unlistedDrafts(entries, type, rows),
      settled,
    }),
    [entries, type, settled],
  );
}

const NONE: readonly JudgedDraft[] = [];
