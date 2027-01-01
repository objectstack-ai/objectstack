// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D2] The metadata types a syncable package holds, a row each.
 *
 * A type whose file says what its one stored item says needs its row, and its
 * case in `synced-types.test.ts`, which holds every row to the round trip D2
 * asks of a type, and its place in `SYNCABLE_PACKAGE_METADATA_TYPES`
 * (`@objectstack/spec/kernel`), from which Studio learns which types to warn
 * about. The row's `type` is also the name the server's doors know it
 * by, and its place in the table is the order in which items are saved, and
 * deleted backwards.
 *
 * Two types are stored in another form than their file: `documents.ts` maps
 * list views and translations, and the modules that read and write files know
 * that a translation file holds its value under the language.
 */

export interface SyncedTypeRow {
  type: string;
  /** The folder of its files, which is also the stack key they are handed to. */
  folder: string;
  ending: string;
  /** The type in the sentence that lists all of them. */
  words: string;
  /** One file's content in a sentence. */
  describe(name: string): string;
  /** The module a file imports from, and what it makes of its literal: an argument, or a typed constant. */
  written: { from: string; call: string } | { from: string; as: string };
  /** The export of a file nobody has written yet, from its name in PascalCase. */
  exportName(name: string): string;
  /**
   * The places that name an item of this same package, `*` for each element of
   * a list, and the type each names; `platform` also takes an object of the
   * platform, such as `sys_user`. A place that may name another package's item
   * is left out, and says so in its row.
   */
  names?: Readonly<Record<string, 'object' | 'dataset' | 'platform'>>;
}

const endingIn = (suffix: string) => (name: string): string => (name.endsWith(suffix) ? name : `${name}${suffix}`);

/** In the order `index.ts` lists them: a type comes after the types it names. */
export const SYNCED_TYPES = [
  {
    type: 'object', folder: 'objects', ending: '.object.ts', words: 'objects with their fields',
    describe: (name) => `object '${name}'`,
    written: { from: '@objectstack/spec/data', call: 'ObjectSchema.create' },
    exportName: (name) => name,
  },
  {
    type: 'hook', folder: 'hooks', ending: '.hook.ts', words: 'hooks',
    describe: (name) => `hook '${name}'`,
    written: { from: '@objectstack/spec/data', as: 'Data.Hook' },
    exportName: endingIn('Hook'),
    names: { object: 'object', 'object.*': 'object' },
  },
  {
    type: 'flow', folder: 'flows', ending: '.flow.ts', words: 'flows',
    describe: (name) => `flow '${name}'`,
    written: { from: '@objectstack/spec/automation', as: 'Automation.Flow' },
    exportName: endingIn('Flow'),
    // Not the object of a step, nor the flow of a `subflow` or `map` step: either may be another package's.
  },
  {
    type: 'form', folder: 'forms', ending: '.form.ts', words: 'forms',
    describe: (name) => `form '${name}'`,
    written: { from: '@objectstack/spec/ui', as: 'UI.Form' },
    exportName: endingIn('Form'),
    names: { object: 'object' },
  },
  {
    type: 'action', folder: 'actions', ending: '.action.ts', words: 'actions',
    describe: (name) => `action '${name}'`,
    written: { from: '@objectstack/spec/ui', as: 'UI.Action' },
    exportName: endingIn('Action'),
    names: { objectName: 'object' },
  },
  {
    type: 'view', folder: 'views', ending: '.view.ts', words: 'list views',
    describe: (name) => `the list views of '${name}'`,
    written: { from: '@objectstack/spec/ui', as: 'UI.View' },
    exportName: (name) => `${name}Views`,
  },
  {
    type: 'dataset', folder: 'datasets', ending: '.dataset.ts', words: 'datasets',
    describe: (name) => `dataset '${name}'`,
    written: { from: '@objectstack/spec/ui', as: 'UI.Dataset' },
    exportName: endingIn('Dataset'),
    // Not `include`: it follows a lookup, which may point at another package's object.
    names: { object: 'object' },
  },
  {
    type: 'report', folder: 'reports', ending: '.report.ts', words: 'reports',
    describe: (name) => `report '${name}'`,
    written: { from: '@objectstack/spec/ui', as: 'UI.Report' },
    exportName: endingIn('Report'),
    names: { dataset: 'dataset', 'blocks.*.dataset': 'dataset' },
  },
  {
    type: 'dashboard', folder: 'dashboards', ending: '.dashboard.ts', words: 'dashboards',
    describe: (name) => `dashboard '${name}'`,
    written: { from: '@objectstack/spec/ui', as: 'UI.Dashboard' },
    exportName: endingIn('Dashboard'),
    // Not a widget's `requiresObject`: it leaves the widget out where that object is absent.
    names: { 'widgets.*.dataset': 'dataset', 'globalFilters.*.object': 'platform', 'globalFilters.*.optionsFrom.object': 'platform' },
  },
  {
    type: 'page', folder: 'pages', ending: '.page.ts', words: 'pages',
    describe: (name) => `page '${name}'`,
    written: { from: '@objectstack/spec/ui', as: 'UI.Page' },
    exportName: endingIn('Page'),
    // Not the object of a component: a page may show another package's records.
    names: { object: 'object' },
  },
  {
    type: 'app', folder: 'apps', ending: '.app.ts', words: 'apps',
    describe: (name) => `app '${name}'`,
    written: { from: '@objectstack/spec/ui', as: 'UI.App' },
    exportName: endingIn('App'),
  },
  {
    type: 'permission', folder: 'permissions', ending: '.permission.ts', words: 'permission sets',
    describe: (name) => `permission set '${name}'`,
    written: { from: '@objectstack/spec/security', as: 'Security.PermissionSet' },
    exportName: endingIn('PermissionSet'),
    // Its objects are the keys of `objects`: `defineStack` holds them to this package's and the platform's.
  },
  {
    type: 'position', folder: 'positions', ending: '.position.ts', words: 'positions',
    describe: (name) => `position '${name}'`,
    written: { from: '@objectstack/spec/identity', as: 'Identity.Position' },
    exportName: endingIn('Position'),
    // Not its `permissionSets`: a position may give a set of the platform or of another package.
  },
  {
    type: 'translation', folder: 'translations', ending: '.translation.ts', words: 'translations',
    describe: (name) => `the '${name}' translations`,
    written: { from: '@objectstack/spec/system', call: 'defineTranslationBundle' },
    exportName: (name) => `${name[0]!.toLowerCase()}${name.slice(1)}Translations`,
  },
] as const satisfies readonly SyncedTypeRow[];

export type SyncedType = (typeof SYNCED_TYPES)[number]['type'];
export type SyncedFolder = (typeof SYNCED_TYPES)[number]['folder'];

const ROWS = new Map<string, SyncedTypeRow & { type: SyncedType; folder: SyncedFolder }>(SYNCED_TYPES.map((row) => [row.type, row]));

export const rowOf = (type: SyncedType): SyncedTypeRow & { type: SyncedType; folder: SyncedFolder } => ROWS.get(type)!;

/** `objects with their fields, list views, … and translations`. */
export const SYNCED_TYPES_IN_WORDS = SYNCED_TYPES.map((row) => row.words).join(', ').replace(/, ([^,]*)$/, ' and $1');

/** The whole statement of a file of a type, with a name and a body in it. */
export function statementOf(type: SyncedType, exportName: string, body: string): string {
  const { written } = rowOf(type);
  return 'call' in written ? `export const ${exportName} = ${written.call}(${body});` : `export const ${exportName}: ${written.as} = ${body};`;
}

/** The import a file of a type needs. */
export function importOf(type: SyncedType): string {
  const { written } = rowOf(type);
  return 'call' in written ? `import { ${written.call.split('.')[0]} } from '${written.from}';` : `import * as ${written.as.split('.')[0]} from '${written.from}';`;
}
