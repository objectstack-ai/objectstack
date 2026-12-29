/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The list's Export entry for a reader who may give the export right but does
 * not hold it (objectstack#44901): drawn disabled, with one line that says why
 * and a link to where the right is given.
 *
 * Export is an opt-in grant no built-in permission set carries, so an
 * administrator of a new environment is offered none. Where that grant lives
 * is the host's to know: it hands the link (`ListView`'s `exportGrantLink`)
 * for a reader who may edit permission sets, and no link means no entry.
 */

import * as React from 'react';
import { Button, cn } from '@object-ui/components';
import { isObjectExportOffered, type SchemaLike } from '@object-ui/core';
import { Download } from 'lucide-react';

/** Where a reader gives the export right: the host's address, and its in-app navigation. */
export interface ExportGrantLink {
  href: string;
  onClick?: (event: React.MouseEvent) => void;
}

/**
 * Is the caller's export grant the ONE thing that closes this object's export?
 *
 * The verdict is `isObjectExportOffered`, asked twice: open for the object as
 * authored, closed for this caller's served operations. The server derives
 * `export` from `list` and the grant, so a served set that holds `list`
 * without `export` lacks the grant and nothing else. A set without `list` is
 * an object whose API serves no export to anyone; the grant would not open it,
 * and it answers `false`, as does an object the caller cannot read. No served
 * set, or an object definition still in flight, is no answer.
 */
export function isExportGrantMissing(
  objectDef: SchemaLike | null | undefined,
  effectiveApiOperations: readonly string[] | null | undefined,
  canRead: boolean,
): boolean {
  return !!objectDef
    && canRead
    && Array.isArray(effectiveApiOperations)
    && effectiveApiOperations.includes('list')
    && isObjectExportOffered(objectDef)
    && !isObjectExportOffered(objectDef, effectiveApiOperations);
}

/** The disabled Export entry, its reason in view, and the link that opens the permission sets. */
export function ExportGrantNotice({
  link,
  t,
  className,
}: {
  link: ExportGrantLink;
  t: (key: string) => string;
  className?: string;
}) {
  const reasonId = React.useId();
  return (
    <div className={cn('flex flex-col items-start', className)} data-testid="export-grant-notice">
      <Button
        variant="ghost"
        size="sm"
        className="h-7 px-2 text-xs max-sm:h-11"
        disabled
        aria-describedby={reasonId}
        data-testid="export-grant-entry"
      >
        <Download className="me-1.5 h-3.5 w-3.5" aria-hidden="true" />
        {t('list.export')}
      </Button>
      <p id={reasonId} className="px-2 text-xs leading-xs-prose text-muted-foreground" data-testid="export-grant-reason">
        {t('list.exportGrantNeeded')}
      </p>
      <Button asChild variant="link" size="sm" className="h-7 px-2 text-xs max-sm:h-11">
        <a href={link.href} onClick={link.onClick} aria-describedby={reasonId} data-testid="export-grant-link">
          {t('list.openPermissionSets')}
        </a>
      </Button>
    </div>
  );
}
