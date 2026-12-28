// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a change to an app's permission set or position breaks, said where it
 * was saved (objectstack#45294). The adjustment doors answer the authoring
 * check's findings as a metadata save does (`advisories`), but they are called
 * without the metadata client that raises those as a toast. This raises the
 * same toast, through the same renderer.
 */

import { useCallback, useRef } from 'react';
import { toast } from 'sonner';
import type { RuntimeAuthoringIssue } from '@object-ui/data-objectstack';
import { useObjectTranslation } from '@object-ui/i18n';
import { emitSaveAdvisories, type TranslateFn } from '../../providers/saveAdvisoryToast.js';

/** The stored row a change writes: which type, and the set's or position's name. */
export type AnnounceAdjustmentAdvisories = (
  type: 'permission_extension' | 'position_extension',
  name: string,
  advisories: RuntimeAuthoringIssue[] | undefined,
) => void;

export function useAdjustmentAdvisories(): AnnounceAdjustmentAdvisories {
  const { t } = useObjectTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  return useCallback((type, name, advisories) => {
    if (!advisories?.length) return;
    emitSaveAdvisories({ type, name, mode: 'publish', door: 'save', advisories }, tRef.current as TranslateFn, toast);
  }, []);
}
