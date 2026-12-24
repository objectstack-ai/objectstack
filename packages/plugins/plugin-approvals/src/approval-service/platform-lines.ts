// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The lines the platform itself left on a request's timeline: the comments
 * with no actor (ADR-0118 D1) that took no slot either. A timeline holds people's comments as well, and
 * what one of those says decides nothing.
 *
 * A leaf module: it imports nothing from `../approval-service.ts`.
 */

import type { OverlapHost } from './overlapping-approvals.js';

/** How many lines are read of one timeline, the newest ones. */
const LINE_SCAN_LIMIT = 500;

/** The platform's lines on the timeline of `requestId`, newest first; only those that read `comment`, where it is given. */
export async function platformLines(host: OverlapHost, requestId: string, comment?: string): Promise<string[]> {
  const rows = await host.engine.find('sys_approval_action', {
    where: { request_id: requestId, action: 'comment', actor_id: null, acted_as: null,
      ...(comment === undefined ? {} : { comment }) },
    fields: ['id', 'comment', 'created_at'], orderBy: [{ field: 'created_at', order: 'desc' }],
    limit: comment === undefined ? LINE_SCAN_LIMIT : 1, context: host.systemContext,
  });
  return (Array.isArray(rows) ? rows : []).map((row) => String(row.comment ?? ''));
}
