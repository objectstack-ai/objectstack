// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The app inspector's label, description and active rows carry their own
// helpText. A served form row with no helpText falls back to the schema's
// English `.describe()` text, which no locale pack can translate, so a zh-CN
// admin read "App display label" under a Chinese label. These pins hold both
// halves: the form row declares the text (the `en` leaf is a byte copy of it),
// and every translated locale serves its own rendering, not the English echo.

import { describe, expect, it } from 'vitest';
import { appForm } from '@objectstack/spec/ui';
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

const ROWS = ['label', 'description', 'active'] as const;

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

function formHelpText(field: string): string | undefined {
  for (const section of appForm.sections ?? []) {
    for (const row of section.fields ?? []) {
      if (typeof row === 'object' && row && (row as { field?: string }).field === field) {
        return (row as { helpText?: string }).helpText;
      }
    }
  }
  return undefined;
}

function leaf(pack: Record<string, any>, field: string): unknown {
  return pack.app?.fields?.[field]?.helpText;
}

describe('app form rows carry helpText (no English .describe() fallback)', () => {
  it.each(ROWS)('the %s row declares helpText and the en leaf is a byte copy of it', (field) => {
    const source = formHelpText(field);
    expect(typeof source).toBe('string');
    expect((source as string).length).toBeGreaterThan(0);
    expect(leaf(enMetadataForms, field)).toBe(source);
  });

  it.each(ROWS)('the zh-CN %s leaf is Chinese', (field) => {
    expect(leaf(zhCNMetadataForms, field)).toMatch(/[一-鿿]/);
  });

  for (const [locale, pack] of Object.entries(TRANSLATED)) {
    it.each(ROWS)(`the ${locale} %s leaf is a translation, not the English source`, (field) => {
      const value = leaf(pack, field);
      expect(typeof value).toBe('string');
      expect(value).not.toBe(formHelpText(field));
    });
  }
});
