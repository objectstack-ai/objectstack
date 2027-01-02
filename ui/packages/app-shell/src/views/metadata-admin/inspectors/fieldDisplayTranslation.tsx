// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A base field's display text typed outside the source language is that
 * language's translation, written into the base's paired `.custom` package
 * (objectstack#39470, ADR-0146 D2/D10).
 *
 * The field inspector edits a read-only base's own field through its pair's
 * object extension, within the display-property whitelist
 * (`BASE_FIELD_DISPLAY_WHITELIST`). The extension's patch is the field's own
 * text, read in every language that has no translation of it. Where the base
 * package ships a translation for the reader's language, that translation is
 * what the reader sees (`useSafeFieldLabel().fieldLabel` reads the bundle
 * first), so a label patched in a translated console changed nothing anyone
 * in that language saw.
 *
 * The rule is the design mode menu's (objectstack#36504, `designModeMenuSave`):
 * a label or option label typed in a language that is not the deployment's
 * source language, or typed over a translation the author was shown, is that
 * language's translation and never the field's own text. It is held in a
 * buffer ({@link useFieldDisplayTranslationBuffer}) that the host's Save
 * writes: the `translation` item `OBJECT_fields_LOCALE`
 * ({@link fieldTranslationName}) in the pair, at the keys a field is
 * translated by (`objects.OBJECT.fields.FIELD.label` and
 * `.options.VALUE`). The authored translation layer is read over the shipped
 * bundles, so that language reads the new text, every other language keeps
 * its own, and a reinstall of the base, which rewrites only the base, leaves
 * the pair's translation in place.
 *
 * Help text and placeholder are not routed: the console reads them from the
 * served field, where a slot the pair's patch changed reads the patch, not
 * the base's translation. A field description has no translation key.
 *
 * A field of a package that can be written is its author's own, and its text
 * is stored as typed, unless a translation STORED in that package covers it
 * (objectstack#47973). An app installed as an editable copy holds every
 * language it shipped with that way, so a new name was shown in no language.
 * There a name typed in the source language changes the field's own text and
 * the stored translation together; one typed in another language changes that
 * language's stored translation alone. A text no stored translation covers is
 * written as before.
 *
 * Outside a host that provides the buffer ({@link FieldDisplayTranslationContext}),
 * nothing here changes what the inspector writes.
 *
 * @module
 */

import * as React from 'react';
import { useAdapter } from '@object-ui/react';
import { useObjectTranslation, useReloadAppTranslations, useSafeFieldLabel } from '@object-ui/i18n';
import { emitMetadataRefresh } from '../../../assistant/assistantBus.js';
import {
  fetchDeploymentLocales,
  labelLanguageOf,
  type AppMenuSaveDoors,
  type DeploymentLocales,
} from '../../../layout/designModeMenuSave.js';
import { showTranslatedNames } from '../../../layout/designModeFieldEdits.js';
import type { TextPath } from '../../itemTextSlots.js';
import {
  isRecord,
  isTranslationDrafted,
  planTranslationItems,
  storedTextAt,
  translationItemName,
  translationItemsIn,
  writeTranslationItem,
  type TranslationText,
} from '../translationItemWrite.js';
import { t, tFormat, type SupportedLocale } from '../i18n.js';
import { readFields } from '../previews/object-fields-io.js';
import { useStudioSaveEntry, type StudioSaveResult } from '../../studio-design/studioSaveBar.js';

/** The language edits are typed in: the deployment's code for it, and whether it is the source language. */
export interface FieldEditLanguage {
  readonly locale: string;
  readonly source: boolean;
}

/** One field's pending translation: its label and its option labels by stored value; `null` drops the pair's text. */
export interface FieldTranslationEdit {
  readonly label?: string | null;
  readonly options?: Readonly<Record<string, string | null>>;
}

/** Pending translations, by object, then by field. */
export type FieldTranslationEdits = Readonly<Record<string, Readonly<Record<string, FieldTranslationEdit>>>>;

/** What the field inspector reads from its host: the language edits are typed in, and the buffer. */
export interface FieldDisplayTranslationSink {
  /** `null` until the deployment's languages are read, or when they cannot be: edits then go to the field's own text. */
  readonly language: FieldEditLanguage | null;
  readonly pending: FieldTranslationEdits;
  /**
   * The own label the field has as saved, or that of one of its options
   * (objectstack#46634); `undefined` where the host does not know it. Whether
   * a translation is shown over the own text is judged against this one, never
   * the text being typed: judged against that, the first keystroke of a rename
   * made the two differ, and the rest of the name went to the translation.
   */
  readonly savedLabel?: (fieldName: string, option?: string) => string | undefined;
  /**
   * Given for an object of a package that can be written (objectstack#47973):
   * the text a translation stored in that package shows for the field, or for
   * one of its options, in {@link language}; `undefined` where none covers it.
   */
  readonly storedText?: (objectName: string, fieldName: string, option?: string) => string | undefined;
  /** Merge `edit` into the field's pending translation. */
  readonly stage: (objectName: string, fieldName: string, edit: FieldTranslationEdit) => void;
}

/** Provided by the host that saves the buffer; absent, the inspector writes as it always has. */
export const FieldDisplayTranslationContext = React.createContext<FieldDisplayTranslationSink | null>(null);

/**
 * The `translation` item a field's text in `locale` is written to: one per
 * object and language, `OBJECT_fields_LOCALE` in the item-name grammar
 * (`crm_opportunity_fields_zh_cn`), so a save reads and writes the field text
 * of one object in one language and nothing else.
 */
export function fieldTranslationName(objectName: string, locale: string): string {
  return translationItemName(objectName, 'fields', locale, 'object');
}

/**
 * `stored` (a translation item's body) with `fields` applied to the object
 * `objectName`: each label and option label set, or dropped for `null`; a
 * field node left with nothing is deleted, as is an emptied `options` map.
 * The item's other objects and keys are kept.
 */
export function withFieldTranslations(
  stored: Record<string, unknown>,
  objectName: string,
  fields: Readonly<Record<string, FieldTranslationEdit>>,
): Record<string, unknown> {
  const objects = isRecord(stored.objects) ? stored.objects : {};
  const object = isRecord(objects[objectName]) ? objects[objectName] : {};
  const nodes: Record<string, unknown> = { ...(isRecord(object.fields) ? object.fields : {}) };
  for (const [field, edit] of Object.entries(fields)) {
    const node: Record<string, unknown> = { ...(isRecord(nodes[field]) ? nodes[field] : {}) };
    if (edit.label !== undefined) {
      if (edit.label === null) delete node.label;
      else node.label = edit.label;
    }
    if (edit.options) {
      const options: Record<string, unknown> = { ...(isRecord(node.options) ? node.options : {}) };
      for (const [value, label] of Object.entries(edit.options)) {
        if (label === null) delete options[value];
        else options[value] = label;
      }
      if (Object.keys(options).length > 0) node.options = options;
      else delete node.options;
    }
    if (Object.keys(node).length > 0) nodes[field] = node;
    else delete nodes[field];
  }
  return { ...stored, objects: { ...objects, [objectName]: { ...object, fields: nodes } } };
}

/** The sentence a refused translation write is said with when a draft of it is already pending. */
export interface FieldTranslationTexts {
  readonly pendingDraft: string;
}

/** Where a field's label, or that of one of its options, stands in a translation item. */
function fieldTextPath(objectName: string, fieldName: string, option?: string): TextPath {
  const field = ['objects', objectName, 'fields', fieldName];
  return option === undefined ? [...field, 'label'] : [...field, 'options', option];
}

/** One text of a field edit, with the edit that writes it alone. */
interface FieldText extends TranslationText {
  readonly field: string;
  readonly option?: string;
}

function fieldTextsOf(objectName: string, fields: Readonly<Record<string, FieldTranslationEdit>>): FieldText[] {
  return Object.entries(fields).flatMap(([field, { label, options }]) => [
    ...(label !== undefined ? [{ field, text: label, path: fieldTextPath(objectName, field) }] : []),
    ...Object.entries(options ?? {}).map(([option, text]) => ({ field, option, text, path: fieldTextPath(objectName, field, option) })),
  ]);
}

function fieldEditsOf(texts: readonly FieldText[]): Record<string, FieldTranslationEdit> {
  const fields: Record<string, { label?: string | null; options?: Record<string, string | null> }> = {};
  for (const { field, option, text } of texts) {
    const edit = (fields[field] ??= {});
    if (option === undefined) edit.label = text;
    else edit.options = { ...edit.options, [option]: text };
  }
  return fields;
}

/**
 * Write `fields` as the `locale` translation of the object `objectName` in the
 * package `target`, and publish it: each text to the item that holds it, else
 * to the object's own ({@link planTranslationItems}, {@link writeTranslationItem}).
 */
export async function writeFieldTranslations(
  write: { readonly objectName: string; readonly locale: string; readonly fields: Readonly<Record<string, FieldTranslationEdit>> },
  target: string,
  texts: FieldTranslationTexts,
  doors: Pick<AppMenuSaveDoors, 'client'>,
): Promise<void> {
  const { objectName, locale, fields } = write;
  const own = { name: fieldTranslationName(objectName, locale), locale };
  for (const item of await planTranslationItems(doors.client, target, own, fieldTextsOf(objectName, fields))) {
    await writeTranslationItem(
      {
        name: item.name,
        locale: item.locale,
        apply: (stored) => withFieldTranslations(stored, objectName, fieldEditsOf(item.texts)),
      },
      target,
      texts,
      doors,
    );
  }
}

/** The name of the language `locale`, in the language `reader`; the tag itself where the runtime names none. */
export function languageName(locale: string, reader: string): string {
  try {
    return new Intl.DisplayNames([reader, 'en'], { type: 'language' }).of(locale) ?? locale;
  } catch {
    return locale;
  }
}

/**
 * The part of `edited` the object `fields` as saved still has a place for
 * (objectstack#47973): the text of a field or an option removed since is left
 * out. A name typed in the source language is the field's own too, and is
 * answered as it was saved; `unsaved` when that is not the one typed.
 */
function savedTexts(
  edited: Readonly<Record<string, FieldTranslationEdit>>,
  fields: unknown,
  source: boolean,
): { readonly fields: Readonly<Record<string, FieldTranslationEdit>>; readonly unsaved: boolean } {
  const saved = new Map(readFields(fields).entries.map((entry) => [entry.name, entry.def]));
  const kept: Record<string, FieldTranslationEdit> = {};
  let unsaved = false;
  const differs = (label: unknown, text: string | null) => source && (typeof label === 'string' ? label : '').trim() !== (text ?? '').trim();
  for (const [name, { label, options }] of Object.entries(edited)) {
    const def = saved.get(name);
    if (!def) continue;
    if (label !== undefined && differs(def.label, label)) unsaved = true;
    const rows = new Map((Array.isArray(def.options) ? def.options : []).filter(isRecord).map((row) => [row.value, row]));
    const texts = Object.entries(options ?? {}).filter(([value]) => rows.has(value));
    if (texts.some(([value, text]) => differs(rows.get(value)?.label, text))) unsaved = true;
    if (label === undefined && texts.length === 0) continue;
    const savedAs = (own: unknown, text: string | null) => (differs(own, text) ? (typeof own === 'string' && own.trim() ? own : null) : text);
    kept[name] = {
      ...(label !== undefined ? { label: savedAs(def.label, label) } : {}),
      ...(texts.length > 0 ? { options: Object.fromEntries(texts.map(([value, text]) => [value, savedAs(rows.get(value)?.label, text)])) } : {}),
    };
  }
  return { fields: kept, unsaved };
}

/** The host's side of the buffer: what it provides to the inspector, and what its Save registers. */
export interface FieldDisplayTranslationBuffer {
  readonly sink: FieldDisplayTranslationSink;
  readonly dirty: boolean;
  readonly save: () => Promise<StudioSaveResult>;
  readonly cancel: () => void;
  /** Whether the object's own save must wait: {@link save} would be refused for a pending draft of a translation its new names go with. */
  readonly blocked: (client: Parameters<typeof isTranslationDrafted>[0]) => Promise<boolean>;
}

/**
 * The buffer a host keeps for the field inspector's translated edits
 * (objectstack#39470), registered with the page's one Save and Cancel
 * (`useStudioSaveEntry`, after the object's own buffers): Save writes each
 * object's pending text into the pair `pairFor` answers
 * ({@link writeFieldTranslations}); Cancel drops it. `label` names the entry
 * in the Save's toast; `active` false registers nothing and stages nothing.
 */
export function useFieldDisplayTranslationBuffer(options: {
  readonly active: boolean;
  readonly label: string;
  /** The name the object's own save just gave it, for the toast; absent where it kept its name. */
  readonly renamed?: () => string | undefined;
  readonly order: number;
  readonly pairFor: () => Promise<string>;
  readonly client: AppMenuSaveDoors['client'];
  readonly locale: SupportedLocale;
  /** The open object's `fields` as saved ({@link FieldDisplayTranslationSink.savedLabel}). */
  readonly savedFields?: unknown;
  /**
   * Given for an object of a package that can be written (objectstack#47973):
   * the package, whose stored translations are edited, and its object's
   * `fields` as last saved, read after the object's own save. `settled` when
   * nothing of the object is left unsaved: a name it holds otherwise than it
   * was typed is somebody else's then, which the author took (ADR-0171 D5), and
   * is stored as it is there.
   */
  readonly own?: { readonly packageId: string; readonly fieldsNow: () => unknown; readonly settled?: () => boolean } | null;
  readonly readLocales?: () => Promise<DeploymentLocales | null>;
}): FieldDisplayTranslationBuffer {
  const { active, label, order, pairFor, client, locale, savedFields } = options;
  const readLocales = options.readLocales ?? fetchDeploymentLocales;
  const { i18n } = useObjectTranslation();
  const reloadAppTranslations = useReloadAppTranslations();
  const adapter = useAdapter();
  const session = typeof i18n?.language === 'string' ? i18n.language : '';
  // The language is read for the session language it was asked for: a switch
  // reads none until its own answer is in. Unlike the menu, a deployment
  // whose languages cannot be read routes nothing: with no source language
  // known, a label typed in it would otherwise become a translation of the
  // source language itself.
  const [read, setRead] = React.useState<{ session: string; language: FieldEditLanguage } | null>(null);
  React.useEffect(() => {
    let live = true;
    if (!active || !session) return;
    void readLocales().then(
      (locales) => {
        if (live && locales) setRead({ session, language: labelLanguageOf(session, locales) });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [active, session, readLocales]);
  const spoken = active && read?.session === session ? read.language : null;
  // objectstack#47973: what the package itself stores in that language. Until
  // it is read, no language is answered and a name is the field's own.
  const own = options.own ?? null;
  const ownPackage = own?.packageId;
  const spokenLocale = spoken?.locale;
  const [stored, setStored] = React.useState<{ of: string; items: readonly unknown[] } | null>(null);
  const [storedReads, setStoredReads] = React.useState(0);
  const storedKey = JSON.stringify([ownPackage, spokenLocale]);
  React.useEffect(() => {
    if (!ownPackage || !spokenLocale) return;
    let live = true;
    void translationItemsIn(client, ownPackage, spokenLocale).then(
      (items) => {
        if (live) setStored({ of: storedKey, items });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [client, ownPackage, spokenLocale, storedKey, storedReads]);
  const ownItems = ownPackage && stored?.of === storedKey ? stored.items : null;
  const language = ownPackage && !ownItems ? null : spoken;
  const ownRef = React.useRef(own);
  const renamedRef = React.useRef(options.renamed);
  React.useLayoutEffect(() => {
    ownRef.current = own;
    renamedRef.current = options.renamed;
  });
  const [pending, setPending] = React.useState<FieldTranslationEdits>({});
  const stage = React.useCallback((objectName: string, fieldName: string, edit: FieldTranslationEdit) => {
    setPending((prev) => {
      const object = prev[objectName] ?? {};
      const before = object[fieldName] ?? {};
      const options = edit.options ? { ...(before.options ?? {}), ...edit.options } : before.options;
      const next: FieldTranslationEdit = {
        ...(edit.label !== undefined ? { label: edit.label } : before.label !== undefined ? { label: before.label } : {}),
        ...(options ? { options } : {}),
      };
      return { ...prev, [objectName]: { ...object, [fieldName]: next } };
    });
  }, []);
  const pendingRef = React.useRef(pending);
  React.useLayoutEffect(() => {
    pendingRef.current = pending;
  });
  const dirty = Object.values(pending).some((fields) => Object.keys(fields).length > 0);
  const save = React.useCallback(async (): Promise<StudioSaveResult> => {
    const held = pendingRef.current;
    if (!language) return { kind: 'declined' };
    try {
      const target = await pairFor();
      let dropped = false;
      let waiting = false;
      for (const [objectName, edited] of Object.entries(held)) {
        if (Object.keys(edited).length === 0) continue;
        const now = ownRef.current ? savedTexts(edited, ownRef.current.fieldsNow(), language.source) : { fields: edited, unsaved: false };
        // The object's own save was refused: its new names are not live, so their translation waits too.
        if (now.unsaved && !ownRef.current?.settled?.()) {
          waiting = true;
          continue;
        }
        const { fields } = now;
        await writeFieldTranslations(
          { objectName, locale: language.locale, fields },
          target,
          { pendingDraft: t('designer.field.translationPendingDraft', locale) },
          { client },
        );
        // The page's translations are read once: without this, the box, the
        // table and every list went back to the old name (objectstack#46634).
        showTranslatedNames(i18n, objectName, fields, session);
        dropped ||= Object.values(fields).some(({ label, options }) =>
          label === null || Object.values(options ?? {}).includes(null));
        setPending((prev) => {
          if (prev[objectName] !== edited) return prev;
          const { [objectName]: _saved, ...rest } = prev;
          return rest;
        });
      }
      // Under a text taken off, the package's own may show again: only the server knows it.
      if (dropped) await reloadAppTranslations(session);
      if (waiting) return { kind: 'declined' };
      if (ownRef.current) setStoredReads((n) => n + 1);
      emitMetadataRefresh();
      // A reader of the source language sees the served text (objectstack#46634),
      // which is still the one read before this save. The save is done: it does
      // not wait for this read, nor fail with it.
      for (const objectName of Object.keys(held)) {
        void (async () => adapter?.getObjectSchema(objectName))().catch(() => undefined);
      }
      return { kind: 'saved', label: renamedRef.current?.() };
    } catch (err) {
      return { kind: 'refused', reason: err instanceof Error ? err.message : String(err) };
    }
  }, [language, pairFor, client, locale, i18n, session, reloadAppTranslations, adapter]);
  const cancel = React.useCallback(() => setPending({}), []);
  useStudioSaveEntry(active ? { label, order, dirty, held: null, save, cancel } : null);
  const saved = React.useMemo(() => readFields(savedFields).entries, [savedFields]);
  const savedLabel = React.useCallback(
    (fieldName: string, option?: string) => {
      const def = saved.find((entry) => entry.name === fieldName)?.def;
      if (option === undefined) return typeof def?.label === 'string' ? def.label : undefined;
      const row: unknown = Array.isArray(def?.options)
        ? def.options.find((candidate: unknown) => isRecord(candidate) && candidate.value === option)
        : undefined;
      return isRecord(row) && typeof row.label === 'string' ? row.label : undefined;
    },
    [saved],
  );
  const sink = React.useMemo<FieldDisplayTranslationSink>(
    () => ({
      language: active ? language : null,
      pending,
      savedLabel,
      stage,
      ...(ownPackage
        ? { storedText: (objectName, fieldName, option) => storedTextAt(ownItems ?? [], fieldTextPath(objectName, fieldName, option)) }
        : {}),
    }),
    [active, language, pending, savedLabel, stage, ownPackage, ownItems],
  );
  const blocked = React.useCallback(
    async (drafts: Parameters<typeof isTranslationDrafted>[0]) => {
      if (!ownPackage || !language?.source) return false;
      for (const [objectName, fields] of Object.entries(pendingRef.current)) {
        const item = { name: fieldTranslationName(objectName, language.locale), locale: language.locale };
        if (await isTranslationDrafted(drafts, ownPackage, item, fieldTextsOf(objectName, fields))) return true;
      }
      return false;
    },
    [ownPackage, language],
  );
  return { sink, dirty, save, cancel, blocked };
}

/** A routed input: the text shown in the session language, its commit, and the sentence said under it. */
export interface RoutedFieldLabel {
  readonly value: string;
  readonly commit: (next: string) => void;
  /** `null` where the new name is the field's own too: nothing is particular to one language. */
  readonly note: string | null;
  /** The name typed is the field's own text too, and is written there as well (objectstack#47973). */
  readonly writesOwn: boolean;
  /** A new name is typed and not saved yet. */
  readonly staged: boolean;
}

/**
 * The Label input of a base field, routed to the session language's
 * translation, or `null` where it edits the field's own label as before: no
 * host buffer, not display-patch mode, the languages not read yet, or the
 * source language with no translation shown over the label. In a package that
 * can be written, where no stored translation covers the label
 * ({@link FieldDisplayTranslationSink.storedText}).
 */
export function useRoutedFieldLabel(options: {
  readonly active: boolean;
  readonly objectName: string;
  readonly fieldName: string;
  readonly sourceLabel: string;
  readonly locale: SupportedLocale;
  /** The host's own sink, for the host itself: it stands above the context it provides. */
  readonly sink?: FieldDisplayTranslationSink;
}): RoutedFieldLabel | null {
  const { active, objectName, fieldName, sourceLabel, locale } = options;
  const provided = React.useContext(FieldDisplayTranslationContext);
  const sink = options.sink ?? provided;
  const { fieldLabel } = useSafeFieldLabel();
  const { i18n } = useObjectTranslation();
  const translated = objectName && fieldName ? fieldLabel(objectName, fieldName, '') : '';
  const language = sink?.language ?? null;
  const savedLabel = sink?.savedLabel?.(fieldName) ?? sourceLabel;
  const stored = sink?.storedText?.(objectName, fieldName);
  const covered = sink?.storedText ? stored !== undefined : !language?.source || (!!translated && translated !== savedLabel);
  const routed = active && !!sink && !!language && !!fieldName && covered;
  const pendingLabel = routed ? sink!.pending[objectName]?.[fieldName]?.label : undefined;
  const shown = stored ?? (translated || sourceLabel);
  const commit = React.useCallback(
    (next: string) => {
      if (!sink) return;
      // An emptied input drops the pair's text: the package's translation shows again.
      if (next.trim() === '') sink.stage(objectName, fieldName, { label: null });
      else sink.stage(objectName, fieldName, { label: next });
    },
    [sink, objectName, fieldName],
  );
  if (!routed || !language) return null;
  if (sink?.storedText && language.source) return { value: sourceLabel, commit, note: null, writesOwn: true, staged: pendingLabel !== undefined };
  const reader = typeof i18n?.language === 'string' && i18n.language ? i18n.language : language.locale;
  return {
    value: pendingLabel === null ? '' : pendingLabel ?? shown,
    commit,
    note: tFormat('designer.field.translatedIn', locale, { language: languageName(language.locale, reader) }),
    writesOwn: false,
    staged: pendingLabel !== undefined,
  };
}

/** One option of the inspector's option editor, as far as routing reads it. */
interface RoutableOptionRow {
  readonly kind: string;
  readonly option?: { readonly value: string; readonly label?: string };
}

/**
 * The option editor of a base field, routed to the session language's
 * translation, or `null` where it edits the options as before (the
 * conditions of {@link useRoutedFieldLabel}, the source language routing
 * only where an option's translation is shown over its label). Routed, each
 * option shows the label its readers see in that language, and a label edit
 * is staged as that option's translation; the options themselves are never
 * written, as only labels are editable on a base field.
 *
 * In a package that can be written, `toOwn` turns the rows edited into those
 * the field stores (objectstack#47973): an option whose stored translation is
 * shown keeps its own label there, and every other edit of it is the field's.
 */
export function useRoutedOptionLabels<R extends RoutableOptionRow>(options: {
  readonly active: boolean;
  readonly objectName: string;
  readonly fieldName: string;
  readonly rows: readonly R[];
}): { readonly rows: R[]; readonly onChange: (next: R[]) => void; readonly toOwn?: (next: R[]) => R[] } | null {
  const { active, objectName, fieldName, rows } = options;
  const sink = React.useContext(FieldDisplayTranslationContext);
  const { fieldOptionLabel } = useSafeFieldLabel();
  const language = sink?.language ?? null;
  const storedText = sink?.storedText;
  const translatedOf = (row: R) =>
    row.kind === 'option' && row.option && objectName && fieldName
      ? fieldOptionLabel(objectName, fieldName, row.option.value, '')
      : '';
  if (storedText) return active && language && fieldName ? ownOptionLabels(sink!, storedText, language, { objectName, fieldName, rows }) : null;
  const routed =
    active &&
    !!sink &&
    !!language &&
    !!fieldName &&
    (!language.source || rows.some((row) =>
      !!translatedOf(row) && translatedOf(row) !== (sink.savedLabel?.(fieldName, row.option!.value) ?? row.option?.label)));
  if (!routed || !sink) return null;
  const pendingOptions = sink.pending[objectName]?.[fieldName]?.options ?? {};
  const shownLabel = (row: R): string => {
    const value = row.option!.value;
    if (value in pendingOptions) return pendingOptions[value] ?? row.option!.label ?? '';
    return translatedOf(row) || (row.option!.label ?? '');
  };
  const shownRows = rows.map((row) =>
    row.kind === 'option' && row.option ? ({ ...row, option: { ...row.option, label: shownLabel(row) } } as R) : row,
  );
  const onChange = (next: R[]) => {
    const edits: Record<string, string | null> = {};
    for (const row of next) {
      if (row.kind !== 'option' || !row.option) continue;
      const before = shownRows.find((r) => r.kind === 'option' && r.option?.value === row.option!.value);
      const label = row.option.label ?? '';
      if (!before?.option || (before.option.label ?? '') === label) continue;
      edits[row.option.value] = label.trim() === '' ? null : label;
    }
    if (Object.keys(edits).length > 0) sink.stage(objectName, fieldName, { options: edits });
  };
  return { rows: shownRows, onChange };
}

/** {@link useRoutedOptionLabels} for a field of a package that can be written, or `null` where no stored translation covers an option. */
function ownOptionLabels<R extends RoutableOptionRow>(
  sink: FieldDisplayTranslationSink,
  storedText: NonNullable<FieldDisplayTranslationSink['storedText']>,
  language: FieldEditLanguage,
  { objectName, fieldName, rows }: { readonly objectName: string; readonly fieldName: string; readonly rows: readonly R[] },
): { readonly rows: R[]; readonly onChange: (next: R[]) => void; readonly toOwn: (next: R[]) => R[] } | null {
  const pending = sink.pending[objectName]?.[fieldName]?.options ?? {};
  const coveredText = (value: string): string | undefined =>
    value in pending ? (pending[value] ?? '') : storedText(objectName, fieldName, value);
  if (!rows.some((row) => row.kind === 'option' && row.option && coveredText(row.option.value) !== undefined)) return null;
  const withLabel = (row: R, label: string | undefined): R => ({ ...row, option: { ...row.option, label } }) as R;
  /** The row an edited one was: by its value, else in its place when its value is what changed. */
  const before = (row: R, at: number, next: readonly R[]): R | undefined =>
    rows.find((r) => r.kind === 'option' && r.option?.value === row.option!.value) ??
    (next.length === rows.length && rows[at]?.kind === 'option' ? rows[at] : undefined);
  return {
    rows: rows.map((row) => {
      const text = language.source || row.kind !== 'option' || !row.option ? undefined : coveredText(row.option.value);
      return text === undefined ? row : withLabel(row, text);
    }),
    onChange: (next) => {
      const edits: Record<string, string | null> = {};
      next.forEach((row, at) => {
        const was = row.kind === 'option' && row.option ? before(row, at, next) : undefined;
        if (!was) return;
        const covered = coveredText(was.option!.value);
        if (covered === undefined) return;
        const label = row.option!.label ?? '';
        // The value changed and not the name: the name follows it.
        const moved = row.option!.value !== was.option!.value && !language.source;
        if (!moved && (language.source ? (was.option!.label ?? '') : covered) === label) return;
        edits[row.option!.value] = label.trim() === '' ? null : label;
      });
      if (Object.keys(edits).length > 0) sink.stage(objectName, fieldName, { options: edits });
    },
    toOwn: (next) =>
      language.source
        ? next
        : next.map((row, at) => {
            const was = row.kind === 'option' && row.option ? before(row, at, next) : undefined;
            return was && coveredText(was.option!.value) !== undefined ? withLabel(row, was.option!.label) : row;
          }),
  };
}
