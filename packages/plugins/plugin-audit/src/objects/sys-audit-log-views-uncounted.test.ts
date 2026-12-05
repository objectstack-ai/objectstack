// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39270 (ruling C) — the audit ledger's list views are never counted.
 *
 * The exact total of a ledger list is a `count(*)` over the whole filtered
 * table beside every window: seconds on a grown ledger, with the whole process
 * stalled on SQLite. Every declared view of `sys_audit_log` hides its record
 * count (`showRecordCount: false`) and declares no `pagination`, so the list
 * view loads it as it scrolls and sends the declined total (`count=false`);
 * a declared `pagination` would bring back the numbered pager, which reads the
 * total, and with it the count.
 */

import { describe, it, expect } from 'vitest';
import { SysAuditLog } from './index.js';

type View = { type?: string; showRecordCount?: boolean; pagination?: unknown };
const views = (SysAuditLog as unknown as { listViews: Record<string, View> }).listViews;

describe('sys_audit_log list views — scroll-loading, never counted', () => {
  it('declares views to check', () => {
    expect(Object.keys(views).length).toBeGreaterThan(0);
  });

  it.each(Object.entries(views))('`%s` is a grid that hides its count and declares no pagination', (_name, view) => {
    expect(view.type).toBe('grid');
    expect(view.showRecordCount).toBe(false);
    expect(view).not.toHaveProperty('pagination');
  });
});
