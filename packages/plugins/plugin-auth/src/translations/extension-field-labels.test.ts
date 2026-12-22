// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The fields this package adds to other packages' objects
// (`authObjectExtensions`) ship their own text here (ADR-0029 D8): every one of
// them, in every locale, and nothing else of the target object, which its owner
// extracts.

import { describe, it, expect } from 'vitest';
import { translateMetadataDocument, type TranslationBundle } from '@objectstack/spec/system';
import { authObjectExtensions } from '../manifest.js';
import { AuthTranslations } from './index.js';

const LOCALES = Object.keys(AuthTranslations).filter((locale) => locale !== 'en');

describe('auth extension fields are translated (#42420)', () => {
  it('each bundle carries exactly the fields the package adds', () => {
    const added = Object.fromEntries(
      authObjectExtensions.map((ext) => [ext.extend, { fields: Object.keys(ext.fields) }]),
    );
    expect(LOCALES).toHaveLength(10);
    for (const locale of ['en', ...LOCALES]) {
      const objects = AuthTranslations[locale]?.objects ?? {};
      const carried = Object.fromEntries(
        Object.entries(objects).map(([name, node]) => [
          name,
          Object.fromEntries(Object.entries(node).map(([key, value]) => [key, Object.keys(value as object)])),
        ]),
      );
      expect(carried, locale).toEqual(added);
    }
  });

  it.each(LOCALES)('%s serves its own label and help on the target object', (locale) => {
    for (const ext of authObjectExtensions) {
      const bundle = { [locale]: AuthTranslations[locale] } as TranslationBundle;
      const served = translateMetadataDocument(
        'object',
        { name: ext.extend, fields: ext.fields },
        bundle,
        { locale },
      ) as { fields: Record<string, { label?: string; description?: string }> };
      for (const [name, field] of Object.entries(ext.fields)) {
        const text = AuthTranslations[locale]?.objects?.[ext.extend]?.fields?.[name];
        expect(served.fields[name]?.label).toBe(text?.label);
        expect(served.fields[name]?.description).toBe(text?.help);
        expect(served.fields[name]?.label).not.toBe(field.label);
        expect(served.fields[name]?.description).not.toBe(field.description);
      }
    }
  });
});
