// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// A form's thank-you panel (the `title` / `message` of a `kind: 'thank-you'`
// `submitBehavior`) is translated through
// `forms.<form name>.submitBehavior.{title,message}` (ADR-0159 D8): a form is
// its own item from protocol 19, and the translator reads its panel at the
// form's own node. The walker emits both slots for every `forms[]` item, so
// `os i18n extract` scaffolds them and the coverage gate reports a locale that
// leaves an authored panel untranslated.
//
// Under protocol 18 the same panel was keyed
// `objects.<object>._views.<view>.submitBehavior`, by the runtime identity of
// a form held in a view. That tail is retired with the forms a view held: the
// translation schema refuses it by name, and the walker emits it for nothing.

import { describe, it, expect } from 'vitest';
import { collectExpectedEntries, extractTranslations } from '../src/utils/i18n-bundle-extract';
import { computeI18nCoverage } from '../src/utils/i18n-coverage';
import { ObjectTranslationDataSchema, TranslationDataSchema } from '@objectstack/spec/system';

const panelKeys = (config: any) =>
  collectExpectedEntries(config)
    .map((e) => e.path.join('.'))
    .filter((p) => p.includes('.submitBehavior.'));

const leadForm = (key: string, extra: Record<string, unknown> = {}) => ({
  name: `crm_lead.${key}`,
  object: 'crm_lead',
  type: 'simple',
  sections: [{ name: 'basics', label: 'Basics', fields: ['name'] }],
  ...extra,
});

const config = (translations: unknown[] = []) => ({
  i18n: { defaultLocale: 'en', supportedLocales: ['en', 'zh-CN'] },
  objects: [{ name: 'crm_lead', label: 'Lead', fields: { name: { type: 'text', label: 'Name' } } }],
  views: [
    {
      list: { type: 'grid', name: 'all_leads', label: 'All Leads', data: { provider: 'object', object: 'crm_lead' } },
    },
  ],
  forms: [
    leadForm('form', { submitBehavior: { kind: 'thank-you', title: 'Saved' } }),
    leadForm('web_to_lead', { submitBehavior: { kind: 'thank-you', title: 'Thanks!', message: 'We will reach out shortly.' } }),
    leadForm('redirect', { submitBehavior: { kind: 'redirect', url: '/thanks' } }),
    leadForm('referral', { submitBehavior: { kind: 'thank-you', message: 'Thank you for the referral.' } }),
  ],
  translations,
});

describe('i18n walker — a form\'s thank-you panel, `forms.<form name>.submitBehavior`', () => {
  it('emits both slots for each form item, keyed by the form\'s name', () => {
    expect(panelKeys(config()).sort()).toEqual([
      'forms.crm_lead.form.submitBehavior.message',
      'forms.crm_lead.form.submitBehavior.title',
      'forms.crm_lead.redirect.submitBehavior.message',
      'forms.crm_lead.redirect.submitBehavior.title',
      'forms.crm_lead.referral.submitBehavior.message',
      'forms.crm_lead.referral.submitBehavior.title',
      'forms.crm_lead.web_to_lead.submitBehavior.message',
      'forms.crm_lead.web_to_lead.submitBehavior.title',
    ]);
  });

  it('seeds authored panel copy and leaves unauthored copy — and every non-thank-you kind — unseeded', () => {
    const entries = collectExpectedEntries(config());
    const at = (p: string) => entries.find((e) => e.path.join('.') === p);
    expect(at('forms.crm_lead.web_to_lead.submitBehavior.title')).toMatchObject({ sourceValue: 'Thanks!', inline: 'Thanks!' });
    expect(at('forms.crm_lead.web_to_lead.submitBehavior.message')).toMatchObject({ sourceValue: 'We will reach out shortly.' });
    expect(at('forms.crm_lead.form.submitBehavior.title')).toMatchObject({ sourceValue: 'Saved' });
    expect(at('forms.crm_lead.form.submitBehavior.message')?.inline).toBeUndefined();
    expect(at('forms.crm_lead.referral.submitBehavior.message')).toMatchObject({ sourceValue: 'Thank you for the referral.' });
    expect(at('forms.crm_lead.redirect.submitBehavior.title')?.inline).toBeUndefined();
    expect(at('forms.crm_lead.redirect.submitBehavior.message')?.inline).toBeUndefined();
  });

  it('CONTROL: the list view emits no panel slot, and no form emits one under `_views`', () => {
    const paths = collectExpectedEntries(config()).map((e) => e.path.join('.'));
    expect(paths).toContain('objects.crm_lead._views.all_leads.label');
    expect(paths.filter((p) => p.startsWith('objects.crm_lead._views.') && p.includes('.submitBehavior'))).toEqual([]);
  });

  it('a form held in a view (the protocol-18 shape) emits no panel slot under either address', () => {
    // The parse refuses the container's `form` / `formViews` slots and the
    // form-kind view item at their own keys; the walker reads no form out of
    // them, so `os i18n extract` scaffolds no key the translation schema
    // refuses.
    const held = { type: 'simple', data: { provider: 'object', object: 'crm_lead' }, submitBehavior: { kind: 'thank-you', title: 'Saved' } };
    const old = {
      ...config(),
      forms: [],
      views: [
        { list: { type: 'grid', name: 'all_leads', label: 'All Leads', data: { provider: 'object', object: 'crm_lead' } }, form: held, formViews: { web_to_lead: held } },
        { name: 'referral', object: 'crm_lead', viewKind: 'form', config: held },
      ],
    };
    expect(panelKeys(old)).toEqual([]);
  });

  it('`os i18n extract` writes a skeleton the translation schema accepts', () => {
    const bundle: any = extractTranslations(config(), { locales: ['en'] }).bundles.en;
    expect(bundle?.forms?.['crm_lead.web_to_lead']?.submitBehavior).toEqual({ title: 'Thanks!', message: 'We will reach out shortly.' });
    // The object node carries no panel: the `_views` tail is retired.
    expect(JSON.stringify(bundle?.objects?.crm_lead ?? {})).not.toContain('submitBehavior');
    const object = ObjectTranslationDataSchema.safeParse(bundle?.objects?.crm_lead);
    expect(object.success, JSON.stringify(object.error?.issues)).toBe(true);
    const parsed = TranslationDataSchema.safeParse(bundle);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it('the coverage gate reports authored panel copy a supported locale leaves untranslated', () => {
    const missing = computeI18nCoverage(config([{ 'zh-CN': { objects: { crm_lead: { label: '线索' } } } }]))
      .issues.filter((i) => i.locale === 'zh-CN' && i.key.includes('.submitBehavior.'))
      .map((i) => i.key)
      .sort();
    expect(missing).toEqual([
      'forms.crm_lead.form.submitBehavior.title',
      'forms.crm_lead.referral.submitBehavior.message',
      'forms.crm_lead.web_to_lead.submitBehavior.message',
      'forms.crm_lead.web_to_lead.submitBehavior.title',
    ]);
    const covered = computeI18nCoverage(config([{
      'zh-CN': {
        objects: { crm_lead: { label: '线索' } },
        forms: {
          'crm_lead.web_to_lead': { submitBehavior: { title: '感谢您！', message: '我们会尽快与您联系。' } },
          'crm_lead.form': { submitBehavior: { title: '已保存' } },
          'crm_lead.referral': { submitBehavior: { message: '感谢您的推荐。' } },
        },
      },
    }])).issues.filter((i) => i.locale === 'zh-CN' && i.key.includes('.submitBehavior.'));
    expect(covered).toEqual([]);
  });
});
