// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One object's change under the design mode (objectstack#39376): everything
 * the mode changes about an object's pages, staged as ONE change under the
 * object's item key ({@link objectChangeKey}, `object/NAME`, the spelling
 * `designModeItemKey` gives every whole item) and written by one 「Save」 as
 * one write of the object (`designModeObjectSave.ts`):
 *
 * - `pins`: the header buttons of its list page and record page
 *   (`actionLayout`, objectstack#36366);
 * - `tabs`: its record page's tabs (`relatedLists`, objectstack#36499);
 * - `fieldGroups`: its field groups, laid out on the record page
 *   (`fieldGroups`);
 * - `highlights`: its highlight fields (`highlightFields`, ADR-0085);
 * - `newFields`: the fields created on one of its lists (`fields`,
 *   objectstack#45521);
 * - `fieldEdits`: what was changed about its fields there.
 *
 * Each surface edits its own part and leaves the others as staged
 * ({@link withObjectChangePart}); a part edited back to where it opened is
 * taken off, and the change goes when its last part does. So a 「Save」 after
 * pins, a tab and a field group were changed on one object publishes the
 * object once, never once per surface.
 *
 * This module is the light half every surface reads (the page header
 * included): the key, the parts and their names. The write is
 * `designModeObjectSave.ts`.
 *
 * @module
 */

import type { useObjectTranslation } from '@object-ui/i18n';
import type { DraftPin } from '../views/metadata-admin/draftVersionGuard.js';
import { designModeItemKey } from './designMode.js';
import type { ObjectPins } from './designModeHeaderPinsModel.js';
import type { RecordTabsChange } from '../views/RecordTabsConfig.js';
import type { RecordTabsDraft } from '../views/recordTabsConfigModel.js';

/** The type an object's change is staged under (`designModeItemKey`). */
const OBJECT_ITEM_TYPE = 'object';
const OBJECT_KEY_PREFIX = designModeItemKey(OBJECT_ITEM_TYPE, '');

/** The design mode's key for everything staged about the object `objectName`. */
export function objectChangeKey(objectName: string): string {
  return designModeItemKey(OBJECT_ITEM_TYPE, objectName);
}

/** The object a staged key names, when it is an object's change ({@link objectChangeKey}); else `null`. */
export function objectChangeName(key: string): string | null {
  return key.startsWith(OBJECT_KEY_PREFIX) && key.length > OBJECT_KEY_PREFIX.length
    ? key.slice(OBJECT_KEY_PREFIX.length)
    : null;
}

/** The header buttons, and the object as served when they were arranged (what a name is checked against). */
export interface ObjectPinsPart {
  readonly pins: ObjectPins;
  readonly served: unknown;
}

/**
 * The field groups as arranged (`fieldGroups[].fields` spelling, every group
 * listing its members), and as the editor opened them: a group whose label
 * did not change keeps the label its document stores.
 */
export interface ObjectFieldGroupsPart {
  readonly fieldGroups: readonly Record<string, unknown>[];
  readonly opened: readonly Record<string, unknown>[];
}

/** The highlight fields, in order; `null` takes the key off. */
export interface ObjectHighlightsPart {
  readonly highlightFields: readonly string[] | null;
}

/**
 * objectstack#45521 — the fields created and not saved yet, each under the
 * name it is stored by, with its definition. They go after every field the
 * object has.
 */
export interface ObjectNewFieldsPart {
  readonly added: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  /** The object's record page lists its fields by hand, so it does not draw these: said once they are saved. */
  readonly offRecordPage?: boolean;
}

/** One option as edited: the value it is stored by, and only what changed about it. One just added carries its name and colour. */
export interface ObjectFieldOptionEdit {
  readonly value: string;
  readonly label?: string;
  readonly color?: string;
  /** Removed: the field goes on listing it for the records that hold it, and offers it to nobody (`isOptionWithdrawn`). */
  readonly withdrawn?: boolean;
}

/** objectstack#45521 — what an administrator changed about one field on a list, and only that. */
export interface ObjectFieldEdit {
  /** The field's name as readers see it, the new one when it is renamed: what the bar says. */
  readonly shown: string;
  /** The object's own document declares the field. Else the installed app does, and only its texts are patched (`BASE_FIELD_DISPLAY_WHITELIST`). */
  readonly own: boolean;
  readonly label?: string;
  /** `null` takes it off. */
  readonly description?: string | null;
  /** Every option the field keeps, in order, those withdrawn last; for a field the app declares, those renamed. */
  readonly options?: readonly ObjectFieldOptionEdit[];
  /** `null` takes it off. */
  readonly defaultValue?: string | number | boolean | null;
  /** Names typed over a translation: that language's (objectstack#39470). In the source language the field's own text changes with it (objectstack#47973). */
  readonly translation?: {
    readonly locale: string;
    readonly label?: string;
    readonly options?: Readonly<Record<string, string>>;
  };
}

/** The fields changed and not saved yet, each under the name it is stored by. */
export interface ObjectFieldEditsPart {
  readonly edited: Readonly<Record<string, ObjectFieldEdit>>;
}

/**
 * The record page's tabs as the tabs editor stages them; `initial` is the
 * draft it opened on (a tab it did not rename keeps its stored name), absent
 * when the tabs are written with no editor behind them.
 */
export type ObjectTabsPart = Omit<RecordTabsChange, 'initial'> & { readonly initial?: RecordTabsDraft };

/** What was published of an object when its change was started. */
export interface ObjectPublishedRead {
  /** The pin the write's publish is sent with. */
  readonly pin: DraftPin;
  /** The document itself, of an object that is written in its own package. */
  readonly body?: Record<string, unknown>;
}

/** What the mode holds for one object: the parts changed, and where the object is kept. */
export interface ObjectChange {
  readonly objectName: string;
  /** The package the object is served from (`_packageId`). */
  readonly packageId: string;
  readonly pins?: ObjectPinsPart;
  readonly tabs?: ObjectTabsPart;
  readonly fieldGroups?: ObjectFieldGroupsPart;
  readonly highlights?: ObjectHighlightsPart;
  readonly newFields?: ObjectNewFieldsPart;
  readonly fieldEdits?: ObjectFieldEditsPart;
  /**
   * objectstack#39372 — the read of the object's published row where its
   * write publishes (its own package, or its extension in the pair), started
   * when the change was first staged, or its form opened, and kept by every later part. What
   * another admin published since is kept beside this change, or the write's
   * publish is refused. Absent, or answering `null`, the publish is not pinned.
   */
  readonly publishedRead?: Promise<ObjectPublishedRead | null>;
}

/** The parts of an {@link ObjectChange}, in the order a save composes them. */
export const OBJECT_CHANGE_PARTS = ['pins', 'tabs', 'fieldGroups', 'highlights', 'newFields', 'fieldEdits'] as const;
export type ObjectChangePart = (typeof OBJECT_CHANGE_PARTS)[number];

/** The parts `change` holds. */
export function objectChangeParts(change: ObjectChange | null | undefined): ObjectChangePart[] {
  return change ? OBJECT_CHANGE_PARTS.filter((part) => change[part] !== undefined) : [];
}

/**
 * `held` with `part` set to `value` (taken off when `undefined`), every other
 * part as held; `null` when no part is left, so the change is unstaged. A
 * change is started for `object` when nothing is held yet.
 */
export function withObjectChangePart<P extends ObjectChangePart>(
  held: ObjectChange | null | undefined,
  object: { readonly objectName: string; readonly packageId: string },
  part: P,
  value: ObjectChange[P] | undefined,
): ObjectChange | null {
  const base: Record<string, unknown> = held ? { ...held } : { objectName: object.objectName, packageId: object.packageId };
  if (value === undefined) delete base[part];
  else base[part] = value;
  const next = base as unknown as ObjectChange;
  return objectChangeParts(next).length > 0 ? next : null;
}

/** The labels of the fields created, as they are said in one sentence. */
function newFieldLabels(part: ObjectNewFieldsPart | undefined, t: ReturnType<typeof useObjectTranslation>['t']): string {
  return Object.entries(part?.added ?? {})
    .map(([name, def]) => (typeof def.label === 'string' && def.label ? def.label : name))
    .join(t('list.newField.separator', { defaultValue: ', ' }));
}

/** The names of the fields changed, as they are said in one sentence. */
function editedFieldLabels(part: ObjectFieldEditsPart | undefined, t: ReturnType<typeof useObjectTranslation>['t']): string {
  return Object.values(part?.edited ?? {})
    .map((edit) => edit.shown)
    .join(t('list.newField.separator', { defaultValue: ', ' }));
}

/**
 * objectstack#45521 — what the bar says while fields created or changed here
 * are not saved, and what is said once they are: a field is everyone's,
 * whoever's view its column is in. Nothing for a change that touches none.
 */
export function objectChangeNotes(
  change: ObjectChange,
  t: ReturnType<typeof useObjectTranslation>['t'],
): { note?: string; savedNote?: string } {
  const created = newFieldNotes(change, t);
  const fields = editedFieldLabels(change.fieldEdits, t);
  if (!fields) return created;
  // Names typed over a translation alone reach that language's readers.
  const names = Object.values(change.fieldEdits?.edited ?? {}).every(({ shown: _shown, own: _own, translation, ...rest }) => translation && Object.keys(rest).length === 0);
  const said = (first: string | undefined, then: string) => (first ? `${first} ${then}` : then);
  return {
    note: said(created.note, names
      ? t('list.editField.unsavedNames', { fields, defaultValue: 'Not saved: changes to the field {{fields}}. Readers in your language see them once you save.' })
      : t('list.editField.unsaved', { fields, defaultValue: 'Not saved: changes to the field {{fields}}. Everyone sees them once you save.' })),
    savedNote: said(created.savedNote, names
      ? t('list.editField.savedNames', { fields, defaultValue: 'Saved. Readers in your language see the changes to the field {{fields}}.' })
      : t('list.editField.saved', { fields, defaultValue: 'Saved. The changes to the field {{fields}} now apply to everyone.' })),
  };
}

function newFieldNotes(
  change: ObjectChange,
  t: ReturnType<typeof useObjectTranslation>['t'],
): { note?: string; savedNote?: string } {
  const fields = newFieldLabels(change.newFields, t);
  if (!fields) return {};
  return {
    note: t('list.newField.unsaved', { fields, defaultValue: 'Not saved: new field {{fields}}. Everyone sees it once you save.' }),
    savedNote: change.newFields?.offRecordPage
      ? t('list.newField.savedOffRecordPage', {
        fields,
        defaultValue: 'Saved. Everyone now has the field {{fields}}. The record page has its own design: add the field there separately.',
      })
      : t('list.newField.saved', { fields, defaultValue: 'Saved. Everyone now has the field {{fields}}.' }),
  };
}

/**
 * What the save's result list calls an object's change: the one part it
 * holds (its header buttons, its tabs, its field layout, the fields created),
 * else its layout as a whole.
 */
export function objectChangeLabel(change: ObjectChange, t: ReturnType<typeof useObjectTranslation>['t']): string {
  const name = change.objectName;
  const parts = objectChangeParts(change);
  const only = parts.length === 1 ? parts[0] : null;
  if (only === 'pins') return t('designMode.results.pins', { name, defaultValue: 'Header buttons: {{name}}' });
  if (only === 'tabs') return t('designMode.results.tabs', { name, defaultValue: 'Tabs: {{name}}' });
  if (only === 'newFields') {
    return t('list.newField.result', { fields: newFieldLabels(change.newFields, t), defaultValue: 'New field: {{fields}}' });
  }
  if (only === 'fieldEdits') {
    return t('list.editField.result', { fields: editedFieldLabels(change.fieldEdits, t), defaultValue: 'Field: {{fields}}' });
  }
  if (parts.every((part) => part === 'fieldGroups' || part === 'highlights')) {
    return t('designMode.results.fields', { name, defaultValue: 'Field layout: {{name}}' });
  }
  return t('designMode.results.object', { name, defaultValue: 'Layout: {{name}}' });
}
