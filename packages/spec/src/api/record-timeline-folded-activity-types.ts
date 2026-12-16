// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The activity types the record page's stream folds into a ledger entry, as
 * plain values; the record-page read shapes are `./record-page.zod.ts`.
 *
 * Zod-free, so a browser's first load reads them without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

import type { SysActivityBuiltinType } from '../data/feed.zod';

/**
 * [#28737] The `sys_activity.type` of an update, which steps aside in the
 * 动态 stream once the stream merges the record's field changes: the audit
 * entry says the same update with its before and after values, so an update
 * is one entry. Every update steps aside, the ones no audit entry pairs with
 * included; a create or a delete steps aside only where its audit entry pairs
 * with it (`RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES`).
 */
export const RECORD_TIMELINE_UPDATE_ACTIVITY_TYPE = 'updated' satisfies SysActivityBuiltinType;

/**
 * [#30343] Each ledger write action (`sys_audit_log.action`) and the
 * `sys_activity.type` the same action writes. The 动态 stream draws one action
 * that wrote both as ONE entry: the activity row, carrying the audit entry's
 * before and after values. The `timeline` count follows it: with any field
 * change counted, every `updated` row steps aside
 * (`RECORD_TIMELINE_UPDATE_ACTIVITY_TYPE`), and so do as many `created`
 * (`deleted`) rows as both the activity and the ledger hold for the record:
 * the fewer of its `created` (`deleted`) rows and its `create` (`delete`)
 * entries.
 */
export const RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES = {
  create: 'created',
  update: RECORD_TIMELINE_UPDATE_ACTIVITY_TYPE,
  delete: 'deleted',
} as const satisfies Readonly<Record<'create' | 'update' | 'delete', SysActivityBuiltinType>>;
