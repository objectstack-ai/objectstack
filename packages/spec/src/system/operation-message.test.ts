// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  BUILTIN_OPERATION_MESSAGES,
  OPERATION_MESSAGE_FALLBACK_LOCALE,
  operationMessageTranslationKey,
  renderOperationMessage,
} from './operation-message';
import { resolveBundleLocale } from './i18n-resolver';
import { PLATFORM_LOCALE_TAGS, platformLocaleTagOf } from './platform-locales';

/**
 * #7307 — the catalog half. The engine call site is pinned in
 * `packages/objectql/src/engine-delete-restricted-locale.test.ts`.
 */
describe('operation message catalog', () => {
  const PARAMS = { object: '部门', dependentObject: '零星申请', field: '申报部门', count: 1 };

  it('renders the caller locale, not English', () => {
    const zh = renderOperationMessage({ messageKey: 'delete_restricted', params: PARAMS }, { locale: 'zh-CN' });
    expect(zh).toBe('该部门正被 1 条零星申请记录通过「申报部门」引用，请先删除或改派这些记录。');
  });

  it('falls back to en for an unknown locale, and en is the declared fallback', () => {
    expect(OPERATION_MESSAGE_FALLBACK_LOCALE).toBe('en');
    const out = renderOperationMessage({ messageKey: 'delete_restricted', params: PARAMS }, { locale: 'xx-YY' });
    expect(out).toBe(BUILTIN_OPERATION_MESSAGES.en.delete_restricted
      .replace('{{object}}', '部门')
      .replace('{{count}}', '1')
      .replace('{{dependentObject}}', '零星申请')
      .replace('{{field}}', '申报部门'));
  });

  it('matches a base language against a regional catalog key (zh → zh-CN)', () => {
    expect(renderOperationMessage({ messageKey: 'delete_restricted', params: PARAMS }, { locale: 'zh' }))
      .toContain('请先删除或改派这些记录');
  });

  /**
   * The platform's language list, not a list written here: a language added to
   * it turns this red until its sentences exist. The key a request reaches must
   * be of the SAME table language. Without that, a missing `zh-Hant` would pass
   * on `zh-CN`, which the locale ladder answers when a table has no Traditional key.
   */
  it.each(PLATFORM_LOCALE_TAGS)('the platform language %s has a catalog of its own', (tag) => {
    const key = resolveBundleLocale(BUILTIN_OPERATION_MESSAGES, tag);
    expect(key === undefined ? undefined : platformLocaleTagOf(key)).toBe(tag);
  });

  it('holds no language the platform does not list, and none twice', () => {
    const tags = Object.keys(BUILTIN_OPERATION_MESSAGES).map((key) => platformLocaleTagOf(key));
    expect([...tags].sort()).toEqual([...PLATFORM_LOCALE_TAGS].sort());
  });

  it('every locale fills the same placeholders as the English sentence, and repeats none of its text', () => {
    const holesOf = (template: string) => [...new Set(template.match(/\{\{\w+\}\}/g))].sort();
    // The two list rules are punctuation, which languages share.
    const PUNCTUATION = ['field_label_quoted', 'field_label_list_separator'];
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const [key, template] of Object.entries(catalog)) {
        const english = BUILTIN_OPERATION_MESSAGES.en[key];
        expect(holesOf(template), `${locale}.${key}`).toEqual(holesOf(english));
        if (locale !== 'en' && !PUNCTUATION.includes(key)) expect(template, `${locale}.${key}`).not.toBe(english);
      }
    }
  });

  it.each(['de', 'de-DE', 'de-AT'])('a German reader (%s) whose delete is refused reads German', (locale) => {
    const params = { object: 'Abteilung', dependentObject: 'Antrag', field: 'Antragsteller', count: 2 };
    expect(renderOperationMessage({ messageKey: 'delete_restricted', params }, { locale }))
      .toBe('Dieser Datensatz „Abteilung“ wird noch über „Antragsteller“ referenziert (Datensätze von „Antrag“: 2). '
        + 'Löschen Sie diese zuerst oder weisen Sie sie neu zu.');
  });

  // Each of these read the Simplified sentence while the catalog had no Traditional key.
  it.each(['zh-Hant', 'zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant-TW'])('a Traditional Chinese reader (%s) reads Traditional', (locale) => {
    expect(renderOperationMessage({ messageKey: 'record_not_found' }, { locale })).toBe('這條記錄不存在，或您無權存取它。');
  });

  it('every locale defines every key en defines', () => {
    const enKeys = Object.keys(BUILTIN_OPERATION_MESSAGES.en).sort();
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      expect({ locale, keys: Object.keys(catalog).sort() }).toEqual({ locale, keys: enKeys });
    }
  });

  it('no built-in template leaks a metadata-authoring hint into the user-facing sentence', () => {
    // The whole point of the card: `deleteBehavior` is developer vocabulary and
    // must not reach a toast in ANY locale.
    for (const catalog of Object.values(BUILTIN_OPERATION_MESSAGES)) {
      for (const template of Object.values(catalog)) {
        expect(template).not.toMatch(/deleteBehavior|cascade/i);
      }
    }
  });

  it('the _required variant says the field cannot be cleared; the plain one does not', () => {
    const req = renderOperationMessage({ messageKey: 'delete_restricted_required', params: PARAMS }, { locale: 'zh-CN' });
    expect(req).toContain('必填');
    expect(renderOperationMessage({ messageKey: 'delete_restricted', params: PARAMS }, { locale: 'zh-CN' }))
      .not.toContain('必填');
  });

  it('the clean-up refusal names the dependent object by its label, and its _opaque form fills without one', () => {
    for (const locale of Object.keys(BUILTIN_OPERATION_MESSAGES)) {
      const named = renderOperationMessage({ messageKey: 'delete_cleanup_refused', params: { dependentObject: 'LABEL' } }, { locale });
      expect(named, locale).toContain('LABEL');
      const opaque = renderOperationMessage({ messageKey: 'delete_cleanup_refused_opaque' }, { locale });
      expect(opaque, locale).not.toBe('delete_cleanup_refused_opaque');
      expect(named + opaque, locale).not.toContain('{{');
    }
  });

  it('a deployment translation override wins over the built-in', () => {
    const translate = (key: string) =>
      key === 'errors.delete_restricted' ? '不能删除:还有 {{count}} 条下级记录。' : key;
    expect(renderOperationMessage({ messageKey: 'delete_restricted', params: PARAMS }, { locale: 'zh-CN', translate }))
      .toBe('不能删除:还有 1 条下级记录。');
  });

  it('a deployment override written with spaces inside the braces is filled, as the Console fills it', () => {
    const translate = (key: string) =>
      key === 'errors.duplicate_record_field' ? '{{ field }} taken' : key;
    expect(renderOperationMessage({ messageKey: 'duplicate_record_field', params: { field: 'Email' } }, { translate }))
      .toBe('Email taken');
  });

  it.each([
    ['no spaces', 'Hi {{name}}!', 'Hi Ada!'],
    ['spaces inside the braces', 'Hi {{ name }}!', 'Hi Ada!'],
    ['a tab and two spaces', 'Hi {{  name\t}}!', 'Hi Ada!'],
    ['single braces (not a placeholder)', 'Hi {name}!', 'Hi {name}!'],
    ['a spaced hole with no value', 'Hi {{ missing }}!', 'Hi {{ missing }}!'],
  ])('a deployment override is filled the way the Console does: %s', (_form, template, console) => {
    // Each expected value is what the Console's i18next answers for the same
    // template and params; a hole with no value stays exactly as written.
    const translate = (key: string) => (key === 'errors.duplicate_record_field' ? template : key);
    expect(renderOperationMessage({ messageKey: 'duplicate_record_field', params: { name: 'Ada' } }, { translate }))
      .toBe(console);
  });

  it('an override key that misses (echoed back) falls through to the built-in', () => {
    const translate = (key: string) => key;
    expect(renderOperationMessage({ messageKey: 'delete_restricted', params: PARAMS }, { locale: 'zh-CN', translate }))
      .toBe(BUILTIN_OPERATION_MESSAGES['zh-CN'].delete_restricted
        .replace('{{object}}', '部门')
        .replace('{{count}}', '1')
        .replace('{{dependentObject}}', '零星申请')
        .replace('{{field}}', '申报部门'));
  });

  it('a throwing i18n service does not turn a 409 into a 500', () => {
    const translate = () => { throw new Error('service down'); };
    expect(renderOperationMessage({ messageKey: 'delete_restricted', params: PARAMS }, { locale: 'zh-CN', translate }))
      .toContain('请先删除或改派这些记录');
  });

  it('an unknown message key returns the key rather than an empty string', () => {
    expect(renderOperationMessage({ messageKey: 'no_such_key' })).toBe('no_such_key');
  });

  it('addresses overrides under `errors.`, NOT the field-validation namespace', () => {
    expect(operationMessageTranslationKey('delete_restricted')).toBe('errors.delete_restricted');
    expect(operationMessageTranslationKey('delete_restricted')).not.toContain('validation.field');
  });
});

/**
 * #7414 — the SECOND consumer of this catalog: plugin-security's object-CRUD
 * gate (`403 PERMISSION_DENIED`). The call site is pinned in
 * `packages/plugins/plugin-security/src/permission-denied-user-copy.test.ts`,
 * against the real middleware and a real `II18nService`.
 */
describe('operation message catalog — permission_denied, the 403 refusal as localized user copy', () => {
  /**
   * The vocabulary a business user must never read in a permission refusal.
   * `positions` is the internal authorization noun the reporter quoted; the
   * rest is the shape of the sentence it was embedded in.
   */
  const DEVELOPER_VOCABULARY = [
    'positions',
    'permissionSets',
    'permission set',
    '[Security]',
    'Access denied',
    'operation',
  ];

  it('renders the caller locale, not English', () => {
    expect(renderOperationMessage({ messageKey: 'permission_denied' }, { locale: 'zh-CN' }))
      .toBe('您没有执行此操作的权限，如需访问请联系管理员。');
    expect(renderOperationMessage({ messageKey: 'permission_denied' }, { locale: 'en' }))
      .toBe('You do not have permission to perform this action. Contact your administrator if you need access.');
  });

  it('matches a base language against a regional catalog key (ja → ja-JP)', () => {
    expect(renderOperationMessage({ messageKey: 'permission_denied' }, { locale: 'ja' }))
      .toBe(BUILTIN_OPERATION_MESSAGES['ja-JP'].permission_denied);
  });

  it('falls back to the en sentence for a locale the catalog does not carry', () => {
    // Italian is not on the platform's language list.
    expect(renderOperationMessage({ messageKey: 'permission_denied' }, { locale: 'it-IT' }))
      .toBe(BUILTIN_OPERATION_MESSAGES.en.permission_denied);
  });

  it('names no object, no operation and no position — in EVERY locale', () => {
    const locales = Object.keys(BUILTIN_OPERATION_MESSAGES);
    // Guard the guard: a catalog that lost its locales would make the loop
    // below vacuously true, which is exactly the shape of an assertion that
    // cannot fail.
    expect(locales.length).toBeGreaterThanOrEqual(4);
    for (const locale of locales) {
      const rendered = renderOperationMessage({ messageKey: 'permission_denied' }, { locale });
      // Non-empty and locale-specific, so the absence assertions below cannot
      // be satisfied by an empty string.
      expect(rendered).toBe(BUILTIN_OPERATION_MESSAGES[locale].permission_denied);
      expect(rendered.length).toBeGreaterThan(10);
      for (const word of DEVELOPER_VOCABULARY) {
        expect(rendered.toLowerCase(), `${locale} must not say "${word}"`)
          .not.toContain(word.toLowerCase());
      }
    }
  });

  it('ships no unfilled placeholder in any locale — the sentence takes no params', () => {
    // Asserts on the CATALOG ENTRY, not on the rendering, and that is the
    // difference between a guard and a decoration. Rendering a removed key
    // yields the bare messageKey — which has no braces either, so a
    // rendering-based version of this case would stay green on a catalog that
    // lost the key entirely. Reading the entry makes it bite twice: on a
    // missing locale (the entry is `undefined`) and on a template that shipped
    // a `{{name}}` / `{name}` nobody fills, which is the #7333 class of bug
    // where this repo's two brace conventions get mixed up.
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      expect(catalog.permission_denied, `${locale} defines permission_denied`).toBeTypeOf('string');
      expect(catalog.permission_denied, `${locale} placeholder-free`).not.toMatch(/[{}]/);
    }
  });

  it('a deployment translation override wins, under the shared `errors.` address', () => {
    expect(operationMessageTranslationKey('permission_denied')).toBe('errors.permission_denied');
    const translate = (key: string) =>
      key === 'errors.permission_denied' ? '此操作已被安全策略阻止。' : key;
    expect(renderOperationMessage({ messageKey: 'permission_denied' }, { locale: 'zh-CN', translate }))
      .toBe('此操作已被安全策略阻止。');
  });

  it('a throwing i18n service does not turn a 403 into a 500', () => {
    const translate = () => { throw new Error('service down'); };
    expect(renderOperationMessage({ messageKey: 'permission_denied' }, { locale: 'zh-CN', translate }))
      .toBe(BUILTIN_OPERATION_MESSAGES['zh-CN'].permission_denied);
  });
});

/**
 * #7451 — the two sentences the END-USER-facing row-level gates render. The
 * call sites are pinned in
 * `packages/plugins/plugin-security/src/security-denial-user-copy.test.ts`,
 * against the real middleware and a real `II18nService`.
 *
 * `permission_denied` is NOT re-listed here: #7451's third converted gate (the
 * capability AND-gate) deliberately reuses it, so its catalog coverage above is
 * already the coverage for that gate.
 */
describe('operation message catalog — the row-level user copy, a sentence per situation', () => {
  /**
   * The vocabulary a business user must never read in a row-level refusal. It
   * is the #7414 list plus the two nouns these particular gates leaked:
   * `row-level` (the mechanism) and `CHECK` (the clause).
   */
  const DEVELOPER_VOCABULARY = [
    'positions', 'permissionSets', 'permission set', 'capability',
    '[Security]', 'Access denied', 'operation', 'row-level', 'CHECK',
  ];

  const KEYS = ['record_access_denied', 'record_change_not_allowed'] as const;

  it('renders the caller locale, not English', () => {
    expect(renderOperationMessage({ messageKey: 'record_access_denied' }, { locale: 'zh-CN' }))
      .toBe('您无权访问这条记录，如需访问请联系该记录的负责人或管理员。');
    expect(renderOperationMessage({ messageKey: 'record_access_denied' }, { locale: 'en' }))
      .toBe('You do not have access to this record. Contact the person who owns it, or your administrator, if you need access.');
    expect(renderOperationMessage({ messageKey: 'record_change_not_allowed' }, { locale: 'zh-CN' }))
      .toBe('您无权将这条记录保存为当前填写的内容，请修改后重试，或联系管理员。');
  });

  it('matches a base language against a regional catalog key (ja → ja-JP)', () => {
    for (const key of KEYS) {
      expect(renderOperationMessage({ messageKey: key }, { locale: 'ja' }))
        .toBe(BUILTIN_OPERATION_MESSAGES['ja-JP'][key]);
    }
  });

  it('falls back to the en sentence for a locale the catalog does not carry', () => {
    // Italian is not on the platform's language list.
    for (const key of KEYS) {
      expect(renderOperationMessage({ messageKey: key }, { locale: 'it-IT' }))
        .toBe(BUILTIN_OPERATION_MESSAGES.en[key]);
    }
  });

  it('names no object, no record id and no authorization mechanism — in EVERY locale', () => {
    const locales = Object.keys(BUILTIN_OPERATION_MESSAGES);
    // Guard the guard: a catalog that lost its locales would make the loop
    // below vacuously true, which is exactly the shape of an assertion that
    // cannot fail.
    expect(locales.length).toBeGreaterThanOrEqual(4);
    for (const locale of locales) {
      for (const key of KEYS) {
        const rendered = renderOperationMessage({ messageKey: key }, { locale });
        // Non-empty and locale-specific, so the absence assertions below cannot
        // be satisfied by an empty string.
        expect(rendered).toBe(BUILTIN_OPERATION_MESSAGES[locale][key]);
        expect(rendered.length).toBeGreaterThan(10);
        for (const word of DEVELOPER_VOCABULARY) {
          expect(rendered.toLowerCase(), `${locale}.${key} must not say "${word}"`)
            .not.toContain(word.toLowerCase());
        }
      }
    }
  });

  it('says something DIFFERENT from the grant denial — three situations, three sentences', () => {
    // The whole reason these are separate keys: a user blocked by row-level
    // security can often ask the record's owner, and a user whose post-image
    // failed a CHECK can simply change what they typed. Collapsing them into
    // `permission_denied` would send both to an administrator for nothing.
    for (const locale of Object.keys(BUILTIN_OPERATION_MESSAGES)) {
      const denied = BUILTIN_OPERATION_MESSAGES[locale].permission_denied;
      for (const key of KEYS) {
        expect(BUILTIN_OPERATION_MESSAGES[locale][key], `${locale}.${key}`).not.toBe(denied);
      }
      expect(BUILTIN_OPERATION_MESSAGES[locale].record_access_denied)
        .not.toBe(BUILTIN_OPERATION_MESSAGES[locale].record_change_not_allowed);
    }
  });

  it('ships no unfilled placeholder in any locale — these sentences take no params', () => {
    // Asserts on the CATALOG ENTRY, not on the rendering, and that is the
    // difference between a guard and a decoration. Rendering a removed key
    // yields the bare messageKey — which has no braces either, so a
    // rendering-based version of this case would stay green on a catalog that
    // lost the key entirely.
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const key of KEYS) {
        expect(catalog[key], `${locale} defines ${key}`).toBeTypeOf('string');
        expect(catalog[key], `${locale}.${key} placeholder-free`).not.toMatch(/[{}]/);
      }
    }
  });

  it('a deployment translation override wins, under the shared `errors.` address', () => {
    for (const key of KEYS) {
      expect(operationMessageTranslationKey(key)).toBe(`errors.${key}`);
      const translate = (k: string) => (k === `errors.${key}` ? '部署自定义文案。' : k);
      expect(renderOperationMessage({ messageKey: key }, { locale: 'zh-CN', translate }))
        .toBe('部署自定义文案。');
    }
  });

  it('a throwing i18n service does not turn a 403 into a 500', () => {
    const translate = () => { throw new Error('service down'); };
    for (const key of KEYS) {
      expect(renderOperationMessage({ messageKey: key }, { locale: 'zh-CN', translate }))
        .toBe(BUILTIN_OPERATION_MESSAGES['zh-CN'][key]);
    }
  });
});

/**
 * Commit aa5994e17 — two keys whose EMITTERS convert in follow-up cards: the sharing
 * middleware's by-id write denial (`record_write_denied`, consumer half
 * #12260) and plugin-approvals' non-submitter recall refusal
 * (`approval_recall_not_submitter`, consumer half #11993). Until those land,
 * this catalog block is the only pin the keys have — same battery the #7451
 * family keys get.
 */
describe('operation message catalog — sharing write denial and approvals recall, two keys of their own', () => {
  /**
   * The vocabulary a business user must never read in these refusals. It is
   * the #7451 list plus the exact nouns the two measured raw strings leaked:
   * the wire prefix `FORBIDDEN` and the phrase `insufficient privileges`
   * (the sharing site also interpolated the object API name and the row id —
   * covered structurally by the placeholder-free case, since the sentences
   * take no params at all).
   */
  const DEVELOPER_VOCABULARY = [
    'positions', 'permissionSets', 'permission set', 'capability',
    '[Security]', 'Access denied', 'operation', 'row-level', 'CHECK',
    'FORBIDDEN', 'insufficient privileges',
  ];

  const KEYS = ['record_write_denied', 'approval_recall_not_submitter'] as const;

  it('renders the caller locale, not English', () => {
    expect(renderOperationMessage({ messageKey: 'record_write_denied' }, { locale: 'zh-CN' }))
      .toBe('您无权修改或删除这条记录，如需修改请联系该记录的负责人或管理员。');
    expect(renderOperationMessage({ messageKey: 'record_write_denied' }, { locale: 'en' }))
      .toBe('You do not have access to change or delete this record. Contact the person who owns it, or your administrator, if you need to make changes.');
    expect(renderOperationMessage({ messageKey: 'approval_recall_not_submitter' }, { locale: 'zh-CN' }))
      .toBe('只有提交人可以撤回这条审批请求，如需撤回请联系提交人或管理员。');
    expect(renderOperationMessage({ messageKey: 'approval_recall_not_submitter' }, { locale: 'en' }))
      .toBe('Only the person who submitted this approval request can recall it. Contact the submitter, or your administrator, if it needs to be recalled.');
  });

  it('matches a base language against a regional catalog key (ja → ja-JP)', () => {
    for (const key of KEYS) {
      expect(renderOperationMessage({ messageKey: key }, { locale: 'ja' }))
        .toBe(BUILTIN_OPERATION_MESSAGES['ja-JP'][key]);
    }
  });

  it('falls back to the en sentence for a locale the catalog does not carry', () => {
    // Italian is not on the platform's language list.
    for (const key of KEYS) {
      expect(renderOperationMessage({ messageKey: key }, { locale: 'it-IT' }))
        .toBe(BUILTIN_OPERATION_MESSAGES.en[key]);
    }
  });

  it('names no object, no record id and no wire vocabulary — in EVERY locale', () => {
    const locales = Object.keys(BUILTIN_OPERATION_MESSAGES);
    // Guard the guard: a catalog that lost its locales would make the loop
    // below vacuously true, which is exactly the shape of an assertion that
    // cannot fail.
    expect(locales.length).toBeGreaterThanOrEqual(4);
    for (const locale of locales) {
      for (const key of KEYS) {
        const rendered = renderOperationMessage({ messageKey: key }, { locale });
        // Non-empty and locale-specific, so the absence assertions below cannot
        // be satisfied by an empty string.
        expect(rendered).toBe(BUILTIN_OPERATION_MESSAGES[locale][key]);
        expect(rendered.length).toBeGreaterThan(10);
        for (const word of DEVELOPER_VOCABULARY) {
          expect(rendered.toLowerCase(), `${locale}.${key} must not say "${word}"`)
            .not.toContain(word.toLowerCase());
        }
      }
    }
  });

  it('says something DIFFERENT from every sibling situation — new keys earn their keep', () => {
    // `record_write_denied` exists because `record_access_denied` would be
    // FALSE on the sharing gate's rows (the read path already admitted them —
    // the user is looking at the record), and `approval_recall_not_submitter`
    // exists because naming who CAN act is the refusal's entire content.
    // Identical copy would mean the new key is a synonym, which the header
    // bars.
    const SIBLINGS = ['permission_denied', 'record_access_denied', 'record_change_not_allowed'] as const;
    for (const locale of Object.keys(BUILTIN_OPERATION_MESSAGES)) {
      for (const key of KEYS) {
        for (const sibling of SIBLINGS) {
          expect(BUILTIN_OPERATION_MESSAGES[locale][key], `${locale}.${key} vs ${sibling}`)
            .not.toBe(BUILTIN_OPERATION_MESSAGES[locale][sibling]);
        }
      }
      expect(BUILTIN_OPERATION_MESSAGES[locale].record_write_denied)
        .not.toBe(BUILTIN_OPERATION_MESSAGES[locale].approval_recall_not_submitter);
    }
  });

  it('ships no unfilled placeholder in any locale — these sentences take no params', () => {
    // Asserts on the CATALOG ENTRY, not on the rendering, and that is the
    // difference between a guard and a decoration. Rendering a removed key
    // yields the bare messageKey — which has no braces either, so a
    // rendering-based version of this case would stay green on a catalog that
    // lost the key entirely.
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const key of KEYS) {
        expect(catalog[key], `${locale} defines ${key}`).toBeTypeOf('string');
        expect(catalog[key], `${locale}.${key} placeholder-free`).not.toMatch(/[{}]/);
      }
    }
  });

  it('a deployment translation override wins, under the shared `errors.` address', () => {
    for (const key of KEYS) {
      expect(operationMessageTranslationKey(key)).toBe(`errors.${key}`);
      const translate = (k: string) => (k === `errors.${key}` ? '部署自定义文案。' : k);
      expect(renderOperationMessage({ messageKey: key }, { locale: 'zh-CN', translate }))
        .toBe('部署自定义文案。');
    }
  });

  it('a throwing i18n service does not turn a 403 into a 500', () => {
    const translate = () => { throw new Error('service down'); };
    for (const key of KEYS) {
      expect(renderOperationMessage({ messageKey: key }, { locale: 'zh-CN', translate }))
        .toBe(BUILTIN_OPERATION_MESSAGES['zh-CN'][key]);
    }
  });
});

/**
 * The delegation write guard's sentence (plugin-approvals): someone other than
 * the delegator changed an out-of-office delegation. The call site is pinned in
 * `packages/plugins/plugin-approvals/src/sys-approval-delegation-inert-shapes.integration.test.ts`.
 */
describe('operation message catalog — an out-of-office delegation that belongs to someone else', () => {
  const KEY = 'approval_delegation_not_delegator';

  it('every locale words it, placeholder-free, its own, and naming no API name or wire vocabulary', () => {
    const catalogs = Object.entries(BUILTIN_OPERATION_MESSAGES);
    expect(catalogs.length).toBeGreaterThanOrEqual(4);
    expect(new Set(catalogs.map(([, catalog]) => catalog[KEY])).size).toBe(catalogs.length);
    for (const [locale, catalog] of catalogs) {
      expect(catalog[KEY], `${locale} defines ${KEY}`).toBeTypeOf('string');
      expect(catalog[KEY], locale).not.toMatch(/[{}]|FORBIDDEN|sys_|_id\b|valid_until|delegator_id/);
      expect(catalog[KEY], locale).not.toBe(catalog.record_write_denied);
    }
  });
});

/**
 * [ADR-0117 D9] A company that may not be added. The call site is pinned in
 * `packages/plugins/plugin-sharing/src/company-limit-guard.test.ts`.
 */
describe('operation message catalog — one company too many', () => {
  const KEYS = ['company_limit_one', 'company_limit_number', 'company_limit_ended', 'company_limit_unconfirmed'] as const;

  it('every locale words all four, each its own, with no API name, and only one says a number', () => {
    const catalogs = Object.entries(BUILTIN_OPERATION_MESSAGES);
    expect(catalogs.length).toBeGreaterThanOrEqual(4);
    for (const [locale, catalog] of catalogs) {
      expect(new Set(KEYS.map((key) => catalog[key])).size, locale).toBe(KEYS.length);
      for (const key of KEYS) {
        expect(catalog[key], `${locale} ${key}`).toBeTruthy();
        expect(catalog[key], `${locale} ${key}`).not.toMatch(/COMPANY_LIMIT|sys_|_id\b|multi-company/);
        expect(catalog[key]!.match(/\{\{\w+\}\}/g) ?? [], `${locale} ${key}`).toEqual(key === 'company_limit_number' ? ['{{allowed}}'] : []);
        if (locale !== 'en') expect(catalog[key], `${locale} ${key}`).not.toBe(BUILTIN_OPERATION_MESSAGES.en[key]);
      }
    }
  });

  it('says the number the licence allows', () => {
    expect(renderOperationMessage({ messageKey: 'company_limit_number', params: { allowed: 3 } }, { locale: 'zh-CN' }))
      .toBe('您的许可允许一个组织有 3 家公司。要再增加公司，需要允许更多公司的许可。已有的公司不受影响。');
  });
});

/**
 * A business unit that is still somebody's primary unit: its delete names the
 * people, their number, or neither. Who is told which is pinned in
 * `packages/plugins/plugin-sharing/src/business-unit-primary-people-delete-refusal.test.ts`.
 */
describe('operation message catalog — a unit that is still somebody\'s primary unit', () => {
  const PLACEHOLDERS = {
    unit_delete_primary_people_named: ['{{count}}', '{{names}}'],
    unit_delete_primary_people: ['{{count}}'],
    unit_delete_primary_people_opaque: [],
  } as const;

  it('every locale words all three, each its own, with no API name, and the opaque one tells no number', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const [key, placeholders] of Object.entries(PLACEHOLDERS)) {
        expect(catalog[key], `${locale} ${key}`).toBeTruthy();
        expect(catalog[key], `${locale} ${key}`).not.toMatch(/sys_|_id\b|DELETE_RESTRICTED/);
        expect(catalog[key]!.match(/\{\{\w+\}\}/g) ?? [], `${locale} ${key}`).toEqual(placeholders);
        if (locale !== 'en') expect(catalog[key], `${locale} ${key}`).not.toBe(BUILTIN_OPERATION_MESSAGES.en[key]);
      }
    }
  });
});

/**
 * A refused manual (ADR-0046 §6.7, #45077): the sign-in refusal and one
 * sentence per kind of gate. The call sites are pinned in
 * `packages/rest/src/meta-docs-audience-refusal-locale-45077.test.ts`.
 */
describe('operation message catalog — a manual the reader may not open', () => {
  const KEYS = ['docs_sign_in_required', 'docs_permission_set_required', 'docs_capability_required', 'docs_permission_set_or_capability_required'];

  it('every locale words all four, placeholder-free, each its own, translated outside en', () => {
    const catalogs = Object.entries(BUILTIN_OPERATION_MESSAGES);
    expect(catalogs.length).toBeGreaterThanOrEqual(4);
    for (const [locale, catalog] of catalogs) {
      expect(new Set(KEYS.map((key) => catalog[key])).size, locale).toBe(KEYS.length);
      for (const key of KEYS) {
        expect(catalog[key], `${locale} ${key}`).toBeTruthy();
        expect(catalog[key], `${locale} ${key}`).not.toMatch(/[{}]/);
        if (locale !== 'en') expect(catalog[key], `${locale} ${key}`).not.toBe(BUILTIN_OPERATION_MESSAGES.en[key]);
      }
    }
  });
});

/**
 * The queue refusal's two sentences: `record_queue_change_denied` for a change
 * of an existing record's queue, `record_queue_assign_denied` for a create into
 * a queue the caller does not belong to. The call sites are pinned in
 * `packages/plugins/plugin-security/src/owner-queue-field-write-user-message.test.ts`,
 * on the REST data door's body.
 */
describe('operation message catalog — the queue refusal, a sentence per verb', () => {
  const KEYS = ['record_queue_change_denied', 'record_queue_assign_denied'] as const;
  const GRANT_VOCABULARY = /allowTransfer|modifyAllRecords|owner_id|_id\b|\[Security\]|Access denied/;

  it('every locale defines both, placeholder-free and naming no grant or API name', () => {
    const locales = Object.keys(BUILTIN_OPERATION_MESSAGES);
    // Guard the guard: a catalog that lost its locales would make the loop
    // below vacuously true.
    expect(locales.length).toBeGreaterThanOrEqual(4);
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const key of KEYS) {
        expect(catalog[key], `${locale} defines ${key}`).toBeTypeOf('string');
        expect(catalog[key].length, `${locale}.${key}`).toBeGreaterThan(10);
        expect(catalog[key], `${locale}.${key} placeholder-free`).not.toMatch(/[{}]/);
        expect(catalog[key], `${locale}.${key}`).not.toMatch(GRANT_VOCABULARY);
      }
    }
  });

  it('the create sentence is not the change sentence, nor any sibling, in any locale', () => {
    // A create into a queue is admitted for a member of that queue, a change of
    // an existing record's queue for no member: two situations, two next steps.
    // Identical copy would make the new key a synonym, which the header bars.
    const SIBLINGS = ['permission_denied', 'record_queue_change_denied', 'record_owner_assign_denied'] as const;
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const sibling of SIBLINGS) {
        expect(catalog.record_queue_assign_denied, `${locale} vs ${sibling}`).not.toBe(catalog[sibling]);
      }
    }
  });

  it('a deployment translation override wins, under the shared `errors.` address', () => {
    for (const key of KEYS) {
      expect(operationMessageTranslationKey(key)).toBe(`errors.${key}`);
      const translate = (k: string) => (k === `errors.${key}` ? '部署自定义文案。' : k);
      expect(renderOperationMessage({ messageKey: key }, { locale: 'zh-CN', translate }))
        .toBe('部署自定义文案。');
    }
  });
});

/** The refusals of a company a person names, said by plugin-security (step 3.5 and `company-naming-gate.ts`). */
describe('operation message catalog — the refusals of a company', () => {
  it.each(['record_company_change_denied', 'record_company_assign_denied', 'record_company_unreached'] as const)(
    'every locale says %s in a sentence of its own, placeholder-free and naming no grant or API name', (key) => {
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      const text = catalog[key];
      expect(text, locale).toBeTruthy();
      expect(text, locale).not.toMatch(/\{\{|allowTransfer|modifyAllRecords|owning_company_id|\[Security\]/);
      for (const sibling of ['permission_denied', 'record_owner_change_denied', 'record_queue_change_denied'] as const) {
        expect(text, `${locale} vs ${sibling}`).not.toBe(catalog[sibling]);
      }
    }
  });
});

/**
 * `field_edit_denied`'s `{{fields}}` is spelled by two list rules that live in
 * this catalog: `field_label_quoted` quotes one label, `field_label_list_separator`
 * joins them. A locale added without them is refused by "every locale defines
 * every key en defines" above; this asserts their shape. The rendered sentence
 * per locale is pinned byte for byte at its call site,
 * `packages/plugins/plugin-security/src/owner-queue-field-write-user-message.test.ts`.
 */
describe('operation message catalog — the field-label list rules', () => {
  it('every locale quotes with exactly one {{label}} and separates with a placeholder-free mark', () => {
    const locales = Object.keys(BUILTIN_OPERATION_MESSAGES);
    expect(locales.length).toBeGreaterThanOrEqual(4);
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      const quoted = catalog.field_label_quoted;
      expect(quoted, `${locale} defines field_label_quoted`).toBeTypeOf('string');
      expect(quoted.match(/\{\{\w+\}\}/g), `${locale}.field_label_quoted`).toEqual(['{{label}}']);
      expect(quoted.replace('{{label}}', ''), `${locale}.field_label_quoted quotes`).not.toBe('');
      const separator = catalog.field_label_list_separator;
      expect(separator, `${locale} defines field_label_list_separator`).toBeTypeOf('string');
      expect(separator.length, `${locale}.field_label_list_separator`).toBeGreaterThan(0);
      expect(separator, `${locale}.field_label_list_separator placeholder-free`).not.toMatch(/[{}]/);
    }
  });

  it('a deployment translation override wins for each rule, under the shared `errors.` address', () => {
    const translate = (k: string) =>
      k === 'errors.field_label_quoted' ? '[{{label}}]' : k === 'errors.field_label_list_separator' ? ' / ' : k;
    expect(renderOperationMessage({ messageKey: 'field_label_quoted', params: { label: 'A' } }, { locale: 'en', translate }))
      .toBe('[A]');
    expect(renderOperationMessage({ messageKey: 'field_label_list_separator' }, { locale: 'en', translate }))
      .toBe(' / ');
  });
});

/**
 * The unique-constraint refusal's three sentences — one wire code
 * (`UNIQUE_VIOLATION`), named as far as the engine can name honestly. The call
 * site is pinned in `packages/objectql/src/engine-duplicate-record-label-sentence.test.ts`,
 * through the real write doors and `mapDataError`.
 */
describe('operation message catalog — the duplicate refusal', () => {
  const KEYS = {
    duplicate_record: [],
    duplicate_record_field: ['{{field}}'],
    duplicate_record_fields: ['{{fields}}'],
  } as const;

  it('every locale defines all three, each with exactly its own placeholder', () => {
    const locales = Object.keys(BUILTIN_OPERATION_MESSAGES);
    // Guard the guard: a catalog that lost its locales would make the loop vacuous.
    expect(locales.length).toBeGreaterThanOrEqual(4);
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const [key, placeholders] of Object.entries(KEYS)) {
        expect(catalog[key], `${locale} defines ${key}`).toBeTypeOf('string');
        expect(catalog[key].match(/\{\{\w+\}\}/g) ?? [], `${locale}.${key}`).toEqual([...placeholders]);
      }
    }
  });

  it('the English sentences keep the wording the HTTP doors answered before they were localized', () => {
    expect(renderOperationMessage({ messageKey: 'duplicate_record' }, { locale: 'en' }))
      .toBe('A record with this value already exists');
    expect(renderOperationMessage({ messageKey: 'duplicate_record_field', params: { field: 'Global SKU' } }, { locale: 'en' }))
      .toBe('A record with this Global SKU already exists');
  });

  it('renders the caller locale, and falls back to en for a locale the catalog does not carry', () => {
    expect(renderOperationMessage({ messageKey: 'duplicate_record' }, { locale: 'zh-CN' })).toBe('已存在相同值的记录');
    expect(renderOperationMessage({ messageKey: 'duplicate_record_field', params: { field: '客户名称' } }, { locale: 'zh' }))
      .toBe('已存在相同客户名称的记录');
    expect(renderOperationMessage({ messageKey: 'duplicate_record' }, { locale: 'it-IT' }))
      .toBe('A record with this value already exists');
  });

  it('a deployment translation override wins, under the shared `errors.` address', () => {
    for (const key of Object.keys(KEYS)) {
      expect(operationMessageTranslationKey(key)).toBe(`errors.${key}`);
      const translate = (k: string) => (k === `errors.${key}` ? '部署自定义文案。' : k);
      expect(renderOperationMessage({ messageKey: key }, { locale: 'zh-CN', translate })).toBe('部署自定义文案。');
    }
  });
});

/**
 * A delete refused because the caller may not delete the records its cascade
 * removes. The emitter is pinned over the real REST door in
 * `packages/rest/src/data-delete-cascade-child-refusal.test.ts`.
 */
describe('operation message catalog — the cascaded child refusal', () => {
  it('every locale defines both: the named form takes {{dependentObject}} only, the opaque form no placeholder', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      expect(new Set(catalog.cascade_delete_denied?.match(/\{\{\w+\}\}/g)), locale).toEqual(new Set(['{{dependentObject}}']));
      expect(catalog.cascade_delete_denied_opaque, locale).toBeTypeOf('string');
      expect(catalog.cascade_delete_denied_opaque, `${locale} placeholder-free`).not.toMatch(/[{}]/);
    }
  });

  it('is translated, and is not the grant refusal or the row refusal restated', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const key of ['cascade_delete_denied', 'cascade_delete_denied_opaque'] as const) {
        if (locale !== 'en') expect(catalog[key], `${locale}.${key}`).not.toBe(BUILTIN_OPERATION_MESSAGES.en[key]);
        for (const sibling of ['permission_denied', 'record_access_denied', 'record_write_denied']) {
          expect(catalog[key], `${locale}.${key} vs ${sibling}`).not.toBe(catalog[sibling]);
        }
      }
    }
  });
});

/**
 * The master-detail write gate's refusal (ADR-0055 §3): the user's half of a
 * `controlled_by_parent` write refused for want of edit (or read) access on
 * the master record. The named forms carry the master's label; the opaque
 * forms, for a writer who cannot read the master reference or a master with no
 * label, carry none. The emitter is pinned in
 * `packages/plugins/plugin-security/src/controlled-by-parent-master-edit-user-message.test.ts`.
 */
describe('operation message catalog — the master-detail write refusal', () => {
  const NAMED = ['master_record_edit_denied', 'master_record_read_denied'] as const;
  const OPAQUE = ['master_record_edit_denied_opaque', 'master_record_read_denied_opaque'] as const;
  const GRANT_VOCABULARY = /controlled_by_parent|master_detail|allowEdit|modifyAllRecords|_id\b|\[Security\]|Access denied/;

  it('every locale defines all four: the named forms take {{master}} only, the opaque forms no placeholder', () => {
    const locales = Object.keys(BUILTIN_OPERATION_MESSAGES);
    expect(locales.length).toBeGreaterThanOrEqual(4);
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const key of NAMED) {
        expect(catalog[key], `${locale} defines ${key}`).toBeTypeOf('string');
        expect(new Set(catalog[key].match(/\{\{\w+\}\}/g)), `${locale}.${key}`).toEqual(new Set(['{{master}}']));
        expect(catalog[key], `${locale}.${key}`).not.toMatch(GRANT_VOCABULARY);
      }
      for (const key of OPAQUE) {
        expect(catalog[key], `${locale} defines ${key}`).toBeTypeOf('string');
        expect(catalog[key], `${locale}.${key} placeholder-free`).not.toMatch(/[{}]/);
        expect(catalog[key], `${locale}.${key}`).not.toMatch(GRANT_VOCABULARY);
      }
    }
  });

  it('edit and read are two sentences, and neither is a sibling restated, in any locale', () => {
    const SIBLINGS = ['permission_denied', 'record_access_denied', 'record_write_denied'] as const;
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      expect(catalog.master_record_edit_denied, locale).not.toBe(catalog.master_record_read_denied);
      expect(catalog.master_record_edit_denied_opaque, locale).not.toBe(catalog.master_record_read_denied_opaque);
      for (const key of [...NAMED, ...OPAQUE]) {
        for (const sibling of SIBLINGS) expect(catalog[key], `${locale}.${key} vs ${sibling}`).not.toBe(catalog[sibling]);
      }
    }
  });

  it('names the master label in the caller locale', () => {
    expect(renderOperationMessage({ messageKey: 'master_record_edit_denied', params: { master: 'Contract' } }, { locale: 'en' }))
      .toBe('You need edit access to the Contract this record belongs to. Contact the person who owns that Contract, or your administrator, if you need access.');
    expect(renderOperationMessage({ messageKey: 'master_record_edit_denied', params: { master: '合同' } }, { locale: 'zh-CN' }))
      .toBe('您需要拥有这条记录所属合同的编辑权限，如需访问请联系该合同的负责人或管理员。');
  });

  it('a deployment translation override wins, under the shared `errors.` address', () => {
    for (const key of [...NAMED, ...OPAQUE]) {
      expect(operationMessageTranslationKey(key)).toBe(`errors.${key}`);
      const translate = (k: string) => (k === `errors.${key}` ? '部署自定义文案。' : k);
      expect(renderOperationMessage({ messageKey: key }, { locale: 'zh-CN', translate })).toBe('部署自定义文案。');
    }
  });
});

/**
 * plugin-approvals' record-lock refusal (`409 RECORD_LOCKED`): one wire code,
 * four sentences, chosen by whether the hook holds the object's label and the
 * record's title. The emitter is pinned against a real engine in
 * `packages/plugins/plugin-approvals/src/record-lock-user-facing-message.test.ts`.
 */
describe('operation message catalog — the record-lock refusal', () => {
  const KEYS = {
    record_locked: ['{{object}}', '{{title}}'],
    record_locked_untitled: ['{{object}}'],
    record_locked_unlabeled: ['{{title}}'],
    record_locked_opaque: [],
  } as const;

  it('every locale defines all four, each with exactly its own placeholders', () => {
    const locales = Object.keys(BUILTIN_OPERATION_MESSAGES);
    expect(locales.length).toBeGreaterThanOrEqual(4);
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const [key, placeholders] of Object.entries(KEYS)) {
        expect(catalog[key], `${locale} defines ${key}`).toBeTypeOf('string');
        expect(catalog[key].match(/\{\{\w+\}\}/g) ?? [], `${locale}.${key}`).toEqual([...placeholders]);
      }
    }
  });

  it('the English sentences keep the wording the hook answered before it was localized', () => {
    const tail = 'is locked while an approval is in progress, and cannot be edited until that approval is complete';
    expect(renderOperationMessage({ messageKey: 'record_locked', params: { object: 'Opportunity', title: 'Acme renewal' } }, { locale: 'en' }))
      .toBe(`Opportunity 'Acme renewal' ${tail}`);
    expect(renderOperationMessage({ messageKey: 'record_locked_untitled', params: { object: 'Opportunity' } }, { locale: 'en' }))
      .toBe(`This Opportunity ${tail}`);
    expect(renderOperationMessage({ messageKey: 'record_locked_unlabeled', params: { title: 'Acme renewal' } }, { locale: 'en' }))
      .toBe(`'Acme renewal' ${tail}`);
    expect(renderOperationMessage({ messageKey: 'record_locked_opaque' }, { locale: 'en' })).toBe(`This record ${tail}`);
  });

  it('renders the caller locale, and falls back to en for a locale the catalog does not carry', () => {
    const zh = renderOperationMessage({ messageKey: 'record_locked', params: { object: '项目', title: '华东仓储客服平台实施' } }, { locale: 'zh-CN' });
    expect(zh).toContain('项目「华东仓储客服平台实施」');
    expect(zh).toBe(BUILTIN_OPERATION_MESSAGES['zh-CN'].record_locked.replace('{{object}}', '项目').replace('{{title}}', '华东仓储客服平台实施'));
    expect(renderOperationMessage({ messageKey: 'record_locked_opaque' }, { locale: 'it-IT' }))
      .toBe(BUILTIN_OPERATION_MESSAGES.en.record_locked_opaque);
  });

  /**
   * [#34454] `{{title}}` is row content. A deployment override is interpolated
   * ONCE, so a title that itself contains a placeholder is printed as written.
   * The translator is shaped as `FileI18nAdapter.t` answers: handed `params`, it
   * interpolates them itself, and a second pass over its answer would expand
   * the placeholder that arrived inside the title.
   */
  it('a title containing a placeholder is printed as written on the override path', () => {
    const interpolatingTranslate = (k: string, _locale: string, params?: Record<string, unknown>) => {
      if (k !== 'errors.record_locked') return k;
      const template = '{{object}}《{{title}}》审批中，暂不可改';
      return params
        ? template.replace(/\{\{(\w+)\}\}/g, (m, name: string) => (params[name] != null ? String(params[name]) : m))
        : template;
    };
    const title = 'Q{{object}} {{title}}';
    expect(renderOperationMessage(
      { messageKey: 'record_locked', params: { object: '商机', title } },
      { locale: 'zh-CN', translate: interpolatingTranslate },
    )).toBe(`商机《${title}》审批中，暂不可改`);
    // CONTROL — the built-in path, which was already single-pass.
    expect(renderOperationMessage({ messageKey: 'record_locked', params: { object: '商机', title } }, { locale: 'zh-CN' }))
      .toBe(BUILTIN_OPERATION_MESSAGES['zh-CN'].record_locked.replace('{{object}}', '商机').replace('{{title}}', () => title));
  });
});

/**
 * [ADR-0162 D8] The engine's closed-state lock (`409 RECORD_LOCKED`): one wire
 * code with the pending lock, its own two sentence families. The emitter is
 * pinned on a real engine in `packages/qa/dogfood/test/closed-state-refusal-sentence.test.ts`,
 * and on the wire in `packages/qa/dogfood/test/closed-state-refusal-wire.dogfood.test.ts`.
 */
describe('operation message catalog — the closed-state refusal (ADR-0162 D8)', () => {
  /** The pending lock's own word for its cause, in every language. */
  const APPROVAL_WORDS = /approval|审批|審批|核准|承認|aprobación|موافق|approbation|aprovação|согласован|genehmigung|승인/i;
  /** The four forms, the placeholder contract of `record_locked*`, key for key. */
  const RECORD = {
    record_closed: ['{{object}}', '{{title}}'],
    record_closed_untitled: ['{{object}}'],
    record_closed_unlabeled: ['{{title}}'],
    record_closed_opaque: [],
  } as const;
  /** The delete refused for what it would also remove. */
  const DELETE = {
    record_closed_delete_blocked: ['{{object}}', '{{title}}', '{{blockingObject}}'],
    record_closed_delete_blocked_untitled: ['{{object}}', '{{blockingObject}}'],
    record_closed_delete_blocked_opaque: [],
  } as const;
  const ALL = { ...RECORD, ...DELETE };
  const PENDING_TWIN: Record<keyof typeof RECORD, string> = {
    record_closed: 'record_locked',
    record_closed_untitled: 'record_locked_untitled',
    record_closed_unlabeled: 'record_locked_unlabeled',
    record_closed_opaque: 'record_locked_opaque',
  };

  it('every locale the catalog carries defines all seven, each with exactly its own placeholders', () => {
    const locales = Object.keys(BUILTIN_OPERATION_MESSAGES);
    expect(locales).toEqual(expect.arrayContaining(['en', 'zh-CN', 'ja-JP', 'es-ES']));
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const [key, placeholders] of Object.entries(ALL)) {
        expect(catalog[key], `${locale} defines ${key}`).toBeTypeOf('string');
        expect(catalog[key].match(/\{\{\w+\}\}/g) ?? [], `${locale}.${key}`).toEqual([...placeholders]);
      }
    }
  });

  it('is translated: no locale but en repeats the English sentence', () => {
    for (const locale of Object.keys(BUILTIN_OPERATION_MESSAGES).filter((l) => l !== 'en')) {
      for (const key of Object.keys(ALL)) {
        expect(BUILTIN_OPERATION_MESSAGES[locale][key], `${locale}.${key}`).not.toBe(BUILTIN_OPERATION_MESSAGES.en[key]);
      }
    }
  });

  it('is not the pending lock\'s sentence in any form or locale: a document its status locks has no approval to wait for', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const [key, twin] of Object.entries(PENDING_TWIN)) {
        expect(catalog[key], `${locale}.${key}`).not.toBe(catalog[twin]);
      }
      for (const key of Object.keys(ALL)) {
        // The pending lock's own word for its cause, per locale.
        expect(catalog[key], `${locale}.${key}`).not.toMatch(APPROVAL_WORDS);
      }
    }
  });

  /**
   * [#44310] An app locks a document in states of its own naming, such as a
   * confirmed order. "Closed" may be another status of that document, so the
   * sentence gives the reason (the record's current status) and never the word.
   */
  it('says the current status locks the record and never calls it closed, in any form or locale', () => {
    const WORDS: Record<string, { closed: RegExp; status: RegExp }> = {
      en: { closed: /clos(e|ing)/i, status: /current status/ },
      'zh-CN': { closed: /关闭|关单|结案/, status: /当前状态/ },
      'ja-JP': { closed: /クローズ|閉じ|締め/, status: /現在のステータス/ },
      'es-ES': { closed: /cerrad|cierr|cerrar/i, status: /estado actual/ },
      'zh-Hant': { closed: /關閉|關單|結案/, status: /目前狀態/ },
      ar: { closed: /مغلق|إغلاق/, status: /حالته الحالية/ },
      fr: { closed: /clos|clôtur|ferm/i, status: /statut actuel/ },
      'pt-BR': { closed: /fechad|encerrad/i, status: /status atual/ },
      ru: { closed: /закры/i, status: /текущем статусе/ },
      de: { closed: /schließ|schlossen/i, status: /aktuelle[nr]? Status/ },
      ko: { closed: /닫|종결|마감/, status: /현재 상태/ },
    };
    // A locale the catalog gains owes its own two words here.
    expect(Object.keys(WORDS).sort()).toEqual(Object.keys(BUILTIN_OPERATION_MESSAGES).sort());
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const key of Object.keys(ALL)) {
        expect(catalog[key], `${locale}.${key}`).not.toMatch(WORDS[locale].closed);
        expect(catalog[key], `${locale}.${key}`).toMatch(WORDS[locale].status);
      }
    }
  });

  it('carries no wire code, metadata key or API vocabulary in any form or locale', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const key of Object.keys(ALL)) {
        expect(catalog[key], `${locale}.${key}`).not.toMatch(/RECORD_LOCKED|closedStates|master_detail|_id\b|cascade/i);
      }
    }
  });

  it('says something different from every other key, in every locale', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const key of Object.keys(ALL)) {
        const others = Object.entries(catalog).filter(([k]) => k !== key).map(([, v]) => v);
        expect(others, `${locale}.${key}`).not.toContain(catalog[key]);
      }
    }
  });

  it('renders the caller locale with the labels and title it is given, and falls back to en for a locale the catalog lacks', () => {
    const zh = renderOperationMessage({ messageKey: 'record_closed', params: { object: '发票', title: 'INV-0042' } }, { locale: 'zh-CN' });
    expect(zh).toBe(BUILTIN_OPERATION_MESSAGES['zh-CN'].record_closed.replace('{{object}}', '发票').replace('{{title}}', 'INV-0042'));
    const ja = renderOperationMessage(
      { messageKey: 'record_closed_delete_blocked_untitled', params: { object: '取引先', blockingObject: '請求書' } },
      { locale: 'ja' },
    );
    expect(ja).toBe(BUILTIN_OPERATION_MESSAGES['ja-JP'].record_closed_delete_blocked_untitled.replace('{{object}}', '取引先').replace('{{blockingObject}}', '請求書'));
    expect(renderOperationMessage({ messageKey: 'record_closed_opaque' }, { locale: 'it-IT' })).toBe(BUILTIN_OPERATION_MESSAGES.en.record_closed_opaque);
  });

  it('record_closed_unjudged (#38518): every locale, no placeholder, translated, and never says the record is closed', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      const sentence = catalog.record_closed_unjudged;
      expect(sentence, `${locale} defines record_closed_unjudged`).toBeTypeOf('string');
      expect(sentence.match(/\{\{\w+\}\}/g) ?? [], locale).toEqual([]);
      if (locale !== 'en') expect(sentence, locale).not.toBe(BUILTIN_OPERATION_MESSAGES.en.record_closed_unjudged);
      // The lock does not know the record is closed, so the sentence never says so.
      expect(sentence, locale).not.toMatch(/closed|已关闭|已關閉|クローズ|cerrad|مغلق|clos|fechad|закры|geschlossen|닫/i);
      expect(sentence, locale).not.toMatch(APPROVAL_WORDS);
      expect(sentence, locale).not.toMatch(/RECORD_LOCKED|closedStates|master_detail|cannot_judge|_id\b|cascade/i);
      const others = Object.entries(catalog).filter(([k]) => k !== 'record_closed_unjudged').map(([, v]) => v);
      expect(others, locale).not.toContain(sentence);
    }
    expect(renderOperationMessage({ messageKey: 'record_closed_unjudged' }, { locale: 'zh-CN' }))
      .toBe(BUILTIN_OPERATION_MESSAGES['zh-CN'].record_closed_unjudged);
    expect(renderOperationMessage({ messageKey: 'record_closed_unjudged' }, { locale: 'it-IT' }))
      .toBe(BUILTIN_OPERATION_MESSAGES.en.record_closed_unjudged);
  });

  it('a deployment translation override wins, under the shared `errors.` address, and a title is printed as written', () => {
    const translate = (k: string) => (k === operationMessageTranslationKey('record_closed') ? '{{object}}《{{title}}》已归档' : k);
    const title = 'Q{{object}}';
    expect(renderOperationMessage({ messageKey: 'record_closed', params: { object: '发票', title } }, { locale: 'zh-CN', translate }))
      .toBe(`发票《${title}》已归档`);
  });
});

describe('operation message catalog — a write that is stored and could not be answered', () => {
  const NAMED = ['record_saved_unanswered', 'record_deleted_unanswered'] as const;

  it('every locale says it, the named form with {{object}} alone and the opaque form with nothing', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const key of NAMED) {
        expect(catalog[key]?.match(/\{\{\w+\}\}/g), `${locale}.${key}`).toEqual(['{{object}}']);
        const opaque = catalog[`${key}_opaque`];
        expect(opaque, `${locale}.${key}_opaque`).toBeTypeOf('string');
        expect(opaque, locale).not.toContain('{{');
        if (locale !== 'en') expect(opaque, locale).not.toBe(BUILTIN_OPERATION_MESSAGES.en[`${key}_opaque`]);
        // It is a hook's doing, which is nothing the reader can act on.
        expect(catalog[key] + opaque, locale).not.toMatch(/hook|ctx\.|result\b.*cannot be carried/i);
      }
      expect(catalog.record_saved_unanswered, locale).not.toBe(catalog.record_deleted_unanswered);
    }
  });
});

/**
 * #34699 — the user's half of three platform refusals whose `message` stays the
 * developer sentence: the by-id not-found, the filter-oracle guard and the
 * delegated-administration scope refusal.
 */
describe('operation message catalog — not found, unreadable query field, delegated scope', () => {
  // [#42105] …and the aggregate input gate's, beside the filter-oracle guard's.
  const KEYS = ['record_not_found', 'query_field_not_readable', 'aggregate_field_not_readable', 'increment_field_not_readable', 'delegation_scope_violation'] as const;

  it('every locale defines each, placeholder-free', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const key of KEYS) {
        expect(catalog[key], `${locale} defines ${key}`).toBeTypeOf('string');
        expect(catalog[key].match(/\{\{\w+\}\}/g) ?? [], `${locale}.${key}`).toEqual([]);
      }
    }
  });

  it('names no wire code, API vocabulary or authorization mechanism — in every locale', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const key of KEYS) {
        expect(catalog[key], `${locale}.${key}`).not.toMatch(/RECORD_NOT_FOUND|PERMISSION_DENIED|DELEGATION_SCOPE|adminScope|\[Security\]|_id\b|filter oracle/);
      }
    }
  });

  it('renders the caller locale, and falls back to en for a locale the catalog does not carry', () => {
    expect(renderOperationMessage({ messageKey: 'record_not_found' }, { locale: 'zh-CN' })).toBe('该记录不存在，或您无权访问它。');
    expect(renderOperationMessage({ messageKey: 'query_field_not_readable' }, { locale: 'zh' }))
      .toBe(BUILTIN_OPERATION_MESSAGES['zh-CN'].query_field_not_readable);
    expect(renderOperationMessage({ messageKey: 'delegation_scope_violation' }, { locale: 'it-IT' }))
      .toBe(BUILTIN_OPERATION_MESSAGES.en.delegation_scope_violation);
  });

  it('each says something different from every other key, in every locale', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const key of KEYS) {
        const others = Object.entries(catalog).filter(([k]) => k !== key).map(([, v]) => v);
        expect(others, `${locale}.${key}`).not.toContain(catalog[key]);
      }
    }
  });

  it('a deployment translation override wins, under the shared `errors.` address', () => {
    const translate = (k: string) => (k === operationMessageTranslationKey('record_not_found') ? '记录不见了' : k);
    expect(renderOperationMessage({ messageKey: 'record_not_found' }, { locale: 'zh-CN', translate })).toBe('记录不见了');
  });
});

describe('operation message catalog — the print door\'s own 5xx sentences', () => {
  const KEYS = [
    'print_engine_unconfigured',
    'print_engine_unavailable',
    'print_timed_out',
    'print_failed',
    'print_caller_unresolved',
  ] as const;

  it('a never-configured engine is not "temporarily" unavailable: the sentence says to ask an administrator', () => {
    const en = BUILTIN_OPERATION_MESSAGES.en.print_engine_unconfigured;
    expect(en).not.toMatch(/right now|temporar/i);
    expect(en).toMatch(/administrator/);
    expect(BUILTIN_OPERATION_MESSAGES['zh-CN'].print_engine_unconfigured).not.toContain('暂时');
    expect(BUILTIN_OPERATION_MESSAGES['zh-CN'].print_engine_unconfigured).toContain('管理员');
  });

  it('every locale defines all five, placeholder-free', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const key of KEYS) {
        expect(catalog[key], `${locale} defines ${key}`).toBeTypeOf('string');
        expect(catalog[key].match(/\{\{\w+\}\}/g) ?? [], `${locale}.${key}`).toEqual([]);
      }
    }
  });

  it('names no wire code, engine or host vocabulary — in every locale', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const key of KEYS) {
        expect(catalog[key], `${locale}.${key}`).not.toMatch(/SERVICE_UNAVAILABLE|TIMEOUT|INTERNAL_ERROR|Chromium|OS_PRINT|\//);
      }
    }
  });

  it('renders the caller locale, matches a base language, and falls back to en for a locale the catalog lacks', () => {
    for (const key of KEYS) {
      expect(renderOperationMessage({ messageKey: key }, { locale: 'zh-CN' })).toBe(BUILTIN_OPERATION_MESSAGES['zh-CN'][key]);
      expect(renderOperationMessage({ messageKey: key }, { locale: 'zh-CN' })).not.toBe(BUILTIN_OPERATION_MESSAGES.en[key]);
      expect(renderOperationMessage({ messageKey: key }, { locale: 'es' })).toBe(BUILTIN_OPERATION_MESSAGES['es-ES'][key]);
      expect(renderOperationMessage({ messageKey: key }, { locale: 'it-IT' })).toBe(BUILTIN_OPERATION_MESSAGES.en[key]);
    }
  });

  it('each says something different from every other key, in every locale', () => {
    for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
      for (const key of KEYS) {
        const others = Object.entries(catalog).filter(([k]) => k !== key).map(([, v]) => v);
        expect(others, `${locale}.${key}`).not.toContain(catalog[key]);
      }
    }
  });
});

// [#37811] The dispatcher domains' remaining `501`s: each key is translated in
// every locale (no English echo outside `en`) and keeps exactly the
// placeholders the English names, so no locale drops a member, table or name.
describe('operation message catalog — the domain modules\' 501 sentences (#37811)', () => {
  const placeholders = (template: string): string[] => [...template.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
  const KEYS = Object.keys(BUILTIN_OPERATION_MESSAGES.en).filter((key) =>
    /^(auth_service_unavailable|i18n_service_unavailable|mcp_server_unavailable|meta_|packages_|automation_(connector|flow|resume|run|screen)|action_activation_|catalog_activation_|permission_set_clone_|security_audience_|share_links_)/.test(key),
  );

  // [#38150] `packages_move_in_unsupported` (the move-in door's 501) in,
  // `packages_orphan_adoption_unsupported` (the retired adopt-orphans door's) out.
  // [ADR-0164 point 4] `catalog_activation_noun_agent` in: the door switches a customer agent.
  // [ADR-0093 D8.1] `automation_run_reads_within_unsupported` in: a service that cannot serve a member the runs of a flow.
  it('names the thirty-nine keys (thirty-two sentences, seven activation nouns)', () => {
    expect(KEYS).toHaveLength(39);
  });

  it.each(KEYS)('%s: every locale translates it and keeps the English placeholders', (key) => {
    const en = BUILTIN_OPERATION_MESSAGES.en[key];
    for (const locale of Object.keys(BUILTIN_OPERATION_MESSAGES).filter((l) => l !== 'en')) {
      const text = BUILTIN_OPERATION_MESSAGES[locale][key];
      expect(text, `${locale} ${key}`).toBeTruthy();
      expect(text, `${locale} ${key}`).not.toBe(en);
      expect(placeholders(text), `${locale} ${key}`).toEqual(placeholders(en));
    }
  });
});

