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
  isTranslationDrafted,
  planTranslationItems,
  storedTextAt,
  translationItemName,
  translationItemsIn,
  writeTranslationItem,
  type TranslationItemClient,
  type TranslationItemTexts,
  type TranslationItemWrite,
  type TranslationText,
} from './metadata-admin/translationItemWrite.js';

type ItemDocument = Record<string, unknown>;
type MapText = (path: TextPath, value: unknown) => unknown;

/** The texts of the types `itemTextSlots.ts` does not list, by property. */
const OWN_TEXTS: Readonly<Record<string, readonly string[]>> = {
  object: ['label', 'pluralLabel', 'description'],
  app: ['label', 'description'],
  action: ['label', 'description', 'confirmText', 'successMessage', 'disabledReason', 'submitText', 'cancelText'],
  permission: ['label', 'description'],
  position: ['label', 'description'],
};

/** Where the item's texts stand in a translation item, or `null` for a type this module does not edit. */
export function heldTextNode(type: string, name: string, doc: ItemDocument): TextPath | null {
  if (isTextItemType(type)) return translationNodePath(type, name, doc);
  if (type === 'object') return ['objects', name];
  if (type === 'app') return ['apps', name];
  if (type === 'permission') return ['permissions', name];
  if (type === 'position') return ['positions', name];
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

/** The view `doc` with its list's own copy of the label as `before` has it, where the name typed went to a translation alone: the view's editor writes both. */
function keepingListLabel(doc: ItemDocument, before: ItemDocument, edited: ItemDocument): ItemDocument {
  const { config } = doc;
  if (!isRecord(config) || !isRecord(before.config) || doc.label === edited.label || config.label !== edited.label) return doc;
  return withKey(doc, 'config', withKey(config, 'label', before.config.label));
}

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
  return { doc: held.type === 'view' ? keepingListLabel(doc, buffer.doc, edited) : doc, pending };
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

const textsToWrite = (held: HeldTexts, pending: PendingTexts): TranslationText[] =>
  [...pending.values()].map(({ path, text }) => ({ path: [...held.node, ...path], text }));
/** The item a text goes to where none holds it. */
const ownItemOf = (held: HeldTexts) => ({ name: translationItemName(held.name, held.type, held.locale), locale: held.locale });

/** Hand `write` each item that `pending` changes in the package `target`, with the change to make to it. */
export async function eachHeldWrite(
  client: Pick<TranslationItemClient, 'list'>,
  target: string,
  held: HeldTexts,
  pending: PendingTexts,
  write: (item: TranslationItemWrite) => Promise<void>,
): Promise<void> {
  if (pending.size === 0) return;
  for (const item of await planTranslationItems(client, target, ownItemOf(held), textsToWrite(held, pending))) {
    await write({
      name: item.name,
      locale: item.locale,
      apply: (stored) => withTextEdits(stored, [], item.texts.map(({ path, text }) => [path, text] as const)),
    });
  }
}

/** Write `pending` in the package `target`, and publish it: each text in the item that holds it. */
export async function writeHeldTexts(
  client: TranslationItemClient,
  target: string,
  held: HeldTexts,
  pending: PendingTexts,
  said: TranslationItemTexts,
): Promise<void> {
  await eachHeldWrite(client, target, held, pending, (item) => writeTranslationItem(item, target, said, { client }));
}

/**
 * For a rename of an item of the package `packageId`, which can be written,
 * where no editor of it is open: `translate` writes the name as the stored
 * translation of `language`, and `ownToo` says whether the item's own label
 * changes with it. `null` where no translation covers the name.
 */
export async function renameOfHeld(
  client: TranslationItemClient,
  item: Parameters<typeof readHeldTexts>[1],
  said: TranslationItemTexts,
): Promise<{ readonly ownToo: boolean; readonly translate: (label: string) => Promise<void> } | null> {
  const held = await readHeldTexts(client, item);
  const path = ['label'];
  if (!held || held.at(path) === undefined) return null;
  return {
    ownToo: held.source,
    translate: (label) => writeHeldTexts(client, item.packageId, held, new Map([[textKey(path), { path, text: asEdit(label) }]]), said),
  };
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

function useHeldRead(options: HeldTextsOptions): HeldRead & { readonly retry: () => void; readonly stored: StoredTexts | null } {
  const { client, type, name, packageId, doc, reads } = options;
  const { language } = useObjectTranslation();
  // An action's place follows the object its document names, which an edit can
  // change: it is looked up again in what was read, never read again for it.
  const node = JSON.stringify(name ? heldTextNode(type, name, doc) : null);
  const asked = !!packageId && !!language && node !== 'null';
  const of = JSON.stringify([type, name, packageId, language]);
  const [read, setRead] = React.useState<{ readonly of: string; readonly stored: StoredTexts | null; readonly unread: unknown } | null>(null);
  const [retries, setRetries] = React.useState(0);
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
  }, [client, packageId, language, asked, of, reads, retries]);
  const retry = React.useCallback(() => {
    setRead(null);
    setRetries((n) => n + 1);
  }, []);
  const known = asked && read?.of === of ? read : null;
  const stored = known?.stored ?? null;
  const held = React.useMemo(
    () => (packageId ? heldTextsAt({ type, name, packageId }, JSON.parse(node) as TextPath, stored) : null),
    [type, name, packageId, node, stored],
  );
  return { held, reading: asked && !known, unread: known?.unread ?? null, retry, stored };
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
  /** Read them again after a failed read. */
  readonly retry: () => void;
  readonly pending: PendingTexts;
  /** The document to draw for `options.doc`. */
  readonly shown: ItemDocument;
  /** Take `edited`, made from `shown` of `doc`, apart: the pending translations are kept here, the document is answered, and the one to draw for it. */
  readonly edit: (doc: ItemDocument, edited: ItemDocument) => { readonly doc: ItemDocument; readonly shown: ItemDocument };
  readonly cancel: () => void;
  /** Write what is pending, as `saved`, the document the item was saved as, holds it; nothing for what was typed since. */
  readonly save: (client: TranslationItemClient, said: TranslationItemTexts, saved?: ItemDocument | null) => Promise<void>;
  /** Whether the item's own save must wait: its new name goes with a translation that {@link save} would be refused for a pending draft. */
  readonly blocked: (client: Parameters<typeof isTranslationDrafted>[0]) => Promise<boolean>;
  /** {@link save} by another write. */
  readonly saveBy: (write: (held: HeldTexts, pending: PendingTexts) => Promise<void>, saved?: ItemDocument | null) => Promise<void>;
} {
  const { type, name, packageId, doc } = options;
  const { held: read, reading, unread, retry, stored } = useHeldRead(options);
  // What a save wrote stands in for what was read before it, until it is read again.
  const [written, setWritten] = React.useState<{ over: StoredTexts | null; at: string; texts: PendingTexts } | null>(null);
  const held = React.useMemo<HeldTexts | null>(() => {
    if (!read || !written || written.over !== stored || written.at !== textKey(read.node)) return read;
    return {
      ...read,
      at: (path) => {
        const text = written.texts.get(textKey(path));
        return text ? (text.text ?? undefined) : read.at(path);
      },
    };
  }, [read, written, stored]);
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
  const saveBy = React.useCallback(
    async (write: (held: HeldTexts, pending: PendingTexts) => Promise<void>, saved?: ItemDocument | null) => {
      if (!held || latest.current.size === 0) return;
      // A refused write keeps them as the item was saved too: that is what the next one sends.
      if (saved) keep(textsAsSaved(saved, latest.current, held));
      const sent = latest.current;
      await write(held, sent);
      const at = textKey(held.node);
      setWritten((prev) => ({ over: stored, at, texts: new Map([...(prev?.over === stored && prev.at === at ? prev.texts : []), ...sent]) }));
      keep(new Map([...latest.current].filter(([key, text]) => sent.get(key) !== text)));
    },
    [held, stored, keep],
  );
  const save = React.useCallback(
    (client: TranslationItemClient, said: TranslationItemTexts, saved?: ItemDocument | null) =>
      saveBy((of, sent) => writeHeldTexts(client, of.packageId, of, sent, said), saved),
    [saveBy],
  );
  const blocked = React.useCallback(
    async (client: Parameters<typeof isTranslationDrafted>[0]) =>
      !!held?.source &&
      latest.current.size > 0 &&
      isTranslationDrafted(client, held.packageId, ownItemOf(held), textsToWrite(held, latest.current)),
    [held],
  );
  const shown = React.useMemo(() => shownHeld({ doc, pending }, held), [doc, pending, held]);
  return { held, reading, unread, retry, pending, shown, edit, cancel, save, saveBy, blocked };
}
