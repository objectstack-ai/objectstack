// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// objectstack#44830: Studio's create pages drew the JSON Schema of a type that
// declared no form, so every box and help line was English in every language.
// The types below now declare one. Each locale states every section, field,
// help line and option of it in its own words; a leaf that echoes `en` fails
// here.

import { describe, expect, it } from 'vitest';
import { METADATA_FORM_REGISTRY } from '@objectstack/spec/system';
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

/** The types that got their form, or the help it lacked, under #44830; `sharing_rule` followed in #47174. */
const TYPES = ['job', 'doc', 'book', 'connector', 'translation', 'position', 'email_template', 'sharing_rule'] as const;

/** Leaves whose rendering in one locale is spelled as the English is. */
const SAME_WORD: ReadonlySet<string> = new Set([
  'de:job.name.label',
  'fr:job.description.label',
  'de:doc.name.label',
  'fr:doc.description.label',
  'de:book.name.label',
  'fr:book.description.label',
  'de:connector.name.label',
  'fr:connector.description.label',
  'fr:connector.actions.description.label',
  'de:translation.name.label',
  'de:position.section.position.label',
  'de:position.name.label',
  'fr:position.description.label',
  'de:email_template.name.label',
  'de:email_template.section.status.label',
  'pt-BR:email_template.section.status.label',
  'fr:email_template.description.label',
  'fr:email_template.section.variables.label',
  'fr:email_template.variables.label',
  'de:email_template.variables.name.label',
  'fr:email_template.variables.type.label',
  'fr:email_template.variables.description.label',
  'de:sharing_rule.name.label',
  'de:sharing_rule.sharedWith.type.options.team',
  'de:sharing_rule.sharedWith.type.options.position',
  'fr:sharing_rule.description.label',
  'fr:sharing_rule.condition.label',
]);

/** Every string leaf of one type's sections and fields, by path. */
function leaves(forms: Record<string, any>, type: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (node: unknown, path: string) => {
    if (typeof node === 'string') out.set(path, node);
    else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) walk(v, `${path}.${k}`);
  };
  walk(forms[type]?.sections, `${type}.section`);
  for (const [key, field] of Object.entries(forms[type]?.fields ?? {})) walk(field, `${type}.${key}`);
  return out;
}

/** Every row a form declares, sub-rows included, by dotted path. */
function rows(fields: readonly unknown[] | undefined, prefix = ''): string[] {
  return (fields ?? []).flatMap((f) => {
    const row = f as { field: string; fields?: unknown[] };
    const path = `${prefix}${row.field}`;
    return [path, ...rows(row.fields, `${path}.`)];
  });
}

describe.each(TYPES)('objectstack#44830: the %s form reads in the reader’s language', (type) => {
  const source = leaves(enMetadataForms, type);

  it('the source gives every row a label and a help line', () => {
    const form = METADATA_FORM_REGISTRY[type] as { sections?: Array<{ fields?: unknown[] }> };
    const declared = (form.sections ?? []).flatMap((s) => rows(s.fields));
    // The translation form has three rows by ruling; the others have more.
    expect(declared.length).toBeGreaterThan(type === 'translation' ? 2 : 4);
    const missing = declared.flatMap((path) => ['label', 'helpText'].map((leaf) => `${type}.${path}.${leaf}`))
      .filter((path) => !source.get(path));
    expect(missing).toEqual([]);
  });

  for (const [locale, forms] of Object.entries(LOCALES)) {
    it(`${locale}: every leaf is translated`, () => {
      const translated = leaves(forms, type);
      const echoes = [...source].filter(
        ([path, en]) =>
          !SAME_WORD.has(`${locale}:${path}`) &&
          (!translated.get(path) || translated.get(path) === en),
      );
      expect(echoes.map(([path]) => path)).toEqual([]);
    });
  }
});

/**
 * The types whose nested settings Studio drew from the schema's text until
 * #45707 (`view` follows). Every leaf is read, the older ones included.
 */
const SETTINGS_TYPES = ['agent', 'app', 'dashboard', 'flow', 'hook', 'object', 'page', 'report', 'view'] as const;

/**
 * The languages that share words with English. A one-word label may be the same
 * word there ("Navigation", "Description"), so only longer texts are held to
 * differ; a language with its own script has no such excuse.
 */
const SHARES_WORDS: ReadonlySet<string> = new Set(['de', 'es-ES', 'fr', 'pt-BR']);

describe.each(SETTINGS_TYPES)('objectstack#45707: the settings of the %s form read in the reader’s language', (type) => {
  const source = leaves(enMetadataForms, type);

  for (const [locale, forms] of Object.entries(LOCALES)) {
    it(`${locale}: every leaf is translated`, () => {
      const translated = leaves(forms, type);
      const echoes = [...source].filter(
        ([path, en]) =>
          !translated.get(path) ||
          (translated.get(path) === en && (en.includes(' ') || !SHARES_WORDS.has(locale))),
      );
      expect(echoes.map(([path]) => path)).toEqual([]);
    });
  }
});
