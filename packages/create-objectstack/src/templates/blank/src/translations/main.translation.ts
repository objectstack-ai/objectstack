// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineTranslationBundle } from '@objectstack/spec/system';

/**
 * This project's labels in English and Simplified Chinese — today the help
 * articles', the same text as the platform's Starter app.
 *
 * Object keys are quoted names, `'<namespace>_<name>'`, the way every name in
 * `src/` is written, so they always name the object they translate. Add a
 * locale by listing it in `i18n.supportedLocales` in objectstack.config.ts
 * and adding its block here; `objectstack i18n check` lists the keys a locale
 * is missing.
 */
export const MainTranslationBundle = defineTranslationBundle({
  en: {
    objects: {
      'blank_article': {
        label: 'Article',
        pluralLabel: 'Articles',
        fields: {
          title: { label: 'Title' },
          body: { label: 'Body' },
          category: { label: 'Category' },
          status: { label: 'Status' },
          owner_id: { label: 'Owner' },
        },
      },
    },
  },

  'zh-CN': {
    objects: {
      'blank_article': {
        label: '知识文章',
        pluralLabel: '知识文章',
        description: '帮助文章：操作指南、常见问题或参考资料。',
        fields: {
          title: { label: '标题' },
          body: { label: '正文' },
          category: {
            label: '分类',
            options: {
              how_to: '操作指南',
              faq: '常见问题',
              reference: '参考资料',
            },
          },
          status: {
            label: '状态',
            options: {
              draft: '草稿',
              published: '已发布',
            },
          },
          owner_id: { label: '负责人' },
        },
        _views: {
          all: { label: '全部文章' },
        },
        _sections: {
          basic: { label: '文章' },
        },
      },
    },
  },
});
