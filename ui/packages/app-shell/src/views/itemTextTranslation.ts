// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43802 — the name of an installed app's dashboard or report,
 * typed outside the deployment's source language, is that language's
 * translation, never the stored text: the rule of the design mode's menu
 * (objectstack#36504, `layout/designModeMenuSave.ts`) and of a base's field
 * labels (objectstack#39470, `inspectors/fieldDisplayTranslation.tsx`).
 *
 * The editors stage the whole document. At the commit {@link splitItemTexts}
 * compares its texts (the name, the description, each card's title) with the
 * document as it was opened. A text typed in another language goes back to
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
 * translation and never removes the text another language reads. A card added
 * in the same edit has no text another reader could lose and is stored as
 * typed.
 *
 * Only an item saved into a customization package is split. A package that
 * can be written is the author's own, and its text is stored as typed.
 *
 * @module
 */

import * as React from 'react';
import { clearLocalized, pickLocalized, useObjectTranslation } from '@object-ui/i18n';
import type { I18nLabel } from '@objectstack/spec/ui';
import {
  fetchDeploymentLocales,
  labelLanguageOf,
  type AppMenuSaveDoors,
  type DeploymentLocales,
} from '../layout/designModeMenuSave.js';
import { languageName } from './metadata-admin/inspectors/fieldDisplayTranslation.js';
import { tFormat, type SupportedLocale } from './metadata-admin/i18n.js';
import { isRecord, translationItemName, writeTranslationItem, type TranslationItemTexts } from './metadata-admin/translationItemWrite.js';
import { isLabel, sameLabel } from './studio-design/servedNavText.js';

/** The types whose names are split, and the translation group each is read from. */
const GROUPS = { dashboard: 'dashboards', report: 'reports' } as const;
export type ItemTextType = keyof typeof GROUPS;

/** One item's texts in one language; `null` drops the pair's text. */
export interface ItemTextEdits {
  readonly label?: string | null;
  readonly description?: string | null;
  /** A dashboard's card titles, by card `id`. */
  readonly widgets?: Readonly<Record<string, string | null>>;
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
  const edits: { label?: string | null; description?: string | null; widgets?: Record<string, string | null> } = {};
  for (const key of ['label', 'description'] as const) {
    const text = translationOf(opened[key], edited[key], language, source);
    if (text === undefined) continue;
    edits[key] = text;
    body = withOpened(body, opened, key);
  }
  if (Array.isArray(edited.widgets) && Array.isArray(opened.widgets)) {
    const before = new Map<string, Record<string, unknown>>();
    for (const widget of opened.widgets) {
      if (isRecord(widget) && typeof widget.id === 'string' && !before.has(widget.id)) before.set(widget.id, widget);
    }
    const titles: Record<string, string | null> = {};
    const widgets = edited.widgets.map((widget: unknown) => {
      const was = isRecord(widget) && typeof widget.id === 'string' ? before.get(widget.id) : undefined;
      if (!was || !isRecord(widget)) return widget;
      const text = translationOf(was.title, widget.title, language, source);
      if (text === undefined) return widget;
      titles[widget.id as string] = text;
      return withOpened(widget, was, 'title');
    });
    if (Object.keys(titles).length > 0) {
      edits.widgets = titles;
      body = { ...body, widgets };
    }
  }
  return Object.keys(edits).length > 0 ? { body, edits } : { body: edited, edits: null };
}

/** `node` with `key` set to `text`, or without it for `null`. */
function withText(node: Record<string, unknown>, key: string, text: string | null | undefined): Record<string, unknown> {
  if (text === undefined) return node;
  const { [key]: _was, ...rest } = node;
  return text === null ? rest : { ...rest, [key]: text };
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
  const group = isRecord(stored[GROUPS[type]]) ? (stored[GROUPS[type]] as Record<string, unknown>) : {};
  const before = isRecord(group[name]) ? (group[name] as Record<string, unknown>) : {};
  let node = withText(withText(before, 'label', edits.label), 'description', edits.description);
  if (edits.widgets) {
    const widgets: Record<string, unknown> = { ...(isRecord(node.widgets) ? node.widgets : {}) };
    for (const [id, title] of Object.entries(edits.widgets)) {
      const next = withText(isRecord(widgets[id]) ? (widgets[id] as Record<string, unknown>) : {}, 'title', title);
      if (Object.keys(next).length > 0) widgets[id] = next;
      else delete widgets[id];
    }
    const { widgets: _was, ...rest } = node;
    node = Object.keys(widgets).length > 0 ? { ...rest, widgets } : rest;
  }
  const texts = (value: Record<string, unknown>) => [
    value.label,
    value.description,
    ...Object.keys(edits.widgets ?? {}).map((id) => (isRecord(value.widgets) && isRecord(value.widgets[id]) ? value.widgets[id].title : undefined)),
  ];
  if (JSON.stringify(texts(node)) === JSON.stringify(texts(before))) return null;
  return { ...stored, [GROUPS[type]]: { ...group, [name]: node } };
}

/** Write `edits` as the `locale` translation of the item, in the package `target`, and publish it. */
export async function writeItemTexts(
  write: { readonly type: ItemTextType; readonly name: string; readonly locale: string; readonly edits: ItemTextEdits },
  target: string,
  texts: TranslationItemTexts,
  doors: Pick<AppMenuSaveDoors, 'client'>,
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
  reset(type: string, name: string, options: { state?: 'draft'; packageId: string }): Promise<unknown>;
}

/**
 * Remove every translation {@link writeItemTexts} wrote of the item in the
 * customization package `pair`: Restore brings back the shipped names too.
 * Matched by the item name each language is written under, so a translation
 * somebody made there under another name stays.
 */
export async function removeItemTexts(
  client: ItemTextRestoreClient,
  item: { readonly type: string; readonly name: string },
  pair: string,
): Promise<void> {
  if (!own(GROUPS, item.type)) return;
  for (const row of await client.list('translation', { packageId: pair })) {
    if (!isRecord(row) || typeof row.name !== 'string' || typeof row.locale !== 'string') continue;
    if (row.name !== translationItemName(item.name, item.type, row.locale)) continue;
    await client.reset('translation', row.name, { state: 'draft', packageId: pair });
    await client.reset('translation', row.name, { packageId: pair });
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
  const titles = new Map<unknown, unknown>();
  if (Array.isArray(published.widgets)) for (const w of published.widgets) if (isRecord(w)) titles.set(w.id, w.title);
  return Array.isArray(served.widgets) && served.widgets.some((w) => isRecord(w) && titles.has(w.id) && differs(titles.get(w.id), w.title));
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
