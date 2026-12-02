// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Pin: a form's thank-you panel (the `title` and `message` of a
 * `kind: 'thank-you'` `submitBehavior`) is localized on the shared locale chain
 * and under the same catalog-vs-explicit-override rule as every other overlaid
 * string (ADR-0029 D9.2a).
 *
 * Before protocol 19 the panel belonged to a FORM view, served at
 * `config.submitBehavior`, and was translated through
 * `objects.<object>._views.<view>.submitBehavior.{title,message}`.
 * [ADR-0159 D7/D8] A view holds lists only since protocol 19 and a form is a
 * `form` item: the panel is translated through `forms.<name>.submitBehavior`
 * by {@link translateForm}, and `translateView` reads no `_views` form tail.
 * Each case below is the pre-19 case, rewritten to that answer; the last blocks
 * pin the panel face at its new address and the old address as refused.
 */

import { describe, it, expect } from 'vitest';
import { translateForm, translateView, translateMetadataDocument } from './i18n-resolver';
import { ObjectTranslationDataSchema, TranslationDataSchema, type TranslationBundle } from './translation.zod';
import { FormSchema, expandViewContainer } from '../ui/view.zod';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

const sections = [{ name: 'basics', label: 'Basics', fields: ['name'] }];
const form = (name: string, extra: Record<string, unknown>): any => ({
  name: `crm_lead.${name}`,
  object: 'crm_lead',
  type: 'simple',
  sections,
  ...extra,
});

const FORMS: Record<string, any> = {
  // The pre-19 default form, keyed by its runtime identity `form`.
  form: form('form', { submitBehavior: { kind: 'thank-you', title: 'Saved', message: 'The lead is in.' } }),
  web_to_lead: form('web_to_lead', {
    title: 'Contact us',
    submitBehavior: { kind: 'thank-you', title: 'Thanks!', message: 'We will reach out shortly.' },
  }),
  // Authors a title and no message: the bundle's message must not invent one.
  title_only: form('title_only', { submitBehavior: { kind: 'thank-you', title: 'Got it' } }),
  // Not a thank-you panel: its keys translate nothing.
  redirect: form('redirect', { submitBehavior: { kind: 'redirect', url: '/thanks' } }),
  // Authors a panel the bundle carries no key for.
  referral: form('referral', {
    submitBehavior: { kind: 'thank-you', title: 'Referral sent', message: 'Thank you for the referral.' },
  }),
};

const ZH = {
  forms: {
    'crm_lead.web_to_lead': {
      title: '联系我们',
      submitBehavior: { title: '感谢您！', message: '我们会尽快与您联系。' },
    },
    'crm_lead.form': { submitBehavior: { title: '已保存', message: '线索已录入。' } },
    'crm_lead.title_only': { submitBehavior: { title: '收到', message: 'MUST-NOT-APPLY' } },
    'crm_lead.redirect': { submitBehavior: { title: 'MUST-NOT-APPLY', message: 'MUST-NOT-APPLY' } },
  },
};
const EN = { forms: { 'crm_lead.web_to_lead': { submitBehavior: { title: 'Thanks!' } } } };

const BUNDLE: TranslationBundle = {
  en: EN as any,
  'zh-CN': ZH as any,
};

describe("translateForm — a form's thank-you panel, keyed `forms.<name>.submitBehavior` (protocol 19)", () => {
  it('composes the identity this test is pinned to — legal fixtures, the panel is the form item\'s own key', () => {
    for (const f of Object.values(FORMS)) {
      const parsed = FormSchema.safeParse(f);
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    }
    for (const pack of [ZH, EN]) {
      const parsed = TranslationDataSchema.safeParse(pack);
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    }
  });

  it('a zh-CN pack yields the translated panel title and message', () => {
    const out = translateMetadataDocument('form', clone(FORMS.web_to_lead), BUNDLE, { locale: 'zh-CN' }) as any;
    expect(out.submitBehavior).toEqual({ kind: 'thank-you', title: '感谢您！', message: '我们会尽快与您联系。' });
    // The form heading is translated beside it, from its own key.
    expect(out.title).toBe('联系我们');
    const def = translateMetadataDocument('form', clone(FORMS.form), BUNDLE, { locale: 'zh-CN' }) as any;
    expect(def.submitBehavior).toEqual({ kind: 'thank-you', title: '已保存', message: '线索已录入。' });
  });

  it('a locale the bundle lacks reads the declared fallback chain — ja-JP over `[zh-CN]`', () => {
    const out = translateForm(clone(FORMS.web_to_lead), BUNDLE, { locale: 'ja-JP', fallbackChain: ['zh-CN'] }) as any;
    expect(out.submitBehavior.title).toBe('感谢您！');
    expect(out.submitBehavior.message).toBe('我们会尽快与您联系。');
  });

  it('a missing key yields the authored panel', () => {
    const out = translateForm(clone(FORMS.referral), BUNDLE, { locale: 'zh-CN' }) as any;
    expect(out.submitBehavior).toEqual(FORMS.referral.submitBehavior);
  });

  it('CONTROL: a panel that authors no message gains none — the bundle key does not invent one', () => {
    const out = translateForm(clone(FORMS.title_only), BUNDLE, { locale: 'zh-CN' }) as any;
    expect(out.submitBehavior).toEqual({ kind: 'thank-you', title: '收到' });
    expect('message' in out.submitBehavior).toBe(false);
  });

  it('CONTROL: a `redirect` behavior is not a panel — its keys translate nothing and its reference is kept', () => {
    const doc = clone(FORMS.redirect);
    const out = translateForm(doc, BUNDLE, { locale: 'zh-CN' }) as any;
    expect(out.submitBehavior).toBe(doc.submitBehavior);
    expect(out.submitBehavior).toEqual({ kind: 'redirect', url: '/thanks' });
  });

  it('CONTROL: the panel title key does not reach the form heading, and the heading key does not reach the panel', () => {
    const headingOnly: TranslationBundle = {
      'zh-CN': { forms: { 'crm_lead.web_to_lead': { title: '联系我们' } } } as any,
    };
    const viaHeading = translateForm(clone(FORMS.web_to_lead), headingOnly, { locale: 'zh-CN' }) as any;
    expect(viaHeading.title).toBe('联系我们');
    expect(viaHeading.submitBehavior.title).toBe('Thanks!');
    const panelOnly: TranslationBundle = {
      'zh-CN': { forms: { 'crm_lead.web_to_lead': { submitBehavior: { title: '感谢您！' } } } } as any,
    };
    const viaPanel = translateForm(clone(FORMS.web_to_lead), panelOnly, { locale: 'zh-CN' }) as any;
    expect(viaPanel.title).toBe('Contact us');
    expect(viaPanel.submitBehavior.title).toBe('感谢您！');
  });

  it('an override beats the catalog — an edited panel string keeps the edit against the packaged form, per string', () => {
    const packaged = FORMS.web_to_lead;
    const edited = clone(packaged);
    edited.submitBehavior.message = 'Sales will call you (edited)';
    const out = translateForm(edited, BUNDLE, { locale: 'zh-CN', packagedBase: packaged }) as any;
    expect(out.submitBehavior.message).toBe('Sales will call you (edited)');
    // The unedited sibling string, judged against the same base, translates.
    expect(out.submitBehavior.title).toBe('感谢您！');
    // A packaged form with no panel makes every served string an authored one.
    const bare = clone(packaged);
    delete bare.submitBehavior;
    const authored = translateForm(clone(packaged), BUNDLE, { locale: 'zh-CN', packagedBase: bare }) as any;
    expect(authored.submitBehavior.title).toBe('Thanks!');
  });

  it('the served document is not mutated', () => {
    const doc = clone(FORMS.web_to_lead);
    translateForm(doc, BUNDLE, { locale: 'zh-CN' });
    expect(doc.submitBehavior).toEqual(FORMS.web_to_lead.submitBehavior);
  });
});

describe('the `forms.<name>.submitBehavior` translation face', () => {
  const issuesOf = (node: unknown) => {
    const parsed = TranslationDataSchema.safeParse({ forms: { 'crm_lead.web_to_lead': node } });
    return parsed.success ? [] : parsed.error.issues;
  };

  it('carries the thank-you `title` and `message` and nothing else', () => {
    expect(issuesOf({ submitBehavior: { title: '感谢您！', message: '我们会尽快与您联系。' } })).toEqual([]);
    const [issue] = issuesOf({ submitBehavior: { title: '感谢您！', url: '/zh/thanks' } });
    expect(issue?.code).toBe('unrecognized_keys');
    expect(issue?.path).toEqual(['forms', 'crm_lead.web_to_lead', 'submitBehavior']);
  });

  it('refuses a copied `kind` with a prescription naming the two translatable strings', () => {
    const [issue] = issuesOf({ submitBehavior: { kind: 'thank-you', title: '感谢您！' } });
    expect(issue?.code).toBe('unrecognized_keys');
    expect(issue?.message).toContain('`title` and `message`');
  });
});

describe('the pre-19 address `objects.<object>._views.<view>.submitBehavior` (ADR-0159 D8)', () => {
  const OLD_PACK = { _views: { web_to_lead: { submitBehavior: { title: '感谢您！', message: '我们会尽快与您联系。' } } } };

  it('is refused at the bundle, with the prescription naming `forms[\'OBJECT.KEY\'].submitBehavior`', () => {
    const r = ObjectTranslationDataSchema.safeParse(OLD_PACK);
    expect(r.success).toBe(false);
    const issue = r.error?.issues.find((i) => i.path.join('.') === '_views.web_to_lead.submitBehavior');
    expect(issue?.message, JSON.stringify(r.error?.issues)).toMatch(
      /^`translation\.objects\.OBJECT\._views\.KEY\.submitBehavior` was removed in @objectstack\/spec 19\.0\.0 \(ADR-0159 D8\)/,
    );
    expect(issue?.message).toContain("forms['OBJECT.KEY'].submitBehavior");
  });

  it('is read by nothing: neither `translateForm` nor `translateView` takes a panel string from it', () => {
    const bundle: TranslationBundle = { 'zh-CN': { objects: { crm_lead: OLD_PACK } } as any };
    expect((translateForm(clone(FORMS.web_to_lead), bundle, { locale: 'zh-CN' }) as any).submitBehavior)
      .toEqual(FORMS.web_to_lead.submitBehavior);
    // A served view is a list since protocol 19; the tail reaches no key of it.
    const list = clone(expandViewContainer('crm_lead', { list: { type: 'grid', columns: ['name'] } })[0]!) as any;
    const out = translateView(list, bundle, { locale: 'zh-CN' }) as any;
    expect(out.config.submitBehavior).toBeUndefined();
  });
});
