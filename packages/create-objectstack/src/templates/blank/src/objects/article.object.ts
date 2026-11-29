// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The help articles this project starts with: how-to guides, answers to
// common questions and reference pages, written in Markdown. They are the
// same definition as the platform's Starter app, so a project scaffolded
// today and an environment that installed the Starter hold the same articles.
// They are yours now: add a category, change the fields, or delete the object
// (the README's "What this project starts with" says what goes with it).
//
// The object's API name carries this project's namespace: scaffolding renamed
// every name in `src/`, references included, from the template's own. Write
// any new name the same way, `<namespace>_<name>`.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * A help article — a how-to guide, an answer to a common question, or a
 * reference page — written in Markdown.
 *
 * `body` opens with the article's title as a `#` heading, then one `##`
 * section per topic, each with its own text: the sample articles in
 * `src/data/articles.ts` are written that way. A draft stays a draft until
 * someone sets it to Published.
 */
export const Article = ObjectSchema.create({
  name: 'blank_article',
  // Org-wide default (OWD), as on the companies and contacts: everyone in the
  // organization reads and edits every article. `private` makes them
  // owner-only until a permission grant or a sharing rule widens access:
  // https://objectstack.ai/docs/permissions/sharing-rules
  sharingModel: 'public_read_write',
  label: 'Article',
  pluralLabel: 'Articles',
  icon: 'book-open',
  color: 'amber',
  description: 'A help article: a how-to guide, a common question, or a reference page.',
  nameField: 'title',
  highlightFields: ['category', 'status', 'owner_id'],

  fields: {
    title: Field.text({
      label: 'Title',
      required: true,
      searchable: true,
      maxLength: 200,
    }),
    body: Field.markdown({
      label: 'Body',
    }),
    category: Field.select({
      label: 'Category',
      options: [
        { label: 'How-to', value: 'how_to', color: '#3B82F6' },
        { label: 'FAQ', value: 'faq', color: '#10B981' },
        { label: 'Reference', value: 'reference', color: '#8B5CF6' },
      ],
    }),
    status: Field.select({
      label: 'Status',
      options: [
        { label: 'Draft', value: 'draft', color: '#6B7280', default: true },
        { label: 'Published', value: 'published', color: '#10B981' },
      ],
    }),
  },

  // The one Details section of the record page and of the create and edit
  // form. A field shows on the form only once a section lists it.
  fieldGroups: [
    { key: 'basic', label: 'Article', fields: ['title', 'category', 'status', 'body'] },
  ],
});
