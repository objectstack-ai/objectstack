// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { groupNotifications } from '../layout/inboxGrouping.js';
import { useMetadata } from '../providers/MetadataProvider.js';
import { useSharedInboxFeed, useSharedPendingApprovalRequests } from './sharedUserFeeds.js';
import { useApprovalsServed } from './useApprovalsServed.js';

/** What waits for this person. */
export interface WaitingCounts {
  /** Unread notifications, repeats of one topic counted once, as the inbox lists them. */
  unread: number;
  /** Approvals waiting for them; `null` where the runtime serves none. */
  approvals: number | null;
}

/**
 * The two counts of the home's menu and of the home key's dot
 * (objectstack#46560), from the shared feeds: however many places show them,
 * each is asked for once. Nothing is asked while no caller is `enabled`.
 */
export function useWaitingCounts(enabled: boolean): WaitingCounts {
  const { apps } = useMetadata();
  const { value: messages } = useSharedInboxFeed({ enabled });
  const { value: approvals } = useSharedPendingApprovalRequests({ enabled });
  const approvalsServed = useApprovalsServed(apps ?? []);
  return {
    unread: enabled ? groupNotifications(messages).filter((topic) => topic.unreadCount > 0).length : 0,
    approvals: approvalsServed ? approvals.total : null,
  };
}
