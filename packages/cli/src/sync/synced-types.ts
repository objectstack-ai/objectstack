// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D2] The metadata types a syncable package holds, a row each.
 *
 * A type whose file says what its one stored item says needs its row, and its
 * case in `synced-types.test.ts`, which holds every row to the round trip D2
 * asks of a type. Two types are stored in another form than their file, list
 * views and translations; `documents.ts` maps those.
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
}

/** In the order `index.ts` lists them: a type comes after the types it names. */
export const SYNCED_TYPES = [
  {
    type: 'object', folder: 'objects', ending: '.object.ts', words: 'objects with their fields',
    describe: (name) => `object '${name}'`,
    written: { from: '@objectstack/spec/data', call: 'ObjectSchema.create' },
    exportName: (name) => name,
  },
  {
    type: 'view', folder: 'views', ending: '.view.ts', words: 'list views',
    describe: (name) => `the list views of '${name}'`,
    written: { from: '@objectstack/spec/ui', as: 'UI.View' },
    exportName: (name) => `${name}Views`,
  },
  {
    type: 'app', folder: 'apps', ending: '.app.ts', words: 'apps',
    describe: (name) => `app '${name}'`,
    written: { from: '@objectstack/spec/ui', as: 'UI.App' },
    exportName: (name) => (name.endsWith('App') ? name : `${name}App`),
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

/** `objects with their fields, list views, apps and translations`. */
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
