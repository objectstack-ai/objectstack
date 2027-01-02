// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43802 — the name of an installed app's dashboard or report,
 * typed outside the deployment's source language, is that language's
 * translation, never the stored text: the rule of the design mode's menu
 * (objectstack#36504, `layout/designModeMenuSave.ts`) and of a base's field
 * labels (objectstack#39470, `inspectors/fieldDisplayTranslation.tsx`).
 *
 * The editors stage the whole document. At the commit {@link splitItemTexts}
 * compares its texts (the name, the description, each card's title, the name
 * and description of each block of a joined report) with the document as it was
 * opened. A text typed in another language goes back to
 * what was opened, so every other reader keeps it, and is written to the
 * `translation` item `NAME_TYPE_LOCALE` in the app's customization package
 * ({@link writeItemTexts}), whose own translations are read first
 * (ADR-0146 D2). In the source language an edit changes the text itself.
 *
 * A text typed over a translation the author was shown is a translation in
 * the source language too. `writtenLabel` marks it: it leaves the opened text
 * as the `default` of an inline map and puts the edit under the author's
 * language. A text stored as an inline map already holds one entry per
 * language and keeps being edited in place. An emptied box drops the pair's
 * translation and never removes the text another language reads. A card or a
 * block added in the same edit has no text another reader could lose and is
 * stored as typed.
 *
 * Only an item saved into a customization package is split here. A package
 * that can be written is the author's own, and its text is stored as typed,
 * with any translation of it that package stores (`ownItemTexts.ts`).
 *
 * @module
 */

import * as React from 'react';
import { extractDraftBody } from '@object-ui/data-objectstack';
import { clearLocalized, pickLocalized, useObjectTranslation } from '@object-ui/i18n';
import type { I18nLabel } from '@objectstack/spec/ui';
import {
  fetchDeploymentLocales,
  labelLanguageOf,
  menuTranslationName,
  type DeploymentLocales,
} from '../layout/designModeMenuSave.js';
import { languageName } from './metadata-admin/inspectors/fieldDisplayTranslation.js';
import { tFormat, type SupportedLocale } from './metadata-admin/i18n.js';
import { isRecord, isTextItemType, translationNodePath, withTextEdits, type TextItemType, type TextPath } from './itemTextSlots.js';
import { translationItemName, writeTranslationItem, type TranslationItemDoors, type TranslationItemTexts } from './metadata-admin/translationItemWrite.js';
import { isLabel, sameLabel } from './studio-design/servedNavText.js';

/** The types whose names the design mode's commit splits. */
export type ItemTextType = Extract<TextItemType, 'dashboard' | 'report'>;

/**
 * The parts of an item that carry names of their own: the list they stand in,
 * the key each is found and translated by, and their texts. A dashboard's
 * cards, and the blocks of a joined report.
 */
const PARTS = [
  { list: 'widgets', key: 'id', texts: ['title'] },
  { list: 'blocks', key: 'name', texts: ['label', 'description'] },
] as const;
type PartList = (typeof PARTS)[number]['list'];

/** The texts of one part, by the property each stands in; `null` drops the pair's text. */
export type PartTextEdits = Readonly<Record<string, string | null>>;

/** One item's texts in one language; `null` drops the pair's text. */
export interface ItemTextEdits {
  readonly label?: string | null;
  readonly description?: string | null;
  /** A dashboard's card titles, by card `id`. */
  readonly widgets?: Readonly<Record<string, PartTextEdits>>;
  /** The names and descriptions of a joined report's blocks, by block `name`. */
  readonly blocks?: Readonly<Record<string, PartTextEdits>>;
}

const own = (map: object, key: string): boolean => Object.prototype.hasOwnProperty.call(map, key);

/**
 * The translation `edited` holds over `opened`, or `undefined` when the edit
 * belongs in the document as it is. `source`: `language` is the source
 * language.
 */
function translationOf(opened: unknown, edited: unknown, language: string, source: boolean): string | null | undefined {
  if (opened !== undefined && opened !== null && typeof opened !== 'string') return undefined;
  if (edited !== undefined && edited !== null && !isLabel(edited)) return undefined;
  if (typeof edited === 'object' && edited !== null) {
    // `writtenLabel`'s map over a shown translation: the opened text and one entry.
    const { default: kept, ...entries } = edited as Record<string, string>;
    if (kept !== opened) return undefined;
    const others = Object.keys(entries);
    if (others.length === 0) return null;
    if (others.length > 1 || clearLocalized(edited, language) === edited) return undefined;
    return pickLocalized(edited, language).trim() === '' ? null : pickLocalized(edited, language);
  }
  const before = opened ?? '';
  const after = edited ?? '';
  if (source || before === after) return undefined;
  return (after as string).trim() === '' ? null : (after as string);
}

/** The records of `list` by the string each holds under `key`, the first of a repeated one. */
function partsByKey(list: unknown, key: string): Map<unknown, Record<string, unknown>> {
  const out = new Map<unknown, Record<string, unknown>>();
  if (!Array.isArray(list)) return out;
  for (const part of list) if (isRecord(part) && typeof part[key] === 'string' && !out.has(part[key])) out.set(part[key], part);
  return out;
}

/** `doc` with `key` set back to what `opened` holds there. */
function withOpened(doc: Record<string, unknown>, opened: Record<string, unknown>, key: string): Record<string, unknown> {
  const next = { ...doc };
  if (own(opened, key)) next[key] = opened[key];
  else delete next[key];
  return next;
}

/**
 * `edited` split into the document to store and the texts to write as the
 * `language` translation, against the document as `opened`. `edits` is `null`
 * when nothing is a translation, and `body` is then `edited` itself.
 */
export function splitItemTexts(input: {
  readonly opened: Record<string, unknown>;
  readonly edited: Record<string, unknown>;
  readonly language: string;
  readonly source: boolean;
}): { readonly body: Record<string, unknown>; readonly edits: ItemTextEdits | null } {
  const { opened, edited, language, source } = input;
  let body = edited;
  const edits: { label?: string | null; description?: string | null } & { [L in PartList]?: Record<string, PartTextEdits> } = {};
  for (const key of ['label', 'description'] as const) {
    const text = translationOf(opened[key], edited[key], language, source);
    if (text === undefined) continue;
    edits[key] = text;
    body = withOpened(body, opened, key);
  }
  for (const { list, key, texts } of PARTS) {
    const parts = edited[list];
    if (!Array.isArray(parts)) continue;
    const before = partsByKey(opened[list], key);
    const found: Record<string, PartTextEdits> = {};
    const rebuilt = parts.map((part: unknown) => {
      const was = isRecord(part) ? before.get(part[key]) : undefined;
      if (!was || !isRecord(part)) return part;
      let next = part;
      const typed: Record<string, string | null> = {};
      for (const slot of texts) {
        const text = translationOf(was[slot], part[slot], language, source);
        if (text === undefined) continue;
        typed[slot] = text;
        next = withOpened(next, was, slot);
      }
      if (next !== part) found[part[key] as string] = typed;
      return next;
    });
    if (Object.keys(found).length > 0) {
      edits[list] = found;
      body = { ...body, [list]: rebuilt };
    }
  }
  return Object.keys(edits).length > 0 ? { body, edits } : { body: edited, edits: null };
}

/**
 * `stored` (a translation item's body) with `edits` applied to the item
 * `name`, its other keys kept, or `null` when they change nothing.
 */
export function withItemTexts(
  stored: Record<string, unknown>,
  type: ItemTextType,
  name: string,
  edits: ItemTextEdits,
): Record<string, unknown> | null {
  const list: Array<[TextPath, string | null]> = [];
  for (const key of ['label', 'description'] as const) {
    const text = edits[key];
    if (text !== undefined) list.push([[key], text]);
  }
  for (const { list: parts } of PARTS) {
    for (const [id, texts] of Object.entries(edits[parts] ?? {})) {
      for (const [slot, text] of Object.entries(texts)) list.push([[parts, id, slot], text]);
    }
  }
  const node = translationNodePath(type, name, {});
  return node && withTextEdits(stored, node, list);
}

/** Write `edits` as the `locale` translation of the item, in the package `target`, and publish it. */
export async function writeItemTexts(
  write: { readonly type: ItemTextType; readonly name: string; readonly locale: string; readonly edits: ItemTextEdits },
  target: string,
  texts: TranslationItemTexts,
  doors: TranslationItemDoors,
): Promise<void> {
  await writeTranslationItem(
    {
      name: translationItemName(write.name, write.type, write.locale),
      locale: write.locale,
      apply: (stored) => withItemTexts(stored, write.type, write.name, write.edits),
    },
    target,
    texts,
    doors,
  );
}

/** What a commit sends for an item staged over an installed app's: the document, and its texts in the author's language. */
export interface ItemTextPlan {
  readonly body: Record<string, unknown>;
  readonly translation: { readonly locale: string; readonly edits: ItemTextEdits } | null;
}

/**
 * {@link splitItemTexts} for the session language `language` in this
 * deployment. With its languages unread, no language is known to be the
 * source, so a typed text is a translation (the menu's rule,
 * `labelLanguageOf`): it never changes what another language reads.
 */
export async function planItemTexts(
  item: { readonly opened: Record<string, unknown>; readonly edited: Record<string, unknown>; readonly language: string },
  readLocales: () => Promise<DeploymentLocales | null> = fetchDeploymentLocales,
): Promise<ItemTextPlan> {
  const { locale, source } = labelLanguageOf(item.language, await readLocales());
  const { body, edits } = splitItemTexts({ ...item, source });
  return { body, translation: edits ? { locale, edits } : null };
}

/**
 * Whether a planned commit has nothing left to store in the document: it is
 * the one opened, and it already declares the override of `base`. An item not
 * customized yet is stored even then: the declaration is what marks it as
 * customized, and Restore, which removes its translations too, hangs on that
 * mark.
 */
export function storesTextsOnly(plan: ItemTextPlan, opened: Record<string, unknown>, base: string): boolean {
  const declared = opened.overrides;
  return (
    plan.translation !== null &&
    isRecord(declared) &&
    declared.package === base &&
    JSON.stringify(plan.body) === JSON.stringify(opened)
  );
}

/**
 * The language a staged document's names count as typed in after one more
 * edit: the session's, unless a name typed in another one is staged already.
 * That name keeps its language, so a console switched to the source language
 * before the Save never stores it as the source text.
 */
export function stagedTextLanguage(
  staged: { readonly opened: Record<string, unknown>; readonly edited: Record<string, unknown>; readonly language?: string },
  session: string,
): string {
  const { opened, edited, language } = staged;
  if (!language || language === session) return session;
  return splitItemTexts({ opened, edited, language, source: false }).edits ? language : session;
}

/** The doors {@link removeItemTexts} asks. */
export interface ItemTextRestoreClient {
  list(type: string, options: { packageId: string }): Promise<unknown[]>;
  listDrafts(options: { packageId: string; type: string }): Promise<ReadonlyArray<{ readonly name: string }>>;
  getDraft(type: string, name: string, options: { packageId: string }): Promise<unknown>;
  reset(type: string, name: string, options: { state?: 'draft'; packageId: string }): Promise<unknown>;
}

/**
 * Remove every translation the design mode ({@link writeItemTexts}) or
 * Studio's Customize editor (`studio-design/useItemTexts.ts`) wrote of the
 * item in the customization package `pair`: Restore brings back the shipped
 * names too. Studio's are drafts until they are published, and the list of a
 * type serves published rows only, so the pending drafts are asked for as well.
 * Matched by the item name each language is written under, so a translation
 * somebody made there under another name stays. An app's are the names of its
 * menu, which the design mode writes (`menuTranslationName`, objectstack#46246).
 */
export async function removeItemTexts(
  client: ItemTextRestoreClient,
  item: { readonly type: string; readonly name: string },
  pair: string,
): Promise<void> {
  const { name: owner, type } = item;
  if (type !== 'app' && !isTextItemType(type)) return;
  const nameIn = (locale: string) => (type === 'app' ? menuTranslationName(owner, locale) : translationItemName(owner, type, locale));
  const isItsOwn = (row: unknown): row is { name: string } =>
    isRecord(row) &&
    typeof row.name === 'string' &&
    typeof row.locale === 'string' &&
    row.name === nameIn(row.locale);
  const [rows, drafts] = await Promise.all([
    client.list('translation', { packageId: pair }),
    client.listDrafts({ packageId: pair, type: 'translation' }),
  ]);
  const live = new Set(rows.filter(isItsOwn).map((row) => row.name));
  // The list of drafts names no language, so a likely one is read for its own.
  const written = nameIn('x').slice(0, -1);
  for (const { name } of drafts) {
    if (live.has(name) || !name.startsWith(written)) continue;
    const draft = extractDraftBody(await client.getDraft('translation', name, { packageId: pair }));
    if (isItsOwn(isRecord(draft) ? { ...draft, name } : null)) await client.reset('translation', name, { state: 'draft', packageId: pair });
  }
  for (const name of live) {
    await client.reset('translation', name, { state: 'draft', packageId: pair });
    await client.reset('translation', name, { packageId: pair });
  }
}

/** Whether readers in `language` are served a translation of one of the item's texts, by comparing the two documents. */
function servesTranslation(
  published: Record<string, unknown> | null | undefined,
  served: Record<string, unknown> | null | undefined,
  language: string,
): boolean {
  if (!published || !served) return false;
  const differs = (a: unknown, b: unknown) =>
    isLabel(b) && !sameLabel(isLabel(a) ? a : undefined, b) && pickLocalized(b, language) !== pickLocalized(a as I18nLabel, language);
  if (differs(published.label, served.label) || differs(published.description, served.description)) return true;
  return PARTS.some(({ list, key, texts }) => {
    const authored = partsByKey(published[list], key);
    return [...partsByKey(served[list], key)].some(([id, part]) => {
      const was = authored.get(id);
      return !!was && texts.some((slot) => differs(was[slot], part[slot]));
    });
  });
}

/**
 * The line an editor says over the names it edits, or `null` where an edit
 * changes the text itself: `active` false (the item is not saved into a
 * customization package), the source language with no translation shown, or
 * the deployment's languages not read yet.
 */
export function useItemTextNote(options: {
  readonly active: boolean;
  readonly published: Record<string, unknown> | null | undefined;
  readonly served: Record<string, unknown> | null | undefined;
  readonly locale: SupportedLocale;
}): string | null {
  const { active, published, served, locale } = options;
  const { language } = useObjectTranslation();
  const [read, setRead] = React.useState<{ locales: DeploymentLocales | null } | null>(null);
  React.useEffect(() => {
    if (!active) return;
    let live = true;
    void fetchDeploymentLocales().then((locales) => {
      if (live) setRead({ locales });
    });
    return () => {
      live = false;
    };
  }, [active]);
  if (!active || !read || !language) return null;
  const label = labelLanguageOf(language, read.locales);
  if (label.source && !servesTranslation(published, served, language)) return null;
  return tFormat('designer.field.translatedIn', locale, { language: languageName(label.locale, language) });
}
