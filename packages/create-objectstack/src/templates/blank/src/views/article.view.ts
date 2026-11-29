// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineView } from '@objectstack/spec';

/**
 * Article list view: a grid of every help article with its category and
 * status, the same view as the platform's Starter app. The menu's Articles
 * entry (`src/apps/main.app.ts`) opens it.
 *
 * No `form` here: the Console's create and edit form lays a record out by the
 * object's `fieldGroups` (`src/objects/article.object.ts`), and a declared
 * default form is not loaded there.
 */
const ArticleViews = defineView({
  list: {
    label: 'All Articles',
    type: 'grid',
    data: { provider: 'object', object: 'blank_article' },
    columns: [
      { field: 'title' },
      { field: 'category' },
      { field: 'status' },
    ],
  },
  listViews: {
    all: {
      label: 'All Articles',
      type: 'grid',
      data: { provider: 'object', object: 'blank_article' },
      columns: [
        { field: 'title' },
        { field: 'category' },
        { field: 'status' },
      ],
    },
  },
});

export default ArticleViews;
