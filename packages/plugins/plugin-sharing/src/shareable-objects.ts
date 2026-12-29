// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The objects a sharing rule can take effect on — the list behind Setup's
 * sharing-rule object picker (the read half of the row-5 ruling on #30209:
 * a read-only "objects under record sharing" list, and a picker that offers
 * only those).
 *
 * ## One verdict, never a second copy
 *
 * An object is listed exactly when the save doors would ACCEPT a rule on it:
 * `SharingService.sharingRuleObjectRefusal(object)` answers `null`. That is the
 * predicate both save doors already ask (the `sys_sharing_rule` hook guard on
 * the `/data` door, and `SharingRuleService.defineRule`), and it reads the
 * reconcile's own ADR-0111 D7 inert-grant verdict. So the picker, the save
 * doors and the reconcile cannot disagree about which objects a rule works on:
 * an object this list leaves out is one a save would refuse with
 * `SHARING_NOT_ENABLED`, and an object it lists is one a save admits. The
 * predicate is handed in, never re-derived here.
 *
 * ## The label
 *
 * Each object is named as the rest of the interface names it to this caller:
 * its label in the request's locale, read by `sharedObjectLabel`
 * (`@objectstack/types`), the reading the share-link resolve answer uses and
 * `GET /meta/object/NAME` agrees with. A renamed object keeps its rename. With
 * no i18n service, or no translation for that locale, the declared label
 * stands; an object that declares none is listed under its machine name.
 *
 * ## Order
 *
 * Business objects first, then platform (system) objects; inside each group
 * by the label listed, in the request's language, then by machine name. A
 * platform object is the one test `effectiveSharingModel` already asks
 * (`isPlatformObjectSchema`): the registry marks it `isSystem`, or its name
 * carries the platform's `sys_` prefix.
 *
 * ## The business unit on the record
 *
 * Each object also says which of its fields a rule may take the business unit
 * from, or why it has none, and the answer says once whether this deployment
 * serves such rules at all. Both are the save doors' verdict
 * (`record-unit-object.ts`), so the form writes no second copy of either, and
 * both reasons arrive as sentences in the request's language
 * (`record-unit-form-text.ts`).
 */

import { preferredLocaleFromHeader } from '@objectstack/spec/system';
import { sharedObjectLabel, type ShareLinkAnswerLocale } from '@objectstack/types';
import { recordUnitFormText, type RecordUnitFormSentence } from './record-unit-form-text.js';
import type { RecordUnitObstacle } from './record-unit-object.js';
import { isPlatformObjectSchema } from './sharing-service.js';

/** One object a sharing rule can take effect on. */
export interface ShareableObject {
  /** The object's machine name — the value `sys_sharing_rule.object_name` stores. */
  name: string;
  /** The object's label in the request's locale, else its declared label, or its name when it declares none. */
  label: string;
  /** `true` for a platform object (`isSystem`, or a `sys_` name); business objects are `false`. */
  system: boolean;
  /**
   * The fields a rule on this object may take the business unit from, in
   * declaration order. Empty wherever {@link unitFieldsMissing} is set, and
   * absent on a deployment that serves no such rule ({@link ShareableObjects.recordUnits}).
   */
  unitFields?: readonly string[];
  /** Why there is no such field, in the request's language. */
  unitFieldsMissing?: RecordUnitFormSentence;
}

/** The answer of the door. */
export interface ShareableObjects {
  objects: ShareableObject[];
  /** Does this deployment serve a rule that takes the business unit from the record? Where not, why, in the request's language. */
  recordUnits: { served: true } | { served: false; because: string };
}

/** What a rule that takes the business unit from the record may name, by the save doors' verdict. */
export interface RecordUnitVerdict {
  readonly served: boolean;
  choice(object: string): { readonly fields: readonly string[]; readonly obstacle?: RecordUnitObstacle };
}

/** The slice of the data engine this list reads: the registry's object configs. */
export interface ShareableObjectsEngine {
  getConfigs?(): Record<string, unknown> | undefined;
}

/**
 * Raised when the engine cannot enumerate its objects. An empty list would
 * read as "no object can take a sharing rule", which is a different and wrong
 * answer, so the caller is told the list could not be read.
 */
export class ShareableObjectsUnavailableError extends Error {
  constructor() {
    super('The data engine cannot enumerate its objects, so the objects a sharing rule can take effect on cannot be listed.');
    this.name = 'ShareableObjectsUnavailableError';
  }
}

/**
 * Raised when the sharing-rule subsystem is not running on this kernel (the
 * subsystem failed to start).
 * No object can take a rule there, and the door says so rather than answering
 * an empty list or an unmounted path.
 */
export class SharingRulesNotRunningError extends Error {
  constructor() {
    super('Sharing rules are not running on this deployment (record-sharing enforcement is off or did not start), so no object can take one.');
    this.name = 'SharingRulesNotRunningError';
  }
}

interface ObjectConfigShape {
  name?: unknown;
  label?: unknown;
}

function labelOf(name: string, config: ObjectConfigShape, request: ShareLinkAnswerLocale | undefined): string {
  if (typeof config.label !== 'string' || config.label.trim().length === 0) return name;
  return sharedObjectLabel({ ...config, name }, request) ?? config.label;
}

/**
 * The language the labels are ordered in: the one they are read in
 * (`sharedObjectLabel`: the request's top tag, else the deployment's default
 * locale). `en` when nothing is translated, or when the runtime has no
 * collation for that tag.
 */
function orderLanguageOf(request: ShareLinkAnswerLocale | undefined): string {
  if (!request?.i18n) return 'en';
  try {
    const tag = preferredLocaleFromHeader(request.acceptLanguage) ?? request.i18n.getDefaultLocale?.();
    return (tag && Intl.Collator.supportedLocalesOf(tag)[0]) || 'en';
  } catch {
    // A tag that is no language tag at all, or a misbehaving i18n service.
    return 'en';
  }
}

function unitFieldsOf(
  name: string,
  units: RecordUnitVerdict,
  request: ShareLinkAnswerLocale | undefined,
): Pick<ShareableObject, 'unitFields' | 'unitFieldsMissing'> {
  if (!units.served) return {};
  const { fields, obstacle } = units.choice(name);
  return obstacle ? { unitFields: [], unitFieldsMissing: recordUnitFormText(obstacle, request) } : { unitFields: fields };
}

function isPlatformObject(name: string, config: ObjectConfigShape): boolean {
  return isPlatformObjectSchema(config) || name.startsWith('sys_');
}

function byGroupThenLabel(language: string): (a: ShareableObject, b: ShareableObject) => number {
  const collator = new Intl.Collator(language, { sensitivity: 'base' });
  return (a, b) => {
    if (a.system !== b.system) return a.system ? 1 : -1;
    const byLabel = collator.compare(a.label, b.label);
    if (byLabel !== 0) return byLabel;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  };
}

/**
 * Every registered object a sharing rule can take effect on, ordered business
 * first. `refusal` is the save doors' own verdict
 * (`SharingService.sharingRuleObjectRefusal`): an object is listed when it
 * answers `null`. `units` is their verdict on a rule that takes the business
 * unit from the record. `request` is what the labels and the sentences are read
 * in, and the labels ordered in (see "The label"); with none, the declared
 * labels are listed and the sentences are English.
 */
export function listShareableObjects(
  engine: ShareableObjectsEngine,
  refusal: (object: string) => string | null,
  units: RecordUnitVerdict,
  request?: ShareLinkAnswerLocale,
): ShareableObjects {
  if (typeof engine.getConfigs !== 'function') throw new ShareableObjectsUnavailableError();
  const configs = engine.getConfigs();
  if (!configs || typeof configs !== 'object') throw new ShareableObjectsUnavailableError();
  const listed: ShareableObject[] = [];
  for (const [key, raw] of Object.entries(configs)) {
    const config: ObjectConfigShape = raw && typeof raw === 'object' ? (raw as ObjectConfigShape) : {};
    const name = typeof config.name === 'string' && config.name.length > 0 ? config.name : key;
    if (refusal(name) !== null) continue;
    listed.push({
      name,
      label: labelOf(name, config, request),
      system: isPlatformObject(name, config),
      ...unitFieldsOf(name, units, request),
    });
  }
  return {
    objects: listed.sort(byGroupThenLabel(orderLanguageOf(request))),
    recordUnits: units.served
      ? { served: true }
      : { served: false, because: recordUnitFormText('not-served', request).message },
  };
}
