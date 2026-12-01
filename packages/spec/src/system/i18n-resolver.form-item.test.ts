// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 card ② item 8] The `forms` translation family: a `form` item's
 * `label`, `description`, `title` and `submitBehavior` read `forms.NAME`.
 * Until protocol 19 `title` and `submitBehavior` fell back to the `_views.KEY`
 * tails a pack keyed under the old view address carried; [ADR-0159 D8] those
 * tails are tombstoned in protocol 19 and read by nothing, and `_views.KEY.label`
 * was never read (a view's label names the view, not the form).
 */

import { describe, expect, it } from 'vitest';
import { translateForm, translateMetadataDocument } from './i18n-resolver';
import { TranslationDataSchema, type TranslationBundle } from './translation.zod';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

const FORM = {
  name: 'crm_lead.web_to_lead',
  object: 'crm_lead',
  label: 'Web to lead',
  description: 'The public lead form',
  title: 'Contact us',
  submitBehavior: { kind: 'thank-you', title: 'Thanks!', message: 'We will be in touch.' },
  sections: [{ fields: [{ field: 'name' }] }],
};

const ZH_FORMS = {
  forms: {
    'crm_lead.web_to_lead': {
      label: '网页线索',
      description: '公开的线索表单',
      title: '联系我们',
      submitBehavior: { title: '谢谢！' },
    },
  },
};
const ZH_VIEWS_ONLY = {
  objects: {
    crm_lead: {
      _views: { web_to_lead: { label: 'MUST-NOT-APPLY', title: '旧地址标题', submitBehavior: { message: '旧地址消息' } } },
    },
  },
};

describe('translateForm — the `forms` family, and no `_views` tail since protocol 19', () => {
  it('composes a legal pack: the `forms` group is part of the translation data', () => {
    const parsed = TranslationDataSchema.safeParse(ZH_FORMS);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it('reads `forms.NAME` for every translatable string', () => {
    const bundle: TranslationBundle = { 'zh-CN': ZH_FORMS as any };
    const out = translateMetadataDocument('form', clone(FORM), bundle, { locale: 'zh-CN' }) as any;
    expect(out).toMatchObject({
      label: '网页线索',
      description: '公开的线索表单',
      title: '联系我们',
      submitBehavior: { title: '谢谢！', message: 'We will be in touch.' },
    });
  });

  // [ADR-0159 D8] This case pinned the fallback until protocol 19; the
  // fallback is gone, so a pack keyed only under the old address translates
  // nothing of the form.
  it('reads no `_views.KEY` tail for title, submitBehavior or the label (protocol 19)', () => {
    const bundle: TranslationBundle = { 'zh-CN': ZH_VIEWS_ONLY as any };
    const doc = clone(FORM);
    const out = translateForm(doc, bundle, { locale: 'zh-CN' }) as any;
    expect(out.title).toBe('Contact us');
    expect(out.submitBehavior.message).toBe('We will be in touch.');
    expect(out.label).toBe('Web to lead');
    expect(out).toBe(doc);
  });

  it('`forms.NAME` wins over the `_views` tail when both are present', () => {
    const bundle: TranslationBundle = { 'zh-CN': { ...ZH_VIEWS_ONLY, ...ZH_FORMS } as any };
    const out = translateForm(clone(FORM), bundle, { locale: 'zh-CN' }) as any;
    expect(out.title).toBe('联系我们');
  });

  it('CONTROL: no key leaves the authored strings, and the document unchanged', () => {
    const doc = clone(FORM);
    expect(translateForm(doc, { 'zh-CN': {} as any }, { locale: 'zh-CN' })).toBe(doc);
  });
});

/**
 * [ADR-0159 D8] `forms.NAME.sections.SECTION`: a form's own section copy is
 * read first, key by key, and `objects.OBJECT._sections.SECTION` is the
 * object-level default for any key the form's node does not carry.
 */
describe('translateForm — `forms.NAME.sections` first, `_sections` as the object-level default', () => {
  const SECTIONED = {
    name: 'crm_lead.web_to_lead',
    object: 'crm_lead',
    sections: [{
      name: 'about',
      label: 'About you',
      description: 'Who you are',
      fields: [{ field: 'email', label: 'Work email', placeholder: 'you@example.com', helpText: 'We never share it' }],
    }],
  };
  const OWN = {
    forms: {
      'crm_lead.web_to_lead': {
        sections: { about: { label: '关于您', fields: { email: { label: '工作邮箱', helpText: '我们不会分享' } } } },
      },
    },
  };
  const OBJECT_DEFAULT = {
    objects: {
      crm_lead: {
        _sections: {
          about: {
            label: '对象级标签', description: '对象级描述',
            fields: { email: { label: '对象级邮箱', placeholder: '对象级占位' } },
          },
        },
      },
    },
  };

  it('composes a legal pack: `forms.NAME.sections` parses', () => {
    const parsed = TranslationDataSchema.safeParse(OWN);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it('REFUSES an unknown key under `forms.NAME.sections.SECTION`, as `_sections` does', () => {
    const parsed = TranslationDataSchema.safeParse({
      forms: { 'crm_lead.web_to_lead': { sections: { about: { lable: 'x' } } } },
    });
    expect(parsed.success).toBe(false);
  });

  it('reads the form\'s own section node first, and `_sections` for each key it lacks', () => {
    const bundle: TranslationBundle = { 'zh-CN': { ...OBJECT_DEFAULT, ...OWN } as any };
    const out = translateForm(clone(SECTIONED), bundle, { locale: 'zh-CN' }) as any;
    expect(out.sections[0]).toMatchObject({
      label: '关于您',
      description: '对象级描述',
      fields: [{ field: 'email', label: '工作邮箱', placeholder: '对象级占位', helpText: '我们不会分享' }],
    });
  });

  it('CONTROL: with no `forms.NAME.sections` node, `_sections` translates the section as before', () => {
    const bundle: TranslationBundle = { 'zh-CN': OBJECT_DEFAULT as any };
    const out = translateForm(clone(SECTIONED), bundle, { locale: 'zh-CN' }) as any;
    expect(out.sections[0]).toMatchObject({
      label: '对象级标签',
      description: '对象级描述',
      fields: [{ field: 'email', label: '对象级邮箱', placeholder: '对象级占位', helpText: 'We never share it' }],
    });
  });

  it('CONTROL: a view is not a form — `translateView` never reads `forms.NAME.sections`', () => {
    const view = {
      name: 'crm_lead.web_to_lead', object: 'crm_lead', viewKind: 'form',
      config: { type: 'simple', sections: clone(SECTIONED.sections) },
    };
    const out = translateMetadataDocument('view', view, { 'zh-CN': OWN as any }, { locale: 'zh-CN' }) as any;
    expect(out.config.sections[0].label).toBe('About you');
  });
});
