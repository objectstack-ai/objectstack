// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Under zh-CN, the title of a self-lookup's related list is served translated.
 *
 * `showcase_business_unit.parent` points back at the same object, so a unit's
 * record page lists its child units. With no title of its own that list is
 * headed by the object's own label, the same word as the record it sits
 * beside. The title is the object's own `relatedLists` entry `label` (the
 * child FK's `relatedListTitle` retired in 19.1, #41414), served translated
 * from `_relatedLists.<list>.label`. So the pin is the translator applied to
 * the app's own object with the app's own bundle, exactly what the REST
 * boundary does per request locale.
 */
import { describe, expect, it } from 'vitest';
import { translateMetadataDocument, type TranslationBundle } from '@objectstack/spec/system';
import { BusinessUnit } from '../src/data/objects/business-unit.object.js';
import { ShowcaseTranslationBundle } from '../src/system/translations/index.js';

const bundle = ShowcaseTranslationBundle as unknown as TranslationBundle;

describe('showcase under zh-CN — a self-lookup\'s related-list title', () => {
  const entry = (doc: { relatedLists?: unknown[] }) =>
    (doc.relatedLists ?? []).find((e): e is { list: string; label?: string } =>
      typeof e === 'object' && e !== null && (e as { list?: string }).list === BusinessUnit.name);

  it('is a lookup from the object back to itself, its list titled by the object\'s own entry', () => {
    const parent = BusinessUnit.fields.parent as Record<string, unknown>;
    expect(parent.type).toBe('lookup');
    expect(parent.reference).toBe(BusinessUnit.name);
    expect(parent).not.toHaveProperty('relatedListTitle');
    expect(entry(BusinessUnit)?.label).toBe('Sub-units');
  });

  it('serves the title translated, distinct from the object\'s own translated label', () => {
    const out = translateMetadataDocument('object', BusinessUnit, bundle, { locale: 'zh-CN' });
    expect(entry(out)?.label).toBe('下级单元');
    expect(out.label).toBe('业务单元');
  });

  it('leaves the authored English in place for a locale the bundle does not carry', () => {
    const out = translateMetadataDocument('object', BusinessUnit, bundle, { locale: 'en' });
    expect(entry(out)?.label).toBe('Sub-units');
  });
});
