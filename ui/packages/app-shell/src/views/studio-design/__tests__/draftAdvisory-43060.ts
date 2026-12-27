// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An advisory finding a DRAFT write's 200 carries, and its toast as the
 * console's metadata client raises it (objectstack#43060). For the suites
 * whose client is a double: its `save` calls {@link raiseDraftAdvisory} where
 * the real client would, and `sonner` is the suite's own mock.
 */

import { toast } from 'sonner';
import { emitSaveAdvisories, type TranslateFn } from '../../../providers/saveAdvisoryToast';

export const DRAFT_ADVISORY = {
  rule: 'draft-advisory-43060',
  severity: 'warning' as const,
  path: 'x',
  where: 'item',
  message: 'the draft check has something to say',
  hint: 'look again',
};

/** The inline default with its holes filled, so a pin reads the words. */
export const advisoryT: TranslateFn = (_key, options) =>
  Object.entries(options ?? {}).reduce(
    (out, [k, v]) => out.split(`{{${k}}}`).join(String(v)),
    String(options?.defaultValue ?? ''),
  );

export function raiseDraftAdvisory(type: string, name: string): void {
  emitSaveAdvisories({ type, name, door: 'save', mode: 'draft', advisories: [DRAFT_ADVISORY] }, advisoryT, toast);
}
