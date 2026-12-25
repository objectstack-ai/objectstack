// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineMetadataForm } from '../ui/view.zod';

/**
 * Form Layout for Translation Metadata Type
 *
 * The item's identity and language only. The texts it holds (`objects`,
 * `apps`, `messages`, …) are edited in Studio's translation table, which the
 * item's page draws below this form with a JSON view of the same groups.
 */
export const translationForm = defineMetadataForm({
  schemaId: 'translation',
  type: 'simple',
  sections: [
    {
      name: 'basics',
      label: 'Basics',
      description: 'What this translation is called, and its language. Once it is saved, its page lists the texts to translate.',
      fields: [
        { field: 'label', type: 'text', helpText: 'Name shown in lists, such as Sales app, Japanese.' },
        { field: 'name', type: 'text', required: true, immutable: true, helpText: 'Unique identifier in snake_case, such as sales_ja_jp. It cannot be changed after the translation is created.' },
        { field: 'locale', type: 'text', required: true, helpText: 'Code of the language it translates into, such as zh-CN or ja-JP.' },
      ],
    },
  ],
});
