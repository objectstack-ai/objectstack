// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The write behind the picklist page's 「添加选项」 (ruling 7406020670, term 3):
 * a customer adds one value to an installed package's shared list, stored as
 * the `picklist_extension` item of the base's paired `.custom` package.
 *
 * - Where: the pair the ensure door answers for the list's owning package
 *   (`ensureCustomizationPackage`, which creates it on first use and names
 *   it). The pair's id is never spelled here; a pair the door answers
 *   read-only is refused before anything is written to it.
 * - What: the pair's item of the list, filed under the LIST's name, its body
 *   `PicklistExtensionSchema` (`extend` + `options`). The values the pair
 *   already added are kept and the new option is appended: a re-publish
 *   REPLACES the package's contribution, so a body carrying only the new
 *   value would withdraw the earlier ones.
 * - The value's spelling: every value such an item adds ends in `__c`
 *   (`EXTENSION_FIELD_SUFFIX`). {@link addOptionInputProblem} asks it before
 *   any request; the item's doors refuse it too, and their sentence is the
 *   one a caller shows when they do. The label stays free text.
 * - How: the confirmed-save rule the pair's other writers follow
 *   (`objectExtensionArrangementSave.ts`): the draft is written with the
 *   first-write pin, so a draft somebody left pending is refused, never
 *   overwritten nor published on its saver's behalf; the publish is pinned to
 *   the draft this save wrote; a publish the server refuses discards that
 *   draft, and the server's refusal is passed on as it came.
 *
 * @module
 */

import { stripReadDecorations } from '@objectstack/spec/kernel';
import { isExtensionFieldName, isPlainRecord } from '@objectstack/spec/data';
import { draftReceiptVersion, isDraftVersionConflict } from '../draftVersionGuard.js';

/** The metadata type a customer's values for a shared list are stored as. */
export const PICKLIST_EXTENSION_TYPE = 'picklist_extension';

/** One option of an extension body, as stored (`SelectOptionSchema`). */
export type StoredOption = Record<string, unknown>;

/** A `picklist_extension` body: the list it extends and the options it adds. */
export interface PicklistExtensionBody {
  extend: string;
  options: StoredOption[];
}

/** The option the form hands the write. */
export interface NewOption {
  label: string;
  value: string;
}

/** Why the form's input cannot be sent yet. */
export type AddOptionInputProblem = 'labelRequired' | 'valueRequired' | 'valueSuffix';

/**
 * What stops the form's input from being sent, or `null` when it may be: a
 * label and a value are required, and the value ends in `__c`. Whether the
 * value is a valid identifier, and whether the list already carries it, are
 * the doors' questions.
 */
export function addOptionInputProblem(option: NewOption): AddOptionInputProblem | null {
  if (option.label.trim() === '') return 'labelRequired';
  if (option.value.trim() === '') return 'valueRequired';
  if (!isExtensionFieldName(option.value.trim())) return 'valueSuffix';
  return null;
}

/**
 * The extension body a read served for `picklist`: its options, its `_` keys
 * (the read's decorations) dropped. `null` when the read served no document,
 * or one that extends another list.
 */
export function storedExtensionOf(read: unknown, picklist: string): PicklistExtensionBody | null {
  if (!isPlainRecord(read)) return null;
  const body = stripReadDecorations(read) as Record<string, unknown>;
  if (body.extend !== picklist) return null;
  const options = Array.isArray(body.options)
    ? body.options.filter(isPlainRecord).map((o) => {
        const option: StoredOption = {};
        for (const [key, value] of Object.entries(o)) if (!key.startsWith('_')) option[key] = value;
        return option;
      })
    : [];
  return { extend: picklist, options };
}

/** `stored`'s options with `option` appended: the body the next publish writes. */
export function extensionWithOption(
  stored: PicklistExtensionBody | null,
  picklist: string,
  option: NewOption,
): PicklistExtensionBody {
  return {
    extend: picklist,
    options: [...(stored?.options ?? []), { label: option.label.trim(), value: option.value.trim() }],
  };
}

/** The doors the write goes through; the picklist page hands the console's own. */
export interface PicklistOptionDoors {
  readonly ensureCustomization: (basePackageId: string) => Promise<{ packageId: string; writable: boolean }>;
  readonly client: {
    get: (type: string, name: string, options: { packageId?: string }) => Promise<unknown>;
    save: (type: string, name: string, body: unknown, options: Record<string, unknown>) => Promise<unknown>;
    publish: (type: string, name: string, options: { packageId?: string; draftVersion?: string }) => Promise<unknown>;
    reset: (type: string, name: string, options: Record<string, unknown>) => Promise<unknown>;
  };
}

/** The sentences a refusal of this page's own is said with, in the viewer's language. */
export interface PicklistOptionTexts {
  /** The customization package the ensure door answered is not writable. */
  readonly notWritable: string;
  /** A draft of the pair's extension of the list is already pending. */
  readonly pendingDraft: string;
}

/** What a landed write answers: the pair it was written into and the body now published there. */
export interface AddedOption {
  packageId: string;
  extension: PicklistExtensionBody;
}

/**
 * Add `option` to the list `picklist` of the package `basePackageId`, in that
 * package's customization pair, and publish it. Rejects with the server's
 * refusal as it came (a value without `__c`, a value the list already
 * carries, a caller the ensure door refuses), or with one of `texts`.
 */
export async function addPicklistExtensionOption(
  input: { picklist: string; basePackageId: string; option: NewOption },
  texts: PicklistOptionTexts,
  doors: PicklistOptionDoors,
): Promise<AddedOption> {
  const { picklist, basePackageId, option } = input;
  const pair = await doors.ensureCustomization(basePackageId);
  if (!pair.writable) throw new Error(texts.notWritable);
  const target = pair.packageId;
  const stored = storedExtensionOf(
    await doors.client.get(PICKLIST_EXTENSION_TYPE, picklist, { packageId: target }),
    picklist,
  );
  const body = extensionWithOption(stored, picklist, option);
  let draftVersion: string | undefined;
  try {
    draftVersion = draftReceiptVersion(
      await doors.client.save(PICKLIST_EXTENSION_TYPE, picklist, body, { mode: 'draft', packageId: target, ifNoneMatch: '*' }),
    );
  } catch (err) {
    if (isDraftVersionConflict(err)) throw Object.assign(new Error(texts.pendingDraft), { cause: err });
    throw err;
  }
  try {
    await doors.client.publish(PICKLIST_EXTENSION_TYPE, picklist, { packageId: target, ...(draftVersion ? { draftVersion } : {}) });
  } catch (err) {
    // The discard is pinned to the draft this save wrote: one that moved holds
    // another writer's change, is refused, and stays pending.
    try {
      await doors.client.reset(PICKLIST_EXTENSION_TYPE, picklist, {
        state: 'draft',
        packageId: target,
        ...(draftVersion ? { ifMatch: draftVersion } : {}),
      });
    } catch (discardErr) {
      if (draftVersion && isDraftVersionConflict(discardErr)) {
        throw Object.assign(new Error(texts.pendingDraft), { cause: err });
      }
      console.error('[picklist] a refused publish left the extension draft pending:', discardErr);
    }
    throw err;
  }
  return { packageId: target, extension: body };
}
