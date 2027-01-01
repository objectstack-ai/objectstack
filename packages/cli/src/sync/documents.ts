// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D5, D6] A package's documents, as its files hold them, against the
 * items an environment stores.
 *
 * A document is one item with the file's own value, unless this module says
 * otherwise of its type. The translations of one language are one item that
 * also carries its `name` and `locale`. List views differ most: a file holds
 * all list views of an object, and an environment stores each as an item of
 * its own, `OBJECT.KEY`, because that is what the interface edits.
 */

import { expandViewContainer } from '@objectstack/spec/ui';
import { ITEM_NAME, LOCALE_NAME, documentKey, isItemName, viewSlots, type Document } from './package-source.js';
import { fileForm, storedForm, storedScript } from './logic.js';
import { ORDERED, inWordsOf, readAs, sameValue } from './stored-form.js';
import type { SyncedType } from './synced-types.js';

/** An item's body as it is stored, without what a read adds, and its version. */
export interface StoredItem {
  type: SyncedType;
  name: string;
  body: Record<string, unknown>;
  version: string | null;
}

export type StoredItems = Map<string, StoredItem>;

export const itemKey = (item: Pick<StoredItem, 'type' | 'name'>): string => `${item.type}/${item.name}`;

/** The key of the document an item is part of: all list views of an object make one. */
export function documentKeyOfItem(item: Pick<StoredItem, 'type' | 'name' | 'body'>): string {
  const name = item.type === 'view' ? item.body.object : item.type === 'translation' ? item.body.locale : item.name;
  return `${item.type}/${String(name)}`;
}

/** The keys of a stored list view that say which one it is, or how the interface arranges it: none is the author's. */
const VIEW_ROW_KEYS = ['name', 'object', 'viewKind', 'label', 'config', 'order', 'scope', 'isDefault', 'isPinned', 'sortOrder', 'visibility'];

export interface ServedDocuments {
  docs: Map<string, Document>;
  /** The items a file cannot hold, each with the reason. */
  refused: Array<{ item: StoredItem; reason: string }>;
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The documents a set of stored items makes. `written` are the documents the
 * files hold: a list view the file writes in its `list` slot stays there, and
 * the views it lists keep its order, unless `ownOrder` asks for the order the
 * environment has them in. Where the file of a hook, an action or a flow
 * names a function, it is given back in that form, without its script. What an environment writes
 * another way than the file is said in the file's words (`stored-form.ts`).
 */
export function documentsOf(items: StoredItems, written: ReadonlyMap<string, Document>, ownOrder = false): ServedDocuments {
  const docs = new Map<string, Document>();
  const refused: ServedDocuments['refused'] = [];
  const views = new Map<string, StoredItem[]>();
  for (const item of items.values()) {
    const refuse = (reason: string): void => void refused.push({ item, reason });
    const add = (doc: Document): void => void docs.set(documentKey(doc), doc);
    if (item.type === 'view') {
      const object = item.body.object;
      const key = typeof object === 'string' && item.name.startsWith(`${object}.`) ? item.name.slice(object.length + 1) : '';
      const extra = Object.keys(item.body).find((k) => !VIEW_ROW_KEYS.includes(k));
      if (item.body.viewKind !== 'list' || !isRecord(item.body.config)) refuse('It is stored in an older form. Open it in the interface and save it once.');
      else if (!ITEM_NAME.test(String(object)) || !VIEW_KEY.test(key)) refuse(`Its name must be 'OBJECT.KEY', of lower-case letters, digits and underscores.`);
      else if (extra) refuse(`\`${extra}\` has no place in a view file.`);
      else views.set(object as string, [...(views.get(object as string) ?? []), item]);
    } else if (item.type === 'translation') {
      const { name: _name, locale, ...value } = item.body;
      const same = typeof locale === 'string' ? docs.get(`translation/${locale}`) : undefined;
      if (typeof locale !== 'string' || !LOCALE_NAME.test(locale)) refuse(`Its language, '${String(locale)}', is not a language tag.`);
      else if (same) refuse(`Another translation item holds '${locale}' too. Put both into one.`);
      else add({ type: 'translation', name: locale, value });
    } else if (!isItemName(item.type, item.name) || item.body.name !== item.name) refuse(`Its name must be ${item.type === 'form' ? "'OBJECT.KEY', of " : ''}lower-case letters, digits and underscores.`);
    else {
      const inFile = written.get(itemKey(item));
      const value = inWordsOf(item.type, item.body, inFile && storedForm(inFile, (key) => storedScript(item, key)?.source ?? '').value);
      const doc = { type: item.type, name: item.name, value };
      add(inFile ? { ...doc, value: fileForm(doc, inFile) } : doc);
    }
  }
  for (const [object, list] of views) {
    const inFile = written.get(`view/${object}`);
    const slot = inFile && viewSlots(inFile.value).find(([path]) => path[0] === 'list')?.[2];
    const chosen = slot === undefined ? undefined : list.find((item) => item.body.isDefault === true && item.name !== `${object}.${slot}`);
    if (chosen) refused.push({ item: chosen, reason: 'It is the default list view now, and the file writes another one in `list`. Move it there by hand.' });
    docs.set(`view/${object}`, { type: 'view', name: object, value: inWordsOf('view', viewValue(object, list, inFile, ownOrder), inFile?.value) });
  }
  // A document with a refused part would lack it, so none of it is compared.
  for (const { item } of refused) docs.delete(documentKeyOfItem(item));
  return { docs, refused };
}

const VIEW_KEY = /^[a-z][a-z0-9_]*$/i;

/** What a view file says for the stored list views of one object. */
function viewValue(object: string, items: readonly StoredItem[], written: Document | undefined, ownOrder: boolean): Record<string, unknown> {
  const slots = written ? viewSlots(written.value) : [];
  const listSlot = slots.find(([path]) => path[0] === 'list')?.[2];
  const place = (key: string): number => {
    const at = ownOrder ? -1 : slots.findIndex(([path, , name]) => path[0] === 'listViews' && name === key);
    return at < 0 ? slots.length : at;
  };
  const order = (item: StoredItem): number => (typeof item.body.order === 'number' ? item.body.order : Number.MAX_SAFE_INTEGER);
  const keyed = items
    .map((item) => ({ item, key: item.name.slice(object.length + 1) }))
    .sort((a, b) => place(a.key) - place(b.key) || order(a.item) - order(b.item) || (a.key < b.key ? -1 : 1));
  const listViews: Record<string, unknown> = {};
  let list: Record<string, unknown> | undefined;
  // The default view is the `list` slot, or the first of `listViews`.
  const first = keyed.find(({ item }) => item.body.isDefault === true);
  if (first && first.key !== listSlot && listSlot === undefined) keyed.unshift(...keyed.splice(keyed.indexOf(first), 1));
  for (const { item, key } of keyed) {
    const label = item.body.label === undefined ? {} : { label: item.body.label };
    const body = { ...label, ...(item.body.config as Record<string, unknown>), ...label };
    if (key === listSlot) list = body;
    else listViews[key] = body;
  }
  return { object, ...(list ? { list } : {}), ...(Object.keys(listViews).length > 0 ? { listViews } : {}) };
}

/** The stored name of a language's translations: the one an unmanaged install gives them. */
export const translationItemName = (namespace: string, locale: string): string =>
  `${namespace}_${locale.toLowerCase().replace(/-/g, '_')}`;

/**
 * The items a document is stored as. `stored` are the items the environment
 * holds: one of them keeps its name, its place among the tabs and its pin.
 */
export function itemsOf(doc: Document, namespace: string, stored: StoredItems): Array<Pick<StoredItem, 'type' | 'name' | 'body'>> {
  if (doc.type === 'translation') {
    const held = [...stored.values()].find((item) => item.type === 'translation' && item.body.locale === doc.name);
    const name = held?.name ?? translationItemName(namespace, doc.name);
    return [{ type: 'translation', name, body: { ...doc.value, name, locale: doc.name } }];
  }
  if (doc.type !== 'view') return [{ type: doc.type, name: doc.name, body: doc.value }];
  const views = expandViewContainer(doc.name, doc.value).map(({ order, scope, ...view }) => {
    const { isDefault: _isDefault, ...held } = stored.get(`view/${view.name}`)?.body ?? { order, scope };
    return { order, item: { type: 'view' as const, name: view.name, body: JSON.parse(JSON.stringify({ ...held, ...view })) as Record<string, unknown> } };
  });
  // A view keeps the place it has, unless the tabs would then come in another order than the file's.
  const place = ({ item }: (typeof views)[number]): number => (typeof item.body.order === 'number' ? item.body.order : Number.MAX_SAFE_INTEGER);
  const inOrder = views.every((view, i) => {
    const last = views[i - 1];
    return !last || place(last) < place(view) || (place(last) === Number.MAX_SAFE_INTEGER && place(view) === place(last) && last.item.name < view.item.name);
  });
  return views.map(({ order, item }) => (inOrder ? item : { ...item, body: { ...item.body, order } }));
}

/** Whether storing `body` would change nothing a file says about `stored`. */
export function sameItem(type: SyncedType, body: Record<string, unknown>, stored: Record<string, unknown>): boolean {
  const [a, b] = [readAs(type, body), readAs(type, stored)];
  if (type !== 'view') return sameDocument(a, b);
  const said = (b: Record<string, unknown>): unknown => ({
    config: { ...(b.config as object), ...(b.label === undefined ? {} : { label: b.label }) }, isDefault: b.isDefault === true, order: b.order,
  });
  return sameValue(said(a), said(b));
}

/** Whether two documents say the same: every value, and the order of fields and of list views. */
export function sameDocument(a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined): boolean {
  const order = (doc: Record<string, unknown> | undefined): string =>
    JSON.stringify(Object.entries(doc ?? {}).filter(([key, v]) => ORDERED.has(key) && isRecord(v)).map(([key, v]) => [key, Object.keys(v as object)]).sort());
  return sameValue(a, b) && order(a) === order(b);
}

/** Whether two documents of a type mean the same, or are both absent, however each side writes it. */
export function sameMeaning(a: Pick<Document, 'type' | 'value'> | undefined, b: Pick<Document, 'type' | 'value'> | undefined): boolean {
  if (!a || !b) return a === b;
  return sameDocument(a.value, b.value) || sameDocument(readAs(a.type, a.value), readAs(b.type, b.value));
}

export { sameValue };

export const isOrderedMap = (path: ReadonlyArray<string | number>): boolean => path.length === 1 && ORDERED.has(String(path[0]));
