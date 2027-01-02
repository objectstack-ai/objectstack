// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47973 — the names of an item in a package that can be written,
 * where that package stores a translation of them too. An app installed as an
 * editable copy stores every language it shipped with, its source language
 * included, and readers are served the translation: a rename that changed the
 * document alone was read by nobody.
 *
 * An editor keeps the document as stored and the translations typed since
 * ({@link HeldBuffer}). It draws {@link shownHeld}, the document with the texts
 * readers of the author's language see, and {@link editHeld} takes an edit of
 * that apart again:
 *
 *  - a text left as shown changes nothing, so a translation never becomes the
 *    stored text;
 *  - a text typed in another language than the source language is that
 *    language's translation, and the stored text stays;
 *  - a text typed in the source language is both;
 *  - a text with no stored translation in that language is the document's own,
 *    as before, and so is one stored as an inline map of languages;
 *  - a part given another key takes its translation with it.
 *
 * The design mode's editors stage the document itself, and their Save splits
 * it once ({@link splitStagedHeld}).
 *
 * {@link writeHeldTexts} then changes each translation in the item that holds
 * it (`planTranslationItems`). An installed app that is not a copy is not
 * edited here: its names go through its customization package
 * (`itemTextTranslation.ts`, `studio-design/itemTextBuffer.ts`).
 *
 * @module
 */

import { fetchDeploymentLocales, labelLanguageOf, type DeploymentLocales } from '../layout/designModeMenuSave.js';
import * as React from 'react';
import { formatMetadataError } from '@object-ui/data-objectstack';
import { clearLocalized, pickLocalized, useObjectTranslation } from '@object-ui/i18n';
import { languageName } from './metadata-admin/inspectors/fieldDisplayTranslation.js';
import { tFormat, translateMetadataType, type SupportedLocale } from './metadata-admin/i18n.js';
import { isRecord, isTextItemType, mapItemTexts, textKey, translationNodePath, withTextEdits, type TextPath } from './itemTextSlots.js';
import {
  planTranslationItems,
  storedTextAt,
  translationItemName,
  translationItemsIn,
  writeTranslationItem,
  type TranslationItemClient,
  type TranslationItemTexts,
  type TranslationText,
} from './metadata-admin/translationItemWrite.js';

type ItemDocument = Record<string, unknown>;
type MapText = (path: TextPath, value: unknown) => unknown;

/** The texts of the types `itemTextSlots.ts` does not list, by property. */
const OWN_TEXTS: Readonly<Record<string, readonly string[]>> = {
  object: ['label', 'pluralLabel', 'description'],
  app: ['label', 'description'],
  action: ['label', 'description', 'confirmText', 'successMessage', 'disabledReason', 'submitText', 'cancelText'],
};

/**
 * Where the item's texts stand in a translation item, or `null` for a type this
 * module does not edit. A view is one: its editor's document is not the stored one.
 */
export function heldTextNode(type: string, name: string, doc: ItemDocument): TextPath | null {
  if (type === 'view') return null;
  if (isTextItemType(type)) return translationNodePath(type, name, doc);
  if (type === 'object') return ['objects', name];
  if (type === 'app') return ['apps', name];
  if (type !== 'action') return null;
  return typeof doc.objectName === 'string' && doc.objectName ? ['objects', doc.objectName, '_actions', name] : ['globalActions', name];
}

/** `doc` with `key` set, or taken off for `undefined`; `doc` itself when nothing changes. */
function withKey(doc: ItemDocument, key: string, value: unknown): ItemDocument {
  if (doc[key] === value) return doc;
  if (value !== undefined) return { ...doc, [key]: value };
  const { [key]: _was, ...rest } = doc;
  return rest;
}

/** The labels of an app's menu entries and areas, each translated by its id at any depth. */
function mapMenuTexts(entries: unknown, text: MapText): unknown {
  if (!Array.isArray(entries)) return entries;
  let changed = false;
  const out = entries.map((entry: unknown) => {
    if (!isRecord(entry)) return entry;
    let next = entry;
    if (typeof entry.id === 'string' && entry.id) next = withKey(next, 'label', text(['navigation', entry.id, 'label'], entry.label));
    for (const list of ['children', 'navigation']) next = withKey(next, list, mapMenuTexts(entry[list], text));
    if (next !== entry) changed = true;
    return next;
  });
  return changed ? out : entries;
}

/** The texts of the actions an object carries in its own document. */
function mapActionTexts(actions: unknown, text: MapText): unknown {
  if (!Array.isArray(actions)) return actions;
  let changed = false;
  const out = actions.map((action: unknown) => {
    if (!isRecord(action) || typeof action.name !== 'string' || !action.name) return action;
    let next = action;
    for (const key of OWN_TEXTS.action!) next = withKey(next, key, text(['_actions', action.name, key], action[key]));
    if (next !== action) changed = true;
    return next;
  });
  return changed ? out : actions;
}

/** `doc` with the value `text` answers in place of each of its texts; `doc` itself when none changes. */
function mapTexts(type: string, doc: ItemDocument, text: MapText): ItemDocument {
  if (isTextItemType(type)) return mapItemTexts(type, doc, text);
  let next = doc;
  for (const key of OWN_TEXTS[type] ?? []) next = withKey(next, key, text([key], doc[key]));
  if (type === 'object') next = withKey(next, 'actions', mapActionTexts(doc.actions, text));
  if (type === 'app') for (const list of ['navigation', 'areas']) next = withKey(next, list, mapMenuTexts(doc[list], text));
  return next;
}

/** Every text of `doc`, by `textKey`. */
function textsOf(type: string, doc: ItemDocument): Map<string, unknown> {
  const out = new Map<string, unknown>();
  mapTexts(type, doc, (path, value) => {
    const key = textKey(path);
    if (!out.has(key)) out.set(key, value);
    return value;
  });
  return out;
}

/** Whether a translation can stand in for `value`: a plain string, or none. */
const isPlain = (value: unknown): value is string | null | undefined => value === undefined || value === null || typeof value === 'string';

/** The texts a package stores of one item in the author's language. */
export interface HeldTexts {
  readonly type: string;
  readonly name: string;
  /** The package whose translation items hold them. */
  readonly packageId: string;
  /** The deployment's code of that language, and whether it is the source language. */
  readonly locale: string;
  readonly source: boolean;
  /** Where the item's texts stand in a translation item. */
  readonly node: TextPath;
  /** The text at each path below {@link node}, or `undefined` where none is stored. */
  readonly at: (path: TextPath) => string | undefined;
}

/** Read what the package `packageId`, which can be written, stores of the item `doc` in `language`; `null` for a package with no translation. */
export async function readHeldTexts(
  client: Pick<TranslationItemClient, 'list'>,
  item: { readonly type: string; readonly name: string; readonly packageId: string; readonly language: string; readonly doc: ItemDocument },
  readLocales: () => Promise<DeploymentLocales | null> = fetchDeploymentLocales,
): Promise<HeldTexts | null> {
  const node = heldTextNode(item.type, item.name, item.doc);
  return node && heldTextsAt(item, node, await readStoredTexts(client, item.packageId, item.language, readLocales));
}

/** The translation items a package stores in one language. */
interface StoredTexts {
  readonly locale: string;
  readonly source: boolean;
  readonly items: Awaited<ReturnType<typeof translationItemsIn>>;
}

async function readStoredTexts(
  client: Pick<TranslationItemClient, 'list'>,
  packageId: string,
  language: string,
  readLocales: () => Promise<DeploymentLocales | null> = fetchDeploymentLocales,
): Promise<StoredTexts | null> {
  const rows = (await client.list('translation', { packageId })).filter((row) => isRecord(row) && typeof row.locale === 'string');
  if (rows.length === 0) return null;
  const { locale, source } = labelLanguageOf(language, await readLocales());
  return { locale, source, items: await translationItemsIn({ list: async () => rows }, packageId, locale) };
}

/** The texts of the item at `node` of what its package stores. */
function heldTextsAt(item: { readonly type: string; readonly name: string; readonly packageId: string }, node: TextPath, stored: StoredTexts | null): HeldTexts | null {
  if (!stored) return null;
  const { type, name, packageId } = item;
  const { locale, source, items } = stored;
  return { type, name, packageId, locale, source, node, at: (path) => storedTextAt(items, [...node, ...path]) };
}

/** The translations typed and not saved yet, by `textKey` below the item's node; `null` drops one. */
export type PendingTexts = ReadonlyMap<string, { readonly path: TextPath; readonly text: string | null }>;

export const NO_PENDING_TEXTS: PendingTexts = new Map();

/** An item under edit: its document as it will be stored, and its pending translations. */
export interface HeldBuffer {
  readonly doc: ItemDocument;
  readonly pending: PendingTexts;
}

/** The translation readers will be served at `path`: the one typed, `''` once emptied, else the one stored. */
function textAt(held: HeldTexts, pending: PendingTexts, path: TextPath): string | undefined {
  const typed = pending.get(textKey(path));
  return typed ? typed.text ?? '' : held.at(path);
}

/** The document as readers of the author's language are served it: each translation in place of the text it covers. */
export function shownHeld({ doc, pending }: HeldBuffer, held: HeldTexts | null): ItemDocument {
  if (!held) return doc;
  return mapTexts(held.type, doc, (path, value) => (isPlain(value) ? textAt(held, pending, path) ?? value : value));
}

const sameText = (a: unknown, b: unknown): boolean => (a ?? '') === (b ?? '');
const asEdit = (value: string | null | undefined): string | null => (value?.trim() ? value : null);

/** `buffer` after an edit that made `edited` of {@link shownHeld}. */
export function editHeld(buffer: HeldBuffer, edited: ItemDocument, held: HeldTexts | null): HeldBuffer {
  if (!held) return { ...buffer, doc: edited };
  const stored = textsOf(held.type, buffer.doc);
  const shown = textsOf(held.type, shownHeld(buffer, held));
  const now = textsOf(held.type, edited);
  const pending = new Map(buffer.pending);
  const stage = (path: TextPath, text: string | null) => {
    // Typed back to what is stored: nothing to write.
    if ((held.at(path) ?? null) === text) pending.delete(textKey(path));
    else pending.set(textKey(path), { path, text });
  };
  /** The part whose key alone this edit changed from the one `path` names, by the text it still shows. */
  const movedFrom = (path: TextPath, value: unknown): string | undefined => {
    if (!value) return undefined;
    for (const [key, text] of shown) {
      if (now.has(key) || text !== value) continue;
      const was = JSON.parse(key) as string[];
      if (was.length !== path.length || was.filter((part, at) => part !== path[at]).length !== 1 || was[was.length - 1] !== path[path.length - 1]) continue;
      if (textAt(held, buffer.pending, was) !== undefined && isPlain(stored.get(key))) return key;
    }
    return undefined;
  };
  const doc = mapTexts(held.type, edited, (path, value) => {
    const key = textKey(path);
    if (!isPlain(value)) return value;
    if (!stored.has(key)) {
      const from = movedFrom(path, value);
      if (from === undefined) return value;
      stage(path, asEdit(value));
      return stored.get(from);
    }
    const own = stored.get(key);
    if (!isPlain(own) || textAt(held, buffer.pending, path) === undefined) return value;
    if (sameText(value, shown.get(key))) return own;
    stage(path, asEdit(value));
    return held.source ? value : own;
  });
  for (const key of pending.keys()) if (!textsOf(held.type, doc).has(key)) pending.delete(key);
  return { doc, pending };
}

/**
 * The text typed over `opened` in `language`, or `undefined` where it was not
 * touched or is an inline map of its own. The label boxes write one typed
 * over a shown translation as a map (`writtenLabel`): the opened text as its
 * `default`, and the new one under the language.
 */
function typedOver(opened: unknown, edited: unknown, language: string): string | null | undefined {
  if (!isPlain(opened)) return undefined;
  if (isPlain(edited)) return sameText(opened, edited) ? undefined : asEdit(edited);
  if (!isRecord(edited) || edited.default !== opened || clearLocalized(edited, language) === edited) return undefined;
  if (Object.keys(edited).length > 2) return undefined;
  return asEdit(pickLocalized(edited, language));
}

/** `edited`, staged over the document `opened` with its names typed in `language`, as {@link editHeld} would leave it. */
export function splitStagedHeld(
  docs: { readonly opened: ItemDocument; readonly edited: ItemDocument; readonly language: string },
  held: HeldTexts | null,
): HeldBuffer {
  if (!held) return { doc: docs.edited, pending: NO_PENDING_TEXTS };
  const opened = textsOf(held.type, docs.opened);
  const pending = new Map<string, { path: TextPath; text: string | null }>();
  const doc = mapTexts(held.type, docs.edited, (path, value) => {
    const key = textKey(path);
    if (!opened.has(key) || held.at(path) === undefined) return value;
    const text = typedOver(opened.get(key), value, docs.language);
    if (text === undefined) return value;
    pending.set(key, { path, text });
    return held.source ? (text ?? (value === '' ? '' : undefined)) : opened.get(key);
  });
  return { doc, pending };
}

/**
 * `pending` as the item was saved: a name typed in the source language is the
 * item's own too, and where somebody else had given it another one, the
 * author may have taken theirs (ADR-0171 D5). Readers are served that one then.
 */
export function textsAsSaved(saved: ItemDocument, pending: PendingTexts, held: HeldTexts): PendingTexts {
  if (!held.source) return pending;
  const texts = textsOf(held.type, saved);
  return new Map([...pending].map(([key, { path }]) => [key, { path, text: asEdit(texts.get(key) as string | undefined) }]));
}

/** Whether every pending text typed in the source language is the one `saved` holds too: a refused save keeps both back. */
export function pendingMatches(saved: ItemDocument, pending: PendingTexts, held: HeldTexts): boolean {
  if (!held.source) return true;
  const texts = textsOf(held.type, saved);
  return [...pending].every(([key, { text }]) => sameText(asEdit(texts.get(key) as string | undefined), text));
}

/** Write `pending` in the package `target`, and publish it: each text in the item that holds it. */
export async function writeHeldTexts(
  client: TranslationItemClient,
  target: string,
  held: HeldTexts,
  pending: PendingTexts,
  said: TranslationItemTexts,
): Promise<void> {
  if (pending.size === 0) return;
  const texts: TranslationText[] = [...pending.values()].map(({ path, text }) => ({ path: [...held.node, ...path], text }));
  const own = { name: translationItemName(held.name, held.type, held.locale), locale: held.locale };
  for (const item of await planTranslationItems(client, target, own, texts)) {
    await writeTranslationItem(
      {
        name: item.name,
        locale: item.locale,
        apply: (stored) => withTextEdits(stored, [], item.texts.map(({ path, text }) => [path, text] as const)),
      },
      target,
      said,
      { client },
    );
  }
}

/**
 * {@link readHeldTexts} for an open item, read again when `reads` changes;
 * `null` until it is read, where it cannot be, and for an item that
 * `packageId` does not name a writable package of.
 */
export function useHeldTexts(options: HeldTextsOptions): HeldTexts | null {
  return useHeldRead(options).held;
}

interface HeldTextsOptions {
  readonly client: Pick<TranslationItemClient, 'list'>;
  readonly type: string;
  readonly name: string;
  readonly packageId: string | null | undefined;
  readonly doc: ItemDocument;
  readonly reads: number;
}

/** What is known of the texts of an open item: read, still `reading`, or not read for the reason `unread`. */
interface HeldRead {
  readonly held: HeldTexts | null;
  readonly reading: boolean;
  readonly unread: unknown;
}

function useHeldRead(options: HeldTextsOptions): HeldRead {
  const { client, type, name, packageId, doc, reads } = options;
  const { language } = useObjectTranslation();
  // An action's place follows the object its document names, which an edit can
  // change: it is looked up again in what was read, never read again for it.
  const node = JSON.stringify(name ? heldTextNode(type, name, doc) : null);
  const asked = !!packageId && !!language && node !== 'null';
  const of = JSON.stringify([type, name, packageId, language]);
  const [read, setRead] = React.useState<{ readonly of: string; readonly stored: StoredTexts | null; readonly unread: unknown } | null>(null);
  React.useEffect(() => {
    if (!asked || !packageId) return;
    let live = true;
    void readStoredTexts(client, packageId, language).then(
      (stored) => {
        if (live) setRead({ of, stored, unread: null });
      },
      (err: unknown) => {
        // A later read that fails leaves the page as it is, with what was typed on it.
        if (live) setRead((prev) => (prev?.of === of && !prev.unread ? prev : { of, stored: null, unread: err ?? new Error('translation') }));
      },
    );
    return () => {
      live = false;
    };
  }, [client, packageId, language, asked, of, reads]);
  const known = asked && read?.of === of ? read : null;
  const stored = known?.stored ?? null;
  const held = React.useMemo(
    () => (packageId ? heldTextsAt({ type, name, packageId }, JSON.parse(node) as TextPath, stored) : null),
    [type, name, packageId, node, stored],
  );
  return { held, reading: asked && !known, unread: known?.unread ?? null };
}

/** Whether a translation stands in for one of `doc`'s texts, those `which` picks when given. */
export function holdsTexts(doc: ItemDocument, held: HeldTexts | null, which: (path: TextPath) => boolean = () => true): boolean {
  if (!held) return false;
  let found = false;
  mapTexts(held.type, doc, (path, value) => {
    if (isPlain(value) && which(path) && held.at(path) !== undefined) found = true;
    return value;
  });
  return found;
}

/** What a page says in place of the names of `name` when their translations could not be read. */
export function textsUnreadSentence(name: string, err: unknown, locale: SupportedLocale): string {
  const type = translateMetadataType('translation', locale, 'translation');
  return tFormat('engine.edit.loadFailed', locale, { type, name, message: formatMetadataError(err) });
}

/** The line an editor says over the names it edits: the language they are in, or `null` where an edit changes the name itself. */
export function useHeldTextNote(shown: boolean, held: HeldTexts | null, locale: SupportedLocale): string | null {
  const { language } = useObjectTranslation();
  if (!shown || !held || held.source) return null;
  return tFormat('designer.field.translatedIn', locale, { language: languageName(held.locale, language || held.locale) });
}

/**
 * The translations pending for the item a page edits, beside the document it
 * keeps itself: what the page draws, and an edit of that taken apart
 * ({@link editHeld}). Another item, language or `generation` starts with none.
 */
export function useHeldEdits(options: HeldTextsOptions & { readonly generation?: number }): {
  readonly held: HeldTexts | null;
  /**
   * Whether the texts are still read, and why they could not be. Until they
   * are, a page lets no name be typed: a translation typed over the stored
   * text, before the page knew of one, became the item's own name.
   */
  readonly reading: boolean;
  readonly unread: unknown;
  readonly pending: PendingTexts;
  /** The document to draw for `options.doc`. */
  readonly shown: ItemDocument;
  /** Take `edited`, made from `shown` of `doc`, apart: the pending translations are kept here, the document is answered, and the one to draw for it. */
  readonly edit: (doc: ItemDocument, edited: ItemDocument) => { readonly doc: ItemDocument; readonly shown: ItemDocument };
  readonly cancel: () => void;
  /** Write what is pending, as `saved`, the document the item was saved as, holds it; nothing for what was typed since. */
  readonly save: (client: TranslationItemClient, said: TranslationItemTexts, saved?: ItemDocument | null) => Promise<void>;
} {
  const { type, name, packageId, doc } = options;
  const { held, reading, unread } = useHeldRead(options);
  const { language } = useObjectTranslation();
  const of = JSON.stringify([type, name, packageId, language, options.generation]);
  const [buffer, setBuffer] = React.useState<{ of: string; pending: PendingTexts }>({ of, pending: NO_PENDING_TEXTS });
  const pending = buffer.of === of ? buffer.pending : NO_PENDING_TEXTS;
  // Two edits in one event build on each other.
  const latest = React.useRef(pending);
  React.useLayoutEffect(() => {
    latest.current = pending;
  });
  const keep = React.useCallback(
    (next: PendingTexts) => {
      latest.current = next;
      setBuffer({ of, pending: next });
    },
    [of],
  );
  const edit = React.useCallback(
    (from: ItemDocument, edited: ItemDocument) => {
      const next = editHeld({ doc: from, pending: latest.current }, edited, held);
      if (next.pending !== latest.current) keep(next.pending);
      return { doc: next.doc, shown: shownHeld(next, held) };
    },
    [held, keep],
  );
  const cancel = React.useCallback(() => keep(NO_PENDING_TEXTS), [keep]);
  const save = React.useCallback(
    async (client: TranslationItemClient, said: TranslationItemTexts, saved?: ItemDocument | null) => {
      const sent = latest.current;
      if (!held || sent.size === 0) return;
      await writeHeldTexts(client, held.packageId, held, saved ? textsAsSaved(saved, sent, held) : sent, said);
      keep(new Map([...latest.current].filter(([key, text]) => sent.get(key) !== text)));
    },
    [held, keep],
  );
  const shown = React.useMemo(() => shownHeld({ doc, pending }, held), [doc, pending, held]);
  return { held, reading, unread, pending, shown, edit, cancel, save };
}
