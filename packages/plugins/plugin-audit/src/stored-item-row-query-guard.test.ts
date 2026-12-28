// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The query side of "handler source is served to authors" on the activity
 * stream and on the compliance ledger, as pure functions (`parent-field-query-guard.ts`): which conditions
 * can match a row written for a stored metadata item, and which columns of a
 * query the rule refuses a caller. The engine-level behaviour, on rows the
 * audit writer made, is `activity-stored-item-rows.integration.test.ts` and
 * `ledger-stored-item-rows.integration.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import { HANDLER_SOURCE_READ_CAPABILITIES } from '@objectstack/metadata-core';
import { STORED_METADATA_BODY_OBJECTS } from '@objectstack/spec/kernel';

import { LEDGER_AUDIT_CAPABILITY } from './audit-log-read-visibility.js';
import { SysAuditLog } from './objects/sys-audit-log.object.js';
import {
  ACTIVITY_QUERY_GUARD,
  AUDIT_LOG_QUERY_GUARD,
  reachesStoredMetadataRow,
  storedBodyCopyColumnsRefused,
  withheldSearchColumns,
} from './parent-field-query-guard.js';

const MEMBER = { userId: 'u_member', positions: ['org_member'] };
const ORG_ADMIN = { userId: 'u_admin', systemPermissions: ['setup.access', 'view_all_audit_log'] };
const predicate = (...columns: string[]) => ({ aggregate: [], predicate: columns });
const logger = { warn: () => undefined } as never;
const engine = {} as never;

describe('which conditions can match a row written for a stored metadata item', () => {
  it('none that pins the object to others by equality or by a list, at the root or under `$and`', () => {
    for (const where of [
      { object_name: 'task' },
      { object_name: { $eq: 'task' } },
      { object_name: { $in: ['task', 'account'] } },
      { $and: [{ object_name: 'task' }, { summary: { $contains: 'x' } }] },
      { $and: [{ $and: [{ object_name: { $in: ['task'] } }] }], record_id: 'r1' },
      // One conjunct that excludes them is enough, whatever the others say.
      { $and: [{ object_name: 'task' }, { object_name: 'sys_metadata' }] },
    ]) {
      expect(reachesStoredMetadataRow(where), JSON.stringify(where)).toBe(false);
    }
  });

  it('every other condition: no pin, a pin on the family, and a constraint that cannot be judged', () => {
    for (const where of [
      undefined,
      null,
      {},
      { record_id: 'r1' },
      ...[...STORED_METADATA_BODY_OBJECTS].map((object) => ({ object_name: object })),
      { object_name: { $in: ['task', 'sys_metadata'] } },
      { object_name: { $in: [] } },
      { object_name: { $in: ['task', 7] } },
      { object_name: { $ne: 'task' } },
      { object_name: { $nin: ['sys_metadata'] } },
      { object_name: { $eq: 'task', $ne: 'account' } },
      { object_name: { $contains: 'task' } },
      { object_name: 'SYS_METADATA' },
      { object_name: 'Task' },
      { object_name: 'task ' },
      { object_name: 7 },
      { $or: [{ object_name: 'task' }, { object_name: 'account' }] },
      { $not: { object_name: 'sys_metadata' } },
      { $and: [{ $or: [{ object_name: 'task' }] }] },
      [['object_name', '=', 'task']],
    ]) {
      expect(reachesStoredMetadataRow(where), JSON.stringify(where)).toBe(true);
    }
  });
});

describe('which columns of a query the rule refuses a caller', () => {
  const copies = ACTIVITY_QUERY_GUARD.storedBodyCopyColumns!;

  it('the activity stream names its copy columns among its guarded columns', () => {
    expect([...copies]).toEqual(['summary', 'metadata']);
    for (const column of copies) expect(ACTIVITY_QUERY_GUARD.columns).toContain(column);
  });

  it('the copy columns, by role, for a caller who is no author, when the query can match such a row', () => {
    for (const caller of [MEMBER, ORG_ADMIN, {}, undefined, null]) {
      expect(storedBodyCopyColumnsRefused(ACTIVITY_QUERY_GUARD, { object_name: 'sys_metadata' }, predicate('summary', 'record_label'), caller)).toEqual(predicate('summary'));
      expect(storedBodyCopyColumnsRefused(ACTIVITY_QUERY_GUARD, {}, { aggregate: ['metadata', 'changed_fields'], predicate: ['summary'] }, caller)).toEqual({
        aggregate: ['metadata'],
        predicate: ['summary'],
      });
    }
  });

  it('none for an author, for a query pinned to other objects, and for a query that names no copy column', () => {
    for (const capability of HANDLER_SOURCE_READ_CAPABILITIES) {
      const author = { userId: 'u_author', systemPermissions: [capability] };
      expect(storedBodyCopyColumnsRefused(ACTIVITY_QUERY_GUARD, {}, predicate('summary', 'metadata'), author)).toBeNull();
    }
    expect(storedBodyCopyColumnsRefused(ACTIVITY_QUERY_GUARD, { object_name: 'task' }, predicate('summary', 'metadata'), MEMBER)).toBeNull();
    expect(storedBodyCopyColumnsRefused(ACTIVITY_QUERY_GUARD, {}, predicate('record_label', 'changed_fields'), MEMBER)).toBeNull();
    expect(storedBodyCopyColumnsRefused(ACTIVITY_QUERY_GUARD, {}, predicate(), MEMBER)).toBeNull();
  });

  it('none on an object that declares no copy column', () => {
    const { storedBodyCopyColumns: _copies, ...plain } = AUDIT_LOG_QUERY_GUARD;
    expect(storedBodyCopyColumnsRefused(plain, {}, predicate('old_value', 'new_value'), MEMBER)).toBeNull();
  });
});

describe('the compliance ledger', () => {
  const sides = AUDIT_LOG_QUERY_GUARD.storedBodyCopyColumns!;
  const AUDITOR = { userId: 'u_auditor', systemPermissions: [LEDGER_AUDIT_CAPABILITY] };

  it('names the row before and after as its copy columns, among its guarded columns', () => {
    expect([...sides]).toEqual(['old_value', 'new_value']);
    for (const column of sides) expect(AUDIT_LOG_QUERY_GUARD.columns).toContain(column);
    expect(AUDIT_LOG_QUERY_GUARD.storedBodyCopyServedWholeTo).toBe(LEDGER_AUDIT_CAPABILITY);
  });

  it('refuses both to a caller who is neither an author nor a holder of its audit capability, when the query can match such a row', () => {
    for (const caller of [MEMBER, { userId: 'u_admin', systemPermissions: ['setup.access'] }, {}, undefined, null]) {
      expect(storedBodyCopyColumnsRefused(AUDIT_LOG_QUERY_GUARD, {}, predicate('old_value', 'new_value', 'action'), caller)).toEqual(predicate('old_value', 'new_value'));
      expect(storedBodyCopyColumnsRefused(AUDIT_LOG_QUERY_GUARD, { object_name: 'sys_metadata' }, { aggregate: ['new_value'], predicate: [] }, caller)).toEqual({
        aggregate: ['new_value'],
        predicate: [],
      });
    }
  });

  it('refuses neither to a holder of the audit capability, to an author, or for a query pinned to other objects', () => {
    expect(storedBodyCopyColumnsRefused(AUDIT_LOG_QUERY_GUARD, {}, predicate('old_value', 'new_value'), AUDITOR)).toBeNull();
    for (const capability of HANDLER_SOURCE_READ_CAPABILITIES) {
      const author = { userId: 'u_author', systemPermissions: [capability] };
      expect(storedBodyCopyColumnsRefused(AUDIT_LOG_QUERY_GUARD, {}, predicate('old_value', 'new_value'), author)).toBeNull();
    }
    expect(storedBodyCopyColumnsRefused(AUDIT_LOG_QUERY_GUARD, { object_name: 'task' }, predicate('old_value', 'new_value'), MEMBER)).toBeNull();
  });

  it('the audit capability is the ledger\'s alone: its holder is no author on the activity stream', () => {
    expect(ACTIVITY_QUERY_GUARD.storedBodyCopyServedWholeTo).toBeUndefined();
    expect(storedBodyCopyColumnsRefused(ACTIVITY_QUERY_GUARD, {}, predicate('summary'), AUDITOR)).toEqual(predicate('summary'));
  });

  it('none of its own list views asks by a copy column, so each stays answerable for every reader', () => {
    const named = new Set<string>();
    const collect = (node: unknown): void => {
      if (Array.isArray(node)) node.forEach(collect);
      else if (node && typeof node === 'object') {
        const record = node as Record<string, unknown>;
        if (typeof record.field === 'string') named.add(record.field);
        Object.values(record).forEach(collect);
      }
    };
    const views = Object.values((SysAuditLog as { listViews?: Record<string, { filter?: unknown; sort?: unknown }> }).listViews ?? {});
    expect(views.length).toBeGreaterThan(0);
    for (const view of views) collect([view.filter, view.sort]);
    // The default view does ask by the ledger's own notes column, which is why that column is not a copy column.
    expect(named).toContain('metadata');
    for (const column of sides) expect(named, column).not.toContain(column);
  });
});

describe('a search the server chooses the columns of', () => {
  const searchFields = ['summary', 'record_label', 'metadata', 'type'];
  const withheld = (where: unknown, context: unknown, security?: unknown) =>
    withheldSearchColumns(engine, ACTIVITY_QUERY_GUARD, security as never, { where, context, searchFields }, logger);

  it('leaves the copy columns out for a caller who is no author, with or without a security service', async () => {
    expect(await withheld({ object_name: 'sys_metadata' }, MEMBER)).toEqual(['summary', 'metadata']);
    expect(await withheld({}, ORG_ADMIN)).toEqual(['summary', 'metadata']);
  });

  it('leaves nothing out by this rule for an author, a system read, and a query pinned to other objects', async () => {
    expect(await withheld({}, { userId: 'u_author', systemPermissions: ['manage_metadata'] })).toBeUndefined();
    expect(await withheld({}, { isSystem: true })).toBeUndefined();
    expect(await withheld({ object_name: 'task' }, MEMBER)).toBeUndefined();
    expect(await withheld({}, undefined)).toBeUndefined();
  });

  it('adds what the field answer withholds of the other columns, in the guard\'s order', async () => {
    // A reader whose field answer cannot be had is withheld every guarded column the search resolved.
    const security = { getReadableFields: async () => undefined, getQueryableFields: async () => undefined };
    const all = await withheld({ object_name: 'task' }, MEMBER, security);
    expect(all).toEqual(['summary', 'record_label', 'metadata']);
    const reaching = await withheld({ object_name: 'sys_metadata' }, MEMBER, security);
    expect(reaching).toEqual(['summary', 'record_label', 'metadata']);
  });
});
