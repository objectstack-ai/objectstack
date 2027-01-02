// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The write behind the design mode's 「Save」 for one object's change
 * (objectstack#39376, `designModeObjectChange.ts`): its header buttons
 * (`actionLayout`), its record page's tabs (`relatedLists`), its field groups
 * (`fieldGroups`) and its highlight fields (`highlightFields`), composed into
 * ONE document and published ONCE, so everyone sees all of them together.
 * Before, the header buttons and the tabs were two staged changes, each
 * reading the object, writing a draft and publishing it in turn.
 *
 * Where it is written follows ADR-0146 D10 (objects are extended, never
 * replaced), as Studio's object editing does:
 *
 * - the object's own package when the server lists it writable: the object as
 *   its author wrote it (`overlay ?? code` of its layered read,
 *   `authoredPublished`, less read decorations and package keys; never the
 *   served object, which folds other packages' actions and fields in and
 *   carries translated labels), with each changed part's key replaced;
 * - else the base's paired customization package, through the one writer of
 *   an installed object's arrangement (`saveObjectExtensionArrangement`):
 *   `actionLayout`, `relatedLists` and `fieldGroups` are the keys
 *   `CUSTOM_ARRANGEMENT_KEYS` names, composed over the pair's stored
 *   extension. `highlightFields` is no arrangement key, so an installed
 *   object's highlight fields are refused (the editor says so when it is
 *   opened, and stages none).
 *
 * How it is written is the runtime's confirmed-save rule: the draft is
 * written with the first-write pin, so a draft somebody left pending is
 * refused, never overwritten nor published on its saver's behalf; a publish
 * the server refuses discards the draft this save wrote. A landed publish
 * announces itself (`refreshed`), and the console reads the object again.
 * The publish is pinned, too, to the published row read when the change was
 * first staged, or its form opened (objectstack#39372, {@link readObjectPublished}). What another
 * admin published of an app's own object since is put into the document first
 * (ADR-0171 D5), and where both changed the same place the administrator is
 * asked which side counts. Left undecided, and for an installed object,
 * nothing goes live over theirs: the change fails with that reason and stays
 * staged.
 *
 * Each part is composed as its own save composed it before:
 *
 * - header buttons: only the arms the administrator changed, each whole, and
 *   every name checked against the object as served first
 *   (`designModeHeaderPinsModel.ts`);
 * - tabs: the draft replayed over the stored `relatedLists`
 *   (`recordTabsEntries`), or the installed object's extension entries
 *   (`installedTabsEntries`);
 * - field groups: every group listing its members, a group whose label was
 *   not changed keeping the label its document stores, and on an own object
 *   each field's older `group` taken off where a group now lists the
 *   membership (a listed field whose `group` names another group is refused
 *   at parse);
 * - highlight fields: the list as ordered, or the key taken off;
 * - fields created on a list (objectstack#45521): added after the object's
 *   own fields, or to the pair's extension for an installed object. A name the
 *   stored object or extension holds by now is refused, never written over;
 * - fields changed there: only what changed, over the field as stored, in the
 *   document that declares it (`designModeFieldEdits.ts`); a field the
 *   installed app declares is patched in the extension (`fieldPatches`). A
 *   name typed over a translation is that language's: it is written to the
 *   translation of that package once the object's draft was taken and is still
 *   over the row it was made from, so a refused object leaves the name too.
 *
 * @module
 */

import * as React from 'react';
import { stripReadDecorations } from '@objectstack/spec/browser-safe';
import { useObjectTranslation } from '@object-ui/i18n';
import { emitMetadataRefresh } from '../assistant/assistantBus.js';
import { draftReceiptVersion, isDraftVersionConflict, loadDraftPinSchemas } from '../views/metadata-admin/draftVersionGuard.js';
import { authoredPublished, type AuthoredLayers } from '../views/metadata-admin/authoredObjectBuffer.js';
import { saveObjectExtensionArrangement, type ExtensionArrangementPatch } from '../views/objectExtensionArrangementSave.js';
import { recordTabsEntries } from '../views/recordTabsConfigModel.js';
import { installedTabsEntries } from '../views/recordTabsInstalled.js';
import {
  ensureCustomizationPackage,
  listedCustomizationPairOf,
  type EnsuredCustomizationPackage,
  type ListedPackageSummary,
} from '../views/studio-design/packages-io.js';
import { fetchListedPackageSummaries } from '../views/studio-design/packageSummaryRead.js';
import { designModeChangedElsewhere, useDesignModeChange } from './designMode.js';
import { publishedPinAt } from '../views/inPlacePublishPin.js';
import { putTogether, refusedTogether, sayOnAppPage, type AskClash } from '../views/metadata-admin/liveMerge.js';
import { OBJECT_EXTENSION_TYPE } from '../views/studio-design/customizeOverride.js';
import { actionLayoutValue, changedScopes, pinsRefusal } from './designModeHeaderPinsModel.js';
import { changesDocument, namesAsSaved, saveFieldTranslations, showTranslatedNames, withFieldEdits, withFieldPatches, type TranslatedNames } from './designModeFieldEdits.js';
import {
  objectChangeKey,
  objectChangeLabel,
  objectChangeNotes,
  objectChangeParts,
  withObjectChangePart,
  type ObjectChange,
  type ObjectChangePart,
  type ObjectFieldGroupsPart,
  type ObjectNewFieldsPart,
  type ObjectPublishedRead,
} from './designModeObjectChange.js';

/** The doors the write goes through; the defaults are the console's own ({@link consoleObjectChangeDoors}). */
export interface ObjectChangeSaveDoors {
  readonly listPackages: () => Promise<ReadonlyMap<string, Pick<ListedPackageSummary, 'writable'>>>;
  readonly ensureCustomization: (basePackageId: string) => Promise<Pick<EnsuredCustomizationPackage, 'packageId' | 'writable'>>;
  readonly client: {
    get: (type: string, name: string, options: { packageId?: string }) => Promise<unknown>;
    layered: (type: string, name: string, options: { packageId?: string }) => Promise<unknown>;
    save: (type: string, name: string, body: unknown, options: Record<string, unknown>) => Promise<unknown>;
    publish: (type: string, name: string, options: { packageId?: string; draftVersion?: string; ifMatch?: string; ifNoneMatch?: '*' }) => Promise<unknown>;
    reset: (type: string, name: string, options: Record<string, unknown>) => Promise<unknown>;
  };
  /** Announces the object changed, so the console reads it again. */
  readonly refreshed: () => void;
  /** Takes the names just written as the reader's language's. */
  readonly translated?: (objectName: string, fields: TranslatedNames) => void;
  /** ADR-0171 D5 — asks which side counts where somebody else changed the same place since; absent, the save is refused. */
  readonly askClash?: AskClash;
  /** ADR-0171 D5 — `saved` is live: `edit`, and what somebody else had published of the object since. `refused`: the server refused it with that in. */
  readonly cameIn?: (edit: Record<string, unknown>, saved: Record<string, unknown>, refused?: boolean) => void;
}

/** The sentences a refused save is said with, in the viewer's language. */
export interface ObjectChangeSaveTexts {
  /** The object's package is not one the server lists. */
  readonly notListed: string;
  /** A draft of the object (or of its extension in the pair) is already pending. */
  readonly pendingDraft: string;
  /** The customization package the server answered for an installed object is not writable. */
  readonly pairNotWritable: string;
  /** objectstack#45521 — a field created here has a name the object holds by now. Absent for a surface that creates none. */
  readonly fieldTaken?: (name: string) => string;
  /** objectstack#45521 — a field changed here is no longer the object's. Absent for a surface that edits none. */
  readonly fieldGone?: (name: string) => string;
  /** An installed object's highlight fields: no customization key holds them. */
  readonly highlightsInstalled: string;
  /** `name`, pinned or in 「More」, is no action of the object. */
  readonly unknown: (name: string) => string;
  /** `name` is an action of the object not placed in that arm's scope. */
  readonly notPlaced: (name: string) => string;
  /**
   * objectstack#39372 — somebody else published the object (or its extension)
   * since the change was first staged: nothing was written over theirs.
   * Absent, the server's refusal is passed on as it came.
   */
  readonly changedElsewhere?: string;
}

const asList = (value: unknown): unknown[] | undefined => (Array.isArray(value) ? value : undefined);

const groupKeyOf = (group: unknown): string | undefined => {
  const key = (group as { key?: unknown } | null | undefined)?.key;
  return typeof key === 'string' ? key : undefined;
};

/**
 * The field groups written: `part`'s groups in its order, each listing its
 * members; a group the target document already stores keeps every property
 * it stores there, its label included unless the editor renamed it; a group
 * the editor added is written as added. A group the editor removed is gone.
 */
export function composeFieldGroups(stored: readonly unknown[], part: ObjectFieldGroupsPart): Record<string, unknown>[] {
  const storedByKey = new Map<string, Record<string, unknown>>();
  for (const group of stored) {
    const key = groupKeyOf(group);
    if (key !== undefined && !storedByKey.has(key)) storedByKey.set(key, group as Record<string, unknown>);
  }
  const openedLabel = new Map(part.opened.map((group) => [groupKeyOf(group), group.label] as const));
  return part.fieldGroups.map((group) => {
    const key = groupKeyOf(group);
    const kept = key === undefined ? undefined : storedByKey.get(key);
    if (!kept) return { ...group };
    const renamed = openedLabel.has(key) && openedLabel.get(key) !== group.label;
    const members = Array.isArray(group.fields) ? { fields: [...(group.fields as unknown[])] } : {};
    return { ...kept, ...(renamed ? { label: group.label } : {}), ...members };
  });
}

/**
 * `fields` (either stored shape) with each field's own `group` taken off
 * where it names one of `groupKeys`: the groups now list their members, and
 * a listed field whose `group` names another declared group is refused at
 * parse. Every other key of every field is kept as stored. The same value
 * when nothing changes.
 */
export function withoutGroupMarks(fields: unknown, groupKeys: ReadonlySet<string>): unknown {
  const strip = (def: unknown): unknown => {
    if (!def || typeof def !== 'object' || Array.isArray(def)) return def;
    const group = (def as { group?: unknown }).group;
    if (typeof group !== 'string' || !groupKeys.has(group)) return def;
    const { group: _taken, ...rest } = def as Record<string, unknown>;
    return rest;
  };
  if (Array.isArray(fields)) {
    const next = fields.map(strip);
    return next.some((def, i) => def !== fields[i]) ? next : fields;
  }
  if (!fields || typeof fields !== 'object') return fields;
  const entries = Object.entries(fields as Record<string, unknown>);
  const next = entries.map(([name, def]) => [name, strip(def)] as const);
  // `Object.fromEntries` keeps a `__proto__` field an own key (objectui#9237).
  return next.some(([, def], i) => def !== entries[i][1]) ? Object.fromEntries(next) : fields;
}

/** Whether `fields` (either stored shape) holds a field named `name`. */
function holdsField(fields: unknown, name: string): boolean {
  if (Array.isArray(fields)) return fields.some((def) => (def as { name?: unknown } | null)?.name === name);
  return !!fields && typeof fields === 'object' && Object.prototype.hasOwnProperty.call(fields, name);
}

/** objectstack#45521 — `fields` (its stored shape kept) with `added` after the fields it holds. */
export function withNewFields(fields: unknown, added: ObjectNewFieldsPart['added']): unknown {
  if (Array.isArray(fields)) return [...fields, ...Object.entries(added).map(([name, def]) => ({ name, ...def }))];
  return { ...((fields ?? {}) as Record<string, unknown>), ...added };
}

/**
 * ADR-0171 D5 — `opened`, the object a change was started on, with each of
 * the fields `names` that it lacks as `live` has it: one published since, and
 * changed here as it came.
 */
function withFieldsSince(opened: Record<string, unknown>, live: Record<string, unknown>, names: readonly string[]): Record<string, unknown> {
  const since = names.filter((name) => !holdsField(opened.fields, name));
  if (since.length === 0) return opened;
  const fields = Array.isArray(live.fields)
    ? [...(asList(opened.fields) ?? []), ...live.fields.filter((def) => since.some((name) => holdsField([def], name)))]
    : withNewFields(opened.fields, Object.fromEntries(since.map((name) => [name, (live.fields as Record<string, Record<string, unknown>>)[name]])));
  return { ...opened, fields };
}

/** The customization package an installed object's changes are written to; refused when it takes none. */
async function pairOf(
  packageId: string,
  texts: ObjectChangeSaveTexts,
  doors: ObjectChangeSaveDoors,
): Promise<Pick<EnsuredCustomizationPackage, 'packageId'>> {
  const pair = await doors.ensureCustomization(packageId);
  if (!pair.writable) throw new Error(texts.pairNotWritable);
  return pair;
}

/** The authored object as a document to write: less what a read adds and what belongs to its package (`_`-keys). */
function authoredDocument(layers: AuthoredLayers | null): Record<string, unknown> {
  const body = stripReadDecorations(authoredPublished('object', layers)) as Record<string, unknown>;
  const doc: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) if (!key.startsWith('_')) doc[key] = value;
  return doc;
}

/** `body` with `key` set to `value`, or without the key when `value` is `undefined`. */
function withKey(body: Record<string, unknown>, key: string, value: unknown): Record<string, unknown> {
  const { [key]: _held, ...rest } = body;
  return value === undefined ? rest : { ...rest, [key]: value };
}

/**
 * Write every part `change` holds as ONE document of the object, and publish
 * it once. Nothing is written when no part changes anything (header buttons
 * arranged back as served).
 */
export async function saveObjectChange(
  change: ObjectChange,
  texts: ObjectChangeSaveTexts,
  doors: ObjectChangeSaveDoors,
): Promise<void> {
  const { objectName, packageId, pins, tabs, fieldGroups, highlights, newFields, fieldEdits } = change;
  if (pins) {
    const refusal = pinsRefusal(pins.served, pins.pins, texts);
    if (refusal) throw new Error(refusal);
  }
  const pinScopes = pins ? changedScopes(pins.pins, pins.served) : [];
  if (pinScopes.length === 0 && !tabs && !fieldGroups && !highlights && !newFields && !fieldEdits) return;
  /** Refuses a created field whose name one of `stored` holds: it was free when the field was created. */
  const refuseTaken = (...stored: unknown[]) => {
    for (const name of Object.keys(newFields?.added ?? {})) {
      if (stored.some((fields) => holdsField(fields, name))) throw new Error(texts.fieldTaken?.(name) ?? name);
    }
  };
  const manifests = await doors.listPackages();
  const listed = manifests.get(packageId);
  if (!listed) throw new Error(texts.notListed);
  // objectstack#39372 — the published row read when the change was first staged, or its form opened.
  const opened = change.publishedRead ? await change.publishedRead : null;
  let publishPin = opened?.pin ?? null;

  const edited = fieldEdits?.edited ?? {};
  const fieldGone = (name: string) => new Error(texts.fieldGone?.(name) ?? name);
  const saveNames = async (saved?: unknown) => {
    if (!Object.values(edited).some((edit) => edit.translation)) return;
    const now = publishPin && changesDocument(change) ? await readObjectPublished(objectName, packageId, doors) : null;
    if (now && JSON.stringify(now.pin) !== JSON.stringify(publishPin)) throw new Error(texts.changedElsewhere);
    await saveFieldTranslations(
      {
        objectName,
        edited: saved ? namesAsSaved(edited, saved) : edited,
        target: async () => (listed.writable ? packageId : (await pairOf(packageId, texts, doors)).packageId),
      },
      texts,
      doors,
    );
  };
  if (!changesDocument(change)) {
    await saveNames();
    doors.refreshed();
    return;
  }

  if (!listed.writable) {
    if (highlights) throw new Error(texts.highlightsInstalled);
    // An installed object: the one writer of its arrangement writes the pair.
    await saveObjectExtensionArrangement(
      {
        objectName,
        basePackageId: packageId,
        arrange: ({ extension, object }) => {
          const patch: ExtensionArrangementPatch = {};
          if (pins && pinScopes.length > 0) {
            patch.actionLayout = actionLayoutValue(extension?.actionLayout, pins.pins, pinScopes) as ExtensionArrangementPatch['actionLayout'];
          }
          if (tabs) {
            patch.relatedLists = installedTabsEntries(
              tabs.draft,
              tabs.catalog,
              { extension: asList(extension?.relatedLists), owner: asList(object.relatedLists) },
              tabs.initial,
            );
          }
          if (fieldGroups) {
            patch.fieldGroups = composeFieldGroups(asList(extension?.fieldGroups) ?? asList(object.fieldGroups) ?? [], fieldGroups);
          }
          if (newFields) {
            refuseTaken(object.fields, extension?.fields);
            patch.fields = withNewFields(extension?.fields, newFields.added) as Record<string, unknown>;
          }
          if (fieldEdits) {
            const fields = withFieldEdits(patch.fields ?? extension?.fields, edited, fieldGone);
            if (fields !== undefined) patch.fields = fields as Record<string, unknown>;
            patch.fieldPatches = withFieldPatches(extension?.fieldPatches, edited, object.fields, fieldGone);
          }
          return patch;
        },
        publishPin,
        beforePublish: () => saveNames(),
      },
      {
        notListed: texts.notListed,
        pendingDraft: texts.pendingDraft,
        notWritable: texts.pairNotWritable,
        ...(texts.changedElsewhere ? { publishedMoved: texts.changedElsewhere } : {}),
      },
      { ...doors, listPackages: async () => manifests },
    );
    return;
  }

  const layers = (await doors.client.layered('object', objectName, { packageId })) as AuthoredLayers | null;
  if (layers && 'draft' in layers && layers.draft) throw new Error(texts.pendingDraft);
  /** Every part over `authored`. */
  const composed = (authored: Record<string, unknown>): Record<string, unknown> => {
    let body: Record<string, unknown> = { ...authored, name: objectName };
    if (pins && pinScopes.length > 0) body = withKey(body, 'actionLayout', actionLayoutValue(authored.actionLayout, pins.pins, pinScopes));
    if (tabs) body = withKey(body, 'relatedLists', recordTabsEntries(tabs.draft, asList(authored.relatedLists), tabs.catalog, tabs.initial));
    if (fieldGroups) {
      const groups = composeFieldGroups(asList(authored.fieldGroups) ?? [], fieldGroups);
      const keys = new Set(groups.map(groupKeyOf).filter((key): key is string => key !== undefined));
      body = withKey(body, 'fieldGroups', groups);
      if (body.fields !== undefined) body = { ...body, fields: withoutGroupMarks(body.fields, keys) };
    }
    if (newFields) body = withKey(body, 'fields', withNewFields(body.fields, newFields.added));
    if (fieldEdits) body = withKey(body, 'fields', withFieldEdits(body.fields, edited, fieldGone));
    if (highlights) body = withKey(body, 'highlightFields', highlights.highlightFields ? [...highlights.highlightFields] : undefined);
    return body;
  };
  const live = authoredDocument(layers);
  // Another package's fields are on the served object alone.
  if (newFields) refuseTaken(live.fields, (layers?.effective as { fields?: unknown } | null | undefined)?.fields);
  let edit = composed(live);
  let body = edit;
  if (opened?.body) {
    const from = withFieldsSince(opened.body, live, Object.keys(edited));
    edit = composed(from);
    const put = await putTogether(
      { body: from, pin: opened.pin },
      edit,
      async () => ({ body: live, pin: publishedPinAt(await loadDraftPinSchemas(), layers) }),
      async (clash) => (await doors.askClash?.({ ...clash, type: 'object', name: objectName })) ?? 'cancel',
    );
    if (!put) throw new Error(texts.changedElsewhere);
    body = put.body;
    publishPin = put.live.pin;
  }

  let draftVersion: string | undefined;
  try {
    draftVersion = draftReceiptVersion(
      await doors.client.save('object', objectName, body, { mode: 'draft', packageId, ifNoneMatch: '*' }),
    );
  } catch (err) {
    if (isDraftVersionConflict(err)) throw Object.assign(new Error(texts.pendingDraft), { cause: err });
    refusedTogether(err, edit, body, doors.cameIn);
    throw err;
  }
  // objectstack#37440 — the publish is pinned to the draft this save wrote
  // (its receipt's version): a draft another writer changed in between is
  // refused, and nothing is published on their behalf.
  const pin = draftVersion ? { draftVersion } : {};
  try {
    await saveNames(body.fields);
    await doors.client.publish('object', objectName, { packageId, ...(publishPin ?? {}), ...pin });
  } catch (err) {
    // The discard is pinned to the same draft: one that moved holds the
    // other writer's change, is refused, and stays pending, said as such.
    let moved = false;
    try {
      await doors.client.reset('object', objectName, {
        state: 'draft',
        packageId,
        ...(draftVersion ? { ifMatch: draftVersion } : {}),
      });
    } catch (discardErr) {
      moved = !!draftVersion && isDraftVersionConflict(discardErr);
      if (!moved) console.error('[design-mode] a refused publish left the object draft pending:', discardErr);
    }
    doors.refreshed();
    if (moved) throw Object.assign(new Error(texts.pendingDraft), { cause: err });
    // objectstack#39372 — the draft pin held, so the published row moved since
    // the change was first staged: nothing went live over the other writer's.
    if (publishPin && texts.changedElsewhere && isDraftVersionConflict(err)) {
      throw Object.assign(new Error(texts.changedElsewhere), { cause: err });
    }
    refusedTogether(err, edit, body, doors.cameIn);
    throw err;
  }
  doors.refreshed();
  if (body !== edit) doors.cameIn?.(edit, body);
}

/**
 * objectstack#39372 — the published row of the object `objectName` of the
 * package `packageId` where its write publishes, with the pin that publish is
 * sent with: the object's own row when the server lists its package
 * writable, else its extension in the customization pair the list names
 * (`If-None-Match: *` while no pair is listed: nothing is published there).
 * Read when the object's change is first staged, or before. A read that fails, or a
 * package the list does not name, pins nothing: the write judges those.
 */
export async function readObjectPublished(
  objectName: string,
  packageId: string,
  doors: Pick<ObjectChangeSaveDoors, 'listPackages' | 'client'>,
  failed: 'unpinned' | 'throws' = 'unpinned',
): Promise<ObjectPublishedRead | null> {
  try {
    const manifests = await doors.listPackages();
    const listed = manifests.get(packageId);
    if (!listed) return null;
    const pinSchemas = await loadDraftPinSchemas();
    if (listed.writable) {
      const layers = (await doors.client.layered('object', objectName, { packageId })) as AuthoredLayers | null;
      const pin = publishedPinAt(pinSchemas, layers);
      return pin && { pin, body: authoredDocument(layers) };
    }
    const pair = listedCustomizationPairOf(manifests as ReadonlyMap<string, ListedPackageSummary>, packageId);
    if (!pair) return { pin: { ifNoneMatch: '*' } };
    const pin = publishedPinAt(pinSchemas, await doors.client.layered(OBJECT_EXTENSION_TYPE, objectName, { packageId: pair }));
    return pin && { pin };
  } catch (err) {
    if (failed === 'throws') throw err;
    return null;
  }
}

/** The console's doors, around `client` (`useMetadataClient()`). */
export function consoleObjectChangeDoors(client: ObjectChangeSaveDoors['client']): ObjectChangeSaveDoors {
  return {
    listPackages: fetchListedPackageSummaries,
    ensureCustomization: ensureCustomizationPackage,
    client,
    refreshed: emitMetadataRefresh,
  };
}

/**
 * One object's change, for a surface that edits one part of it: the change
 * as staged, and `stagePart`, which sets that part (`undefined` takes it off)
 * and stages the whole change again with the one write that saves it, every
 * other part kept as staged. `client` is the metadata client the write goes
 * through, from the surface (which may load it lazily); `published`, what the surface read as it opened.
 */
export function useDesignModeObjectChange(objectName: string): {
  readonly value: ObjectChange | undefined;
  readonly stagePart: <P extends ObjectChangePart>(
    packageId: string,
    part: P,
    value: ObjectChange[P] | undefined,
    client: ObjectChangeSaveDoors['client'],
    published?: ObjectPublishedRead | null,
  ) => void;
} {
  const { t, i18n } = useObjectTranslation();
  const change = useDesignModeChange<ObjectChange>(objectChangeKey(objectName));
  const texts = React.useMemo<ObjectChangeSaveTexts>(
    () => ({
      notListed: t('designMode.object.notListed', {
        defaultValue: "This object's package is not listed, so its layout cannot be saved.",
      }),
      pendingDraft: t('designMode.object.pendingDraft', {
        defaultValue: 'This object has unpublished changes in App Studio. Publish or discard them there, then save again.',
      }),
      pairNotWritable: t('designMode.object.pairNotWritable', {
        defaultValue: "This app's customization package cannot be written, so this object's layout cannot be saved.",
      }),
      fieldTaken: (name: string) =>
        t('list.newField.takenSince', { name, defaultValue: 'The object now has a field named "{{name}}". Nothing was saved over it.' }),
      fieldGone: (name: string) =>
        t('list.editField.gone', { name, defaultValue: 'The object no longer has the field "{{name}}". Nothing was saved.' }),
      highlightsInstalled: t('designMode.object.highlightsInstalled', {
        defaultValue: 'This object is installed: its highlight fields are set by its package and cannot be changed here.',
      }),
      unknown: (name: string) =>
        t('designMode.pins.unknown', { name, defaultValue: '"{{name}}" is no longer an action of this object. Unpin it, then save again.' }),
      notPlaced: (name: string) =>
        t('designMode.pins.notPlaced', { name, defaultValue: '"{{name}}" is no longer offered on this page. Unpin it, then save again.' }),
      changedElsewhere: designModeChangedElsewhere(t),
    }),
    [t],
  );
  const { value, stage, unstage } = change;
  const stagePart = React.useCallback(
    <P extends ObjectChangePart>(packageId: string, part: P, next: ObjectChange[P] | undefined, client: ObjectChangeSaveDoors['client'], published?: ObjectPublishedRead | null) => {
      const parts = withObjectChangePart(value, { objectName, packageId }, part, next);
      if (!parts || objectChangeParts(parts).length === 0) {
        unstage();
        return;
      }
      const doors: ObjectChangeSaveDoors = {
        ...consoleObjectChangeDoors(client),
        translated: (name, fields) => showTranslatedNames(i18n, name, fields),
        cameIn: (edit, saved, refused) => void sayOnAppPage('object', edit, saved, i18n.language, refused),
      };
      // objectstack#39372 — the first stage reads the published row its write
      // will be pinned to, unless the form did as it opened; every later part keeps that read.
      const merged: ObjectChange = parts.publishedRead
        ? parts
        : { ...parts, publishedRead: published === undefined ? readObjectPublished(objectName, packageId, doors) : Promise.resolve(published) };
      stage(merged, (staged, askClash) => saveObjectChange(staged, texts, { ...doors, askClash }), {
        label: objectChangeLabel(merged, t),
        ...objectChangeNotes(merged, t),
      });
    },
    [value, objectName, stage, unstage, texts, t, i18n],
  );
  return { value, stagePart };
}
