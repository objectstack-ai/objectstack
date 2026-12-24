// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43802 — the names of an installed app's item, as Studio's
 * Customize editor (`StudioBundleItemEditor.tsx`) edits them in the session's
 * language.
 *
 * The editor's buffer holds the document as stored, and a stored text is what
 * every language without a translation reads. Beside it stand the texts this
 * language reads instead ({@link ItemTextState.shown}). The settings, the
 * canvas and the preview are handed {@link shownItem}, the document with those
 * texts in place, and {@link editShownItem} takes their edit apart again:
 *
 *  - a name left as shown changes nothing, so a translation never becomes the
 *    stored text;
 *  - a name typed in another language than the source language, or over a
 *    translation the author was shown, is this language's translation
 *    ({@link ItemTextState.edits}) and the stored text stays;
 *  - any other edit, the source language's names included, is the document's.
 *
 * A name stored as an inline map holds one text per language already, and is
 * edited in place. A part added in the edit is stored as typed: it has no text
 * another reader could lose. A part given another key keeps its names: the
 * texts follow it, since the shipped translations are found by the old key.
 *
 * A view keeps a copy of its name in its settings, and the designer's Name box
 * falls back to that copy when the name is empty. The panes are handed the
 * shown name in the copy too, and an edit puts the stored copy back.
 */

import {
  isRecord,
  isTextItemType,
  mapItemTexts,
  textKey,
  textPartsOf,
  type TextItemType,
  type TextPath,
} from '../itemTextSlots.js';

type ItemBody = Record<string, unknown>;

/** The texts of one item in one language, by {@link textKey}. */
export interface ItemTextState {
  /** The text shown in place of the stored one. `''`: the author emptied it. */
  readonly shown: ReadonlyMap<string, string>;
  /** The {@link shown} texts the item's own translation in the customization package holds: served whatever the stored text is. */
  readonly own: ReadonlySet<string>;
  /** What the author changed, for the translation item: `null` drops the text there. */
  readonly edits: ReadonlyMap<string, { readonly path: TextPath; readonly text: string | null }>;
}

export const NO_ITEM_TEXTS: ItemTextState = { shown: new Map(), own: new Set(), edits: new Map() };

/** Whether `value` is a stored text a translation can stand in for: a plain string, or none. */
function isPlain(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === 'string';
}

/** Whether two stored names are the same text; none and an empty one are. */
function sameText(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? '') === JSON.stringify(b ?? '');
}

/** Every name of `doc`, by {@link textKey}. */
function textsOf(type: TextItemType, doc: ItemBody): Map<string, { path: TextPath; value: unknown }> {
  const out = new Map<string, { path: TextPath; value: unknown }>();
  mapItemTexts(type, doc, (path, value) => {
    out.set(textKey(path), { path, value });
    return value;
  });
  return out;
}

/**
 * The texts `served` (the item as the server answers it in this language)
 * shows in place of `published`'s (the same item as stored), for the names
 * that still hold the published text in `stored`: a name changed since has no
 * served counterpart yet. `own` is the item's node in its translation item in
 * the customization package, the pending draft first: its texts are the newest.
 */
export function readItemTexts(
  type: string,
  docs: { readonly stored: ItemBody; readonly published: ItemBody | null; readonly served: ItemBody | null; readonly own: unknown },
): ItemTextState {
  if (!isTextItemType(type)) return NO_ITEM_TEXTS;
  const published = docs.published ? textsOf(type, docs.published) : null;
  const served = docs.served ? textsOf(type, docs.served) : null;
  const shown = new Map<string, string>();
  const own = new Set<string>();
  for (const [key, { path, value }] of textsOf(type, docs.stored)) {
    if (!isPlain(value)) continue;
    const kept = path.reduce<unknown>((node, at) => (isRecord(node) ? node[at] : undefined), docs.own);
    if (typeof kept === 'string' && kept) {
      own.add(key);
      shown.set(key, kept);
      continue;
    }
    if (!published?.has(key) || !sameText(published.get(key)?.value, value)) continue;
    const answer = served?.get(key)?.value;
    if (typeof answer === 'string' && answer && answer !== value) shown.set(key, answer);
  }
  return { shown, own, edits: new Map() };
}

/** Where a view's settings, and the copy of its name in them, stand. */
const VIEW_SETTINGS = ['config', 'list'] as const;
const NAME = textKey(['label']);

/** `stored` with the texts this language reads in place, for the editor's panes. */
export function shownItem(type: string, stored: ItemBody, texts: ItemTextState): ItemBody {
  if (!isTextItemType(type) || texts.shown.size === 0) return stored;
  let next = mapItemTexts(type, stored, (path, value) => (isPlain(value) ? (texts.shown.get(textKey(path)) ?? value) : value));
  const name = texts.shown.get(NAME);
  if (type !== 'view' || name === undefined || !isPlain(stored.label)) return next;
  for (const key of VIEW_SETTINGS) {
    const settings = stored[key];
    if (isRecord(settings) && typeof settings.label === 'string') next = { ...next, [key]: { ...settings, label: name } };
  }
  return next;
}

/** `body`, taken from an edit of {@link shownItem}, with the stored copies of a view's name back in its settings. */
function withStoredCopies(body: ItemBody, stored: ItemBody): ItemBody {
  let next = body;
  for (const key of VIEW_SETTINGS) {
    const settings = body[key];
    if (!isRecord(settings)) continue;
    const had = stored[key];
    const { label: _shown, ...rest } = settings;
    next = { ...next, [key]: isRecord(had) && 'label' in had ? { ...rest, label: had.label } : rest };
  }
  return next;
}

/** Per list, the new key of each part of `next` whose key alone was changed, with the key it had. */
function renamedParts(type: TextItemType, stored: ItemBody, next: ItemBody): Map<string, string> {
  const out = new Map<string, string>();
  for (const { list, key } of textPartsOf(type)) {
    const before = stored[list];
    const after = next[list];
    if (!Array.isArray(before) || !Array.isArray(after) || before.length !== after.length) continue;
    const keyOf = (part: unknown) => (isRecord(part) && typeof part[key] === 'string' ? (part[key] as string) : undefined);
    const had = new Set(before.map(keyOf));
    const has = new Set(after.map(keyOf));
    after.forEach((part, at) => {
      const now = keyOf(part);
      const was = keyOf(before[at]);
      if (now && was && !had.has(now) && !has.has(was)) out.set(textKey([list, now]), was);
    });
  }
  return out;
}

/**
 * `next`, an edit of {@link shownItem}, taken apart into the document to store
 * and this language's texts. `translated`: a name typed in the session's
 * language is a translation (it is not the source language).
 */
export function editShownItem(
  type: string,
  before: { readonly stored: ItemBody; readonly texts: ItemTextState },
  next: ItemBody,
  { translated }: { readonly translated: boolean },
): { readonly stored: ItemBody; readonly texts: ItemTextState } {
  const { stored, texts } = before;
  if (!isTextItemType(type)) return { stored: next, texts };
  const was = textsOf(type, stored);
  const renamed = renamedParts(type, stored, next);
  const shown = new Map(texts.shown);
  const edits = new Map(texts.edits);
  const take = (path: TextPath, value: unknown): unknown => {
    const key = textKey(path);
    const oldKey = path.length === 3 ? renamed.get(textKey([path[0], path[1]])) : undefined;
    const oldPath = oldKey === undefined ? path : [path[0], oldKey, path[2]];
    const oldAt = textKey(oldPath);
    const held = was.get(oldAt);
    if (!held || !isPlain(held.value)) return value;
    const text = texts.shown.get(oldAt);
    if (oldAt !== key && text !== undefined) {
      shown.delete(oldAt);
      edits.set(oldAt, { path: oldPath, text: null });
      shown.set(key, text);
      edits.set(key, { path, text: text || null });
    }
    if (!isPlain(value)) return value;
    if ((value ?? '') === (text ?? held.value ?? '')) return held.value;
    if (!translated && text === undefined) return value;
    const typed = value ?? '';
    shown.set(key, typed);
    edits.set(key, { path, text: typed.trim() ? typed : null });
    return held.value;
  };
  const body = mapItemTexts(type, next, take);
  // The name is this language's: its copy in the settings is as well, and the stored one stays.
  const copied = type === 'view' && shown.has(NAME) && isPlain(next.label);
  return { stored: copied ? withStoredCopies(body, stored) : body, texts: { shown, own: texts.own, edits } };
}

/**
 * `next`, an edit of the stored document itself (the Source tab). A shipped
 * translation answers only while the stored text is the shipped one (the
 * translations guide: "An edit beats the packaged catalog"), so a name changed
 * here is shown as written, unless the customization package translates it.
 */
export function editStoredItem(
  type: string,
  before: { readonly stored: ItemBody; readonly texts: ItemTextState },
  next: ItemBody,
): { readonly stored: ItemBody; readonly texts: ItemTextState } {
  const { stored, texts } = before;
  if (!isTextItemType(type) || texts.shown.size === 0) return { stored: next, texts };
  const was = textsOf(type, stored);
  const now = textsOf(type, next);
  const shown = new Map(texts.shown);
  for (const key of texts.shown.keys()) {
    if (texts.own.has(key) || texts.edits.has(key)) continue;
    if (!now.has(key) || !sameText(was.get(key)?.value, now.get(key)?.value)) shown.delete(key);
  }
  return { stored: next, texts: { ...texts, shown } };
}
