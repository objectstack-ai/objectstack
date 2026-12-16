// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { normalizeStackInput } from '@objectstack/spec';
import { computeI18nCoverage } from './i18n-coverage.js';
import { authoringRuleUnionStack } from './stack-collections.js';
import { objectTranslationNotes } from './scaffold-translation-note.js';

// What `os g object` says about the translations a new object lacks
// (`scaffold-translation-note.ts`): in a project made with zh-Hans beside the
// source locale, the keys `os i18n check` will report, and the file they go in.

const TICKET = {
  name: 'acme_ticket',
  label: 'Ticket',
  pluralLabel: 'Tickets',
  fields: { name: { type: 'text', label: 'Name' } },
  fieldGroups: [{ key: 'details', label: 'Details', fields: ['name'] }],
};
const KEYS = [
  'objects.acme_ticket.label',
  'objects.acme_ticket.pluralLabel',
  'objects.acme_ticket.fields.name.label',
  'objects.acme_ticket._sections.details.label',
];

const stack = (supportedLocales: string[], bundle: Record<string, unknown> = {}) => ({
  i18n: { defaultLocale: supportedLocales[0], sourceLocale: 'en', supportedLocales },
  objects: [TICKET],
  translations: [{ en: {}, ...bundle }],
});
const allFiles = () => true;

/** The bundle a developer writes by following the note: each key, translated. */
function translated(keys: readonly string[]): Record<string, unknown> {
  const data: Record<string, any> = {};
  for (const key of keys) {
    const parts = key.split('.');
    let node = data;
    for (const part of parts.slice(0, -1)) node = node[part] ??= {};
    node[parts[parts.length - 1]] = `译 ${key}`;
  }
  return data;
}

const errorsOf = (config: unknown) =>
  computeI18nCoverage(authoringRuleUnionStack(normalizeStackInput(config as Record<string, unknown>)), {
    strict: true,
    platformMetadataForms: 'auto', // as `os i18n check` asks, flagless
  }).issues.filter((i) => i.severity === 'error');

describe('os g object: the translations the new object needs', () => {
  it('names the locale, its file and every key the strict check reports; adding them turns it green', () => {
    const config = stack(['zh-Hans', 'en']);
    const [note, ...rest] = objectTranslationNotes('acme_ticket', config, allFiles);
    expect(rest).toEqual([]);
    expect(note.headline).toBe(
      'zh-Hans has no translation of acme_ticket yet: its menu entry, list and form show the en labels there',
    );
    expect(note.lines).toEqual(['Add these keys to `src/translations/zh-Hans.translation.ts`:']);
    expect(note.keys).toEqual(KEYS);
    // The keys are exactly the check's: red before, green once each is added.
    expect(errorsOf(config).map((i) => i.key).sort()).toEqual([...KEYS].sort());
    expect(errorsOf(stack(['zh-Hans', 'en'], { 'zh-Hans': translated(note.keys) }))).toEqual([]);
  });

  it('a stack that declares only its source locale gets no note', () => {
    expect(objectTranslationNotes('acme_ticket', stack(['en']), allFiles)).toEqual([]);
    expect(objectTranslationNotes('acme_ticket', undefined, allFiles)).toEqual([]);
    // Control: the same object with a second locale gets one.
    expect(objectTranslationNotes('acme_ticket', stack(['en', 'ja']), allFiles)).toHaveLength(1);
  });

  it('groups locales lacking the same keys, and lists only what a locale still lacks', () => {
    const partial = translated(KEYS.slice(0, 2));
    const notes = objectTranslationNotes('acme_ticket', stack(['en', 'de', 'fr', 'ja', 'ko', 'es'], { es: partial }), allFiles);
    expect(notes.map((n) => n.locales)).toEqual([['de', 'fr', 'ja', 'ko'], ['es']]);
    expect(notes[0].headline).toMatch(/^de, fr, ja and 1 more have no translation of acme_ticket/);
    expect(notes[0].lines).toEqual(["Add these keys to each one's `src/translations/LOCALE.translation.ts`:"]);
    expect(notes[1].keys).toEqual(KEYS.slice(2));
  });

  it('with no bundle file at the Starter path, names the stack\'s `translations` instead', () => {
    const [note] = objectTranslationNotes('acme_ticket', stack(['en', 'zh-Hans']), () => false);
    expect(note.lines).toEqual(["Add these keys to each one's bundle in the stack's `translations`:"]);
  });
});

describe('os g view: only the label of the list view it wrote', () => {
  // The object already lacks its own keys and those of a view it ships
  // (`listViews.mine`); `os g view` names only the view it just added.
  const list = (label: string) => ({ label, type: 'grid', columns: [{ field: 'name' }] });
  const withViews = (container: Record<string, unknown>, bundle: Record<string, unknown> = {}) => ({
    ...stack(['zh-Hans', 'en'], bundle),
    objects: [{ ...TICKET, listViews: { mine: list('Mine') } }],
    views: [{ object: 'acme_ticket', ...container }],
  });

  it.each([
    ['the default `list`', { list: list('All Tickets') }, 'default'],
    ['a named `listViews` entry', { listViews: { open_tickets: list('Open Tickets') } }, 'open_tickets'],
  ])('%s: names its label key alone, which the strict check reports', (_, container, view) => {
    const config = withViews(container);
    const key = `objects.acme_ticket._views.${view}.label`;
    const [note, ...rest] = objectTranslationNotes('acme_ticket', config, allFiles, [view]);
    expect(rest).toEqual([]);
    expect(note.headline).toBe(
      'zh-Hans has no translation of the acme_ticket list view label yet: its tab and title show the en label there',
    );
    expect(note.lines).toEqual(['Add these keys to `src/translations/zh-Hans.translation.ts`:']);
    expect(note.keys).toEqual([key]);
    expect(errorsOf(config).map((i) => i.key)).toContain(key);
    // Control: unfiltered, the same stack names the object's and `mine`'s keys too.
    expect(objectTranslationNotes('acme_ticket', config, allFiles)[0].keys).toEqual(
      expect.arrayContaining([...KEYS, 'objects.acme_ticket._views.mine.label', key]),
    );
  });

  it('a view label already translated gets no note', () => {
    const config = withViews({ list: list('All Tickets') }, { 'zh-Hans': translated(['objects.acme_ticket._views.default.label']) });
    expect(objectTranslationNotes('acme_ticket', config, allFiles, ['default'])).toEqual([]);
  });
});
