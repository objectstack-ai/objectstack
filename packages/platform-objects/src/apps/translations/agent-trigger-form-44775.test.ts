// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// objectstack#44775: the agent form's Background trigger section showed its two
// rows by their raw keys and zod text, in English in every language, and seven
// locales still carried the section itself as an English fill. Each locale
// states the section, the field, its two rows and the three events in its own
// words; a leaf that echoes `en` fails here.

import { describe, expect, it } from 'vitest';
import { enMetadataForms } from './en.metadata-forms.generated.js';
import { arMetadataForms } from './ar.metadata-forms.generated.js';
import { deMetadataForms } from './de.metadata-forms.generated.js';
import { esESMetadataForms } from './es-ES.metadata-forms.generated.js';
import { frMetadataForms } from './fr.metadata-forms.generated.js';
import { jaJPMetadataForms } from './ja-JP.metadata-forms.generated.js';
import { koMetadataForms } from './ko.metadata-forms.generated.js';
import { ptBRMetadataForms } from './pt-BR.metadata-forms.generated.js';
import { ruMetadataForms } from './ru.metadata-forms.generated.js';
import { zhCNMetadataForms } from './zh-CN.metadata-forms.generated.js';
import { zhHantMetadataForms } from './zh-Hant.metadata-forms.generated.js';

const LOCALES: Readonly<Record<string, Record<string, any>>> = {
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
};

/** Leaves whose rendering in a locale is spelled as the English is. */
const SAME_WORD: ReadonlySet<string> = new Set(['fr:trigger.condition.label']);

/** Every string leaf of the trigger section, by a path from the agent form. */
function triggerLeaves(forms: Record<string, any>): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (node: unknown, path: string) => {
    if (typeof node === 'string') out.set(path, node);
    else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) walk(v, `${path}.${k}`);
  };
  walk(forms.agent?.sections?.trigger, 'section');
  for (const key of ['trigger', 'trigger.on', 'trigger.condition']) walk(forms.agent?.fields?.[key], key);
  return out;
}

describe('objectstack#44775: the agent’s trigger reads in the reader’s language', () => {
  const source = triggerLeaves(enMetadataForms);

  it('the source names the section, the field, both rows and the three events', () => {
    expect([...source.keys()]).toEqual([
      'section.label',
      'section.description',
      'trigger.label',
      'trigger.helpText',
      'trigger.on.label',
      'trigger.on.helpText',
      'trigger.on.options.create',
      'trigger.on.options.update',
      'trigger.on.options.write',
      'trigger.condition.label',
      'trigger.condition.helpText',
    ]);
  });

  for (const [locale, forms] of Object.entries(LOCALES)) {
    it(`${locale}: every leaf is translated`, () => {
      const translated = triggerLeaves(forms);
      const echoes = [...source].filter(
        ([path, en]) => !SAME_WORD.has(`${locale}:${path}`) && (!translated.get(path) || translated.get(path) === en),
      );
      expect(echoes.map(([path]) => path)).toEqual([]);
    });
  }
});
