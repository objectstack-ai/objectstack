// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The lines the platform itself left on a request's timeline, told by the id
 * they are written with ({@link platformLineId}). A timeline holds people's
 * comments as well, and what one of those says decides nothing. A line that
 * names no person is not one of these for that: only the platform's own
 * writers mint the id, and a row keeps it for good.
 *
 * A leaf module: it imports nothing from `../approval-service.ts`.
 */

import { uid } from './ids.js';
import type { OverlapHost } from './overlapping-approvals.js';

const PLATFORM_LINE = 'aact_platform';

/** How many lines are read of one timeline, the newest ones. */
const LINE_SCAN_LIMIT = 500;

/** The id of a line the platform leaves and reads again. */
export const platformLineId = (): string => uid(PLATFORM_LINE);

/** The platform's lines on the timeline of `requestId`, newest first; only those that read `comment`, where it is given. */
export async function platformLines(host: OverlapHost, requestId: string, comment?: string): Promise<string[]> {
  const rows = await host.engine.find('sys_approval_action', {
    where: { request_id: requestId, action: 'comment', id: { $startsWith: `${PLATFORM_LINE}_` }, ...(comment === undefined ? {} : { comment }) },
    fields: ['id', 'comment', 'created_at'], orderBy: [{ field: 'created_at', order: 'desc' }],
    limit: comment === undefined ? LINE_SCAN_LIMIT : 1, context: host.systemContext,
  });
  return (Array.isArray(rows) ? rows : []).map((row) => String(row.comment ?? ''));
}
