// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42711] The access upgrade check's findings in the reader's language.
 *
 * An install door that asks an administrator to confirm an upgrade's findings
 * hands the check the reader's locale. Each finding is then said with the boot
 * notice's sentence (`accessNoticeItems`, `access-upgrade-report.ts`), so the
 * administrator reads the same words before the upgrade and after it. No
 * sentence is spelled here and none is added to the catalog.
 *
 * ## When it translates
 *
 * The locale is matched to this package's packs by the platform's one ladder
 * (`resolveLocaleAmong`). No locale, English, or a language with no pack:
 * nothing is translated, and the door answers its own English, byte for byte
 * what it answered before a locale existed.
 *
 * ## How a sentence is filled
 *
 * As the messaging service fills the notice for a recipient
 * (`notification-text.ts` in `@objectstack/service-messaging`, which this
 * package takes no dependency on):
 *
 * - a sentence or a word is the deployment's `messages` entry in the reader's
 *   locale where the `i18n` service serves one, else this package's pack;
 * - an object, a field, a permission set and a position are said by label,
 *   resolved by the spec's translators over the authored label with the
 *   metadata route's options. With no `i18n` service: the authored label.
 *
 * A misbehaving `i18n` service costs the labels' language, never the answer.
 */

import type { AccessAdjustmentFinding } from '@objectstack/core';
import type { II18nService } from '@objectstack/spec/contracts';
import {
  itemOwnerPackageId,
  itemTranslateOptions,
  registeredItemOwnerPackageId,
  resolveBundleLocale,
  resolveLocaleAmong,
  translateObject,
  translatePermissionSet,
  translatePosition,
  type ObjectLike,
  type ResolveOptions,
  type TranslationBundle,
} from '@objectstack/spec/system';
import {
  accessNoticeItems,
  adjustmentLabelsOf,
  type AccessNoticeParam,
  type AccessUpgradeReport,
  type AccessUpgradeReportEngine,
} from './access-upgrade-report.js';
import { enUpgradeReportTopicMessages as EN } from './translations/upgrade-report-topics.js';
import { SecurityTranslations } from './translations/index.js';

/** The findings families an install door words itself in English. */
type WordedFamily = 'orphans' | 'reEnablements' | 'collisions' | 'brokenReferences' | 'uncoveredDenies';

/**
 * The report of a `findings` answer. A finding carries `describe`, its
 * sentence in the reader's language, only when the check was handed a locale
 * it translates to; without one the door words the finding in English.
 */
export type DescribedAccessUpgradeReport = Omit<AccessUpgradeReport, WordedFamily> & {
  [F in WordedFamily]: Array<AccessUpgradeReport[F][number] & { describe?: string }>;
};

/** What the sentences are filled from. */
export interface AccessSentenceSources {
  /** The `i18n` service; absent ⇒ this package's packs and the authored labels. */
  i18n?: Partial<II18nService>;
  /** The engine whose served objects and fields carry the authored labels. */
  engine: AccessUpgradeReportEngine;
  /** The bodies of a package, the incoming one first, read for its sets' and positions' labels. */
  bodiesOf(packageId: string): readonly unknown[];
}

/** The sentences of one reader's language. */
export interface AccessSentences {
  /** The report with each finding's `describe`; its adjustments as {@link AccessSentences.adjustment} says them. */
  report<A extends AccessAdjustmentFinding>(report: Omit<AccessUpgradeReport, 'adjustments'> & { adjustments: A[] }): DescribedAccessUpgradeReport & { adjustments: A[] };
  /** A listed adjustment with its `describe`, and its acknowledgement's, in the reader's language. */
  adjustment<A extends AccessAdjustmentFinding>(finding: A): A;
}

const SOURCE_LOCALE = 'en';
const MESSAGE_KEY = /^messages\.(\w+)$/;

const EMPTY: AccessUpgradeReport = {
  orphans: [], reEnablements: [], collisions: [], brokenReferences: [], uncoveredDenies: [], adjustments: [],
  agentCeilingClamps: [], absent: [],
};

const labelText = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value : undefined);

/** Every locale the `i18n` service holds, and the metadata route's resolve options for `requested`. */
function labelTranslation(i18n: Partial<II18nService> | undefined, requested: string): { bundle: TranslationBundle; locale: string; optionsFor: (ownerPackageId: string | undefined) => ResolveOptions } | undefined {
  if (typeof i18n?.getLocales !== 'function' || typeof i18n.getTranslations !== 'function') return undefined;
  try {
    const bundle: Record<string, unknown> = {};
    for (const code of i18n.getLocales()) {
      const data = i18n.getTranslations(code);
      if (data && typeof data === 'object') bundle[code] = data;
    }
    const locale = resolveBundleLocale(bundle, requested) ?? requested;
    return {
      bundle: bundle as TranslationBundle,
      locale,
      optionsFor: (owner) => itemTranslateOptions(i18n, locale, owner),
    };
  } catch {
    return undefined;
  }
}

/** The sentences in `requested`'s language, or `undefined` when nothing is to be translated (module doc). */
export function accessSentencesFor(requested: string | undefined, sources: AccessSentenceSources): AccessSentences | undefined {
  if (requested === undefined) return undefined;
  const locale = resolveLocaleAmong(requested, Object.keys(SecurityTranslations));
  if (locale === undefined || locale === SOURCE_LOCALE) return undefined;

  const { engine, bodiesOf } = sources;
  const translation = labelTranslation(sources.i18n, requested);
  const served = translation?.bundle[translation.locale]?.messages as Record<string, unknown> | undefined;
  const pack = SecurityTranslations[locale]?.messages as Record<string, unknown> | undefined;

  const entry = (key: string): string | undefined => {
    const id = MESSAGE_KEY.exec(key)?.[1];
    return id === undefined ? undefined : labelText(served?.[id]) ?? labelText(pack?.[id]);
  };
  const fill = (template: string, params: Readonly<Record<string, AccessNoticeParam>>): string =>
    template.replace(/\{\{(\w+)\}\}/g, (hole, name: string) => (params[name] === undefined ? hole : say(params[name])));

  /** An object's label, or its field's, as the metadata route serves it: translated over the served definition. */
  const objectLabel = (object: string, field?: string): string | undefined => {
    if (translation === undefined) return undefined;
    try {
      const held = engine.getObject(object) as { label?: unknown; _packageId?: unknown; fields?: Record<string, { label?: unknown }> } | null | undefined;
      const label = labelText(field === undefined ? held?.label : held?.fields?.[field]?.label);
      const own = label !== undefined ? { label } : {};
      const registry = engine.registry as { getPackagedObjectBase?: (name: string) => unknown } | undefined;
      const packagedBase = registry?.getPackagedObjectBase?.(object);
      const doc: ObjectLike = field === undefined ? { name: object, ...own } : { name: object, fields: { [field]: own } };
      const out = translateObject(doc, translation.bundle, {
        ...translation.optionsFor(itemOwnerPackageId(packagedBase, held)),
        ...(packagedBase ? { packagedBase } : {}),
      });
      return labelText(field === undefined ? out.label : (out.fields as Record<string, { label?: unknown }> | undefined)?.[field]?.label);
    } catch {
      return undefined;
    }
  };
  /** A permission set's or a position's label, translated over the authored one. */
  const catalogLabel = (type: 'permission' | 'position', name: string, authored: string): string => {
    if (translation === undefined) return authored;
    try {
      const translate = type === 'permission' ? translatePermissionSet : translatePosition;
      const options = translation.optionsFor(registeredItemOwnerPackageId(engine.registry, type, name));
      return labelText(translate({ name, label: authored }, translation.bundle, options).label) ?? authored;
    } catch {
      return authored;
    }
  };

  function say(param: AccessNoticeParam): string {
    if (typeof param === 'string') return param;
    if ('params' in param) {
      const template = entry(param.key);
      return template === undefined ? param.fallback : fill(template, param.params);
    }
    if ('key' in param) return entry(param.key) ?? param.fallback;
    if ('permissionSet' in param) return catalogLabel('permission', param.permissionSet, param.fallback);
    if ('position' in param) return catalogLabel('position', param.position, param.fallback);
    return objectLabel(param.object, 'field' in param ? param.field : undefined) ?? param.fallback;
  }

  /** The notice's lines for a report of one finding; a finding of several kinds is several sentences. */
  const sentence = (one: Partial<AccessUpgradeReport>): string =>
    accessNoticeItems({ ...EMPTY, ...one })
      .map((item) => fill(entry(`messages.${item.id}`) ?? EN[item.id], item.params))
      .join(' ');

  // The body a reader decides on is the incoming one; a name it no longer ships is labelled by the installed one.
  const manifests = new Map<string, unknown>();
  const manifestOf = (base: string): unknown => {
    if (!manifests.has(base)) {
      const bodies = bodiesOf(base);
      const list = (key: 'permissions' | 'positions'): unknown[] =>
        bodies.flatMap((body) => {
          const items = (body as Record<string, unknown> | null | undefined)?.[key];
          return Array.isArray(items) ? items : [];
        });
      manifests.set(base, { permissions: list('permissions'), positions: list('positions') });
    }
    return manifests.get(base);
  };
  const adjustment = <A extends AccessAdjustmentFinding>(finding: A): A => {
    const acknowledgement = (finding as { acknowledgement?: { key: string; describe: string } }).acknowledgement;
    return {
      ...finding,
      describe: sentence({ adjustments: [finding], adjustmentLabels: adjustmentLabelsOf([finding], manifestOf, engine) }),
      ...(acknowledgement ? { acknowledgement: { ...acknowledgement, describe: entry(acknowledgement.key) ?? acknowledgement.describe } } : {}),
    };
  };

  return {
    adjustment,
    report: (report) => ({
      ...report,
      orphans: report.orphans.map((f) => ({ ...f, describe: sentence({ orphans: [f] }) })),
      reEnablements: report.reEnablements.map((f) => ({ ...f, describe: sentence({ reEnablements: [f] }) })),
      collisions: report.collisions.map((f) => ({ ...f, describe: sentence({ collisions: [f] }) })),
      brokenReferences: report.brokenReferences.map((f) => ({ ...f, describe: sentence({ brokenReferences: [f] }) })),
      uncoveredDenies: report.uncoveredDenies.map((f) => ({ ...f, describe: sentence({ uncoveredDenies: [f] }) })),
      adjustments: report.adjustments.map(adjustment),
    }),
  };
}
