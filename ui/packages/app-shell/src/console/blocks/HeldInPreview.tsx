// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A console block whose writes go through a fetch of its own, on a page drawn
 * by Studio's page editor: shown as on the page, and nothing in it can be
 * pressed (objectstack#46324). The editor's read-only data source and held
 * actions do not reach such a fetch, so the block is wrapped in this instead.
 * On the real page this is its children and nothing else.
 */

import type { ReactNode } from 'react';
import { usePreviewMode } from '@object-ui/react';

export function HeldInPreview({ children }: { children: ReactNode }) {
  const previewing = usePreviewMode();
  if (!previewing) return <>{children}</>;
  return (
    <div inert data-testid="held-in-preview">
      {children}
    </div>
  );
}
