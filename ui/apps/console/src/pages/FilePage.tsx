// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * FilePage — `/files/:fileId`: one stored file filling the window, under the
 * console's session, permissions and screen watermark (objectstack#46121).
 *
 * The browser's own viewer has a download and a print of its own, and no
 * watermark lies over it. So a preview opened in a new tab comes here instead,
 * for a person who may view the file and not download it, and for everyone
 * while the screen is marked. It is the preview dialog, drawn as the page: what
 * it offers is the server's answer for this file, as in the dialog.
 */

import { useCallback, useEffect, useMemo } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { useObjectTranslation } from '@object-ui/i18n';
import {
  FilePreviewDialog,
  type FileLinkPurpose,
  type FilePreviewCopy,
  type FilePreviewGenerating,
  type FilePreviewItem,
} from '@object-ui/fields';
import { SERVER_URL, fileFromFragment } from '../components/FilePageHost';

const stay = () => undefined;

export default function FilePage() {
  const { fileId = '' } = useParams();
  const { hash } = useLocation();
  const { t } = useObjectTranslation();
  const denied = t('fields.filePreview.denied', { defaultValue: 'You do not have access to this file.' });
  const files = useMemo(() => {
    const file = fileFromFragment(fileId, hash);
    return [{ ...file, url: `${SERVER_URL}/api/v1/storage/files/${encodeURIComponent(fileId)}` }];
  }, [fileId, hash]);
  // The session's headers go to the server alone, never to the signed address of the bytes.
  const fetchImpl = useMemo(
    () => createAuthenticatedFetch({ sameOriginOnly: true, trustedOrigin: SERVER_URL || undefined }) as typeof fetch,
    [],
  );
  // One of the file's doors on the configured server, which need not be the
  // page's own origin; the link in its answer is made absolute the same way.
  const askDoor = useCallback(
    async (door: `/url?purpose=${FileLinkPurpose}` | '/preview/url'): Promise<FilePreviewCopy | FilePreviewGenerating> => {
      const res = await fetchImpl(`${SERVER_URL}/api/v1/storage/files/${encodeURIComponent(fileId)}${door}`);
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        // With no message, the dialog says that the preview could not be loaded.
        const message = res.status === 401 || res.status === 403 ? denied : undefined;
        throw Object.assign(new Error(message), { code: body?.error?.code });
      }
      const data = body?.data;
      return typeof data?.url === 'string' && data.url.startsWith('/') ? { ...data, url: `${SERVER_URL}${data.url}` } : data;
    },
    [denied, fetchImpl, fileId],
  );
  const resolveUrl = useCallback(
    async (_file: FilePreviewItem, _index: number, purpose: FileLinkPurpose = 'view') =>
      ((await askDoor(`/url?purpose=${purpose}`)) as FilePreviewCopy).url,
    [askDoor],
  );
  const resolvePreviewUrl = useCallback(() => askDoor('/preview/url'), [askDoor]);
  const { name } = files[0]!;
  useEffect(() => {
    const before = document.title;
    document.title = name;
    return () => {
      document.title = before;
    };
  }, [name]);
  return (
    <FilePreviewDialog
      files={files}
      index={0}
      open
      page
      onOpenChange={stay}
      fetchImpl={fetchImpl}
      resolveUrl={resolveUrl}
      resolvePreviewUrl={resolvePreviewUrl}
    />
  );
}
