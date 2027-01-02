// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The one write of a `translation` item that holds the text of one thing in
 * one language: a base field's labels (`inspectors/fieldDisplayTranslation.tsx`,
 * objectstack#39470) and the names of a dashboard or a report
 * (`../itemTextTranslation.ts`, objectstack#43802). It is the rule the design
 * mode's menu set (`layout/designModeMenuSave.ts`, objectstack#36504): the
 * first-write pin, so a draft somebody left pending is refused and said; the
 * publish pinned to the row read; a refused publish discards the draft this
 * write made. The item's other keys are kept.
 *
 * Which item holds a text is asked first ({@link planTranslationItems},
 * objectstack#47973). The server lays the items of one language over each
 * other in the order of their names, so a text written to a new item beside
 * one that holds it already may be read by nobody: an app installed as an
 * editable copy keeps each language whole in one item (`crm_zh_cn`), which
 * comes after `crm_account_fields_zh_cn`. Every writer of a name that a
 * stored translation may cover goes through that plan.
 *
 * @module
 */

import { stripReadDecorations } from '@objectstack/spec/browser-safe';
import { holdsStoredApp, publishPinAt, type AppMenuSaveDoors } from '../../layout/designModeMenuSave.js';
import { draftReceiptVersion, isDraftVersionConflict, loadDraftPinSchemas } from './draftVersionGuard.js';

export { isRecord } from '../itemTextSlots.js';
import { isRecord, type TextPath } from '../itemTextSlots.js';

/** `text` in the item-name grammar: lower case, `_` for everything else. */
function snake(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
}

/**
 * The `translation` item the text of `owner` in `locale` is written to: one
 * per thing and language, `OWNER_KIND_LOCALE` in the item-name grammar
 * (`crm_opportunity_fields_zh_cn`, `aging_dashboard_zh_cn`), so a save reads
 * and writes the text of one thing in one language and nothing else. A name
 * that would not start with a letter takes `prefix`.
 */
export function translationItemName(owner: string, kind: string, locale: string, prefix: string = kind): string {
  const name = `${snake(owner)}_${kind}_${snake(locale)}`;
  return /^[a-z]/.test(name) ? name : `${prefix}_${name}`;
}

/** A translation item as stored: its effective layer, less what a read adds and what belongs to its package. `{}` when none is stored. */
export function storedTranslation(layers: unknown): Record<string, unknown> {
  if (!holdsStoredApp(layers)) return {};
  const read = (layers ?? {}) as { effective?: unknown; code?: unknown };
  return translationBody((read.effective ?? read.code ?? {}) as Record<string, unknown>);
}

/** A served translation item, less what a read adds and what belongs to its package. */
export function translationBody(served: Record<string, unknown>): Record<string, unknown> {
  const body = stripReadDecorations(served) as Record<string, unknown>;
  const doc: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) if (!key.startsWith('_')) doc[key] = value;
  return doc;
}

/** The doors a translation is read and written through; `list` is asked by {@link planTranslationItems} alone. */
export type TranslationItemClient = AppMenuSaveDoors['client'];
export type TranslationItemDoors = { readonly client: Omit<TranslationItemClient, 'list'> };

/** Whether two codes are one tag, letter case and separator aside: the server keeps a layer per tag. */
function sameTag(a: unknown, b: string): boolean {
  const tag = (code: string) => code.trim().toLowerCase().replace(/_/g, '-');
  return typeof a === 'string' && tag(a) === tag(b);
}

/**
 * The published translation items of the package `target` in the language
 * `locale`, in the order the server lays them over each other (by name, the
 * later one wins: `readAuthoredTranslationLayer` in `@objectstack/core`).
 */
export async function translationItemsIn(
  client: Pick<TranslationItemClient, 'list'>,
  target: string,
  locale: string,
): Promise<ReadonlyArray<Record<string, unknown> & { readonly name: string }>> {
  const rows = await client.list('translation', { packageId: target });
  return rows
    .filter((row): row is Record<string, unknown> & { name: string } =>
      isRecord(row) &&
      typeof row.name === 'string' &&
      sameTag(row.locale, locale) &&
      (row._packageId === undefined || row._packageId === target))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The text `item` holds at `path`, or `undefined`. */
function textIn(item: unknown, path: TextPath): string | undefined {
  const held = path.reduce<unknown>((node, key) => (isRecord(node) ? node[key] : undefined), item);
  return typeof held === 'string' ? held : undefined;
}

/** The text that `items` ({@link translationItemsIn}) serve at `path`, or `undefined` where none holds one. */
export function storedTextAt(items: readonly unknown[], path: TextPath): string | undefined {
  return items.reduce<string | undefined>((held, item) => textIn(item, path) ?? held, undefined);
}

/** One text of a write: where it stands in a translation item, and the text; `null` drops it. */
export interface TranslationText {
  readonly path: TextPath;
  readonly text: string | null;
}

/** The texts a write sends to one item. */
export interface PlannedTranslationItem<T extends TranslationText> {
  readonly name: string;
  readonly locale: string;
  readonly texts: readonly T[];
}

/**
 * The items `texts` are written to in the package `target`: each to the item
 * that holds the text readers see now, and to `own.name` where none does
 * (objectstack#47973). A text dropped is dropped from every item that holds
 * it, or the next one's would show. An item keeps the locale it was stored
 * with.
 */
export async function planTranslationItems<T extends TranslationText>(
  client: Pick<TranslationItemClient, 'list'>,
  target: string,
  own: { readonly name: string; readonly locale: string },
  texts: readonly T[],
): Promise<ReadonlyArray<PlannedTranslationItem<T>>> {
  const items = await translationItemsIn(client, target, own.locale);
  const planned = new Map<string, { name: string; locale: string; texts: T[] }>();
  const send = (name: string, locale: string, text: T) => {
    const at = planned.get(name) ?? { name, locale, texts: [] };
    at.texts.push(text);
    planned.set(name, at);
  };
  for (const text of texts) {
    const holders = items.filter((item) => textIn(item, text.path) !== undefined);
    const to = text.text === null ? holders : holders.slice(-1);
    for (const item of to) send(item.name, item.locale as string, text);
    if (to.length === 0) send(own.name, own.locale, text);
  }
  return [...planned.values()];
}

/**
 * Whether a draft is pending of an item that `texts` go to, which
 * {@link writeTranslationItem} then refuses (objectstack#47973). An editor asks
 * before it saves a thing whose new name goes with its translation, so that
 * the refusal leaves both as they were. A read that fails answers `false`:
 * the write is refused by the server's own word.
 */
export async function isTranslationDrafted(
  client: Pick<TranslationItemClient, 'list'> & { readonly getDraft: (type: string, name: string, options: { packageId: string }) => Promise<unknown> },
  target: string,
  own: { readonly name: string; readonly locale: string },
  texts: readonly TranslationText[],
): Promise<boolean> {
  try {
    const items = await planTranslationItems(client, target, own, texts);
    const drafts = await Promise.all(items.map(({ name }) => client.getDraft('translation', name, { packageId: target })));
    return drafts.some(Boolean);
  } catch {
    return false;
  }
}

/** The sentences a refused write is said with. */
export interface TranslationItemTexts {
  /** A draft of the item is already pending. */
  readonly pendingDraft: string;
}

/**
 * One change to the translation item `name` for `locale`: `apply` is given the
 * item as stored (`{}` when none is) and answers its next body, or `null` when
 * there is nothing to change, and then nothing is written.
 */
export interface TranslationItemWrite {
  readonly name: string;
  readonly locale: string;
  readonly apply: (stored: Record<string, unknown>) => Record<string, unknown> | null;
}

/** Make `write` in the package `target` and publish it. */
export async function writeTranslationItem(
  write: TranslationItemWrite,
  target: string,
  texts: TranslationItemTexts,
  doors: TranslationItemDoors,
): Promise<void> {
  const { name, locale } = write;
  const layers = await doors.client.layered('translation', name, { packageId: target });
  const next = write.apply(storedTranslation(layers));
  if (next === null) return;
  const body = { ...next, name, locale };
  const pin = publishPinAt(await loadDraftPinSchemas(), layers);
  let draftVersion: string | undefined;
  try {
    draftVersion = draftReceiptVersion(
      await doors.client.save('translation', name, body, { mode: 'draft', packageId: target, ifNoneMatch: '*' }),
    );
  } catch (err) {
    if (isDraftVersionConflict(err)) throw Object.assign(new Error(texts.pendingDraft), { cause: err });
    throw err;
  }
  try {
    await doors.client.publish('translation', name, {
      packageId: target,
      ...(pin ?? {}),
      ...(draftVersion ? { draftVersion } : {}),
    });
  } catch (err) {
    try {
      await doors.client.reset('translation', name, {
        state: 'draft',
        packageId: target,
        ...(draftVersion ? { ifMatch: draftVersion } : {}),
      });
    } catch (discardErr) {
      if (draftVersion && isDraftVersionConflict(discardErr)) {
        throw Object.assign(new Error(texts.pendingDraft), { cause: err });
      }
      console.error('[translation] a refused publish left the translation draft pending:', discardErr);
    }
    throw err;
  }
}
