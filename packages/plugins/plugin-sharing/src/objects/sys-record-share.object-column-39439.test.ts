// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { SysRecordShare } from './sys-record-share.object.js';
import { SysSharingRule } from './sys-sharing-rule.object.js';

/**
 * [#39439] Setup's share lists say which object each grant is about.
 *
 * A row on Setup → Record Shares read 「Nora West」 with nothing naming the
 * object it belongs to. `object_name` now declares the console's `object-ref`
 * face, which draws the object's icon and label in a list cell (never the
 * stored API name), and two views show it: `all_shares`, the view Setup's
 * `nav_record_shares` opens, right after the Record column, and `by_object`
 * first, the shape `sys_sharing_rule.by_object` ships.
 *
 * Pinned here:
 *  1. the face is declared, and it is the precedent's key on an object-name
 *     text column; the column keeps its stored shape;
 *  2. the two views show the column where the order says, and nowhere else;
 *  3. nothing else on those views moves: sorts, title, highlight strip, and
 *     no grouping on the column.
 */

type FieldDef = Record<string, unknown>;
type ViewDef = {
  columns?: ReadonlyArray<string | { field: string }>;
  sort?: ReadonlyArray<{ field: string; order?: string }>;
  grouping?: unknown;
};

const fields = SysRecordShare.fields as Record<string, FieldDef>;
const views = SysRecordShare.listViews as Record<string, ViewDef>;

function columnsOf(view: string): string[] {
  return (views[view]?.columns ?? []).map((c) => (typeof c === 'string' ? c : c.field));
}

describe('sys_record_share — an Object column drawn by the object-ref face (#39439)', () => {
  it('object_name declares the object-ref widget and stays a required text column', () => {
    expect(fields.object_name.widget).toBe('object-ref');
    expect(fields.object_name.type).toBe('text');
    expect(fields.object_name.required).toBe(true);
    expect(fields.object_name.referenceVia).toBeUndefined();
  });

  it('all_shares shows object_name right after record_id', () => {
    expect(columnsOf('all_shares')).toEqual([
      // `source_id` after `source` names the rule behind a rule grant (#39706).
      'record_id', 'object_name', 'recipient_type', 'recipient_id', 'access_level', 'source', 'source_id', 'created_at',
    ]);
  });

  it('by_object shows object_name first, as sys_sharing_rule.by_object does', () => {
    expect(columnsOf('by_object')).toEqual([
      'object_name', 'record_id', 'recipient_id', 'access_level', 'source', 'created_at',
    ]);
    expect((SysSharingRule.listViews as Record<string, ViewDef>).by_object.columns?.[0]).toBe('object_name');
  });

  it('only those two views show the column', () => {
    const showing = Object.keys(views).filter((v) => columnsOf(v).includes('object_name')).sort();
    expect(showing).toEqual(['all_shares', 'by_object']);
  });

  it('control: the sorts, title and highlight strip do not move, and no view groups on the column', () => {
    expect(views.all_shares.sort).toEqual([{ field: 'created_at', order: 'desc' }]);
    expect(views.by_object.sort).toEqual([{ field: 'object_name', order: 'asc' }, { field: 'created_at', order: 'desc' }]);
    expect(SysRecordShare.nameField).toBe('recipient_id');
    // `source_id` joined after `source` (#39706): a phone card names the rule.
    expect(SysRecordShare.highlightFields).toEqual(['recipient_id', 'access_level', 'source', 'source_id']);
    expect(Object.values(views).filter((v) => v.grouping !== undefined)).toEqual([]);
  });
});
