// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What Setup → Installed Apps draws of a package the server stores and has not
 * loaded (objectstack#46686): its status chip, in the list and in the detail
 * sheet, and the sheet's sentence on what brings it into use. Whether a row is
 * such a package is `packageNotLoaded`'s answer.
 */

import * as React from 'react';
import { Badge, cn } from '@object-ui/components';
import { RefusalMessage } from '../../components/RefusalMessage.js';
import type { PackageNotLoaded } from '../studio-design/packageNotLoaded.js';
import { t, useMetadataLocale } from './i18n.js';

/** The status chip: `info` for a package that waits, `danger` for a refused one. */
export function PackageNotLoadedBadge({ notLoaded }: { notLoaded: PackageNotLoaded }): React.ReactElement {
  const locale = useMetadataLocale();
  return (
    <Badge
      tone={notLoaded === 'waiting' ? 'info' : 'danger'}
      className="whitespace-nowrap"
      data-testid={`pkg-status-${notLoaded}`}
    >
      {t(`engine.packages.notLoaded.${notLoaded}`, locale)}
    </Badge>
  );
}

/**
 * The sheet's sentence, and under a refused package's the server's own reason
 * (`errorMessage` of `GET /packages/:id`; the list row carries none).
 */
export function PackageNotLoadedNotice({
  notLoaded,
  reason,
}: {
  notLoaded: PackageNotLoaded;
  reason?: string;
}): React.ReactElement {
  const locale = useMetadataLocale();
  return (
    <div
      className={cn(
        'mt-4 space-y-2 rounded-md px-3 py-2 text-sm',
        notLoaded === 'waiting' ? 'bg-info-subtle text-info-subtle-foreground' : 'bg-danger-subtle text-danger-subtle-foreground',
      )}
      role="status"
      data-testid="pkg-detail-not-loaded"
    >
      <p>{t(`engine.packages.notLoaded.${notLoaded}Detail`, locale)}</p>
      {notLoaded === 'refused' && reason ? (
        <div data-testid="pkg-detail-load-refusal">
          <p className="font-medium">{t('engine.packages.notLoaded.reason', locale)}</p>
          <RefusalMessage text={reason} />
        </div>
      ) : null}
    </div>
  );
}
