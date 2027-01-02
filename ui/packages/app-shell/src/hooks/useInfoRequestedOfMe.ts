// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47919 — the signed-in user's own approval requests that wait for
 * their answer: an approver asked for more information, and the submitter has
 * not replied yet.
 *
 * The server marks such a request (`sys_approval_request.info_requested_at`),
 * and the read is the object's own list: the caller's pending requests that
 * carry the mark, the latest question first. What the approvals service alone
 * resolves, the title of the record, is read per listed request, so an empty
 * answer, the usual one, costs one small request.
 *
 * Nothing is asked for a caller whose loaded permissions refuse the object, and
 * a deployment without approvals answers that the object is missing: nothing
 * waits there.
 */

import { useAuth } from '@object-ui/auth';
import { usePermissions } from '@object-ui/permissions';
import { useObjectTranslation } from '@object-ui/i18n';
import { useAdapter } from '../providers/AdapterProvider.js';
import {
  SharedFeed,
  adapterKey,
  fetchApprovalRequest,
  isMissingResource,
  languageKey,
  useSharedFeed,
  type PendingApprovalRequest,
  type SharedFeedSnapshot,
} from './sharedUserFeeds.js';

const REQUEST_OBJECT = 'sys_approval_request';
/** The rows Home lists; `total` counts them all. */
const LISTED = 3;
const POLL_MS = 60_000;

export interface InfoRequestedOfMe {
  requests: PendingApprovalRequest[];
  total: number;
}

const NONE: InfoRequestedOfMe = { requests: [], total: 0 };
// A reply sent in this tab is announced on the data bus, and takes the row away at once.
const feed = new SharedFeed<InfoRequestedOfMe>(NONE, POLL_MS, false, REQUEST_OBJECT);

/** The feed's snapshot; `readable` is false only when the loaded permissions refuse the object. */
export function useInfoRequestedOfMe(): SharedFeedSnapshot<InfoRequestedOfMe> & { readable: boolean } {
  const dataSource = useAdapter();
  const { user } = useAuth();
  const { language } = useObjectTranslation();
  const perms = usePermissions();
  const readable = !perms.isLoaded || perms.can(REQUEST_OBJECT, 'read');
  const userId = user?.id;
  const adapter = adapterKey(dataSource);
  const key = readable && adapter && userId ? languageKey(`${adapter}:${userId}`, language) : null;

  const snapshot = useSharedFeed(feed, key, async ({ markUnavailable, markFailed }) => {
    if (!dataSource || !userId) return undefined;
    try {
      const res = (await dataSource.find(REQUEST_OBJECT, {
        $filter: { submitter_id: userId, status: 'pending', info_requested_at: { $null: false } },
        $orderby: { info_requested_at: 'desc' },
        $top: LISTED,
      })) as { data?: unknown[]; total?: number } | undefined;
      const rows = (Array.isArray(res?.data) ? res.data : []) as Record<string, unknown>[];
      const requests = await Promise.all(
        rows.map(async (row): Promise<PendingApprovalRequest> => {
          const id = String(row.id);
          const asked = typeof row.info_requested_at === 'string' ? row.info_requested_at : undefined;
          const served = await fetchApprovalRequest(id);
          const title = typeof row.display_title === 'string' ? row.display_title : undefined;
          return { row, processLabel: title, ...served, id, createdAt: asked };
        }),
      );
      return { requests, total: Math.max(res?.total ?? 0, requests.length) };
    } catch (err: unknown) {
      if (isMissingResource(err)) markUnavailable();
      else markFailed();
      return undefined;
    }
  });
  return { ...snapshot, readable };
}

/** Test-only: forget what the feed holds. */
export function __resetInfoRequestedOfMe(): void {
  feed.reset();
}
