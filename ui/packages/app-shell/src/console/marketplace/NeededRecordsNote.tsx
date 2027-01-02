// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The records a package brings in any case, with how many and for which
 * objects, before the install (objectstack#48059): a package marks the data of
 * its own objects the app needs (`sample: false`), and an install without the
 * sample data loads it too. Drawn by the local install's confirm and, for
 * an unmanaged copy, by the hosted install dialog, beside the choice of sample data. Nothing is drawn
 * for a package without such data.
 */

import { useObjectTranslation } from '@object-ui/i18n';
import { neededRecordsIn, type InstallPreview } from './installPreview.js';

export function NeededRecordsNote({
  preview,
  locale,
}: {
  preview: InstallPreview | null | undefined;
  /** The language the data loads in; `undefined` while it is not known. */
  locale?: string | null;
}) {
  const { t, language } = useObjectTranslation();
  const needed = preview ? neededRecordsIn(preview, locale, language) : [];
  if (needed.length === 0) return null;
  const total = needed.reduce((sum, { count }) => sum + count, 0);
  const shown = (count: number, atMost: boolean) => (atMost ? t('marketplace.install.preview.atMost', { count }) : String(count));
  return (
    <p className="text-sm text-muted-foreground" data-testid="install-needed-records">
      {t('marketplace.install.preview.neededRecords', {
        total: shown(total, needed.some(({ atMost }) => atMost)),
        objects: needed.map(({ label, count, atMost }) => `${label} (${shown(count, atMost)})`).join(', '),
      })}
    </p>
  );
}
