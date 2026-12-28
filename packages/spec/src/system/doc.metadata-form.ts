// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineMetadataForm } from '../ui/view.zod';

/**
 * Form Layout for Doc Metadata Type
 *
 * Studio's doc editor edits `content`, `translations` and `group` on its canvas
 * and leaves those rows out of this form (`CANVAS_OWNED_KEYS`), so they form
 * one section of their own that a host without that canvas shows whole.
 */
export const docForm = defineMetadataForm({
  schemaId: 'doc',
  type: 'simple',
  sections: [
    {
      name: 'basics',
      label: 'Basics',
      description: 'What the page is called, and how readers find it.',
      fields: [
        { field: 'label', type: 'text', helpText: 'The title readers see. Blank: the page name.' },
        { field: 'name', type: 'text', required: true, immutable: true, helpText: 'Unique identifier in snake_case, also the page\'s address. It cannot be changed after the page is created.' },
        { field: 'description', type: 'textarea', helpText: 'One line on what the page covers, shown in page lists.' },
        { field: 'order', type: 'number', helpText: 'Where the page comes in its group: lower numbers first, then by title.' },
        { field: 'tags', type: 'tags', helpText: 'A book group can gather its pages by tag: it then lists every page that has the tag.' },
      ],
    },
    {
      name: 'page',
      label: 'Page',
      description: 'The text of the page, its translations, and its place in a book.',
      fields: [
        { field: 'group', type: 'text', helpText: 'Key of the book group this page belongs to. Leave it blank when the group already gathers the page by name or tag.' },
        { field: 'content', type: 'textarea', required: true, helpText: 'The text of the page, in Markdown.' },
        {
          field: 'translations',
          type: 'record',
          widget: 'key-only-record',
          helpText: 'The page in other languages, one entry per language, for example zh-CN. A reader whose language is missing sees the text above.',
          fields: [
            { field: 'label', type: 'text', helpText: 'The title in this language.' },
            { field: 'description', type: 'textarea', helpText: 'The one-line description in this language.' },
            { field: 'content', type: 'textarea', required: true, helpText: 'The text of the page in this language, in Markdown.' },
          ],
        },
      ],
    },
  ],
});
