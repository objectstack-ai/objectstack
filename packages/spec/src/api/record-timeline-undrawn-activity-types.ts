// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The activity types the record page's stream draws no entry for, as a plain
 * list; the record-page read shapes are `./record-page.zod.ts`.
 *
 * Zod-free, so a browser's first load reads it without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

import type { SysActivityBuiltinType } from '../data/feed.zod';

/**
 * [#28737] The `sys_activity.type` values the record page's 动态 stream draws
 * no entry for: a comment and a mention are the discussion's own rows
 * (`sys_comment`), and a sign-in and a sign-out are account events, not the
 * record's. The one definition: the `timeline` part's count leaves these out,
 * and the console's activity reading (`ACTIVITY_TYPE_TO_FEED_TYPE`) maps
 * exactly these to no entry. Every other value, an author-extended one
 * included, is an entry.
 */
export const RECORD_TIMELINE_UNDRAWN_ACTIVITY_TYPES = [
  'commented',
  'mentioned',
  'login',
  'logout',
] as const satisfies readonly SysActivityBuiltinType[];
