// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { DATASET_MEMBER_DESCRIPTION_MAX_LENGTH } from '@objectstack/spec/ui';

import { AUTHORING_COMMANDS, runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import {
  DATASET_TRANSLATION_DESCRIPTION_TOO_LONG,
  DATASET_TRANSLATION_LABEL_IS_SYNONYM,
  validateDatasetMemberTranslations,
} from './validate-dataset-member-translations.js';

const OVER = 'x'.repeat(DATASET_MEMBER_DESCRIPTION_MAX_LENGTH + 1);
const AT_LIMIT = 'x'.repeat(DATASET_MEMBER_DESCRIPTION_MAX_LENGTH);

/** One locale's data: a description on the dimension `day` and one on the measure `total`. */
const texts = (day: string, total: string) => ({
  datasets: { costs: { dimensions: { day: { description: day } }, measures: { total: { description: total } } } },
});
const mine = (findings: ReadonlyArray<{ rule: string }>) =>
  findings.filter((f) => f.rule === DATASET_TRANSLATION_DESCRIPTION_TOO_LONG);

describe('validateDatasetMemberTranslations', () => {
  it('names the bundle, the language and the member, for a dimension and a measure', () => {
    const findings = validateDatasetMemberTranslations({
      translations: [{ en: texts('Day.', 'Total.') }, { 'es-ES': texts(OVER, OVER), fr: texts('Jour.', OVER) }],
    });
    expect(findings.map((f) => [f.severity, f.where, f.path])).toEqual([
      ['error', 'locale "es-ES" · dataset "costs" · dimension "day"', 'translations[1]["es-ES"].datasets.costs.dimensions.day.description'],
      ['error', 'locale "es-ES" · dataset "costs" · measure "total"', 'translations[1]["es-ES"].datasets.costs.measures.total.description'],
      ['error', 'locale "fr" · dataset "costs" · measure "total"', 'translations[1].fr.datasets.costs.measures.total.description'],
    ]);
    expect(findings[0]!.message).toContain('501 characters');
  });

  it('takes a description at the limit, a long description of the dataset itself, and malformed shapes', () => {
    expect(validateDatasetMemberTranslations({ translations: [{ 'es-ES': texts(AT_LIMIT, AT_LIMIT) }] })).toEqual([]);
    expect(validateDatasetMemberTranslations({ translations: [{ fr: { datasets: { costs: { description: OVER } } } }] })).toEqual([]);
    for (const stack of [{}, { translations: [null, { fr: null }, { fr: { datasets: { costs: { measures: [] } } } }] }]) {
      expect(validateDatasetMemberTranslations(stack)).toEqual([]);
    }
  });

  it('names both members where a translated label is another member\'s synonym', () => {
    const findings = validateDatasetMemberTranslations({ datasets: [SPEND], translations: [labels('GASTO', 'Importe')] });
    expect(findings.map((f) => [f.severity, f.rule, f.where, f.path])).toEqual([[
      'error', DATASET_TRANSLATION_LABEL_IS_SYNONYM,
      'locale "pt-BR" · dataset "costs" · dimension "day"', 'translations[0]["pt-BR"].datasets.costs.dimensions.day.label',
    ]]);
    expect(findings[0]!.message).toContain('the synonym "gasto" of measure "total"');

    const judged = (datasets: unknown, day: string, total: string) =>
      validateDatasetMemberTranslations({ datasets, translations: [labels(day, total)] });
    // A member's own synonym is redundant, not ambiguous.
    expect(judged([SPEND], 'Dia', 'Gasto')).toEqual([]);
    // A dataset the stack does not hold, and one of two rows of the name without the synonym.
    expect(judged([], 'Gasto', 'Importe')).toEqual([]);
    expect(judged([SPEND, { ...SPEND, measures: [{ name: 'total' }] }], 'Gasto', 'Importe')).toEqual([]);
    expect(judged([SPEND, SPEND], 'Gasto', 'Importe')).toHaveLength(1);
  });

  it('refuses the publish of a translation whose label is a synonym in the live dataset', () => {
    const publish = (day: string) => runRuntimeAuthoringRules({
      type: 'translation',
      item: { name: 'pt_costs', locale: 'pt-BR', ...labels(day, 'Importe')['pt-BR'] },
      context: { objects: [], permissions: [], books: [], datasets: [SPEND] },
    }).errors.filter((f) => f.rule === DATASET_TRANSLATION_LABEL_IS_SYNONYM);
    expect(publish('Gasto')).toHaveLength(1);
    expect(publish('Dia')).toEqual([]);
  });

  it('refuses in every command', () => {
    for (const command of AUTHORING_COMMANDS) {
      const found = mine(runAuthoringRules(command, { normalized: STACK, parsed: STACK }));
      expect(found, command).toHaveLength(1);
    }
  });

  it('refuses the publish of a translation item, and takes one within the limit', () => {
    const publish = (day: string) => runRuntimeAuthoringRules({
      type: 'translation',
      item: { name: 'es_costs', locale: 'es-ES', ...texts(day, 'Total.') },
      context: { objects: [], permissions: [], books: [], datasets: [] },
    });
    const refused = mine(publish(OVER).errors) as Array<{ where?: string }>;
    expect(refused).toHaveLength(1);
    expect(refused[0]!.where).toContain('locale "es-ES"');
    expect(mine(publish(AT_LIMIT).errors)).toEqual([]);
  });
});

/** One dataset whose measure lists the synonym `gasto`, and a pt-BR bundle that labels its two members. */
const SPEND = { name: 'costs', dimensions: [{ name: 'day' }], measures: [{ name: 'total', synonyms: ['gasto'] }] };
const labels = (day: string, total: string) => ({
  'pt-BR': { datasets: { costs: { dimensions: { day: { label: day } }, measures: { total: { label: total } } } } },
});

const STACK = { translations: [{ 'es-ES': texts(OVER, 'Total.') }] };
