// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Pin: a form's `title` (the heading a public form shows above its sections)
 * is localized on the shared locale chain and under the same
 * catalog-vs-explicit-override rule as every other overlaid string
 * (ADR-0029 D9.2a).
 *
 * Before protocol 19 the heading belonged to a FORM view, served at
 * `config.title`, and was translated through `objects.<object>._views.<view>.title`.
 * [ADR-0159 D7/D8] A view holds lists only since protocol 19 and a form is a
 * `form` item: the heading is translated through `forms.<name>.title` by
 * {@link translateForm}, and `translateView` reads no `_views` form tail. Each
 * case below is the pre-19 case, rewritten to that answer; the last block pins
 * the old address as refused at the bundle and read by nothing.
 *
 * `title` is its own key, not the form's `label` key, because they are two
 * authored strings: the `label` names the form, the `title` is its heading. One
 * translation cannot stand for two source strings.
 */

import { describe, it, expect } from 'vitest';
import { translateForm, translateView, translateMetadataDocument } from './i18n-resolver';
import { ObjectTranslationDataSchema, TranslationDataSchema, type TranslationBundle } from './translation.zod';
import { FormSchema, ViewSchema, expandViewContainer } from '../ui/view.zod';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

const form = (name: string, extra: Record<string, unknown> = {}): any => ({
  name: `crm_lead.${name}`,
  object: 'crm_lead',
  type: 'simple',
  sections: [{ name: 'basics', label: 'Basics', fields: ['name'] }],
  ...extra,
});

const FORMS: Record<string, any> = {
  // The pre-19 default form, keyed by its runtime identity `form`.
  form: form('form', { title: 'New lead' }),
  web_to_lead: form('web_to_lead', { label: 'Web to lead', title: 'Contact us' }),
  // Authors no title: the bundle's key must not invent one.
  quick: form('quick'),
  // Authors a title the bundle carries no key for.
  referral: form('referral', { title: 'Refer a friend' }),
};

const ZH = {
  forms: {
    'crm_lead.web_to_lead': { title: '联系我们' },
    'crm_lead.form': { title: '新建线索' },
    'crm_lead.quick': { title: 'MUST-NOT-APPLY' },
  },
};
const EN = { forms: { 'crm_lead.web_to_lead': { title: 'Contact us' } } };

const BUNDLE: TranslationBundle = {
  en: EN as any,
  'zh-CN': ZH as any,
};

describe('translateForm — a form\'s title, keyed `forms.<name>.title` (protocol 19)', () => {
  it('composes the identity this test is pinned to — legal fixtures, the title is the form item\'s own key', () => {
    for (const f of Object.values(FORMS)) {
      const parsed = FormSchema.safeParse(f);
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    }
    for (const pack of [ZH, EN]) {
      const parsed = TranslationDataSchema.safeParse(pack);
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    }
    expect(FORMS.web_to_lead.title).toBe('Contact us');
  });

  it('a zh-CN pack with a `forms.<name>.title` key yields the translated title', () => {
    const out = translateMetadataDocument('form', clone(FORMS.web_to_lead), BUNDLE, { locale: 'zh-CN' }) as any;
    expect(out.title).toBe('联系我们');
    const def = translateMetadataDocument('form', clone(FORMS.form), BUNDLE, { locale: 'zh-CN' }) as any;
    expect(def.title).toBe('新建线索');
  });

  it('a locale the bundle lacks reads the declared fallback chain — ja-JP over `[zh-CN]`', () => {
    const out = translateForm(clone(FORMS.web_to_lead), BUNDLE, { locale: 'ja-JP', fallbackChain: ['zh-CN'] }) as any;
    expect(out.title).toBe('联系我们');
  });

  it('a missing key yields the authored title', () => {
    const out = translateForm(clone(FORMS.referral), BUNDLE, { locale: 'zh-CN' }) as any;
    expect(out.title).toBe('Refer a friend');
  });

  it('CONTROL: a form that authors no title gains none — the bundle key does not invent one', () => {
    const out = translateForm(clone(FORMS.quick), BUNDLE, { locale: 'zh-CN' }) as any;
    expect(out.title).toBeUndefined();
    expect('title' in out).toBe(false);
  });

  it('CONTROL: the title key does not leak into the form `label`, and the `label` key does not reach the title', () => {
    const out = translateForm(clone(FORMS.web_to_lead), BUNDLE, { locale: 'zh-CN' }) as any;
    expect(out.label).toBe('Web to lead');
    const labelOnly: TranslationBundle = {
      'zh-CN': { forms: { 'crm_lead.web_to_lead': { label: '网页线索' } } } as any,
    };
    const viaLabel = translateForm(clone(FORMS.web_to_lead), labelOnly, { locale: 'zh-CN' }) as any;
    expect(viaLabel.label).toBe('网页线索');
    expect(viaLabel.title).toBe('Contact us');
  });

  it('an override beats the catalog — an edited title keeps the edit against the packaged form', () => {
    const packaged = FORMS.web_to_lead;
    const edited = clone(packaged);
    edited.title = 'Talk to sales (edited)';
    const out = translateForm(edited, BUNDLE, { locale: 'zh-CN', packagedBase: packaged }) as any;
    expect(out.title).toBe('Talk to sales (edited)');
    // CONTROL: the unedited title, judged against the same base, translates.
    const same = translateForm(clone(packaged), BUNDLE, { locale: 'zh-CN', packagedBase: packaged }) as any;
    expect(same.title).toBe('联系我们');
  });

  it('the served document is not mutated, and a form with nothing to translate is returned as is', () => {
    const doc = clone(FORMS.web_to_lead);
    translateForm(doc, BUNDLE, { locale: 'zh-CN' });
    expect(doc.title).toBe('Contact us');
    const referral = clone(FORMS.referral);
    expect(translateForm(referral, BUNDLE, { locale: 'zh-CN' })).toBe(referral);
  });
});

describe('the pre-19 address `objects.<object>._views.<view>.title` (ADR-0159 D8)', () => {
  const OLD_PACK = { _views: { web_to_lead: { title: '联系我们' } } };

  it('is refused at the bundle, with the prescription naming `forms[\'OBJECT.KEY\'].title`', () => {
    const r = ObjectTranslationDataSchema.safeParse(OLD_PACK);
    expect(r.success).toBe(false);
    const issue = r.error?.issues.find((i) => i.path.join('.') === '_views.web_to_lead.title');
    expect(issue?.message, JSON.stringify(r.error?.issues)).toMatch(
      /^`translation\.objects\.OBJECT\._views\.KEY\.title` was removed in @objectstack\/spec 19\.0\.0 \(ADR-0159 D8\)/,
    );
    expect(issue?.message).toContain("forms['OBJECT.KEY'].title");
  });

  it('is read by nothing: neither `translateForm` nor `translateView` takes a heading from it', () => {
    const bundle: TranslationBundle = { 'zh-CN': { objects: { crm_lead: OLD_PACK } } as any };
    expect((translateForm(clone(FORMS.web_to_lead), bundle, { locale: 'zh-CN' }) as any).title).toBe('Contact us');
    // A served view is a list since protocol 19; the tail reaches no key of it.
    const container = { list: { type: 'grid' as const, columns: ['name'] } };
    expect(ViewSchema.safeParse(container).success).toBe(true);
    const list = clone(expandViewContainer('crm_lead', container)[0]!) as any;
    const out = translateView(list, bundle, { locale: 'zh-CN' }) as any;
    expect(out.config.title).toBeUndefined();
    expect(out.title).toBeUndefined();
  });
});
