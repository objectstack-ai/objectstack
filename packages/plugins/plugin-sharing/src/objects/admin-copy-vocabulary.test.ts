// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Admin-facing copy of the sharing objects carries no design-record
 * vocabulary.
 *
 * Setup opens two of these objects from Access Control (Sharing Rules and
 * Record Shares); the sentence under each page title is the object's
 * `description`, a field's help tooltip is the field's `description`, and the
 * generated bundles carry both into every locale. An ADR number, a decision
 * id ("D2"), a review-finding id ("finding F2"), an API call ("emit()") or a
 * runtime internal ("kernel") belongs in the docblock next to the string,
 * never in the string. Every object this package ships is judged, not only
 * the two Setup opens: a nav entry added later inherits the rule with nothing
 * to update. (`sys_business_unit` and its member object, which this plugin
 * also registers, are `@objectstack/platform-objects`' and are judged there.)
 *
 * The same rule over the other Setup producers lives in each of them
 * (`@objectstack/platform-objects`' `src/apps/setup-copy-vocabulary.test.ts`,
 * `@objectstack/service-messaging`'s `src/objects/admin-copy-vocabulary.test.ts`);
 * the matcher is restated rather than imported, because a shared assertion
 * module would be one more export for a test to reach across a package for.
 */

import { describe, expect, it } from 'vitest';
import * as SharingObjects from './index.js';
import { enObjects } from '../translations/en.objects.generated.js';
import { zhCNObjects } from '../translations/zh-CN.objects.generated.js';
import { jaJPObjects } from '../translations/ja-JP.objects.generated.js';
import { esESObjects } from '../translations/es-ES.objects.generated.js';
import { SharingTranslations } from '../translations/index.js';

/** The design-record vocabulary an admin-facing string must not carry. */
const DESIGN_RECORD_VOCABULARY: ReadonlyArray<readonly [string, RegExp]> = [
  ['an ADR number', /ADR-\d/],
  ['a decision id', /\bD\d+\b/],
  ['a review-finding id', /finding F/],
  ['an API call', /\bemit\(\)/],
  ['a runtime internal', /\bkernel\b/i],
];

function vocabularyIn(text: string): string[] {
  return DESIGN_RECORD_VOCABULARY.filter(([, re]) => re.test(text)).map(([name]) => name);
}

const COPY_KEYS = new Set(['label', 'pluralLabel', 'description']);

function copyStrings(node: unknown, path: string, out: Array<[string, string]>): void {
  if (Array.isArray(node)) {
    node.forEach((v, i) => copyStrings(v, `${path}[${i}]`, out));
    return;
  }
  if (!node || typeof node !== 'object') return;
  for (const [k, v] of Object.entries(node)) {
    const at = path ? `${path}.${k}` : k;
    if (typeof v === 'string') {
      if (COPY_KEYS.has(k)) out.push([at, v]);
    } else {
      copyStrings(v, at, out);
    }
  }
}

function leafStrings(node: unknown, path: string, out: Array<[string, string]>): void {
  if (typeof node === 'string') {
    out.push([path, node]);
    return;
  }
  if (!node || typeof node !== 'object') return;
  for (const [k, v] of Object.entries(node)) leafStrings(v, path ? `${path}.${k}` : k, out);
}

function offenders(strings: Array<[string, string]>): string[] {
  return strings
    .map(([at, text]) => [at, text, vocabularyIn(text)] as const)
    .filter(([, , hits]) => hits.length > 0)
    .map(([at, text, hits]) => `${at} (${hits.join(', ')}): ${text}`);
}

type ObjectLike = { name: string; fields: Record<string, unknown> };
function isObjectSchema(v: unknown): v is ObjectLike {
  return !!v && typeof v === 'object'
    && typeof (v as ObjectLike).name === 'string'
    && !!(v as ObjectLike).fields && typeof (v as ObjectLike).fields === 'object';
}

const OBJECT_BUNDLES = { en: enObjects, 'zh-CN': zhCNObjects, 'ja-JP': jaJPObjects, 'es-ES': esESObjects } as const;

describe('sharing objects: admin-facing copy carries no design-record vocabulary', () => {
  it('the matcher recognises each kind of vocabulary it exists to keep out', () => {
    expect(vocabularyIn('Sharing grant (ADR-0052 §5).')).toEqual(['an ADR number']);
    expect(vocabularyIn('Placement intent, decision D12.')).toEqual(['a decision id']);
    expect(vocabularyIn('Bypass rule (finding F2).')).toEqual(['a review-finding id']);
    expect(vocabularyIn('One row per emit().')).toEqual(['an API call']);
    expect(vocabularyIn('The Kernel API is additive.')).toEqual(['a runtime internal']);
    expect(vocabularyIn('Records shared beyond their owner, one row per grant.')).toEqual([]);
  });

  it('object, field and view copy of every object this package exports', () => {
    const objects: ObjectLike[] = (Object.values(SharingObjects) as unknown[]).filter(isObjectSchema);
    const names = objects.map((o) => o.name);
    for (const name of ['sys_record_share', 'sys_sharing_rule', 'sys_share_link']) {
      expect(names, `${name} is in the population`).toContain(name);
    }
    const strings: Array<[string, string]> = [];
    for (const def of objects) copyStrings(def, def.name, strings);
    expect(offenders(strings)).toEqual([]);
  });

  it.each(Object.keys(OBJECT_BUNDLES))('every leaf of the %s objects bundle', (locale) => {
    const strings: Array<[string, string]> = [];
    leafStrings(OBJECT_BUNDLES[locale as keyof typeof OBJECT_BUNDLES], 'objects', strings);
    expect(strings.length).toBeGreaterThan(100);
    expect(offenders(strings)).toEqual([]);
  });
});

/**
 * Which records an assignment rule routes, said where the admin reads it.
 *
 * The engine evaluates a rule only for a new record whose owner and queue are
 * both still empty (`packages/objectql/src/assignment-rules.ts`): a record a
 * signed-in user creates is stamped with that user as its owner first, so no
 * rule ever routes it, while a record from a public form or an integration
 * arrives without an owner and is routed. An admin who tries a rule by
 * creating a record themselves sees nothing happen, so the scope is stated in
 * the sentence under the Assignment Rules page title (the object's
 * `description`) and in the help under the rule form's Object input
 * (`object_name`), in every locale the package serves.
 *
 * What is held is the named subject, a record created without an owner, in
 * each locale's own words, read from the bundle the package serves (a
 * translation left on the former sentence fails here); the rest of each
 * sentence is free to change.
 */
const OWNERLESS: Readonly<Record<string, string>> = {
  'en': 'without an owner',
  'zh-CN': '没有所有者',
  'zh-Hant': '沒有擁有者',
  'ja-JP': '所有者なし',
  'ko': '소유자 없이',
  'es-ES': 'sin propietario',
  'fr': 'sans propriétaire',
  'pt-BR': 'sem proprietário',
  'ru': 'без владельца',
  'de': 'ohne Besitzer',
  'ar': 'بلا مالك',
};

describe('sys_assignment_rule: the rule list and form say which records a rule routes', () => {
  type RuleCopy = { description?: string; fields?: { object_name?: { help?: string } } };
  const served = (locale: string): RuleCopy =>
    ((SharingTranslations[locale] as { objects?: Record<string, RuleCopy> } | undefined)?.objects ?? {}).sys_assignment_rule ?? {};

  it('every served locale is in the table, and only those', () => {
    expect(Object.keys(OWNERLESS).sort()).toEqual(Object.keys(SharingTranslations).sort());
  });

  it('the source object states it on the page and on the Object input', () => {
    const def = (SharingObjects as Record<string, unknown>).SysAssignmentRule as {
      description?: string; fields: { object_name: { description?: string } };
    };
    expect(def.description ?? '').toContain(OWNERLESS.en);
    expect(def.fields.object_name.description ?? '').toContain(OWNERLESS.en);
  });

  it.each(Object.keys(OWNERLESS))('%s: the served page sentence and Object help state it', (locale) => {
    const copy = served(locale);
    expect({ locale, description: copy.description?.includes(OWNERLESS[locale]!) }).toEqual({ locale, description: true });
    expect({ locale, help: copy.fields?.object_name?.help?.includes(OWNERLESS[locale]!) }).toEqual({ locale, help: true });
  });
});
