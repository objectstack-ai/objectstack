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

/** The `sys_file` id a preview names: its own, or the one in a stable storage address. */
function fileIdOf(file: FilePreviewItem): string | undefined {
  const inUrl = /\/api\/v1\/storage\/files\/([^/?#]+)$/.exec(file.url ?? '')?.[1];
  return file.id ?? (inUrl && decodeURIComponent(inUrl));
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
