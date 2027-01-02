// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  BUILTIN_VALIDATION_MESSAGES,
  VALIDATION_MESSAGE_FALLBACK_LOCALE,
  interpolateValidationMessage,
  renderValidationMessage,
  validationMessageTranslationKey,
} from './validation-message';
import { resolveBundleLocale } from './i18n-resolver';
import { PLATFORM_LOCALE_TAGS, platformLocaleTagOf } from './platform-locales';

/**
 * #3957 — the write path's built-in messages were hardcoded English templates
 * with the API field name concatenated in, so a `zh-CN` user reading a rejected
 * import row got `penalty_amount must be ≥ 0`. These tests pin the catalog's
 * contract: every locale is complete, `en` output is unchanged from the
 * pre-#3957 strings, and a deployment can override any message.
 */
describe('validation message catalog — completeness', () => {
  const en = BUILTIN_VALIDATION_MESSAGES[VALIDATION_MESSAGE_FALLBACK_LOCALE];

  /**
   * The platform's language list, not a list written here: a language added to
   * it turns this red until its sentences exist. The key a request reaches must
   * be of the SAME table language. Without that, a missing `zh-Hant` would pass
   * on `zh-CN`, which the locale ladder answers when a table has no Traditional key.
   */
  it.each(PLATFORM_LOCALE_TAGS)('the platform language %s has a catalog of its own', (tag) => {
    const key = resolveBundleLocale(BUILTIN_VALIDATION_MESSAGES, tag);
    expect(key === undefined ? undefined : platformLocaleTagOf(key)).toBe(tag);
  });

  it('holds no language the platform does not list, and none twice', () => {
    const tags = Object.keys(BUILTIN_VALIDATION_MESSAGES).map((key) => platformLocaleTagOf(key));
    expect([...tags].sort()).toEqual([...PLATFORM_LOCALE_TAGS].sort());
  });

  /**
   * `en` is the last-resort fallback, so a key missing from ANOTHER locale
   * degrades to English — but a key missing from `en` degrades to
   * `<label> (<messageKey>)`. Every locale carrying every key is what keeps a
   * localized deployment from silently falling back mid-sentence.
   */
  it('every locale defines every message key', () => {
    const expected = Object.keys(en).sort();
    for (const [locale, catalog] of Object.entries(BUILTIN_VALIDATION_MESSAGES)) {
      expect(Object.keys(catalog).sort(), `locale ${locale}`).toEqual(expected);
    }
  });

  const holesOf = (template: string) =>
    [...new Set([...template.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(([, name]) => name))].sort();

  it('every locale fills the same placeholders as the English sentence', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_VALIDATION_MESSAGES)) {
      for (const [key, template] of Object.entries(catalog)) {
        expect(holesOf(template), `${locale}.${key}`).toEqual(holesOf(en[key]));
      }
    }
  });

  it('no other locale carries an English sentence', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_VALIDATION_MESSAGES)) {
      if (locale === VALIDATION_MESSAGE_FALLBACK_LOCALE) continue;
      const untranslated = Object.keys(catalog).filter((key) => catalog[key] === en[key]);
      expect(untranslated, `locale ${locale}`).toEqual([]);
    }
  });

  // A name set in running Arabic text without marks reads as part of the sentence.
  it('every Arabic sentence quotes the name it is given, unless the name leads with a colon', () => {
    for (const [key, template] of Object.entries(BUILTIN_VALIDATION_MESSAGES.ar)) {
      const rest = template.replace(/^\{\{label\}\}: /, '').replace(/«\{\{(label|object|target)\}\}»/g, '');
      expect(rest, key).not.toMatch(/\{\{(label|object|target)\}\}/);
    }
  });

  it('every template names the field via {{label}}, never a bare API name', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_VALIDATION_MESSAGES)) {
      for (const [key, template] of Object.entries(catalog)) {
        // A part's name is a word `required_parts` puts into its sentence, not a sentence.
        if (key.startsWith('address_part_')) {
          expect(template, `${locale}.${key}`).not.toContain('{{');
          continue;
        }
        expect(template, `${locale}.${key}`).toContain('{{label}}');
        expect(template, `${locale}.${key}`).not.toContain('{{field}}');
      }
    }
  });

  /**
   * The bounds must reach the reader. A template that dropped `{{min}}` would
   * produce "必须大于或等于" with no number — worse than the English it replaced.
   */
  it('the bounded codes interpolate their bound in every locale', () => {
    const required: Record<string, string[]> = {
      min_value: ['{{min}}'],
      max_value: ['{{max}}'],
      max_scale: ['{{scale}}', '{{actual}}'],
      // `max_precision` (#19992): both sentences carry the bound and the count;
      // the `_scaled` one also names the decimal places the count was taken at.
      max_precision: ['{{precision}}', '{{actual}}'],
      max_precision_scaled: ['{{precision}}', '{{scale}}', '{{actual}}'],
      min_length: ['{{minLength}}', '{{actual}}'],
      max_length: ['{{maxLength}}', '{{actual}}'],
      required_parts: ['{{parts}}'],
      invalid_option: ['{{allowed}}'],
      invalid_option_value: ['{{value}}', '{{allowed}}'],
      invalid_transition: ['{{from}}', '{{to}}'],
      // `value_domain` (#14168): the code-named default names the domain by
      // its machine word and echoes the offending value; each finer variant
      // spells the standard out in prose and must still echo the value.
      value_domain: ['{{valueDomain}}', '{{value}}'],
      value_domain_iana_time_zone: ['{{value}}'],
      value_domain_iso_4217_currency: ['{{value}}'],
      value_domain_iso_3166_alpha2: ['{{value}}'],
      address_country_code: ['countryCode', '{{value}}'],
      // `invalid_date`'s range sentences (#20846) name the kind's years in
      // every locale — from parameters, so the refusing door's range decides them.
      invalid_date_range: ['{{firstYear}}', '{{lastYear}}'],
      invalid_datetime_range: ['{{firstYear}}', '{{lastYear}}'],
      invalid_color: ['#ff0000', '#rgb', '#rgba', '#rrggbb', '#rrggbbaa'],
      invalid_vector_length: ['{{dimensions}}', '{{actual}}'],
    };
    for (const [locale, catalog] of Object.entries(BUILTIN_VALIDATION_MESSAGES)) {
      for (const [key, placeholders] of Object.entries(required)) {
        for (const p of placeholders) {
          expect(catalog[key], `${locale}.${key}`).toContain(p);
        }
      }
    }
  });
});

describe('renderValidationMessage — English output is unchanged, the field label in place of the API name', () => {
  // Byte-for-byte the pre-#3957 strings, with the field's label where the API
  // name used to be interpolated.
  const cases: Array<[string, Record<string, unknown> | undefined, string]> = [
    ['required', undefined, 'Amount is required'],
    ['min_value', { min: 0 }, 'Amount must be ≥ 0'],
    ['max_value', { max: 99999999.99 }, 'Amount must be ≤ 99999999.99'],
    ['max_length', { maxLength: 512, actual: 3000 }, 'Amount must be ≤ 512 characters (got 3000)'],
    ['min_length', { minLength: 3, actual: 1 }, 'Amount must be ≥ 3 characters (got 1)'],
    ['invalid_email', undefined, 'Amount must be a valid email address'],
    ['invalid_url', undefined, 'Amount must be a valid URL (scheme://...)'],
    ['invalid_phone', undefined, 'Amount must be a valid phone number'],
    ['invalid_color', undefined, 'Amount must be a hex color such as #ff0000 (#rgb, #rgba, #rrggbb or #rrggbbaa)'],
    ['invalid_vector_length', { dimensions: 1536, actual: 4 }, 'Amount must be a list of 1536 numbers (got 4)'],
    ['invalid_number', undefined, 'Amount must be a number'],
    ['invalid_boolean', undefined, 'Amount must be true or false'],
    ['invalid_date', undefined, 'Amount must be a valid date (ISO-8601)'],
    ['invalid_datetime', undefined, 'Amount must be a valid datetime (ISO-8601)'],
    ['invalid_time', undefined, 'Amount must be a valid time (HH:MM or HH:MM:SS)'],
    ['invalid_date_range', { firstYear: '0001', lastYear: '9999' }, 'Amount must be a date in the years 0001 to 9999'],
    [
      'invalid_datetime_range',
      { firstYear: '1000', lastYear: '9999' },
      'Amount must be a datetime whose UTC year falls in the years 1000 to 9999',
    ],
    ['invalid_option', { allowed: 'a, b' }, 'Amount must be one of: a, b'],
    ['invalid_option_value', { value: 'z', allowed: 'a, b' }, 'Amount: "z" is not one of: a, b'],
    ['invalid_type_array', undefined, 'Amount must be an array of values'],
  ];

  for (const [messageKey, params, expected] of cases) {
    it(`renders ${messageKey}`, () => {
      expect(renderValidationMessage({ messageKey, label: 'Amount', params })).toBe(expected);
    });
  }
});

describe('renderValidationMessage — locale selection', () => {
  it('renders zh-CN with the localized label', () => {
    expect(
      renderValidationMessage(
        { messageKey: 'min_value', label: '处罚金额', field: 'penalty_amount', params: { min: 0 } },
        { locale: 'zh-CN' },
      ),
    ).toBe('处罚金额必须大于或等于 0');
  });

  it('renders ja-JP and es-ES', () => {
    expect(
      renderValidationMessage({ messageKey: 'required', label: '氏名' }, { locale: 'ja-JP' }),
    ).toBe('氏名は必須です');
    expect(
      renderValidationMessage({ messageKey: 'required', label: 'Nombre' }, { locale: 'es-ES' }),
    ).toBe('Nombre es obligatorio');
  });

  // BCP-47 matching, same ladder as bundle lookup: a client sending `zh` or
  // `ZH-cn` must not silently drop to English.
  it.each(['zh', 'zh-cn', 'ZH-CN', 'zh-Hans-CN'])('matches %s to zh-CN', (locale) => {
    expect(
      renderValidationMessage({ messageKey: 'invalid_number', label: '数量' }, { locale }),
    ).toBe('数量必须是数字');
  });

  it.each(['de', 'de-DE', 'de-AT'])('a German reader (%s) who leaves a required field empty reads German', (locale) => {
    expect(renderValidationMessage({ messageKey: 'required', label: 'Betrag' }, { locale }))
      .toBe('Betrag ist erforderlich');
  });

  // Each of these fell to the Simplified sentence while the catalog had no Traditional key.
  it.each(['zh-Hant', 'zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant-TW'])('a Traditional Chinese reader (%s) reads Traditional', (locale) => {
    expect(renderValidationMessage({ messageKey: 'required', label: '金額' }, { locale })).toBe('金額不能為空');
    expect(renderValidationMessage({ messageKey: 'max_value', label: '金額', params: { max: 5 } }, { locale }))
      .toBe('金額必須小於或等於 5');
  });

  it('falls back to en for an unsupported locale', () => {
    expect(
      renderValidationMessage({ messageKey: 'invalid_number', label: 'Qty' }, { locale: 'it-IT' }),
    ).toBe('Qty must be a number');
  });

  it('defaults to en when no locale is supplied', () => {
    expect(renderValidationMessage({ messageKey: 'required', label: 'Qty' })).toBe('Qty is required');
  });
});

describe('renderValidationMessage — deployment overrides', () => {
  const key = validationMessageTranslationKey('min_value');

  it('uses a translation when the i18n service resolves the key', () => {
    const translate = (k: string) => (k === key ? '{{label}}不得小于 {{min}} 元' : k);
    expect(
      renderValidationMessage(
        { messageKey: 'min_value', label: '处罚金额', params: { min: 0 } },
        { locale: 'zh-CN', translate },
      ),
    ).toBe('处罚金额不得小于 0 元');
  });

  /**
   * `II18nService.t` echoes the key back on a miss — that echo must not become
   * the user-facing message.
   */
  it('ignores the key-echo miss and uses the built-in', () => {
    const translate = (k: string) => k;
    expect(
      renderValidationMessage(
        { messageKey: 'min_value', label: '处罚金额', params: { min: 0 } },
        { locale: 'zh-CN', translate },
      ),
    ).toBe('处罚金额必须大于或等于 0');
  });

  it('accepts an already-interpolated override without double-substituting', () => {
    const translate = () => '处罚金额不得小于 0 元';
    expect(
      renderValidationMessage(
        { messageKey: 'min_value', label: '处罚金额', params: { min: 0 } },
        { locale: 'zh-CN', translate },
      ),
    ).toBe('处罚金额不得小于 0 元');
  });

  // A broken i18n plugin must degrade to the built-in catalog, never turn a
  // 400 into a 500.
  it('survives a throwing translator', () => {
    const translate = () => { throw new Error('i18n exploded'); };
    expect(
      renderValidationMessage({ messageKey: 'required', label: '数量' }, { locale: 'zh-CN', translate }),
    ).toBe('数量不能为空');
  });
});

describe('interpolateValidationMessage', () => {
  it('leaves an unresolved placeholder verbatim', () => {
    // Visible breakage beats a silent "must be ≥ ." — the missing param is
    // named right there in the message.
    expect(interpolateValidationMessage('{{label}} must be ≥ {{min}}', { label: 'Qty' }))
      .toBe('Qty must be ≥ {{min}}');
  });

  it('interpolates falsy values rather than skipping them', () => {
    expect(interpolateValidationMessage('{{label}} must be ≥ {{min}}', { label: 'Qty', min: 0 }))
      .toBe('Qty must be ≥ 0');
  });

  it('renders a label-only fallback for an unknown message key', () => {
    expect(renderValidationMessage({ messageKey: 'no_such_key', label: 'Qty' }))
      .toBe('Qty (no_such_key)');
  });

  // One translation string feeds this renderer, the server `t()` and the
  // Console's i18next, so a hole the Console fills must be filled here too, or
  // a 400 shows the braces. Each expected value is what i18next (the Console's
  // default `{{ }}` interpolation) answers for the same template and params.
  const spellings: Array<[string, string, string]> = [
    ['no spaces', 'Hi {{name}}!', 'Hi Ada!'],
    ['spaces inside the braces', 'Hi {{ name }}!', 'Hi Ada!'],
    ['a tab and two spaces', 'Hi {{  name\t}}!', 'Hi Ada!'],
    ['single braces (not a placeholder)', 'Hi {name}!', 'Hi {name}!'],
    ['a spaced hole with no value', 'Hi {{ missing }}!', 'Hi {{ missing }}!'],
  ];

  it.each(spellings)('fills the way the Console does: %s', (_form, template, console) => {
    expect(interpolateValidationMessage(template, { name: 'Ada' })).toBe(console);
  });

  it.each(spellings)('a deployment override is filled the way the Console does: %s', (_form, template, console) => {
    const key = validationMessageTranslationKey('required');
    const translate = (k: string) => (k === key ? template : k);
    expect(renderValidationMessage({ messageKey: 'required', label: 'Qty', params: { name: 'Ada' } }, { translate }))
      .toBe(console);
  });

  it('a spaced override names the field label, as the import runner renders it', () => {
    const key = validationMessageTranslationKey('required');
    const translate = (k: string) => (k === key ? '{{ label }} is needed' : k);
    expect(renderValidationMessage({ messageKey: 'required', label: 'Qty' }, { translate }))
      .toBe('Qty is needed');
  });
});

/**
 * #20846 — a value the kind's rule reads, in a year outside the kind's
 * supported years, is refused `invalid_date` with a sentence that names the
 * years. The catalog never spells them: a template that carried a number would
 * be a second copy of the range the doors judge by, and would go on naming the
 * old years the day the range moved.
 */
describe('invalid_date_range / invalid_datetime_range — the years are parameters, never literals', () => {
  it('no locale spells a year in the range sentences', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_VALIDATION_MESSAGES)) {
      for (const key of ['invalid_date_range', 'invalid_datetime_range']) {
        expect(catalog[key], `${locale}.${key}`).toBeDefined();
        const withoutPlaceholders = catalog[key].replace(/\{\{\w+\}\}/g, '');
        expect(withoutPlaceholders, `${locale}.${key}`).not.toMatch(/\d/);
      }
    }
  });

  it('renders the years it is handed, in the caller\'s locale', () => {
    expect(
      renderValidationMessage(
        { messageKey: 'invalid_datetime_range', label: '发生时间', params: { firstYear: '1000', lastYear: '9999' } },
        { locale: 'zh-CN' },
      ),
    ).toBe('发生时间必须是 UTC 年份在 1000 年至 9999 年之间的日期时间');
  });
});

/**
 * #27236 — `invalid_number`'s currency sentence: a `currency` field written as
 * an object, the retired `{ value, currency }` shape (ADR-0104 D1). Every
 * locale teaches the same three facts, and none names a currency code: the
 * field's `currencyConfig` or the tenant default decides the currency, never
 * the sentence (#27119 Q2 = X).
 */
describe('invalid_number_currency_object — the shape lesson, with no currency code of its own', () => {
  it('every locale names the retired shape, currencyConfig, both modes and ADR-0104', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_VALIDATION_MESSAGES)) {
      const template = catalog.invalid_number_currency_object;
      expect(template, locale).toBeDefined();
      for (const word of ['{ value, currency }', 'currencyConfig', 'defaultCurrency', 'fixed', 'dynamic', 'ADR-0104']) {
        expect(template, `${locale}: ${word}`).toContain(word);
      }
    }
  });

  it('no locale spells a currency code', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_VALIDATION_MESSAGES)) {
      const prose = catalog.invalid_number_currency_object.replace('ADR-0104', '');
      expect(prose, locale).not.toMatch(/(?<![A-Za-z])[A-Z]{3}(?![A-Za-z])/);
      expect(prose, locale).not.toMatch(/[$¥€£]/);
    }
  });
});

/**
 * #36794 — `reference_out_of_scope`'s sentence: a scoped lookup cell whose
 * value matches a record only outside the row's scope. Every locale names the
 * value and the scoping columns (`{{scope}}`), so the refusal never reads as
 * "no such record" in any language.
 */
describe('import_reference_out_of_scope — names the value and the scope in every locale', () => {
  it('every locale interpolates {{value}} and {{scope}}', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_VALIDATION_MESSAGES)) {
      const template = catalog.import_reference_out_of_scope;
      expect(template, locale).toBeDefined();
      expect(template, locale).toContain('{{value}}');
      expect(template, locale).toContain('{{scope}}');
    }
  });

  it('renders the English sentence the scoped refusal shipped with, and the scope it is handed in zh-CN', () => {
    const params = { value: 'CTR-0006', scope: 'Account = "Acme"' };
    expect(renderValidationMessage({ messageKey: 'import_reference_out_of_scope', label: 'Contract', params }))
      .toBe('Contract: no record matches "CTR-0006" (Account = "Acme")');
    expect(
      renderValidationMessage({ messageKey: 'import_reference_out_of_scope', label: '合同', params }, { locale: 'zh-CN' }),
    ).toBe('合同:在 Account = "Acme" 下未找到与“CTR-0006”匹配的记录');
  });
});

/**
 * #47053 — `import_reference_per_company`: a lookup cell with a number that is
 * unique inside a company, where no record of the row's company is certain. It
 * names the value and what to do, and ⛔ takes nothing else: a company or a count
 * in it would tell the caller of records they may not read.
 */
describe('import_reference_per_company — names the value, and nothing about who holds it', () => {
  it('every locale interpolates {{label}} and {{value}} alone', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_VALIDATION_MESSAGES)) {
      const names = [...(catalog.import_reference_per_company ?? '').matchAll(/{{(\w+)}}/g)].map(([, name]) => name);
      expect(names, locale).toEqual(['label', 'value']);
    }
  });
});

/**
 * #36794 review — `import_reference_scope_unqueryable`: `reference_not_found`'s
 * sentence for a scoped lookup none of whose reads ran (the scope names a target
 * field the engine cannot filter by). Every locale names the value and the scope,
 * and says why the lookup could not be made, never that nothing matched.
 */
describe('import_reference_scope_unqueryable — names the value and the scope in every locale', () => {
  it('every locale interpolates {{value}} and {{scope}} and names dependsOn', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_VALIDATION_MESSAGES)) {
      const template = catalog.import_reference_scope_unqueryable;
      expect(template, locale).toBeDefined();
      expect(template, locale).toContain('{{value}}');
      expect(template, locale).toContain('{{scope}}');
      expect(template, locale).toContain('dependsOn');
    }
  });

  it('renders the English sentence', () => {
    const params = { value: 'Design review', scope: 'Project = "Gemini"' };
    expect(renderValidationMessage({ messageKey: 'import_reference_scope_unqueryable', label: 'Task', params }))
      .toBe('Task: "Design review" could not be looked up within Project = "Gemini": the target field this lookup\'s '
        + 'dependsOn filters by cannot be filtered on, so point that dependsOn entry at a stored field');
  });
});

/** `import_unit_ambiguous` is about a unit of measure, never a business unit, where a language has a word for each. */
describe('import_unit_ambiguous — a unit of measure', () => {
  it.each([
    ['ru', 'Вес: «т» соответствует нескольким единицам измерения (TNE, STN): укажите код нужной'],
    ['ko', 'Вес: “т”에 해당하는 단위가 여러 개입니다(TNE, STN). 원하는 단위의 코드를 입력하세요'],
  ])('%s', (locale, sentence) => {
    const params = { value: 'т', codes: 'TNE, STN' };
    expect(renderValidationMessage({ messageKey: 'import_unit_ambiguous', label: 'Вес', params }, { locale })).toBe(sentence);
  });
});

/**
 * `reference_not_found`: one sentence for a record that exists nowhere and for
 * one the caller cannot read. It must be true of both, so it speaks of what the
 * caller may read: it neither denies that the record exists nor hints that it
 * does.
 */
describe('reference_not_found — true of a missing record and of one the caller cannot read', () => {
  it.each([
    ['en', 'File: no sys_file record that you have permission to read has id "f1"'],
    ['zh-CN', 'File:在你有权限读取的sys_file记录中,没有 id 为“f1”的记录'],
    ['ja-JP', 'File:閲覧権限のあるsys_fileレコードの中に、id が「f1」のものはありません'],
    ['es-ES', 'File: ningún registro de sys_file que usted tenga permiso para leer tiene el id «f1»'],
    ['zh-Hant', 'File：在您有權讀取的sys_file記錄中，沒有 ID 為「f1」的記錄'],
    ['ar', 'File: لا يوجد بين سجلات «sys_file» التي لديك إذن بقراءتها سجل معرّفه «f1»'],
    ['fr', 'File : aucun enregistrement de sys_file que vous êtes autorisé à lire n’a l’identifiant « f1 »'],
    ['pt-BR', 'File: nenhum registro de sys_file que você tem permissão para ler tem o id “f1”'],
    ['ru', 'File: среди записей «sys_file», которые вам разрешено читать, нет записи с идентификатором «f1»'],
    ['de', 'File: Unter den Datensätzen von sys_file, die Sie lesen dürfen, hat keiner die ID „f1“'],
    ['ko', 'File: 읽기 권한이 있는 sys_file 레코드 중에 ID가 “f1”인 레코드가 없습니다'],
  ])('%s', (locale, sentence) => {
    const params = { target: 'sys_file', value: 'f1' };
    expect(renderValidationMessage({ messageKey: 'reference_not_found', label: 'File', params }, { locale })).toBe(sentence);
  });
});

/** `reference_closed_to_assistant`: the field, and the reason the refused read gave, in every language. */
describe('reference_closed_to_assistant — the field and the reason, and no record id', () => {
  it.each(Object.keys(BUILTIN_VALIDATION_MESSAGES))('%s', (locale) => {
    const params = { target: 'leave', value: 'l1', reason: 'The app says why.' };
    expect(renderValidationMessage({ messageKey: 'reference_closed_to_assistant', label: 'Leave', params }, { locale }))
      .toMatch(/^Leave ?[:：] ?[^{}]+[.。] ?The app says why\.$/);
  });
});

/**
 * `public_form_file_refused`: the public form submit door's refusal of a value
 * in a file field. Every locale names the field by its label, and a locale
 * other than `en` reads its own sentence, not the English fallback.
 */
describe('public_form_file_refused — the public form door\'s file-field refusal in every locale', () => {
  // That every locale defines the key and names {{label}} is held by the
  // catalog-wide 'every locale defines every message key' and 'every template
  // names the field via {{label}}' cases above.
  it('renders the label in each locale, with a sentence of its own outside en', () => {
    const en = renderValidationMessage({ messageKey: 'public_form_file_refused', label: 'Receipt' });
    expect(en.startsWith('Receipt ')).toBe(true);
    for (const locale of Object.keys(BUILTIN_VALIDATION_MESSAGES).filter((key) => key !== 'en')) {
      const rendered = renderValidationMessage({ messageKey: 'public_form_file_refused', label: 'Receipt' }, { locale });
      expect(rendered, locale).toContain('Receipt');
      expect(rendered, locale).not.toBe(en);
    }
  });
});
