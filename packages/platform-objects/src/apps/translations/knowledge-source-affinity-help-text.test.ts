// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The knowledge source form's `source.affinity` row once served, in zh-CN,
// ja-JP and es-ES, a complete translation followed by the English source cut
// from its second example onward — a translated admin read their own sentence
// and then half an English one. A leaf is either still the untranslated English
// echo (a byte copy of the source) or a translation; a translation carries no
// English sentence from the source.

import { describe, expect, it } from 'vitest';
import { knowledgeSourceForm } from '@objectstack/spec/ai';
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

const NON_EN = {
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

// Plain-English clauses of the source helpText, one per sentence after the
// first example; none survives a real translation.
const ENGLISH_CLAUSES = [
  'lets a hit they own pass up',
  'Each field must be in Filter fields',
  'Nothing is dropped or scored differently',
  'setting it rebuilds nothing',
];

function sourceHelpText(): string | undefined {
  for (const section of knowledgeSourceForm.sections ?? []) {
    for (const row of section.fields ?? []) {
      if (typeof row !== 'object' || !row) continue;
      const r = row as { field?: string; fields?: unknown[] };
      if (r.field !== 'source') continue;
      for (const child of r.fields ?? []) {
        const c = child as { field?: string; helpText?: string };
        if (c && c.field === 'affinity') return c.helpText;
      }
    }
  }
  return undefined;
}

function leaf(pack: Record<string, any>): unknown {
  return pack.knowledge_source?.fields?.['source.affinity']?.helpText;
}

describe('knowledge source `source.affinity` helpText carries no glued English tail', () => {
  it('the en leaf is a byte copy of the form row and carries every marker', () => {
    const source = sourceHelpText();
    expect(typeof source).toBe('string');
    expect(leaf(enMetadataForms)).toBe(source);
    for (const clause of ENGLISH_CLAUSES) expect(source).toContain(clause);
  });

  it.each(Object.keys(NON_EN) as (keyof typeof NON_EN)[])(
    '%s serves either the untranslated echo or a translation with no English clause',
    (locale) => {
      const value = leaf(NON_EN[locale]);
      expect(typeof value).toBe('string');
      if (value === leaf(enMetadataForms)) return;
      for (const clause of ENGLISH_CLAUSES) expect(value).not.toContain(clause);
    },
  );
});
