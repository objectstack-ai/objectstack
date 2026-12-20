// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// objectstack#41758: the rows of a repeater (an action's parameters, a
// dashboard's widgets and filters, a flow's nodes, edges and variables, a
// select field's options, a dataset's dimensions and measures, a page's
// regions, a report's blocks, a view's columns and quick-filter fields) showed
// only a label, so an admin met "Carry Over", "Polarity" or "Boundary Config"
// with nothing to say what it does. Each input below was judged to need a line
// of help; the rest were judged self-explanatory (names, labels, ids, icons).
//
// These pins hold the curated help in place: the form row declares it, the
// `en` leaf is a byte copy of it, and every translated locale serves its own
// rendering, not the English echo. Losing a row's help, or a locale's leaf,
// fails here.

import { describe, expect, it } from 'vitest';
import { flowForm } from '@objectstack/spec/automation';
import { fieldForm } from '@objectstack/spec/data';
import {
  actionForm,
  dashboardForm,
  datasetForm,
  pageForm,
  reportForm,
  viewForm,
} from '@objectstack/spec/ui';
import { arMetadataForms } from './ar.metadata-forms.generated';
import { deMetadataForms } from './de.metadata-forms.generated';
import { enMetadataForms } from './en.metadata-forms.generated';
import { esESMetadataForms } from './es-ES.metadata-forms.generated';
import { frMetadataForms } from './fr.metadata-forms.generated';
import { jaJPMetadataForms } from './ja-JP.metadata-forms.generated';
import { koMetadataForms } from './ko.metadata-forms.generated';
import { ptBRMetadataForms } from './pt-BR.metadata-forms.generated';
import { ruMetadataForms } from './ru.metadata-forms.generated';
import { zhCNMetadataForms } from './zh-CN.metadata-forms.generated';
import { zhHantMetadataForms } from './zh-Hant.metadata-forms.generated';

const FORMS = {
  action: actionForm,
  dashboard: dashboardForm,
  dataset: datasetForm,
  field: fieldForm,
  flow: flowForm,
  page: pageForm,
  report: reportForm,
  view: viewForm,
} as const;

/** The repeater row inputs that carry curated help, by metadata type. */
const CURATED: Record<keyof typeof FORMS, readonly string[]> = {
  action: [
    'params.field',
    'params.objectOverride',
    'params.widget',
    'params.accept',
    'params.maxSize',
    'params.reference',
    'params.defaultFromRow',
    'params.carryOver',
    'params.requiresFeature',
  ],
  dashboard: [
    'widgets.requiresObject',
    'widgets.requiresService',
    'widgets.filter',
    'widgets.compareTo',
    'widgets.filterBindings',
    'widgets.suppressWarnings',
    'globalFilters.name',
    'globalFilters.object',
    'globalFilters.optionsFrom',
    'globalFilters.scope',
    'globalFilters.targetWidgets',
    'header.actions.actionUrl',
  ],
  dataset: [
    'dimensions.dateGranularity',
    'dimensions.nullLabel',
    'measures.filter',
    'measures.format',
    'measures.polarity',
    'measures.derived',
    'measures.duration',
  ],
  field: ['options.default', 'options.visibleWhen', 'options.kind'],
  flow: [
    'nodes.timeoutMs',
    'nodes.waitEventConfig',
    'nodes.boundaryConfig',
    'edges.condition',
    'edges.type',
    'edges.isDefault',
    'variables.isInput',
    'variables.isOutput',
    'variables.defaultValue',
    'variables.objectName',
  ],
  page: ['regions.width'],
  report: ['blocks.runtimeFilter'],
  view: [
    'columns.type',
    'columns.summary',
    'columns.prefix',
    'columns.link',
    'columns.action',
    'userFilters.fields.showCount',
  ],
};

const TRANSLATED = {
  ar: arMetadataForms,
  de: deMetadataForms,
  'es-ES': esESMetadataForms,
  fr: frMetadataForms,
  'ja-JP': jaJPMetadataForms,
  ko: koMetadataForms,
  'pt-BR': ptBRMetadataForms,
  ru: ruMetadataForms,
  'zh-CN': zhCNMetadataForms,
  'zh-Hant': zhHantMetadataForms,
} as const;

type Row = { field?: string; helpText?: string; fields?: unknown[] };

/** Every declared row of a form, keyed by its dotted path (`columns.summary`). */
function rowsByPath(form: { sections?: { fields?: unknown[] }[] }): Map<string, Row> {
  const out = new Map<string, Row>();
  const walk = (rows: unknown[] | undefined, prefix: string) => {
    for (const row of rows ?? []) {
      if (!row || typeof row !== 'object') continue;
      const r = row as Row;
      if (typeof r.field !== 'string') continue;
      const path = prefix ? `${prefix}.${r.field}` : r.field;
      out.set(path, r);
      walk(r.fields, path);
    }
  };
  for (const section of form.sections ?? []) walk(section.fields, '');
  return out;
}

function leaf(pack: Record<string, any>, type: string, key: string): unknown {
  return pack[type]?.fields?.[key]?.helpText;
}

const CASES = Object.entries(CURATED).flatMap(([type, keys]) => keys.map((key) => [type, key] as const));

describe('repeater row inputs keep their curated help in every locale (objectstack#41758)', () => {
  it('the row walker finds a declared row and reports a missing one as absent (control)', () => {
    const view = rowsByPath(viewForm);
    expect(view.get('columns.field')?.field).toBe('field');
    expect(view.get('columns.noSuchInput')).toBeUndefined();
  });

  it.each(CASES)('%s %s: the form row declares help and the en leaf is a byte copy of it', (type, key) => {
    const row = rowsByPath(FORMS[type as keyof typeof FORMS]).get(key);
    expect(row, `${type} form declares no row ${key}`).toBeDefined();
    expect(typeof row?.helpText).toBe('string');
    expect((row?.helpText as string).length).toBeGreaterThan(0);
    expect(leaf(enMetadataForms, type, key)).toBe(row?.helpText);
  });

  it.each(CASES)('%s %s: the zh-CN and zh-Hant leaves are Chinese', (type, key) => {
    expect(leaf(zhCNMetadataForms, type, key)).toMatch(/[\u4e00-\u9fff]/);
    expect(leaf(zhHantMetadataForms, type, key)).toMatch(/[\u4e00-\u9fff]/);
  });

  for (const [locale, pack] of Object.entries(TRANSLATED)) {
    it.each(CASES)(`%s %s: the ${locale} leaf is a translation, not the English source`, (type, key) => {
      const value = leaf(pack, type, key);
      expect(typeof value, `${locale} has no help for ${type} ${key}`).toBe('string');
      expect(value).not.toBe(leaf(enMetadataForms, type, key));
    });
  }
});
