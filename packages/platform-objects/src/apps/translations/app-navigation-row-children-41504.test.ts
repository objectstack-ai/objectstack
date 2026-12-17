// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #41504 — every input of an app navigation row is named, explained and (for
// a select) offered in the console's language.
//
// The app form declares the `navigation` repeater's row children (pinned in
// `packages/spec/src/ui/app-form-navigation-row-children-41504.test.ts`), so
// `os i18n extract` emits `app.fields['navigation.<key>']` with a label, a
// helpText and, for a select, its option names. A declared child is drawn
// with the form's text, never the schema's, so a leaf left as an `en` copy
// would put English back on a row in a translated locale. Labels are also
// held by the repeater class guard (`repeater-row-properties.test.ts`); this
// file holds the help and option leaves it does not read.
//
// #41739 — an area's `navigation` rows declare the same children (one shared
// declaration in the app form), so their leaves live under
// `areas.navigation.<key>` and are held to the same rule here.

import { describe, it, expect } from 'vitest';

import { appForm } from '@objectstack/spec/ui';

import { enMetadataForms } from './en.metadata-forms.generated.js';
import { zhCNMetadataForms } from './zh-CN.metadata-forms.generated.js';
import { jaJPMetadataForms } from './ja-JP.metadata-forms.generated.js';
import { esESMetadataForms } from './es-ES.metadata-forms.generated.js';
import { zhHantMetadataForms } from './zh-Hant.metadata-forms.generated.js';
import { arMetadataForms } from './ar.metadata-forms.generated.js';
import { frMetadataForms } from './fr.metadata-forms.generated.js';
import { ptBRMetadataForms } from './pt-BR.metadata-forms.generated.js';
import { ruMetadataForms } from './ru.metadata-forms.generated.js';
import { deMetadataForms } from './de.metadata-forms.generated.js';
import { koMetadataForms } from './ko.metadata-forms.generated.js';

const TRANSLATED: ReadonlyArray<readonly [string, Record<string, any>]> = [
  ['zh-CN', zhCNMetadataForms],
  ['ja-JP', jaJPMetadataForms],
  ['es-ES', esESMetadataForms],
  ['zh-Hant', zhHantMetadataForms],
  ['ar', arMetadataForms],
  ['fr', frMetadataForms],
  ['pt-BR', ptBRMetadataForms],
  ['ru', ruMetadataForms],
  ['de', deMetadataForms],
  ['ko', koMetadataForms],
];

type Child = {
  field: string;
  label?: string;
  helpText?: string;
  options?: Array<{ value: string; label: string }>;
  fields?: Child[];
};

const navigation = (appForm.sections ?? [])
  .flatMap((s) => s.fields ?? [])
  .find((f) => typeof f === 'object' && f && (f as { field?: string }).field === 'navigation') as
  | { fields?: Child[] }
  | undefined;
const children = navigation?.fields ?? [];
const areas = (appForm.sections ?? [])
  .flatMap((s) => s.fields ?? [])
  .find((f) => typeof f === 'object' && f && (f as { field?: string }).field === 'areas') as
  | { fields?: Child[] }
  | undefined;
const areaChildren = areas?.fields?.find((c) => c.field === 'navigation')?.fields ?? [];

/**
 * Every leaf a declared child owns, its nested inputs' included (an
 * object-valued child such as `actionDef` declares them, keyed
 * `navigation.actionDef.<key>`): `[bundle key, attribute path, en source]`.
 */
const leavesOf = (c: Child, parent: string): Array<[string, string[], string]> => {
  const key = `${parent}.${c.field}`;
  const out: Array<[string, string[], string]> = [];
  if (c.label) out.push([key, ['label'], c.label]);
  if (c.helpText) out.push([key, ['helpText'], c.helpText]);
  for (const o of c.options ?? []) out.push([key, ['options', o.value], o.label]);
  for (const n of c.fields ?? []) out.push(...leavesOf(n, key));
  return out;
};
const LEAVES: Array<[string, string[], string]> = [
  ...children.flatMap((c) => leavesOf(c, 'navigation')),
  ...areaChildren.flatMap((c) => leavesOf(c, 'areas.navigation')),
];
const nestedCount = children.reduce((n, c) => n + (c.fields?.length ?? 0), 0);

const leaf = (forms: Record<string, any>, key: string, attr: string[]): unknown =>
  attr.reduce((node: any, seg) => node?.[seg], forms.app?.fields?.[key]);

describe('#41504 / #41739 — app and area navigation row leaves in every catalog', () => {
  it('controls: the row declares its children, each with a label and help', () => {
    expect(children.length).toBeGreaterThan(25);
    expect(nestedCount, 'no row child declares nested inputs').toBeGreaterThan(0);
    // An area's rows declare the same children as the top-level list.
    expect(areaChildren).toEqual(children);
    expect(LEAVES.filter(([, a]) => a[0] === 'helpText').length).toBe(2 * (children.length + nestedCount));
    for (const parent of ['navigation', 'areas.navigation']) {
      expect(LEAVES.some(([k, a]) => k === `${parent}.actionDef.actionName` && a[0] === 'label'), parent).toBe(true);
      expect(LEAVES.some(([k, a]) => k === `${parent}.type` && a.join('.') === 'options.page'), parent).toBe(true);
    }
  });

  it('en: each leaf is the form\'s own text', () => {
    for (const [key, attr, source] of LEAVES) {
      expect(leaf(enMetadataForms, key, attr), `en ${key}.${attr.join('.')}`).toBe(source);
    }
  });

  for (const [locale, forms] of TRANSLATED) {
    it(`${locale}: names every leaf in its own words, never an en copy`, () => {
      const missing: string[] = [];
      const echoes: string[] = [];
      for (const [key, attr, source] of LEAVES) {
        const value = leaf(forms, key, attr);
        const id = `${key}.${attr.join('.')}`;
        if (typeof value !== 'string' || value.length === 0) missing.push(id);
        else if (value === source) echoes.push(`${id} (${JSON.stringify(source)})`);
      }
      expect(missing, `${locale}: missing leaves`).toEqual([]);
      expect(echoes, `${locale}: en copies, not translations`).toEqual([]);
    });
  }
});
