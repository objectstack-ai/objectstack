// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A console block whose writes go through a fetch of its own, on a page drawn
 * by Studio's page editor: shown as on the page, and nothing in it can be
 * pressed (objectstack#46324). The editor's read-only data source and held
 * actions do not reach such a fetch, so the block is wrapped in this instead.
 * The app's Design mode holds it the same way and says so in one sentence
 * (objectstack#46474); in a preview inside that mode the preview's own words
 * stand. On the real page this is its children and nothing else.
 */

import type { ReactNode } from 'react';
import { usePreviewMode } from '@object-ui/react';
import { useDesignModeActive } from '../../layout/designMode.js';
import { DesignModeHeldNote } from '../../layout/DesignModePageHold.js';

export function HeldInPreview({ children }: { children: ReactNode }) {
  const previewing = usePreviewMode();
  const designing = useDesignModeActive();
  if (!previewing && !designing) return <>{children}</>;
  return (
    <>
      {!previewing && <DesignModeHeldNote />}
      <div inert data-testid={previewing ? 'held-in-preview' : 'held-in-design-mode'}>
        {children}
      </div>
    </>
  );
}
