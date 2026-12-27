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

import { useEffect, useMemo } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { FilePreviewDialog } from '@object-ui/fields';
import { fileFromFragment } from '../components/FilePageHost';

const SERVER_URL = String(import.meta.env.VITE_SERVER_URL || '').replace(/\/$/, '');
const stay = () => undefined;

export default function FilePage() {
  const { fileId = '' } = useParams();
  const { hash } = useLocation();
  const files = useMemo(() => {
    const file = fileFromFragment(fileId, hash);
    return [{ ...file, url: `${SERVER_URL}/api/v1/storage/files/${encodeURIComponent(fileId)}` }];
  }, [fileId, hash]);
  // The session's headers go to the server alone, never to the signed address of the bytes.
  const fetchImpl = useMemo(
    () => createAuthenticatedFetch({ sameOriginOnly: true, trustedOrigin: SERVER_URL || undefined }) as typeof fetch,
    [],
  );
  const { name } = files[0]!;
  useEffect(() => {
    const before = document.title;
    document.title = name;
    return () => {
      document.title = before;
    };
  }, [name]);
  return <FilePreviewDialog files={files} index={0} open page onOpenChange={stay} fetchImpl={fetchImpl} />;
}
