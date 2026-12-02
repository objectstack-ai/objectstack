// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// A form's title is translated through `forms.<form name>.title` (ADR-0159
// D8): a form is its own item from protocol 19, and the translator reads its
// heading at the form's own node. The walker emits that slot for every
// `forms[]` item, so `os i18n extract` scaffolds it and
// the coverage gate reports a locale that leaves an authored title
// untranslated.
//
// Under protocol 18 the same heading was keyed
// `objects.<object>._views.<view>.title`, by the runtime identity of a form
// held in a view. That tail is retired with the forms a view held: the
// translation schema refuses it by name, and the walker emits it for nothing.

import { describe, it, expect } from 'vitest';
import { collectExpectedEntries, extractTranslations } from '../src/utils/i18n-bundle-extract';
import { computeI18nCoverage } from '../src/utils/i18n-coverage';
import { ObjectTranslationDataSchema, TranslationDataSchema } from '@objectstack/spec/system';

const titleKeys = (config: any) =>
  collectExpectedEntries(config)
    .map((e) => e.path.join('.'))
    // The form node's own `title` — not the thank-you panel's
    // `submitBehavior.title` one level down (`i18n-form-thank-you-coverage`).
    .filter((p) => p.endsWith('.title') && !p.includes('.submitBehavior.'));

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
    leadForm('form', { title: 'New lead' }),
    leadForm('web_to_lead', { title: 'Contact us' }),
    leadForm('quick'),
    leadForm('referral', { title: 'Refer a friend' }),
  ],
  translations,
});

describe('i18n walker — a form\'s title, `forms.<form name>.title`', () => {
  it('emits the slot for each form item, keyed by the form\'s name', () => {
    expect(titleKeys(config()).sort()).toEqual([
      'forms.crm_lead.form.title',
      'forms.crm_lead.quick.title',
      'forms.crm_lead.referral.title',
      'forms.crm_lead.web_to_lead.title',
    ]);
  });

  it('seeds an authored title and leaves a form without one unseeded', () => {
    const entries = collectExpectedEntries(config());
    const at = (p: string) => entries.find((e) => e.path.join('.') === p);
    expect(at('forms.crm_lead.web_to_lead.title')).toMatchObject({ sourceValue: 'Contact us', inline: 'Contact us' });
    expect(at('forms.crm_lead.form.title')).toMatchObject({ sourceValue: 'New lead' });
    expect(at('forms.crm_lead.quick.title')?.inline).toBeUndefined();
  });

  it('CONTROL: the list view emits no title slot, and no form emits a slot under `_views`', () => {
    const paths = collectExpectedEntries(config()).map((e) => e.path.join('.'));
    expect(paths).toContain('objects.crm_lead._views.all_leads.label');
    expect(paths).not.toContain('objects.crm_lead._views.all_leads.title');
    expect(paths.filter((p) => /^objects\.crm_lead\._views\.(form|web_to_lead|quick|referral)\./.test(p))).toEqual([]);
  });

  it('a form held in a view (the protocol-18 shape) emits no title slot under either address', () => {
    // The parse refuses the container's `form` / `formViews` slots and the
    // form-kind view item at their own keys; the walker reads no form out of
    // them, so `os i18n extract` scaffolds no key the translation schema
    // refuses.
    const held = (title: string) => ({ type: 'simple', data: { provider: 'object', object: 'crm_lead' }, title });
    const old = {
      ...config(),
      forms: [],
      views: [
        {
          list: { type: 'grid', name: 'all_leads', label: 'All Leads', data: { provider: 'object', object: 'crm_lead' } },
          form: held('New lead'),
          formViews: { web_to_lead: held('Contact us') },
        },
        { name: 'referral', object: 'crm_lead', viewKind: 'form', config: held('Refer a friend') },
      ],
    };
    expect(titleKeys(old)).toEqual([]);
  });

  it('`os i18n extract` writes a skeleton the translation schema accepts', () => {
    const bundle: any = extractTranslations(config(), { locales: ['en'] }).bundles.en;
    expect(bundle?.forms?.['crm_lead.web_to_lead']?.title).toBe('Contact us');
    const object = ObjectTranslationDataSchema.safeParse(bundle?.objects?.crm_lead);
    expect(object.success, JSON.stringify(object.error?.issues)).toBe(true);
    const parsed = TranslationDataSchema.safeParse(bundle);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it('the coverage gate reports an authored title a supported locale leaves untranslated', () => {
    const titles = (i: { locale: string; key: string }) =>
      i.locale === 'zh-CN' && i.key.endsWith('.title') && !i.key.includes('.submitBehavior.');
    const missing = computeI18nCoverage(config([{ 'zh-CN': { objects: { crm_lead: { label: '线索' } } } }]))
      .issues.filter(titles)
      .map((i) => i.key)
      .sort();
    expect(missing).toEqual([
      'forms.crm_lead.form.title',
      'forms.crm_lead.referral.title',
      'forms.crm_lead.web_to_lead.title',
    ]);
    const covered = computeI18nCoverage(config([{
      'zh-CN': {
        objects: { crm_lead: { label: '线索' } },
        forms: {
          'crm_lead.web_to_lead': { title: '联系我们' },
          'crm_lead.form': { title: '新建线索' },
          'crm_lead.referral': { title: '推荐朋友' },
        },
      },
    }])).issues.filter(titles);
    expect(covered).toEqual([]);
  });
});
