// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineMetadataForm } from '../ui/view.zod';

/**
 * Form Layout for Book Metadata Type
 *
 * `audience` is two words or an object naming one gate. The select offers the
 * two words; a stored object keeps its own nested inputs, since options do not
 * apply to an object value. A book gated by a permission set or a capability is
 * given that audience in the source.
 *
 * A group's `include` is a name pattern or `{ tag }`, and is a text box for the
 * same reason: it writes the pattern, and a stored `{ tag }` keeps its own input.
 *
 * `pages` takes page names. An entry can also be a node with its own title, a
 * link or a badge: a list holding one is shown whole as JSON, never as names.
 */
export const bookForm = defineMetadataForm({
  schemaId: 'book',
  type: 'simple',
  sections: [
    {
      name: 'basics',
      label: 'Basics',
      description: 'What the book is called, and who can read it.',
      fields: [
        { field: 'label', type: 'text', helpText: 'The title readers see. Blank: the book name.' },
        { field: 'name', type: 'text', required: true, immutable: true, helpText: 'Unique identifier in snake_case. It cannot be changed after the book is created.' },
        { field: 'description', type: 'textarea', helpText: 'What the book covers.' },
        { field: 'audience', type: 'select', helpText: 'Who can read the book. Blank: everyone who is signed in. To limit it to one permission set or capability, set that in the book\'s source.', options: [
          { label: 'Everyone who is signed in', value: 'org' },
          { label: 'Anyone, without signing in', value: 'public' },
        ] },
        { field: 'slug', label: 'Address', type: 'text', helpText: 'Last part of the book\'s web address. Blank: made from the name.' },
        { field: 'icon', helpText: 'Shown beside the title.' },
        { field: 'order', type: 'number', helpText: 'Where the book comes in the list of books: lower numbers first.' },
      ],
    },
    {
      name: 'contents',
      label: 'Table of contents',
      description: 'The groups readers see. Each group gathers its pages by name or tag, or takes them from a list you give.',
      fields: [
        {
          field: 'groups',
          type: 'repeater',
          required: true,
          helpText: 'One entry per group, in reading order.',
          fields: [
            { field: 'label', type: 'text', required: true, helpText: 'Group title.' },
            { field: 'key', type: 'text', required: true, helpText: 'Short identifier in snake_case, unique in this book. A page can name it to join the group.' },
            { field: 'include', label: 'Pages to gather', type: 'text', helpText: 'Page names to gather, where * stands for any text. For example, crm_guide_* gathers every page whose name starts with crm_guide_. To gather by tag, set that in the book\'s source.' },
            { field: 'pages', label: 'Pages in this order', widget: 'string-tags', helpText: 'Page names in the order to show them. When this list is filled in, the names above are not used. Emptied, it gives way to them again.' },
            { field: 'order', type: 'number', helpText: 'Where the group comes in the book: lower numbers first. Blank: as listed here.' },
            { field: 'package', type: 'text', helpText: 'ID of the package to gather pages from. Blank: the book\'s own package.' },
          ],
        },
      ],
    },
  ],
});
