// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `PAGE_TABLE_BLOCK_TYPES` decides when a column page gets the 960px column
 * (ADR-0167 D2, objectstack#41435): a block that draws rows in columns and is
 * not in the set leaves its page at 720px. The set lives in
 * `@object-ui/components`, which loads no plugin, so this test reads it
 * against the registrations the console actually loads.
 *
 * Two directions:
 * - every key in the set is a registered (or lazily registered) block type;
 * - every registered key whose name says it may draw a table is either in the
 *   set or in `NOT_TABLES` below, with the reason it is not one. A new
 *   table-like block therefore fails here until someone decides it.
 */

import { describe, it, expect } from 'vitest';
import { ComponentRegistry } from '@object-ui/core';
import { PAGE_TABLE_BLOCK_TYPES } from '@object-ui/components';
// Module scope, not a hook: the registrations the set names (AGENTS.md §测试纪律).
import '@object-ui/components';
import '../register-plugins';
import '@object-ui/plugin-tree';
import '@object-ui/plugin-list';
import '@object-ui/app-shell';

/** The names that say a block may draw rows in columns. */
const TABLE_LIKE = /table|grid|pivot|tree|timesheet|report|line_items|related_list|list-view|^view:list$/i;

/** Table-like by name, judged not to be a table. */
const NOT_TABLES: Record<string, string> = {
  grid: 'the layout grid: places child blocks in columns, draws no rows',
  'ui:grid': 'the layout grid, namespaced',
  'tile-grid': 'product tiles in a grid, no rows or columns of data',
  'app-shell:tile-grid': 'product tiles, namespaced',
  'tree-view': 'an indented tree of labels, no columns',
  'ui:tree-view': 'an indented tree, namespaced',
  'field:grid': 'a form field widget drawn inside a form, not a page block',
};

describe('PAGE_TABLE_BLOCK_TYPES against the loaded registry (objectstack#41435)', () => {
  const known = new Set(ComponentRegistry.getKnownTypes());

  it('every key in the set is a registered block type', () => {
    const unregistered = [...PAGE_TABLE_BLOCK_TYPES].filter((type) => !known.has(type));
    expect(unregistered).toEqual([]);
  });

  it('every table-like registered key is either in the set or judged not a table', () => {
    const undecided = [...known]
      .filter((type) => TABLE_LIKE.test(type))
      .filter((type) => !PAGE_TABLE_BLOCK_TYPES.has(type) && !(type in NOT_TABLES))
      .sort();
    expect(undecided).toEqual([]);
  });

  it('no key is both a table and judged not one, and every exclusion is still registered', () => {
    expect(Object.keys(NOT_TABLES).filter((type) => PAGE_TABLE_BLOCK_TYPES.has(type))).toEqual([]);
    expect(Object.keys(NOT_TABLES).filter((type) => !known.has(type))).toEqual([]);
  });

  it('control: the probe sees the pivot and report blocks this card added', () => {
    for (const type of ['object-pivot', 'object-data-table', 'object-tree', 'report', 'object-timesheet']) {
      expect(known.has(type)).toBe(true);
      expect(PAGE_TABLE_BLOCK_TYPES.has(type)).toBe(true);
    }
  });
});
