// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43800] Which languages a metadata ITEM's text is looked up in: the one rule
 * every runtime reader of a translated object, field, option, view, app, flow
 * or refusal text asks, so no two of them can answer one label differently.
 *
 * - The package that owns the item DECLARES `i18n`: the requested language,
 *   then the deployment's declared fallback, then the authored text. A reader of
 *   the authored language, or of the same language in another script or region,
 *   gets the authored text before another language's (#14882, #15711, #43803).
 *   The authored language is the one THIS package declares, whatever the
 *   deployment is written in (#44225). It is the language of the owner's own
 *   strings: a field another package adds or patches, and a string a `.custom`
 *   package overrides, are compared with the owner's language too, whatever
 *   the package that wrote them declares.
 * - It declares none: the requested language, then the authored text. Nobody
 *   said which language that text is written in, so no other language's
 *   translation may stand in front of it. Another app's declaration, or the
 *   fallback a deployment assumes, says nothing about this package.
 *
 * The declaration is read through `II18nService.getPackageSourceLocale`. A
 * provider without that accessor cannot tell the two apart and reads every
 * item by the first rule, with the deployment's authored language, as before.
 *
 * ⛔ Not for text the platform itself owns (metadata-type names and forms,
 * settings, catalogue sentences): that text is authored in English and ships
 * its own bundles, so it keeps the deployment's chain
 * ({@link deploymentTranslateOptions}).
 */

import type { ResolveOptions, TranslateDocumentOptions } from './i18n-resolver';
import { isAuthoredLocale, localeChain, readsAuthoredText } from './locale-chain';
import type { TranslationBundle, TranslationData } from './translation.zod';

/** The slice of `II18nService` the rule reads; every member is feature-detected. */
export interface ItemTranslationI18n {
  t?(key: string, locale: string): unknown;
  getTranslations?(locale: string): unknown;
  getAuthoredTranslations?(locale: string): unknown;
  getFallbackLocale?(): unknown;
  getDefaultLocale?(): unknown;
  getSourceLocale?(): unknown;
  getPackageSourceLocale?(packageId: string): unknown;
}

const named = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

/**
 * The package that owns the item served as `docs[0]`: the first `_packageId`
 * the documents carry, asked in order. Pass the PACKAGED base before the
 * served document where a door holds both, so a customization saved over a
 * package's item is still that package's item.
 *
 * `undefined`: no package owns it (an item authored in the environment).
 */
export function itemOwnerPackageId(...docs: readonly unknown[]): string | undefined {
  for (const doc of docs) {
    const id = named((doc as { _packageId?: unknown } | null | undefined)?._packageId);
    if (id !== undefined) return id;
  }
  return undefined;
}

/**
 * {@link itemOwnerPackageId} for a reader that holds only an item's NAME: the
 * owner of the item an engine registry (`getItem(type, name)`) holds under it.
 * `undefined` when there is no registry to ask, or it throws.
 */
export function registeredItemOwnerPackageId(registry: unknown, type: string, name: string): string | undefined {
  const source = registry as { getItem?: (type: string, name: string) => unknown } | null | undefined;
  if (typeof source?.getItem !== 'function') return undefined;
  try {
    return itemOwnerPackageId(source.getItem(type, name));
  } catch {
    return undefined;
  }
}

/** The language `ownerPackageId` says its text is written in; `undefined` when it declares none, no package owns the item, or the provider cannot say. */
function packageSourceLocale(
  i18n: ItemTranslationI18n | null | undefined,
  ownerPackageId: string | null | undefined,
): string | undefined {
  const owner = named(ownerPackageId);
  return owner !== undefined && typeof i18n?.getPackageSourceLocale === 'function'
    ? named(i18n.getPackageSourceLocale(owner))
    : undefined;
}

/**
 * Whether an item of `ownerPackageId` is looked up in the reader's own
 * language alone, then as authored: its package declares no `i18n`, or no
 * package owns it. `false` for a provider that cannot say what a package
 * declared.
 */
export function readsOwnLanguageOnly(
  i18n: ItemTranslationI18n | null | undefined,
  ownerPackageId: string | null | undefined,
): boolean {
  return typeof i18n?.getPackageSourceLocale === 'function' && packageSourceLocale(i18n, ownerPackageId) === undefined;
}

/**
 * The deployment's own `ResolveOptions` for `locale`: its DECLARED fallback
 * chain (`getFallbackLocale()`) and the language its text is authored in (the
 * declared `sourceLocale`, else the `defaultLocale`). Each accessor is
 * feature-detected, and a service that reports none adds none: nothing is
 * invented here.
 */
export function deploymentTranslateOptions(
  i18n: ItemTranslationI18n | null | undefined,
  locale: string,
): ResolveOptions {
  const fallback = typeof i18n?.getFallbackLocale === 'function' ? named(i18n.getFallbackLocale()) : undefined;
  const authored = (typeof i18n?.getSourceLocale === 'function' ? named(i18n.getSourceLocale()) : undefined)
    ?? (typeof i18n?.getDefaultLocale === 'function' ? named(i18n.getDefaultLocale()) : undefined);
  return {
    locale,
    ...(fallback !== undefined ? { fallbackChain: [fallback] } : {}),
    ...(authored !== undefined ? { defaultLocale: authored } : {}),
  };
}

/**
 * [#46993] The translations stored in the environment that a reader of
 * `locale` gets in place of a changed label
 * (`TranslateDocumentOptions.storedBundle`), keyed by `locale`; `undefined`
 * when there are none, or the provider cannot tell a stored translation from a
 * shipped one. The requested language alone is asked: a text stored in
 * Simplified Chinese is no Traditional reader's.
 *
 * `written` is the language the item's text is written in. A changed label is
 * that language's text already, so its readers get no stored one. For a
 * package that declares none it is the deployment's.
 */
function storedTranslations(
  i18n: ItemTranslationI18n | null | undefined,
  locale: string,
  written: string | undefined,
): TranslationBundle | undefined {
  if (typeof i18n?.getAuthoredTranslations !== 'function') return undefined;
  const source = written ?? deploymentTranslateOptions(i18n, locale).defaultLocale;
  if (source !== undefined && isAuthoredLocale(locale, source)) return undefined;
  const stored = i18n.getAuthoredTranslations(locale);
  return isRecord(stored) && Object.keys(stored).length > 0 ? { [locale]: stored as TranslationData } : undefined;
}

/**
 * The `ResolveOptions` an item of `ownerPackageId` is translated with: the
 * rule in this module's header, ready for `translateMetadataDocument`,
 * `translateObject` and the per-attribute resolvers. `defaultLocale` is the
 * language the owning package declares, else the deployment's (#44225). One
 * item gets one answer: the text another package adds, patches or overrides in
 * it is compared with the owner's language too, not with its writer's.
 *
 * [#46993] They carry the translations stored in the environment for the
 * reader's language ({@link storedTranslations}), which `translateObject`
 * alone reads.
 *
 * ⛔ Not alone for an OBJECT's text: an administrator can rename an object, a
 * field or an option, and only the object's packaged base tells their text
 * from the package's. Ask {@link objectTranslateOptions}, which carries it.
 */
export function itemTranslateOptions(
  i18n: ItemTranslationI18n | null | undefined,
  locale: string,
  ownerPackageId: string | null | undefined,
): ResolveOptions & Pick<TranslateDocumentOptions, 'storedBundle'> {
  const written = packageSourceLocale(i18n, ownerPackageId);
  const storedBundle = storedTranslations(i18n, locale, written);
  return {
    ...(readsOwnLanguageOnly(i18n, ownerPackageId) ? { locale } : deploymentTranslateOptions(i18n, locale)),
    ...(written !== undefined ? { defaultLocale: written } : {}),
    ...(storedBundle !== undefined ? { storedBundle } : {}),
  };
}

/** The reads of an engine's schema registry {@link objectTranslateOptions} makes, each feature-detected. */
interface PackagedTextRegistry {
  getPackagedObjectBase?(name: string): unknown;
  getPackagedFieldPatchBases?(name: string): unknown;
  getPackage?(packageId: string): unknown;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `over` laid on `under`, key by key; neither is changed. */
function laidOver(under: unknown, over: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = isRecord(under) ? { ...under } : {};
  for (const [key, value] of Object.entries(over)) out[key] = isRecord(value) ? laidOver(out[key], value) : value;
  return out;
}

/**
 * The entries of `objectName` in the translations package `packageId` ships
 * (its installed manifest's `translations`), keyed by locale; `undefined` when
 * it translates nothing of the object.
 */
function shippedObjectTranslations(
  registry: PackagedTextRegistry,
  packageId: string,
  objectName: string,
): TranslationBundle | undefined {
  const manifest = (registry.getPackage?.(packageId) as { manifest?: { translations?: unknown } } | undefined)?.manifest;
  let byLocale: Record<string, unknown> = {};
  for (const bundle of Array.isArray(manifest?.translations) ? manifest.translations : []) {
    for (const [locale, data] of Object.entries(isRecord(bundle) ? bundle : {})) {
      const objects = isRecord(data) ? data.objects : undefined;
      const entries = isRecord(objects) ? objects[objectName] : undefined;
      if (isRecord(entries)) byLocale = laidOver(byLocale, { [locale]: { objects: { [objectName]: entries } } });
    }
  }
  return Object.keys(byLocale).length > 0 ? (byLocale as TranslationBundle) : undefined;
}

/**
 * What the packages wrote of `objectName`, for the translator to judge the
 * served text by: the packaged base, and for each installed package that
 * patches the object's fields the base as it patches it, with the
 * translations it ships. All of it is held in memory. `{}` when no registry,
 * no such read or no package answers, or one throws: "no baseline known",
 * and the catalog applies.
 */
function packagedText(
  registry: unknown,
  objectName: string,
): Pick<TranslateDocumentOptions, 'packagedBase' | 'patchBundles'> {
  const source = registry as PackagedTextRegistry | null | undefined;
  if (typeof source?.getPackagedObjectBase !== 'function') return {};
  try {
    const packagedBase = source.getPackagedObjectBase(objectName);
    if (!isRecord(packagedBase)) return {};
    const patches = source.getPackagedFieldPatchBases?.(objectName);
    const patchBundles = (Array.isArray(patches) ? patches : []).flatMap(({ packageId, base }) => {
      const bundle = shippedObjectTranslations(source, packageId, objectName);
      return bundle === undefined ? [] : [{ patchedBase: base as unknown, bundle }];
    });
    return { packagedBase, ...(patchBundles.length > 0 ? { patchBundles } : {}) };
  } catch {
    return {};
  }
}

/**
 * [#45687] What a server-side reader of an OBJECT's text (its label, a
 * field's, an option's) hands `translateObject`: {@link itemTranslateOptions}
 * by the package that owns the object, plus the packaged text the metadata
 * route judges the served text against (ADR-0029 D9.2a). With it, a name the
 * customer changed is shown as they wrote it, or as they translated it where
 * they stored a translation in the reader's language (#46993), one another installed package
 * changed reads that package's translation (#33952), and one nobody changed
 * reads the owner's. Without it, the owner's translation of the OLD name
 * replaces the new one.
 *
 * `registry` is the engine's schema registry (`engine.registry`), read in
 * memory at the call. `served` is the served object where the reader holds it;
 * without it the owner is asked of the registry. The document translated must
 * carry the SERVED text as it stands: a trimmed label is a changed one.
 *
 * A translation stored in the environment for a package that patches another
 * package's field is read with every other stored one; the one that package
 * ships is read from its manifest.
 */
export function objectTranslateOptions(
  i18n: ItemTranslationI18n | null | undefined,
  locale: string,
  registry: unknown,
  objectName: string,
  served?: unknown,
): TranslateDocumentOptions {
  const packaged = packagedText(registry, objectName);
  const owner = itemOwnerPackageId(packaged.packagedBase, served)
    ?? registeredItemOwnerPackageId(registry, 'object', objectName);
  return { ...itemTranslateOptions(i18n, locale, owner), ...packaged };
}

/** The text at a dotted `key` of one language's translations; never an inherited member. */
function textAt(translations: unknown, key: string): string | undefined {
  let node: unknown = translations;
  for (const part of key.split('.')) {
    if (!node || typeof node !== 'object' || !Object.prototype.hasOwnProperty.call(node, part)) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return named(node);
}

/**
 * The translation at a dotted message `key` for an item of `ownerPackageId`,
 * or `undefined` when none is picked and the authored text stands: the same
 * rule for the readers that ask one key instead of translating a document (a
 * flow's sentences, a hook's or an action's refusals and texts).
 *
 * A package that declares `i18n` is read through `t()`, whose second language
 * is the deployment's fallback. A reader who gets no other language's text
 * before the authored one (the package declares none, or they can read the
 * language it is authored in, #43803) is read out of the bundles of the
 * languages a document would be, because `t()` cannot be told to leave its
 * fallback out.
 * `locale` is the one the service can answer in; negotiating is the caller's.
 */
export function readItemTranslation(
  i18n: ItemTranslationI18n | null | undefined,
  key: string,
  locale: string,
  ownerPackageId: string | null | undefined,
): string | undefined {
  const options = itemTranslateOptions(i18n, locale, ownerPackageId);
  const authoredFirst = readsOwnLanguageOnly(i18n, ownerPackageId) || readsAuthoredText(locale, options.defaultLocale);
  if (authoredFirst && typeof i18n?.getTranslations === 'function') {
    for (const code of localeChain(options)) {
      const text = textAt(i18n.getTranslations(code), key);
      if (text !== undefined) return text;
    }
    return undefined;
  }
  if (typeof i18n?.t !== 'function') return undefined;
  const text = i18n.t(key, locale);
  // `II18nService.t` echoes the key back on a miss.
  return text === key ? undefined : named(text);
}
