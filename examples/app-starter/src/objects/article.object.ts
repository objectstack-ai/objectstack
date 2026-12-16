// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * A help article — a how-to guide, an answer to a common question, or a
 * reference page — written in Markdown.
 *
 * `body` opens with the article's title as a `#` heading, then one `##`
 * section per topic, each with its own text: the seed articles in
 * `src/data/articles.ts` are written that way. A draft stays a draft until
 * someone sets it to Published.
 */
export const Article = ObjectSchema.create({
  name: 'biz_article',
  // Shared inside the organization, as the companies and contacts are.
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

  // The Details section of the record page and of the create and edit form,
  // then the body in a section of its own.
  fieldGroups: [
    { key: 'basic', label: 'Article', fields: ['title', 'category', 'status'] },
    { key: 'content', label: 'Body', fields: ['body'] },
  ],

  // The body is what a reader opens an article for, so the record page draws
  // it in a tab of its own, right after the overview. A long-text field gets a
  // tab only where the object declares one, as here.
  fieldTabs: [{ key: 'content', groups: ['content'] }],
});
