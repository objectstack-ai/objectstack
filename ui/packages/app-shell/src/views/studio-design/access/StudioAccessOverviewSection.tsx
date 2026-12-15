// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Studio → a package's Access group → 访问总览 (objectstack#41283, epic
 * objectstack#41276 phase 1; mockup `ao`): the open package's objects, who can
 * use each once the package is installed, and who sees its records by
 * default.
 *
 *  - 谁能用: the package's positions the server says read the object
 *    (`describeAccessOverview`, objectstack#41282, admitted to studio.access
 *    holders), each a link to its 能做什么 tab; 建议给全体成员 when a set the
 *    package suggests reads it; 仅管理员 when neither. The rows are
 *    `studioAccessOverviewModel.ts`'s.
 *  - 默认谁能看到记录: the object's declared default; 修改 opens the
 *    package's record-sharing page on that object, which saves a draft
 *    published with the package (`PackageOwdOverviewPanel`), so this page
 *    keeps no second editor.
 *  - Read-only packages say why on the section's read-only line and offer no
 *    修改; nothing links to Setup (the card's rule).
 */

import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  Badge,
  Button,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@object-ui/components';
import { useAdapter } from '@object-ui/react';
import type { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { useMetadataType } from '../../../providers/MetadataProvider.js';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import { failureText } from '../../setup/positions/positionWhat.js';
import { studioOwdOverviewPath } from '../studioAddress.js';
import { studioAccessPositionPath } from './studioAccessAddress.js';
import { useStudioAccessCopy } from './studioAccessCopy.js';
import { accessLabelOf } from './studioAccessModel.js';
import { studioAccessOverviewRows, type StudioAccessOverviewAnswer } from './studioAccessOverviewModel.js';
import { DraftChip, StudioAccessReadOnlyLine, useStudioAccessReadOnly } from './StudioAccessSetsSection.js';
import { readPackageItems, useStudioAccessSets, type StudioAccessItem } from './useStudioAccessSets.js';

export interface StudioAccessOverviewSectionProps {
  packageId: string;
  readOnly: boolean;
  publishNonce?: number;
}

type OverviewRead =
  | { state: 'loading' }
  | { state: 'ready'; value: StudioAccessOverviewAnswer }
  | { state: 'failed'; message: string };

type ObjectsRead = { state: 'loading' } | { state: 'ready'; items: StudioAccessItem[] } | { state: 'failed'; message: string };

export function StudioAccessOverviewSection({
  packageId,
  readOnly,
  publishNonce = 0,
}: StudioAccessOverviewSectionProps): React.ReactElement {
  const { c } = useStudioAccessCopy();
  const data = useStudioAccessSets(packageId, publishNonce);
  const reason = useStudioAccessReadOnly(packageId, readOnly);
  const client = useMetadataClient();
  const adapter = useAdapter() as ObjectStackAdapter | null;
  const [attempt, setAttempt] = React.useState(0);
  const [objects, setObjects] = React.useState<ObjectsRead>({ state: 'loading' });
  const [overview, setOverview] = React.useState<OverviewRead>({ state: 'loading' });

  React.useEffect(() => {
    let live = true;
    setObjects({ state: 'loading' });
    readPackageItems(client, 'object', packageId).then(
      (items) => live && setObjects({ state: 'ready', items }),
      (err: unknown) => live && setObjects({ state: 'failed', message: failureText(err) }),
    );
    return () => {
      live = false;
    };
  }, [client, packageId, publishNonce, attempt]);

  React.useEffect(() => {
    if (!adapter) return undefined;
    let live = true;
    setOverview({ state: 'loading' });
    adapter
      .getClient()
      .security.describeAccessOverview()
      .then(
        (value) => live && setOverview({ state: 'ready', value }),
        (err: unknown) => live && setOverview({ state: 'failed', message: failureText(err) }),
      );
    return () => {
      live = false;
    };
  }, [adapter, publishNonce, attempt]);

  // The served (translated) label wins over the authored one, as on the position's 能做什么 tab.
  const { items: servedObjects } = useMetadataType('object');
  const servedLabels = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const o of Array.isArray(servedObjects) ? servedObjects : []) {
      if (o && typeof o.name === 'string' && typeof o.label === 'string' && o.label) map.set(o.name, o.label);
    }
    return map;
  }, [servedObjects]);

  const rows = React.useMemo(
    () =>
      objects.state === 'ready'
        ? studioAccessOverviewRows(
            objects.items,
            data.positions,
            data.sets,
            overview.state === 'ready' ? overview.value : null,
          ).map((row) => ({ ...row, label: servedLabels.get(row.object) ?? row.label }))
        : [],
    [objects, data.positions, data.sets, overview, servedLabels],
  );
  const drafts = React.useMemo(
    () => new Set(objects.state === 'ready' ? objects.items.filter((o) => o.draft).map((o) => o.name) : []),
    [objects],
  );
  const positionsPending = data.positions.some((p) => p.draft);
  const loading = objects.state === 'loading' || data.loading || (adapter !== null && overview.state === 'loading');

  return (
    <div className="flex h-full min-h-0 flex-col overflow-auto" data-testid="studio-access-overview">
      <div className="px-4 pt-4 sm:px-6">
        <h1 className="text-lg font-semibold">{c('ov.title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{c('ov.subtitle')}</p>
      </div>
      <div className="space-y-3 p-4 sm:px-6">
        <StudioAccessReadOnlyLine reason={reason} />
        {loading ? (
          <div className="space-y-2" role="status" aria-label={c('loading')} data-testid="studio-access-overview-loading">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </div>
        ) : objects.state === 'failed' ? (
          <div className="space-y-2" role="alert" data-testid="studio-access-overview-error">
            <p className="text-sm text-destructive">{c('ov.loadFailed', { reason: objects.message })}</p>
            <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
              {c('retry')}
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground" data-testid="studio-access-overview-empty">
            {c('ov.empty')}
          </p>
        ) : (
          <>
            {overview.state === 'failed' && (
              <div className="flex flex-wrap items-center gap-2" role="alert" data-testid="studio-access-overview-refused">
                <p className="text-sm text-destructive">{c('ov.loadFailed', { reason: overview.message })}</p>
                <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
                  {c('retry')}
                </Button>
              </div>
            )}
            {positionsPending && (
              <p className="text-xs text-muted-foreground" data-testid="studio-access-overview-positions-pending">
                {c('ov.positionsPending')}
              </p>
            )}
            <div className="overflow-x-auto rounded-md border">
              <Table className="text-sm">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[22%] min-w-[9rem]">{c('ov.colObject')}</TableHead>
                    <TableHead className="min-w-[12rem]">{c('ov.colWho')}</TableHead>
                    <TableHead className="w-[32%] min-w-[11rem]">{c('ov.colRecords')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.object} data-object={row.object} data-testid="studio-access-overview-row">
                      <TableCell className="align-top font-medium">{row.label}</TableCell>
                      <TableCell className="align-top" data-testid="studio-access-overview-who">
                        {overview.state !== 'ready' ? null : row.unpublished ? (
                          <span className="text-xs text-muted-foreground" data-testid="studio-access-overview-unpublished">
                            {c('ov.unpublished')}
                          </span>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1">
                            {row.positions.map((p) => (
                              <Link key={p.name} to={studioAccessPositionPath(packageId, p.name, 'what')} data-position={p.name}>
                                <Badge variant="outline" className="font-normal">
                                  {accessLabelOf(p)}
                                </Badge>
                              </Link>
                            ))}
                            {row.suggested && (
                              <Badge variant="secondary" className="font-normal" data-testid="studio-access-overview-suggested">
                                {c('ov.suggested')}
                              </Badge>
                            )}
                            {row.positions.length === 0 && !row.suggested && (
                              <>
                                <Badge
                                  variant="outline"
                                  className="border-amber-300 bg-amber-50 font-normal text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200"
                                  data-testid="studio-access-overview-admin-only"
                                >
                                  {c('ov.adminOnly')}
                                </Badge>
                                <span className="text-xs text-muted-foreground">{c('ov.adminOnlyHint')}</span>
                              </>
                            )}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="align-top" data-testid="studio-access-overview-records">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>{c(`owd.${row.sharingModel}`)}</span>
                          {drafts.has(row.object) && <DraftChip />}
                          {reason === null && (
                            <Button asChild size="sm" variant="outline" className="h-7 px-2 text-xs">
                              <Link
                                to={studioOwdOverviewPath(packageId, { object: row.object })}
                                data-testid="studio-access-overview-edit"
                              >
                                {c('ov.edit')}
                              </Link>
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <p className="text-xs text-muted-foreground">{c('ov.footer')}</p>
          </>
        )}
      </div>
    </div>
  );
}
