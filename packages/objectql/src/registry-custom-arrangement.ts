// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0146 D10] The third layer of an installed object's record-page
 * arrangement: the whole arrangement the base's paired `.custom` package
 * declares, applied by the registry fold (`foldExtendersOntoDefinition`)
 * LAST, after every extension's `place` entries
 * (`applyExtensionPlacements`), so the record page, the forms, the preview
 * and Studio read one result.
 *
 *  1. the owner's arrangement (the object's `fieldGroups` / `relatedLists`);
 *  2. each extension's `place` entries, inserted into it;
 *  3. where the `.custom` extension writes `fieldGroups` or `relatedLists`
 *     (`CUSTOM_ARRANGEMENT_KEYS`), that key REPLACES the result of 1–2,
 *     whole. A key it does not write keeps that result. Nothing is merged
 *     entry by entry. [objectstack#36366] Where it writes `actionLayout`,
 *     each arm it writes (`list`, `record`) replaces the arm the result of
 *     1–2 serves for that scope, whole; an arm it does not write stays.
 *
 * What the replacement leaves to the object's own rules:
 *
 *  - a FIELD no group of the arrangement lists is never dropped: it shows
 *    after the last group (`deriveFieldGroupLayout`'s trailing bucket),
 *    whatever group the owner or another extension had put it in. Replaced
 *    whole means their membership statements are replaced in either
 *    spelling: a group that lists `fields` shows exactly its list, so a
 *    field of theirs that no list names loses a `group` naming such a group
 *    or a group the arrangement does not have, and a listed field's own
 *    `group` is rewritten to the group that lists it. The arrangement's own statements stay the object's rule: a field
 *    the `.custom` extension declares keeps its `group`, and a group that
 *    lists no `fields` keeps the fields whose `group` names it. A `group`
 *    naming a group that now places a body table is taken off. The served
 *    object stays one an object parse accepts;
 *  - a TAB the arrangement does not name is not hidden, the reverse of an
 *    object's own `relatedLists`. Where steps 1–2 gave a declared tab list,
 *    each of its entries no entry of the arrangement covers is carried over,
 *    after the listed ones and before a trailing approvals / activity-stream
 *    run. Where they gave none (the automatic list: every list shows), the
 *    served object says so beside its `relatedLists`
 *    ({@link RelatedListsArrangement}, `unlisted: 'shown'`), because only
 *    the record page knows which lists exist for the reader. The lists the
 *    arrangement hides (`{ list, hidden: true }`) travel the same way: a
 *    served `relatedLists` cannot hide another package's list by leaving it
 *    out. Where the arrangement hides every tab of a declared list, nothing
 *    is left to serve: the served `relatedLists` is empty, and
 *    `unlisted: 'hidden'` beside it says it is still a declared list, so a
 *    list the owner hid by leaving it out stays hidden.
 *
 * Only the object's own pair is served: the customization package of the App
 * the object's owner belongs to, as `@objectstack/metadata-core`'s pair lookup
 * answers it (`pairsOf` over the installed manifests: the App's pair, then a
 * per-package pair an earlier version created, while one is installed; where
 * both write a key the App's pair is served and the other is named). The
 * choice is by role, never by fold order (ADR-0146 D2): a `.custom` package
 * that is not the object's pair is skipped and named, whether it writes the
 * key alone or beside the pair. The doors refuse a writer that is not a
 * `.custom` package (`isCustomizationPackage`, the `__c` judge's predicate) at
 * publish, `os validate` / `os build` and install; a manifest's body reaches
 * the registry unparsed, so the fold skips such a key too and names it.
 *
 * Nothing here is stored: disabling or uninstalling the `.custom` package,
 * or removing the key, leaves its contribution out of the fold, and the
 * result of steps 1–2 is served again.
 */

import {
  OBJECT_ACTION_LAYOUT_SCOPES,
  extensionAccessKeys,
  extensionArrangementKeys,
  CUSTOM_SHARING_MODELS,
  isCustomSharingModel,
  objectDefaultVisibilityUnavailability,
  relatedListEntryHidden,
  isRelatedListsRemainder,
  relatedListEntryName,
  relatedListNameCovers,
} from '@objectstack/spec/data';
import type { CustomArrangementKey, RelatedListsArrangement, ServiceObject } from '@objectstack/spec/data';
import { isCustomizationPackage } from '@objectstack/spec/kernel';
import type { ExtensionPlacementNote } from './registry-extension-placement.js';
import type { ObjectContributor } from './registry-top-level.js';

/** The record-page tabs a trailing run of which the carried-over tabs go before. */
const TRAILING_BUILTIN_TABS: ReadonlySet<string> = new Set(['sys_approval_request', 'sys_activity']);

type AnyRecord = Record<string, unknown>;

function isRecord(value: unknown): value is AnyRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** What the fold knows beyond the object itself. */
export interface CustomArrangementContext {
  /** The extended object's name, for the notes. */
  readonly objectName: string;
  /**
   * The packages whose rows are this object's customizations, the one served
   * first: `pairsOf(owner, installed)` of `@objectstack/metadata-core` over the
   * registry's installed manifests (the pair of the owner's App, then a
   * per-package pair an earlier version created). Empty when the object has
   * no pair (it is registered with no package). Asked only when an extension
   * writes an arrangement key.
   */
  readonly customizationPairs: () => readonly string[];
}

/** What {@link applyCustomArrangement} answers. */
export interface CustomArrangementResult {
  /** The object to serve (by reference when no `.custom` arrangement applies). */
  readonly object: ServiceObject;
  /** What was skipped, named once by the fold. */
  readonly notes: ExtensionPlacementNote[];
  /**
   * What the served `relatedLists` cannot say about the `.custom` tab list:
   * the served read's `_relatedListsArrangement` decoration. `undefined` when
   * no `.custom` package arranges the tabs.
   */
  readonly relatedLists: RelatedListsArrangement | undefined;
}

/**
 * The served objects whose tabs a `.custom` package arranges, each with what
 * its `relatedLists` cannot say. Keyed on the served body's identity, so a
 * fold of other contributors (a package's own export layer, a disabled
 * package folded back in) answers for itself, and an entry leaves with the
 * body it describes.
 */
const servedRelatedListsArrangements = new WeakMap<object, RelatedListsArrangement>();

/** Record what a served body's `relatedLists` cannot say. The fold calls it once per body. */
export function rememberRelatedListsArrangement(served: unknown, arrangement: RelatedListsArrangement | undefined): void {
  if (arrangement === undefined || typeof served !== 'object' || served === null) return;
  servedRelatedListsArrangements.set(served, arrangement);
}

/** What a served body's `relatedLists` cannot say, or `undefined` when no `.custom` package arranges its tabs. */
export function relatedListsArrangementOf(served: unknown): RelatedListsArrangement | undefined {
  return typeof served === 'object' && served !== null ? servedRelatedListsArrangements.get(served) : undefined;
}

/** One `.custom` (or refused) writer of an arrangement key. */
interface ArrangementWriter {
  readonly packageId: string | undefined;
  readonly body: AnyRecord;
}

/**
 * [ADR-0146 D10] Apply the paired `.custom` package's arrangement to `object`
 * (the fold's merged body, placements applied). Pure: the caller names the
 * notes and records the tab arrangement.
 */
export function applyCustomArrangement(
  object: ServiceObject,
  contributors: readonly ObjectContributor[],
  context: CustomArrangementContext,
): CustomArrangementResult {
  const notes: ExtensionPlacementNote[] = [];
  const writers = new Map<CustomArrangementKey, ArrangementWriter[]>();
  for (const contributor of contributors) {
    if (contributor.ownership !== 'extend') continue;
    const body = contributor.definition as unknown;
    if (!isRecord(body)) continue;
    for (const key of extensionArrangementKeys(body)) {
      const list = writers.get(key) ?? [];
      list.push({ packageId: contributor.packageId, body });
      writers.set(key, list);
    }
  }
  if (writers.size === 0) return { object, notes, relatedLists: undefined };

  const objectName = context.objectName;
  const from = (packageId: string | undefined): string => (packageId ? ` from package "${packageId}"` : '');
  const note = (writer: ArrangementWriter, key: CustomArrangementKey, message: string): void => {
    const text = `[Registry] An extension of object "${objectName}"${from(writer.packageId)} ${message}`;
    notes.push({ key: `arrangement|${key}|${text}`, packageId: writer.packageId, message: text });
  };

  // By role, never by fold order (ADR-0146 D2): the object's own pairs, the
  // App's first.
  const pairs = context.customizationPairs();

  /** The one writer of `key` the fold serves, the others named. */
  const servedWriter = (key: CustomArrangementKey): ArrangementWriter | undefined => {
    const admitted: Array<ArrangementWriter & { readonly packageId: string }> = [];
    for (const writer of writers.get(key) ?? []) {
      const packageId = writer.packageId;
      if (typeof packageId !== 'string' || !isCustomizationPackage(packageId)) {
        note(writer, key,
          `declares \`${key}\`, which is not applied: only the object extension of a base's paired \`.custom\` ` +
          'package declares the whole arrangement of an object. An extension places the fields, groups and ' +
          'child lists it brings with `place`, and the actions it brings by their own `locations` and `order`.');
        continue;
      }
      if (!pairs.includes(packageId)) {
        note(writer, key,
          `declares \`${key}\`, which is not applied: it is not the customization package of this object` +
          (pairs.length > 0 ? ` (that is "${pairs[0]}")` : ', which has none') +
          '. Only the paired `.custom` package of the App an object belongs to declares its arrangement.');
        continue;
      }
      if (key === 'actionLayout' ? !isRecord(writer.body[key]) : !Array.isArray(writer.body[key])) {
        note(writer, key, `declares \`${key}\` that is not ${key === 'actionLayout' ? 'an object' : 'a list'}, so it is not applied.`);
        continue;
      }
      admitted.push({ ...writer, packageId });
    }
    if (admitted.length === 0) return undefined;
    // Every admitted writer is one of `pairs`; the one listed first there is served.
    const served = admitted.reduce((best, writer) =>
      (pairs.indexOf(writer.packageId) < pairs.indexOf(best.packageId) ? writer : best));
    for (const writer of admitted) {
      if (writer === served) continue;
      note(writer, key,
        `declares \`${key}\`, which is not applied: package "${served.packageId}" declares it for this object ` +
        'too, and one arrangement is served. Keep it in one package.');
    }
    return served;
  };

  const record = object as unknown as AnyRecord;
  const out: AnyRecord = { ...record };
  let changed = false;
  let relatedLists: RelatedListsArrangement | undefined;

  // ── fieldGroups ─────────────────────────────────────────────────────────
  const groupsWriter = servedWriter('fieldGroups');
  if (groupsWriter !== undefined) {
    const groups = (groupsWriter.body.fieldGroups as unknown[]).filter(isRecord).map((group) => ({ ...group }));
    out.fieldGroups = groups;
    changed = true;
    // Replaced whole means the membership the owner and the other extensions
    // stated is replaced too, in either spelling. A group that lists `fields`
    // shows exactly its list: a listed field's own `group` follows the group
    // that lists it, and a field of the object or of another extension that
    // no list names loses a `group` naming a listing group, or a group the
    // arrangement does not have (a placement's `group` names the owner's
    // group, which is gone with the owner's list), so it shows after the
    // last group. The arrangement's own statements stay: a field this
    // extension declares keeps its `group`, and a group that lists no
    // `fields` keeps the fields whose `group` names it. No field names a
    // group that places a body table (a refusal on an object parse).
    const listedIn = new Map<string, string>();
    const groupKeys = new Set<string>();
    const listingGroups = new Set<string>();
    const tableGroups = new Set<string>();
    for (const group of groups) {
      if (typeof group.key !== 'string') continue;
      groupKeys.add(group.key);
      if (typeof group.relatedList === 'string') {
        tableGroups.add(group.key);
        continue;
      }
      if (!Array.isArray(group.fields)) continue;
      listingGroups.add(group.key);
      for (const name of group.fields) {
        if (typeof name === 'string' && !listedIn.has(name)) listedIn.set(name, group.key);
      }
    }
    const declaredHere = isRecord(groupsWriter.body.fields) ? groupsWriter.body.fields : {};
    if (isRecord(record.fields)) {
      let fields: AnyRecord | undefined;
      for (const [name, field] of Object.entries(record.fields)) {
        if (!isRecord(field) || typeof field.group !== 'string') continue;
        const listing = listedIn.get(name);
        if (listing !== undefined) {
          if (field.group !== listing) fields = { ...(fields ?? record.fields), [name]: { ...field, group: listing } };
          continue;
        }
        const own = Object.prototype.hasOwnProperty.call(declaredHere, name);
        const replaced = !groupKeys.has(field.group) || listingGroups.has(field.group);
        if (tableGroups.has(field.group) || (replaced && !own)) {
          const { group: _replaced, ...rest } = field;
          fields = { ...(fields ?? record.fields), [name]: rest };
        }
      }
      if (fields !== undefined) out.fields = fields;
    }
  }

  // ── relatedLists ────────────────────────────────────────────────────────
  const tabsWriter = servedWriter('relatedLists');
  if (tabsWriter !== undefined && typeof tabsWriter.packageId === 'string') {
    const declared = tabsWriter.body.relatedLists as unknown[];
    // The tab list steps 1–2 gave: declared (non-empty), or the automatic one.
    const before = Array.isArray(record.relatedLists) ? record.relatedLists : [];
    // [#41414 PR 2b] The owner's own title for a list, by its EXACT `list`
    // name: an arrangement entry that shows the list and authors no `label`
    // of its own keeps it, the one field this fold carries from a covered
    // owner entry (ADR-0146 D10's exception). A bare `child` over an owner
    // `child.fk` entry carries nothing: the translation key is the owner's
    // `list`, so the served name must be the same.
    const ownerLabel = (name: string): string | undefined => {
      const owner = before.find((entry) => isRecord(entry) && entry.list === name);
      return isRecord(owner) && typeof owner.label === 'string' && owner.label !== '' ? owner.label : undefined;
    };
    const shown: unknown[] = [];
    const hidden: string[] = [];
    const named: string[] = [];
    for (const entry of declared) {
      const name = relatedListEntryName(entry);
      if (name === undefined || name === '') continue;
      named.push(name);
      if (relatedListEntryHidden(entry)) {
        if (!hidden.includes(name)) hidden.push(name);
        continue;
      }
      const label = ownerLabel(name);
      if (isRecord(entry)) {
        // `hidden: false` says nothing the served entry needs; an entry left
        // with its name alone is the bare name.
        const { hidden: _shown, ...rest } = entry;
        const own = typeof rest.label === 'string' && rest.label !== '';
        if (!own && label !== undefined) shown.push({ ...rest, label });
        else shown.push(Object.keys(rest).length === 1 ? name : rest);
      } else {
        shown.push(label !== undefined ? { list: name, label } : entry);
      }
    }
    // [#41411] The owner's `'*'` (the remaining lists) is carried too: the
    // lists it shows are the owner's, and the arrangement hides any of them
    // by name (`hidden`), as it does a named one.
    const carried = before.filter((entry) => {
      if (isRelatedListsRemainder(entry)) return true;
      const name = relatedListEntryName(entry);
      return name !== undefined && name !== '' && !named.some((written) => relatedListNameCovers(written, name));
    });
    let end = shown.length;
    while (end > 0 && TRAILING_BUILTIN_TABS.has(relatedListEntryName(shown[end - 1]) ?? '')) end -= 1;
    out.relatedLists = [...shown.slice(0, end), ...carried, ...shown.slice(end)];
    changed = true;
    relatedLists = {
      packageId: tabsWriter.packageId,
      hidden,
      unlisted: before.length > 0 ? 'hidden' : 'shown',
    };
  }

  // ── actionLayout ────────────────────────────────────────────────────────
  // [objectstack#36366] Arm by arm: each arm the pair writes replaces the
  // arm steps 1–2 serve for that scope, whole (`pinned` and `more`
  // together); an arm it does not write, or one that is no object, stays.
  const layoutWriter = servedWriter('actionLayout');
  if (layoutWriter !== undefined) {
    const written = layoutWriter.body.actionLayout as AnyRecord;
    const running = isRecord(record.actionLayout) ? record.actionLayout : {};
    let layout: AnyRecord | undefined;
    for (const scope of OBJECT_ACTION_LAYOUT_SCOPES) {
      const arm = written[scope];
      if (isRecord(arm)) layout = { ...(layout ?? running), [scope]: { ...arm } };
    }
    if (layout !== undefined) {
      out.actionLayout = layout;
      changed = true;
    }
  }

  if (!changed) return { object, notes, relatedLists: undefined };
  return { object: out as unknown as ServiceObject, notes, relatedLists };
}

/**
 * [ADR-0168 D3.1, D4.7, D5] The object's default visibility as the customer
 * sets it: the `sharingModel` of the object extension of the object's pair,
 * applied by role, beside the arrangement keys and for the same reason: it is
 * never a scalar of the priority merge, where any extending package would win
 * by priority (ADR-0168 R9).
 *
 *  - Only the object's own pair is served, the App's first ({@link
 *    CustomArrangementContext.customizationPairs}). A writer that is not a
 *    `.custom` package, or a `.custom` package that is not the object's pair,
 *    is skipped and named; it is not the customer's difference, so leaving it
 *    out serves the app's value (ADR-0168 D3).
 *  - On an object that takes no default visibility from an adjustment
 *    (`objectDefaultVisibilityUnavailability` of `@objectstack/spec/data`: a
 *    platform object, a `controlled_by_parent` detail, an object with no owner
 *    field) the key is not applied, whatever it holds, and is named: the
 *    object is served as declared (ADR-0168 D4.7, "Which targets").
 *  - The pair's value that is not one of the key's values (a row
 *    another version wrote, corrupt data) is an unreadable difference: the
 *    object is served `private` until the row is repaired or deleted, and the
 *    line names it (ADR-0168 D2's third consequence, D4.7). Never the app's
 *    value, which could widen.
 *
 * A disabled pair is already left out of the fold's contributors
 * (`withholdDisabledExtensions`), so disabling it serves the app's value.
 * Pure: the caller names the notes.
 */
export function applyCustomSharingModel(
  object: ServiceObject,
  contributors: readonly ObjectContributor[],
  context: CustomArrangementContext,
): { readonly object: ServiceObject; readonly notes: ExtensionPlacementNote[] } {
  const notes: ExtensionPlacementNote[] = [];
  const writers: ArrangementWriter[] = [];
  for (const contributor of contributors) {
    if (contributor.ownership !== 'extend') continue;
    const body = contributor.definition as unknown;
    if (!isRecord(body) || extensionAccessKeys(body).length === 0) continue;
    writers.push({ packageId: contributor.packageId, body });
  }
  if (writers.length === 0) return { object, notes };

  const objectName = context.objectName;
  const note = (writer: ArrangementWriter, message: string): void => {
    const from = writer.packageId ? ` from package "${writer.packageId}"` : '';
    const text = `[Registry] An extension of object "${objectName}"${from} ${message}`;
    notes.push({ key: `access|sharingModel|${text}`, packageId: writer.packageId, message: text });
  };

  const pairs = context.customizationPairs();
  const admitted: Array<ArrangementWriter & { readonly packageId: string }> = [];
  for (const writer of writers) {
    const packageId = writer.packageId;
    if (typeof packageId !== 'string' || !isCustomizationPackage(packageId)) {
      note(writer,
        'declares `sharingModel`, which is not applied: only the object extension of the object\'s paired ' +
        '`.custom` package sets an installed object\'s default visibility (ADR-0168 D3). Remove the key; the ' +
        'administrator sets it in Setup.');
      continue;
    }
    if (!pairs.includes(packageId)) {
      note(writer,
        'declares `sharingModel`, which is not applied: it is not the customization package of this object' +
        (pairs.length > 0 ? ` (that is "${pairs[0]}")` : ', which has none') +
        '. Only the paired `.custom` package of the App an object belongs to sets its default visibility.');
      continue;
    }
    admitted.push({ ...writer, packageId });
  }
  if (admitted.length === 0) return { object, notes };
  // Every admitted writer is one of `pairs`; the one listed first there is served.
  const served = admitted.reduce((best, writer) =>
    (pairs.indexOf(writer.packageId) < pairs.indexOf(best.packageId) ? writer : best));
  for (const writer of admitted) {
    if (writer === served) continue;
    note(writer,
      `declares \`sharingModel\`, which is not applied: package "${served.packageId}" declares it for this object ` +
      'too, and one default visibility is served. Keep it in one package.');
  }

  // [ADR-0168 D4.7, "Which targets"] Judged on the object as served before
  // this key: what the app declares, never what the key would make it.
  const unavailable = objectDefaultVisibilityUnavailability(object);
  if (unavailable !== undefined) {
    note(served,
      `declares \`sharingModel\`, which is not applied: ${UNAVAILABLE_PHRASE[unavailable]}, so it takes no ` +
      'default visibility from an adjustment and is served as the app declares it. Remove the key.');
    return { object, notes };
  }

  const value = served.body.sharingModel;
  if (!isCustomSharingModel(value)) {
    note(served,
      `declares \`sharingModel\` ${JSON.stringify(value)}, which is not one of ` +
      `${CUSTOM_SHARING_MODELS.map((model) => `'${model}'`).join(', ')}: the object is served \`private\` ` +
      '(owner-only) until the row is repaired or deleted, ' +
      'never the app\'s value, which could widen (ADR-0168 D4.7). Members read only the records they own or that ' +
      'are shared to them. Set the default visibility again in Setup, or delete the key from the row.');
    return { object: { ...(object as unknown as AnyRecord), sharingModel: 'private' } as unknown as ServiceObject, notes };
  }
  if ((object as unknown as AnyRecord).sharingModel === value) return { object, notes };
  return { object: { ...(object as unknown as AnyRecord), sharingModel: value } as unknown as ServiceObject, notes };
}

/** How the note names each refusal of ADR-0168 D5 rows 2–4. */
const UNAVAILABLE_PHRASE: Readonly<Record<NonNullable<ReturnType<typeof objectDefaultVisibilityUnavailability>>, string>> = Object.freeze({
  platform_object: 'the object is a platform object',
  controlled_by_parent: 'the app declares the object `controlled_by_parent`, whose access follows its master',
  no_owner_field: 'the object has no owner field, so no record has an owner to restrict to',
});

