// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// objectstack#39047 item 8 (ruling 7618467217): Setup's audit log opens on
// people's actions. A row a service or the system wrote (`user_id` null) is
// listed by the "All, including system events" view, the visible switch
// (ADR-0047 §3.4a deprecates the `userFilters` toggle). Nothing is deleted.
import { describe, expect, it } from 'vitest';
import { SysAuditLog } from './sys-audit-log.object.js';

type FilterNode = { field?: string; operator?: string; or?: FilterNode[] };
type ViewLike = { label?: string; filter?: FilterNode[] };
const views = (SysAuditLog as unknown as { listViews: Record<string, ViewLike> }).listViews;

describe('sys_audit_log — people first, system events one switch away', () => {
  it('the default view is declared first and keeps only rows with a user', () => {
    expect(Object.keys(views)[0]).toBe('recent');
    expect(views.recent.label).toBe("People's actions");
    expect(views.recent.filter).toContainEqual({ field: 'user_id', operator: 'is_not_null' });
  });

  it('the all-events view lists every row and says it includes system events', () => {
    expect(views.all_events.label).toBe('All, including system events');
    expect(views.all_events.filter).toBeUndefined();
  });
});
