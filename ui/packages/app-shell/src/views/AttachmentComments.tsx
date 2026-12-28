// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One attachment's comments, in the file preview's side panel
 * (objectstack#46129): the record page's comment panel on a computer, its
 * comments page on a phone, over the discussion of the `sys_attachment` row.
 *
 * Whoever can read the attachment reads and writes here (the server asks the
 * attachment, whose own read gate asks the record). Whoever may edit the
 * RECORD moderates, so that verdict is asked of the record and not of the
 * attachment row.
 *
 * Loaded only when the panel is first opened: the attachments panel is in the
 * console's first load, and the comment surfaces are not.
 */

import { useMemo, useState } from 'react';
import { CommentMarkContext, CommentsPage, CommentsPanel } from '@object-ui/plugin-detail';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { useMetadata } from '@object-ui/react';
import type { ConfirmationHandler } from '@object-ui/core';
import type { TranslateFn } from '@object-ui/i18n';
import type { DataSource, FeedItem } from '@object-ui/types';
import type { AttachmentVersion } from './AttachmentVersionDialogs.js';
import { readObjectsByName } from '../hooks/useObjectPresence.js';
import { useMentionRoster, ViewRecordDiscussion, type ViewCommentsUser } from './objectViewCommentsShared.js';

const COMMENT_OBJECTS = ['sys_comment', 'sys_comment_reaction'];

export interface AttachmentCommentsProps {
  attachmentId: string;
  /** The file's name: what the phone page's back button returns to. */
  fileName: string;
  /** The record the file is on. */
  parentObject: string;
  parentId: string;
  dataSource: DataSource;
  currentUser: ViewCommentsUser;
  confirmHandler: ConfirmationHandler;
  t: TranslateFn;
  /** Drawn over the file (a phone): the comments page, with its way back. */
  overFile: boolean;
  /** The thread (and the comment in it) a link opened the file at. */
  focusThreadId?: string | null;
  focusCommentId?: string | null;
  /** The file's versions, when it has more than one: an earlier comment names the one it was written on. */
  versions?: AttachmentVersion[];
  onClose: () => void;
}

/**
 * The version that was current when `writtenAt` was: the latest one not added
 * after it. `undefined` for the version that is current now, and for a comment
 * older than every version still kept.
 */
export function versionAtTime(versions: AttachmentVersion[], writtenAt: string | undefined): number | undefined {
  const written = Date.parse(writtenAt ?? '');
  const added = (version: AttachmentVersion) => Date.parse(version.uploadedAt ?? '');
  let at: AttachmentVersion | undefined;
  for (const version of versions) {
    if (added(version) <= written && (!at || version.versionNumber > at.versionNumber)) at = version;
  }
  return at?.current ? undefined : at?.versionNumber;
}

export default function AttachmentComments({
  attachmentId,
  fileName,
  parentObject,
  parentId,
  dataSource,
  currentUser,
  confirmHandler,
  t,
  overFile,
  focusThreadId = null,
  focusCommentId = null,
  versions,
  onClose,
}: AttachmentCommentsProps) {
  // The write gates read these two objects' policies, and no other object's.
  const objects = readObjectsByName(useMetadata(), COMMENT_OBJECTS);
  const authFetch = useMemo(() => createAuthenticatedFetch(), []);
  const roster = useMentionRoster(dataSource, currentUser);
  const [threadId, setThreadId] = useState<string | null>(focusThreadId);
  const markOf = useMemo(
    () => (item: FeedItem) => {
      const version = versions && versionAtTime(versions, item.createdAt);
      return version ? t('detail.attachmentVersion', { defaultValue: 'Version {{version}}', version }) : undefined;
    },
    [versions, t],
  );
  return (
    <CommentMarkContext.Provider value={markOf}>
    <ViewRecordDiscussion
      dataSource={dataSource}
      objectName="sys_attachment"
      recordId={attachmentId}
      verdictObjectName={parentObject}
      verdictRecordId={parentId}
      composes
      objects={objects}
      currentUser={currentUser}
      confirmHandler={confirmHandler}
      authFetch={authFetch}
      roster={roster}
      t={t}
    >
      {(engage) =>
        overFile ? (
          <CommentsPage
            threadId={threadId}
            focusCommentId={threadId === focusThreadId ? focusCommentId : null}
            onOpenThread={setThreadId}
            onBack={() => (threadId ? setThreadId(null) : onClose())}
            backLabel={fileName}
            onEngage={engage}
          />
        ) : (
          <div className="h-full" onPointerEnter={engage} onFocusCapture={engage}>
            <CommentsPanel onClose={onClose} focusThreadId={focusThreadId} focusCommentId={focusCommentId} />
          </div>
        )
      }
    </ViewRecordDiscussion>
    </CommentMarkContext.Provider>
  );
}
