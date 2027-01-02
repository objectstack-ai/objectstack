// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D5] An edit put together with what went live since its editor was
 * opened.
 *
 * An editor of Studio sends the whole document it holds. When the AI pushed
 * the same item meanwhile (`os sync`), that document lacks the change, and a
 * Save would take the change back. So the two are put together first, by the
 * rules the commands merge by (`mergeValues`): where each side changed
 * something else both stay, and the author is asked only about what both
 * changed. Nothing is written before the answer, so an author who goes on
 * editing leaves no draft behind.
 *
 * ⛔ No component and no string here: pages of the running app load this, and
 * load both only when there is something to ask or to say
 * ({@link loadLiveMergeDialog}, {@link sayOnAppPage}).
 *
 * ⛔ And no `import()` of another package in a function here, only of a file
 * beside this one. Most of this package's test files reach this one and
 * few of them merge anything, yet `check:test-source-alias` asks each one
 * that changes to load at its top whatever such an `import()` names.
 */

import type { DraftPin } from './draftVersionGuard.js';

type ItemDocument = Record<string, unknown>;

/** A published document, and the pin of the version it was read at. */
export interface LiveDocument {
  readonly body: ItemDocument;
  readonly pin: DraftPin | null;
}

/** The two ways to put an edit and the live document together. They differ only in what both changed. */
export interface LiveClash {
  readonly ours: ItemDocument;
  readonly theirs: ItemDocument;
}

/** Which side to take where both changed something, or to go on editing. */
export type ClashAnswer = keyof LiveClash | 'cancel';

/** A clash, and the item it is in. */
export interface LiveClashQuestion extends LiveClash {
  readonly type: string;
  readonly name: string;
}

/** Asks the author about a clash. */
export type AskClash = (question: LiveClashQuestion) => Promise<ClashAnswer>;

/** What to send for an edit, and the live version it holds everything of: its publish is pinned to that one. */
export interface PutTogether {
  readonly body: ItemDocument;
  readonly live: LiveDocument;
}

/**
 * `edit`, made on `from`, with what went live since. The edit as it is when
 * nothing did, and when the live document is gone or cannot be read: its
 * publish is pinned to `from` and judged by that, so without such a pin the
 * read's failure is thrown. Null when the author goes on editing.
 */
export async function putTogether(
  from: LiveDocument,
  edit: ItemDocument,
  readNow: () => Promise<LiveDocument>,
  ask: (clash: LiveClash) => Promise<ClashAnswer>,
): Promise<PutTogether | null> {
  const now = await readNow().catch((err: unknown) => {
    if (!from.pin) throw err;
    return null;
  });
  if (!now?.pin || !('ifMatch' in now.pin) || JSON.stringify(now.pin) === JSON.stringify(from.pin)) return { body: edit, live: from };
  const body = await bothOf(from.body, edit, now.body, ask);
  return body && { body, live: now };
}

/** What `edit` and `other` each changed of `from`, in one document; null when both changed one place and the author goes on editing. */
export async function bothOf(from: ItemDocument, edit: ItemDocument, other: ItemDocument, ask: (clash: LiveClash) => Promise<ClashAnswer>): Promise<ItemDocument | null> {
  const { mergeValues } = await import('./mergeRules.js');
  const merged = mergeValues(from, edit, other);
  if (merged) return merged;
  const clash: LiveClash = { ours: mergeValues(from, edit, other, 'ours'), theirs: mergeValues(from, edit, other, 'theirs') };
  const answer = await ask(clash);
  return answer === 'cancel' ? null : clash[answer];
}

/**
 * A Save that holds what went live elsewhere was refused: where the server
 * refused the content, `say` tells what came in. Both put together can
 * contradict each other (one side removed a field, the other lists it), and
 * the author's page shows only what they made of it.
 */
export function refusedTogether(err: unknown, edit: ItemDocument, sent: ItemDocument, say: ((edit: ItemDocument, sent: ItemDocument, refused: true) => void) | undefined): void {
  if (sent !== edit && (err as { status?: unknown } | null)?.status === 422) say?.(edit, sent, true);
}

/** For a page of the running app: the question's dialog and the line on what came in, with their words, which are Studio's. */
export async function loadLiveMergeDialog(language: string) {
  const dialog = await import('./LiveClashDialog.js');
  return { ...dialog, locale: await dialog.loadDialogWords(language) };
}

/** Says on a page of the running app what a Save put into `edit` of what went live meanwhile. */
export async function sayOnAppPage(type: string, edit: ItemDocument, saved: ItemDocument, language: string, refused?: boolean): Promise<void> {
  const { sayWhatCameIn, locale } = await loadLiveMergeDialog(language);
  sayWhatCameIn(type, edit, saved, locale, refused);
}
