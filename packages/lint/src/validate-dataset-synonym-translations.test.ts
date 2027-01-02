// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #48415 — a dataset write that adds a synonym which is another member's
 * published translated label answers an advisory naming both members and the
 * languages. Judged through the rule and through the runtime gate.
 */
import { describe, expect, it } from 'vitest';
import { PLATFORM_LOCALE_TAGS, translateMetadataDocument, type TranslationBundle } from '@objectstack/spec/system';
import { DatasetSchema } from '@objectstack/spec/ui';

import { runAuthoringRules } from './authoring-rules.js';
import { FINDING_USER_TEXT_CATALOG, findingUserMessage } from './finding-user-text.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import {
  DATASET_SYNONYM_HIDES_TRANSLATED_LABEL as RULE,
  validateDatasetSynonymTranslations,
} from './validate-dataset-synonym-translations.js';
import { DATASET_SYNONYM_TRANSLATIONS_USER_TEXT } from './validate-dataset-synonym-translations.user-text.js';

const OBJECTS = [{
  name: 'cost_line',
  label: 'Cost line',
  sharingModel: 'private',
  fields: { kind: { type: 'text', label: 'Kind' }, amount: { type: 'currency', label: 'Amount' } },
}];

/** `total` lists the given synonyms; `lines` is the member that gets translated. */
const dataset = (synonyms: string[], over: Record<string, unknown> = {}) => ({
  name: 'spend',
  label: 'Spend',
  object: 'cost_line',
  dimensions: [{ name: 'kind', field: 'kind', label: 'Kind', description: 'The kind of cost.' }],
  measures: [
    { name: 'total', aggregate: 'sum', field: 'amount', label: 'Total', description: 'All costs.', synonyms },
    { name: 'lines', aggregate: 'count', label: 'Lines', description: 'How many lines.' },
  ],
  ...over,
});

const labels = (lines: string) => ({ datasets: { spend: { measures: { lines: { label: lines } } } } });
const SERVED = { 'pt-BR': labels('Gasto'), 'es-ES': labels('gasto'), 'de-DE': labels('Zeilen') };
const run = (row: unknown, served?: Record<string, unknown>) =>
  validateDatasetSynonymTranslations({ objects: OBJECTS, datasets: [row] }, served);

describe('a synonym that hides a translated label · the rule', () => {
  it('names the synonym, both members and every language, once, at the synonym', () => {
    const findings = run(dataset(['cost', 'GASTO']), SERVED);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'warning',
      rule: RULE,
      path: 'datasets[0].measures[0].synonyms[1]',
      where: 'dataset "spend" measure "total"',
      userTextParams: { synonym: 'GASTO', languages: 'es-ES, pt-BR', holder: 'Total', member: 'Lines' },
    });
    expect(findings[0]!.message).toContain('measure "lines"');
    expect(findings[0]!.message).toContain('es-ES, pt-BR');
  });

  it('agrees with the run time: the reported label is the one that is not served', () => {
    const clashing = DatasetSchema.parse(dataset(['gasto']));
    const clean = DatasetSchema.parse(dataset(['cost']));
    const served = (row: unknown) =>
      (translateMetadataDocument('dataset', row, SERVED as TranslationBundle, { locale: 'pt-BR' }) as any).measures[1].label;
    expect([served(clashing), run(clashing, SERVED).length]).toEqual(['Lines', 1]);
    expect([served(clean), run(clean, SERVED).length]).toEqual(['Gasto', 0]);
  });

  it('says nothing for a member\'s own synonym, another dataset, a member that is gone, or odd shapes', () => {
    const own = { 'pt-BR': { datasets: { spend: { measures: { total: { label: 'Gasto' } } } } } };
    const other = { 'pt-BR': { datasets: { other: { measures: { lines: { label: 'Gasto' } } } } } };
    const gone = { 'pt-BR': { datasets: { spend: { measures: { removed: { label: 'Gasto' } } } } } };
    const odd = { a: null, b: 'x', c: { datasets: { spend: { measures: { lines: { label: 3 } } } } }, d: { datasets: [] } };
    for (const served of [own, other, gone, odd, {}, undefined]) expect(run(dataset(['gasto']), served)).toEqual([]);
    expect(validateDatasetSynonymTranslations({}, SERVED)).toEqual([]);
    expect(run({ name: 'spend', measures: [null, { name: 'x' }, 4] }, SERVED)).toEqual([]);
  });

  it('a dimension and a measure share the words', () => {
    const served = { fr: { datasets: { spend: { dimensions: { kind: { label: 'Gasto' } } } } } };
    expect(run(dataset(['gasto']), served)[0]!.message).toContain('dimension "kind"');
  });
});

describe('a synonym that hides a translated label · the doors', () => {
  const write = (item: unknown, servedTranslations?: Record<string, unknown>) =>
    runRuntimeAuthoringRules({
      type: 'dataset', item, context: { objects: OBJECTS }, ...(servedTranslations ? { servedTranslations } : {}),
    } as never);
  const ofRule = (result: { errors: Array<{ rule: string }>; advisories: Array<{ rule: string }> }) =>
    [result.errors, result.advisories].map((list) => list.filter((f) => f.rule === RULE).length);

  it('the dataset write that adds the synonym answers one advisory and no error', () => {
    expect(ofRule(write(dataset(['gasto']), SERVED) as never)).toEqual([0, 1]);
  });

  it('the write answers none without the catalog, and no other write type reads it', () => {
    expect(ofRule(write(dataset(['gasto'])) as never)).toEqual([0, 0]);
    const dashboard = runRuntimeAuthoringRules({
      type: 'dashboard',
      item: { name: 'board', label: 'Board', widgets: [] },
      context: { objects: OBJECTS, datasets: [dataset(['gasto'])] },
      servedTranslations: SERVED,
    } as never);
    expect(ofRule(dashboard as never)).toEqual([0, 0]);
  });

  it('the commands leave the clash to the translation rule', () => {
    const stack = { objects: OBJECTS, datasets: [dataset(['gasto'])], translations: [{ 'pt-BR': labels('Gasto') }] };
    const rules = runAuthoringRules('validate', { normalized: stack, parsed: stack } as never).map((f: any) => f.rule);
    expect(rules).toContain('dataset-translation-label-is-synonym');
    expect(rules).not.toContain(RULE);
  });
});

describe('a synonym that hides a translated label · the sentences', () => {
  it('has a sentence in every platform locale, naming the words, the members and the languages', () => {
    const entry = DATASET_SYNONYM_TRANSLATIONS_USER_TEXT[RULE]!;
    expect(Object.keys(entry).sort()).toEqual([...PLATFORM_LOCALE_TAGS].sort());
    expect(FINDING_USER_TEXT_CATALOG[RULE]).toBe(entry);
    const finding = run(dataset(['gasto']), SERVED)[0]!;
    const english = findingUserMessage(finding, ['en']);
    for (const tag of PLATFORM_LOCALE_TAGS) {
      const text = findingUserMessage(finding, [tag]);
      for (const word of ['gasto', 'Total', 'Lines', 'es-ES, pt-BR']) expect(text, tag).toContain(word);
      expect(text, tag).not.toMatch(/undefined|\$\{/);
      if (tag !== 'en') expect(text, tag).not.toBe(english);
    }
  });

  it('has an explanation', () => {
    expect(explainRule(RULE)).toBeTruthy();
  });
});
