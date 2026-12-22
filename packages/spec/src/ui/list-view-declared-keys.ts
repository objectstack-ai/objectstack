// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Every key `ListViewSchema` declares, as a zod-free list (#40029), in
 * declaration order: what `Object.keys(ListViewSchema.shape)` answers.
 *
 * For a browser consumer that narrows a list view draft to the keys its body
 * may carry (the console's view saves) without the view schema graph.
 * `@objectstack/spec/browser-safe` serves it.
 *
 * ⛔ Not a second declaration of the list view contract: `ListViewSchema` stays
 * the only place a key is declared, and `list-view-declared-keys.test.ts` pins
 * this list equal to its shape's keys, so a key added to or removed from
 * `ListViewSchema` reds the pin until this list follows it.
 */
export const LIST_VIEW_DECLARED_KEYS: readonly string[] = Object.freeze([
  'name', 'label', 'type', 'data', 'columns', 'filter', 'sort', 'searchableFields',
  'filterableFields', 'userFilters', 'resizable', 'compactToolbar', 'selection', 'navigation',
  'pagination', 'kanban', 'calendar', 'gantt', 'gallery', 'timeline', 'chart', 'map', 'tree',
  'timesheet', 'pageName', 'description', 'sharing', 'requiredPermissions', 'rowHeight',
  'grouping', 'rowColor', 'hiddenFields', 'fieldOrder', 'rowActions', 'bulkActions',
  'bulkActionDefs', 'conditionalFormatting', 'inlineEdit', 'exportOptions', 'userActions',
  'appearance', 'tabs', 'addRecord', 'showRecordCount', 'allowPrinting', 'emptyState', 'aria',
]);
