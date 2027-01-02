// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a marketplace package adds to this runtime, read BEFORE the install
 * (objectstack#30325), so the confirm in front of Install can say it.
 *
 * The source is the package body the install door itself installs: the
 * catalog's `GET /packages/:id/versions/latest/manifest`, the read the package
 * page already makes for the package's install modes. Nothing here is a second
 * opinion of the door's: each count follows the door's own reading of that
 * body, and the install's answer (its `seeded` report, objectstack#30323) stays
 * what says what was loaded.
 *
 * - Package bodies: a compiled artifact nests its manifest under `manifest:`
 *   beside the collections, a flattened bundle carries both at the top, and a
 *   multi-package artifact carries each package's body in a `packages[]`
 *   entry (ADR-0130 D4). The door registers every one of them.
 * - Objects: each body's `objects`, a list or a map keyed by name.
 * - Permission sets: each body's `permissions` LIST. The same key at the
 *   manifest stage is the capability grant (ADR-0025), an object, which is not
 *   a set and is not counted.
 * - Sample records: the `data[]` entries that name an object and carry
 *   `records`, summed: the datasets the install's seed step loads, read by the
 *   door's own rule (`resolveStackCollection(body, 'data')`): the top-level
 *   `data` when the body carries one, otherwise every `packages[]` body's. A
 *   multi-package artifact carries its datasets only in its package bodies.
 *   A dataset scoped to some environments (`env`) may not load here, so then
 *   the count is an upper bound (`sampleRecordsAtMost`). A dataset scoped to
 *   locales (`locale`) loads only when the install picks one of them, and the
 *   install picks the locale (the organization's setting, then the installing
 *   user's language, then the app's default) only when it runs, so then the
 *   count is not known before it (`sampleRecordsByLanguage`).
 * - Needed records: the datasets among them with `sample: false`
 *   (objectstack#48059). They are no sample data and in no sample count: they
 *   load on every installation, also where the installer leaves the sample data
 *   out, so the confirm names them with their objects (`neededDatasets`).
 * - Suggested grants: each permission set declaring `isDefault: true`, which
 *   the install turns into a suggestion to grant it to the Everyone position
 *   (ADR-0090 D5). Nothing is granted until an administrator accepts it.
 * - Object extensions: each body's `objectExtensions` list, and the one under
 *   the body's `metadata`, read the way the catalog's `object_extensions`
 *   reports them (`InstallPreview.objectExtensions`). The install surfaces read the
 *   catalog's field first; this reading serves a catalog that does not serve
 *   the key yet.
 * - Objects the package defines: every body's object names
 *   (`InstallPreview.definedObjects`). An extension whose target is one of
 *   them is one module of the package extending another module's object: the
 *   install creates that object, so it is not an existing object the install
 *   changes, and neither reading lists it (`extensionsBeyondPackage`).
 */

import type { MarketplaceObjectExtension } from './marketplaceApi.js';
import { matchingLocales } from './usePackageL10n.js';

/** What the confirm says a package adds. */
export interface InstallPreview {
  objects: number;
  permissionSets: number;
  sampleRecords: number;
  /** A counted dataset is scoped by environment: `sampleRecords` is at most what loads. */
  sampleRecordsAtMost: boolean;
  /**
   * A counted dataset is scoped by locale: which datasets load depends on the
   * language the install picks, so the count is not known before the install
   * and `sampleRecords` is not drawn as one.
   */
  sampleRecordsByLanguage: boolean;
  /** Permission-set names the install will suggest granting to Everyone. */
  suggestedGrants: string[];
  /**
   * Each suggested set's declared `label`, by name (objectstack#39802): what
   * the confirm names instead of the machine name. A set without a label is
   * absent, and the confirm falls back to its name.
   */
  suggestedGrantLabels: Record<string, string>;
  /**
   * Each suggested set's label per locale, by name (objectstack#40900): the
   * `permissions.<name>.label` of the translation bundles the package ships,
   * which the runtime serves once it is installed. A set no bundle translates
   * is absent. Read through {@link suggestedGrantLabel}.
   */
  suggestedGrantTranslations: Record<string, Record<string, string>>;
  /**
   * The counted datasets, one entry each (objectstack#39802), so the confirm
   * can count the samples for the language the install will pick once the
   * runtime has said which one ({@link sampleRecordsForLocale}).
   */
  sampleDatasets: SampleDatasetCount[];
  /** The datasets that load in any case, one entry each (objectstack#48059); read through {@link neededRecordsIn}. */
  neededDatasets: SampleDatasetCount[];
  /** The declared label of each object in `neededDatasets`, and its translations by locale. */
  neededObjectLabels: Record<string, { label?: string; byLocale: Record<string, string> }>;
  /**
   * The existing objects the package extends, platform (`sys_*`) targets
   * first; `[]` = none. A target the package itself defines is not listed.
   */
  objectExtensions: MarketplaceObjectExtension[];
  /** The names of the objects the package's bodies define, in the order declared. */
  definedObjects: string[];
  /**
   * The package's declared `i18n.defaultLocale` (objectstack#39681): the last
   * rung of the install's seed-locale choice, which the confirm hands the
   * runtime to ask which language the samples load in. `undefined` when the
   * package declares none.
   */
  appDefaultLocale?: string;
}

/** One counted seed dataset, as {@link sampleRecordsForLocale} reads it. */
export interface SampleDatasetCount {
  object: string;
  records: number;
  /** The dataset's `locale` scope; absent = it loads whatever the locale. */
  locale?: string[];
  /** `Seed.fallback`: it loads for its object when no dataset of that object lists the locale. */
  fallback: boolean;
  /** Scoped to some environments, so it may not load here. */
  envScoped: boolean;
}

const ALL_ENVS = ['prod', 'dev', 'test'];

const tagOf = (tag: string): string => tag.trim().toLowerCase();

/**
 * How many sample records load when the install picks `locale`
 * (objectstack#39802), by the seed loader's own rule
 * (`@objectstack/metadata-protocol` seed-loader): a dataset with no `locale`
 * always loads; a locale-scoped one loads when it lists the locale
 * (compared case-insensitively, `zh` still not matching `zh-CN`); a dataset
 * marked `fallback` loads for its object when no dataset of that object lists
 * the locale. `locale: null` is the loader's unrestricted load: every dataset.
 *
 * `atMost` is true when a counted dataset is scoped to environments, so the
 * count is an upper bound, as `sampleRecordsAtMost` says for the whole set.
 */
export function sampleRecordsForLocale(
  datasets: readonly SampleDatasetCount[],
  locale: string | null,
): { count: number; atMost: boolean } {
  const wanted = locale === null ? null : tagOf(locale);
  const lists = (d: SampleDatasetCount) => !!wanted && !!d.locale && d.locale.some((tag) => tagOf(tag) === wanted);
  const matched = new Set(datasets.filter(lists).map((d) => d.object));
  let count = 0;
  let atMost = false;
  for (const d of datasets) {
    const loads = wanted === null || !d.locale || lists(d) || (d.fallback && !matched.has(d.object));
    if (!loads || d.records === 0) continue;
    count += d.records;
    if (d.envScoped) atMost = true;
  }
  return { count, atMost };
}

/** What loads for one object whether or not the installer wants sample data. */
export interface NeededRecords {
  object: string;
  /** The object's label in the reader's language, else its declared label, else its name. */
  label: string;
  count: number;
  atMost: boolean;
}

/**
 * The records a package brings in any case, per object (objectstack#48059).
 * `locale` is the one the install picks (`null`: every dataset loads);
 * `undefined` says it is not known, and a count that depends on it is then an
 * upper bound.
 */
export function neededRecordsIn(
  preview: Pick<InstallPreview, 'neededDatasets' | 'neededObjectLabels'>,
  locale: string | null | undefined,
  language: string,
): NeededRecords[] {
  return [...new Set(preview.neededDatasets.map((d) => d.object))].flatMap((object) => {
    const own = preview.neededDatasets.filter((d) => d.object === object);
    const { count, atMost } = sampleRecordsForLocale(own, locale ?? null);
    if (count === 0) return [];
    const { label, byLocale = {} } = preview.neededObjectLabels[object] ?? {};
    const [translated] = matchingLocales(Object.keys(byLocale), language);
    return [{
      object, count,
      label: (translated !== undefined ? byLocale[translated] : undefined) ?? label ?? object,
      atMost: atMost || (locale === undefined && own.some((d) => d.locale !== undefined && d.records > 0)),
    }];
  });
}

/**
 * How the confirm names a suggested set to a reader of `language`: the
 * package's translation for that language, else the label the set declares (the
 * package's default language), else its machine name.
 */
export function suggestedGrantLabel(
  preview: Pick<InstallPreview, 'suggestedGrantLabels' | 'suggestedGrantTranslations'>,
  set: string,
  language: string,
): string {
  const byLocale = preview.suggestedGrantTranslations[set] ?? {};
  const [locale] = matchingLocales(Object.keys(byLocale), language);
  return (locale !== undefined ? byLocale[locale] : undefined) ?? preview.suggestedGrantLabels[set] ?? set;
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One package body, flat: a nested `manifest:` lifted beside the collections, the collections winning. */
function flatten(body: Record<string, any>): Record<string, any> {
  if (!isRecord(body.manifest)) return body;
  const { manifest, ...sections } = body;
  return { ...manifest, ...sections };
}

function objectCount(objects: unknown): number {
  if (Array.isArray(objects)) return objects.filter(isRecord).length;
  if (isRecord(objects)) return Object.values(objects).filter(isRecord).length;
  return 0;
}

function objectNames(objects: unknown): string[] {
  if (Array.isArray(objects)) {
    return objects
      .filter((o): o is Record<string, any> => isRecord(o) && typeof o.name === 'string' && o.name.length > 0)
      .map((o) => o.name as string);
  }
  if (isRecord(objects)) return Object.keys(objects).filter((name) => isRecord(objects[name]));
  return [];
}

/** The label an object of `objects`, a list or a map keyed by name, declares. */
function objectLabelIn(objects: unknown, name: string): string | undefined {
  const own = Array.isArray(objects) ? objects.find((o) => isRecord(o) && o.name === name) : isRecord(objects) ? objects[name] : undefined;
  return isRecord(own) && typeof own.label === 'string' && own.label.trim() !== '' ? own.label.trim() : undefined;
}

function permissionSetsOf(permissions: unknown): Record<string, any>[] {
  return Array.isArray(permissions)
    ? permissions.filter((p): p is Record<string, any> => isRecord(p) && typeof p.name === 'string' && p.name.length > 0)
    : [];
}

function envScoped(dataset: Record<string, any>): boolean {
  return Array.isArray(dataset.env) && !ALL_ENVS.every((e) => dataset.env.includes(e));
}

function localeScoped(dataset: Record<string, any>): boolean {
  return Array.isArray(dataset.locale) && dataset.locale.length > 0;
}

/**
 * The seed datasets of the package, by the door's rule: the top level's
 * `data` when it carries one, otherwise every package body's, in order.
 */
function datasetsOf(top: Record<string, any>, bodies: Record<string, any>[]): Record<string, any>[] {
  const all: unknown[] = Array.isArray(top.data)
    ? top.data
    : bodies.slice(1).flatMap((body) => (Array.isArray(body.data) ? body.data : []));
  return all.filter((d): d is Record<string, any> => isRecord(d) && !!d.object && Array.isArray(d.records));
}

/** Every package body the served value carries: the top one first, then each `packages[]` entry's. */
function bodiesOf(top: Record<string, any>): Record<string, any>[] {
  const bodies: Record<string, any>[] = [top];
  if (Array.isArray(top.packages)) {
    for (const entry of top.packages) {
      if (isRecord(entry) && isRecord(entry.manifest)) bodies.push(flatten(entry.manifest));
    }
  }
  return bodies;
}

const names = (value: unknown): string[] => (isRecord(value) ? Object.keys(value) : []);

/**
 * The labels the bodies' translation bundles give the `section` items
 * `wanted`, by name and then locale. A body's `translations` is a list of bundles, each a map keyed by
 * locale; when two bundles translate one label, the later one wins.
 */
function labelTranslations(bodies: Record<string, any>[], section: 'permissions' | 'objects', wanted: readonly string[]): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const body of bodies) {
    if (!Array.isArray(body.translations)) continue;
    for (const bundle of body.translations.filter(isRecord)) {
      for (const [locale, data] of Object.entries(bundle)) {
        if (!isRecord(data) || !isRecord(data[section])) continue;
        for (const name of wanted) {
          const entry = data[section][name];
          if (!isRecord(entry) || typeof entry.label !== 'string' || entry.label.trim() === '') continue;
          (out[name] ??= {})[locale] = entry.label.trim();
        }
      }
    }
  }
  return out;
}

/**
 * The extensions whose target is an object outside the package: a target in
 * `definedObjects` is an object the install itself creates (or, on a
 * re-install or an update, one the package already owns), never an existing
 * object it changes. The order is kept.
 */
export function extensionsBeyondPackage<T extends Pick<MarketplaceObjectExtension, 'object'>>(
  extensions: readonly T[],
  definedObjects: readonly string[],
): T[] {
  if (definedObjects.length === 0) return [...extensions];
  const own = new Set(definedObjects);
  return extensions.filter((e) => !own.has(e.object));
}

/**
 * The objects the bodies extend, one entry per target object (two extensions
 * of one object read as one), platform (`sys_*`) targets first, each group in
 * the order the bodies declare them. A target the bodies define is left out
 * (`extensionsBeyondPackage`).
 */
function objectExtensionsIn(bodies: Record<string, any>[], definedObjects: readonly string[]): MarketplaceObjectExtension[] {
  const byObject = new Map<string, MarketplaceObjectExtension>();
  const add = (list: string[], more: string[]) => { for (const n of more) if (!list.includes(n)) list.push(n); };
  for (const body of bodies) {
    const lists = [body.objectExtensions, isRecord(body.metadata) ? body.metadata.objectExtensions : undefined];
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const ext of list) {
        if (!isRecord(ext) || typeof ext.extend !== 'string' || ext.extend.length === 0) continue;
        let entry = byObject.get(ext.extend);
        if (!entry) {
          entry = {
            object: ext.extend, platform: ext.extend.startsWith('sys_'),
            fields: [], field_patches: [], validations: [], indexes: 0, relabels: false,
          };
          byObject.set(ext.extend, entry);
        }
        add(entry.fields as string[], names(ext.fields));
        add(entry.field_patches as string[], names(ext.fieldPatches));
        if (Array.isArray(ext.validations)) {
          add(entry.validations as string[], ext.validations.filter(isRecord).map((v) =>
            (typeof v.name === 'string' && v.name.length > 0 ? v.name : '(unnamed)')));
        }
        if (Array.isArray(ext.indexes)) entry.indexes += ext.indexes.filter(isRecord).length;
        if (ext.label !== undefined || ext.pluralLabel !== undefined || ext.description !== undefined) entry.relabels = true;
      }
    }
  }
  const all = extensionsBeyondPackage([...byObject.values()], definedObjects);
  return [...all.filter((e) => e.platform), ...all.filter((e) => !e.platform)];
}

/**
 * The preview of the served manifest value (`data.manifest` of the catalog's
 * manifest answer). `null` when it is not a package body, so the confirm says
 * it could not read what the package adds rather than saying it adds nothing.
 */
export function installPreviewOf(served: unknown): InstallPreview | null {
  if (!isRecord(served)) return null;
  const top = flatten(served);
  const bodies = bodiesOf(top);

  let objects = 0;
  const definedObjects: string[] = [];
  let permissionSets = 0;
  const suggestedGrants: string[] = [];
  const suggestedGrantLabels: Record<string, string> = {};
  for (const body of bodies) {
    objects += objectCount(body.objects);
    for (const name of objectNames(body.objects)) if (!definedObjects.includes(name)) definedObjects.push(name);
    const sets = permissionSetsOf(body.permissions);
    permissionSets += sets.length;
    for (const set of sets) {
      if (set.isDefault === true && !suggestedGrants.includes(set.name)) {
        suggestedGrants.push(set.name);
        if (typeof set.label === 'string' && set.label.trim() !== '') suggestedGrantLabels[set.name] = set.label.trim();
      }
    }
  }

  const seeds = datasetsOf(top, bodies);
  const datasets = seeds.filter((d) => d.sample !== false);
  const sampleRecords = datasets.reduce((sum, d) => sum + d.records.length, 0);
  const sampleRecordsByLanguage = datasets.some((d) => d.records.length > 0 && localeScoped(d));
  const sampleRecordsAtMost = !sampleRecordsByLanguage && datasets.some((d) => d.records.length > 0 && envScoped(d));

  const countsOf = (list: Record<string, any>[]): SampleDatasetCount[] => list.map((d) => ({
    object: String(d.object),
    records: d.records.length,
    ...(localeScoped(d) ? { locale: (d.locale as unknown[]).filter((tag): tag is string => typeof tag === 'string') } : {}),
    fallback: d.fallback === true,
    envScoped: envScoped(d),
  }));
  const neededDatasets = countsOf(seeds.filter((d) => d.sample === false));
  const neededObjects = [...new Set(neededDatasets.map((d) => d.object))];
  const objectTranslations = labelTranslations(bodies, 'objects', neededObjects);
  const neededObjectLabels = Object.fromEntries(neededObjects.map((name) => {
    const label = bodies.map((body) => objectLabelIn(body.objects, name)).find((found) => found !== undefined);
    return [name, { ...(label !== undefined ? { label } : {}), byLocale: objectTranslations[name] ?? {} }];
  }));

  return {
    objects, permissionSets, sampleRecords, sampleRecordsAtMost, sampleRecordsByLanguage, suggestedGrants,
    suggestedGrantLabels, suggestedGrantTranslations: labelTranslations(bodies, 'permissions', suggestedGrants), sampleDatasets: countsOf(datasets),
    neededDatasets, neededObjectLabels,
    objectExtensions: objectExtensionsIn(bodies, definedObjects),
    definedObjects,
    appDefaultLocale: declaredDefaultLocale(served),
  };
}

/**
 * The body's `i18n.defaultLocale`, read as the install door reads it
 * (`appDefaultSeedLocale` in `@objectstack/runtime`): the top level first,
 * then a nested `manifest`. A legacy `i18n` ARRAY declares no default.
 */
function declaredDefaultLocale(served: Record<string, any>): string | undefined {
  for (const i18n of [served.i18n, isRecord(served.manifest) ? served.manifest.i18n : undefined]) {
    if (isRecord(i18n) && typeof i18n.defaultLocale === 'string' && i18n.defaultLocale.trim() !== '') {
      return i18n.defaultLocale.trim();
    }
  }
  return undefined;
}
