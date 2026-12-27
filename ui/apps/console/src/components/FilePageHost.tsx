// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Names the console's own page for one file, `/files/:fileId`, to every preview
 * under it (objectstack#46121), and says whether the screen carries the
 * watermark. The name, type and size travel in the fragment: the page needs them
 * to draw the file, and a fragment is not sent to the server.
 */

import { useMemo, type ReactNode } from 'react';
import { useHref } from 'react-router-dom';
import { useAuth } from '@object-ui/auth';
import { FilePreviewHostContext, type FilePreviewHost, type FilePreviewItem } from '@object-ui/fields';

/** What a file's page reads back from its fragment. */
export function fileFromFragment(id: string, hash: string): FilePreviewItem {
  const said = new URLSearchParams(hash.replace(/^#/, ''));
  const size = Number(said.get('size'));
  return {
    id,
    name: said.get('name') || id,
    mimeType: said.get('type') || undefined,
    size: size > 0 ? size : undefined,
  };
}

/** The server the console talks to; empty for the page's own origin. */
export const SERVER_URL = String(import.meta.env.VITE_SERVER_URL || '').replace(/\/$/, '');

/** The `sys_file` id a preview names: its own, or the one in this server's stable storage address. */
function fileIdOf(file: FilePreviewItem): string | undefined {
  if (file.id || !file.url) return file.id;
  try {
    const server = new URL(SERVER_URL || '/', window.location.href);
    const url = new URL(file.url, server);
    const inPath = url.origin === server.origin && /\/api\/v1\/storage\/files\/([^/]+)$/.exec(url.pathname);
    return inPath ? decodeURIComponent(inPath[1]!) : undefined;
  } catch {
    return undefined; // no address of ours
  }
}

export function FilePageHost({ children }: { children: ReactNode }) {
  const base = useHref('/files/');
  const marked = !!useAuth().session?.screenWatermark?.account;
  const host = useMemo<FilePreviewHost>(
    () => ({
      marked,
      pageHref: (file) => {
        const id = fileIdOf(file);
        if (!id) return undefined;
        const says = new URLSearchParams({ name: file.name });
        if (file.mimeType) says.set('type', file.mimeType);
        if (file.size) says.set('size', String(file.size));
        return `${base.replace(/\/*$/, '/')}${encodeURIComponent(id)}#${says}`;
      },
    }),
    [base, marked],
  );
  return <FilePreviewHostContext.Provider value={host}>{children}</FilePreviewHostContext.Provider>;
}
