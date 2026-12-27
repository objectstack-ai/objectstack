// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Studio → a package's Access group → 权限集 (objectstack#41283, epic
 * objectstack#41276 phase 1, row U7; mockup `slist` and `set:<name>:<tab>`):
 * the open package's permission sets, and one set's page.
 *
 *  - Only the open package's sets (epic ruling: Studio shows the current
 *    package). The list says which of the package's own positions use each
 *    set and whether it is suggested for everyone; who actually holds a set
 *    after install is Setup's business, and nothing here links to Setup.
 *  - A change is a draft of the package's set, published with the package by
 *    the top bar's Publish (「发布后生效」), never live at once.
 *  - An installed package is read-only, said in one line; a package declared
 *    in code is read-only with a hint to change the code; a caller who may
 *    not author metadata sees the same pages with no write control and one
 *    line saying so. The server decides every write regardless.
 *  - A set this deployment customized (an override in the base's `.custom`
 *    pair, ADR-0146 D3) carries one line saying so; the page shows the
 *    package's original and offers no way to the customization.
 *
 * The set page is `StudioAccessSetPage.tsx`; the reads are
 * `useStudioAccessSets.ts`; the writes `studioAccessWrites.ts`.
 */

import * as React from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@object-ui/components';
import { toast } from 'sonner';
import { useCanAuthorMetadata } from '../../../hooks/useCanAuthorMetadata.js';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import { useWalledCatalogReadOnly } from '../../metadata-admin/catalog-scope.js';
import { HighPrivilegeTag } from '../../setup/permission-sets/permissionSetsUi.js';
import { isHighPrivilege } from '../../setup/permission-sets/permissionSetsModel.js';
import { refusalSentence } from '../../setup/positions/positionWrites.js';
import { customizationMarkOf } from '../customizationMarks.js';
import { fetchListedPackageManifests } from '../packages-io.js';
import type { StudioBaseCustomization } from '../StudioPillarKit.js';
import {
  STUDIO_ACCESS_NEW_PARAM,
  STUDIO_ACCESS_NEW_VALUE,
  STUDIO_ACCESS_SET_PARAM,
  studioAccessSetPath,
} from './studioAccessAddress.js';
import { useStudioAccessCopy, type StudioAccessC } from './studioAccessCopy.js';
import {
  accessDescriptionOf,
  accessLabelOf,
  accessSetSystemName,
  isSuggested,
  isValidSetName,
  orderAccessItems,
  packagePositionsUsing,
} from './studioAccessModel.js';
import { saveSetDraft, type StudioAccessType } from './studioAccessWrites.js';
import { StudioAccessSetPage } from './StudioAccessSetPage.js';
import { useStudioAccessSets, type StudioAccessSetsData } from './useStudioAccessSets.js';

export interface StudioAccessSetsSectionProps {
  packageId: string;
  /** The package's display name (「保存在「…」」). */
  packageName: string;
  /** The package's object-name namespace, the new set's system-name prefix. */
  namespace: string | null;
  /** The package is not writable here (installed, or declared in code). */
  readOnly: boolean;
  /** Bumped by the top bar's Publish: the section re-reads. */
  publishNonce?: number;
  /** Told when a write changed the package's drafts, so the top bar's count follows it. */
  onDraftSaved?: () => void;
  /** The read-only base's customization state, for the 「定制过」 line. */
  customization?: StudioBaseCustomization | null;
}

/**
 * Why the section offers no write, said in one line; `null` when it offers
 * writes. `walled`: the deployment's organization wall leaves the catalog to
 * the platform operator, so the server refuses this caller. `unread`: the package is read-only and whether it is declared in
 * code is still being read, so there is no write and no line yet.
 */
export type StudioAccessReadOnly = 'installed' | 'code' | 'viewer' | 'walled' | 'unread' | null;

/** The one read-only line, by reason; none while the reason is unread. */
export function readOnlyLineOf(reason: StudioAccessReadOnly, c: StudioAccessC): string | null {
  if (reason === 'installed') return c('ro.installed');
  if (reason === 'code') return c('ro.code');
  if (reason === 'viewer') return c('ro.viewer');
  if (reason === 'walled') return c('ro.walled');
  return null;
}

/**
 * Whether the listed package was declared in code (`source: 'code'`); `null`
 * while that is unread, `false` when the list could not be read.
 * objectstack#43261 — asked of a read-only package alone: `source` is on the
 * full package list only, and a writable package draws no line that needs it,
 * so it downloads none.
 */
function useDeclaredInCode(packageId: string, readOnly: boolean): boolean | null {
  const [read, setRead] = React.useState<{ packageId: string; declared: boolean } | null>(null);
  React.useEffect(() => {
    if (!readOnly) return undefined;
    let cancelled = false;
    const settle = (declared: boolean) => {
      if (!cancelled) setRead({ packageId, declared });
    };
    fetchListedPackageManifests().then(
      (listed) => settle(listed.get(packageId)?.source === 'code'),
      () => settle(false),
    );
    return () => {
      cancelled = true;
    };
  }, [packageId, readOnly]);
  return read?.packageId === packageId ? read.declared : null;
}

/** Why the open package's Access pages offer no write, or `null` when they do. */
export function useStudioAccessReadOnly(packageId: string, readOnly: boolean): StudioAccessReadOnly {
  const canAuthor = useCanAuthorMetadata();
  // Permission sets and positions stand behind the same wall, so one of the two answers for both.
  const walled = useWalledCatalogReadOnly('permission');
  const declaredInCode = useDeclaredInCode(packageId, readOnly);
  if (!readOnly) return walled ? 'walled' : canAuthor ? null : 'viewer';
  if (declaredInCode === null) return 'unread';
  return declaredInCode ? 'code' : 'installed';
}

/** Whether this deployment customized the package's item of `type` (an override in the base's pair). */
export function useCustomizedIn(
  type: StudioAccessType,
  packageId: string,
  customization: StudioBaseCustomization | null,
): (name: string) => boolean {
  return React.useCallback(
    (name: string): boolean => {
      const marks = customization?.marks;
      if (!marks || marks.status !== 'read') return false;
      return customizationMarkOf({ type, name, packageId }, marks.index) === 'customized';
    },
    [type, customization, packageId],
  );
}

export function StudioAccessReadOnlyLine({ reason }: { reason: StudioAccessReadOnly }): React.ReactElement | null {
  const { c } = useStudioAccessCopy();
  const line = readOnlyLineOf(reason, c);
  if (!line) return null;
  return (
    <div className="rounded-md border bg-muted/60 px-3 py-2 text-sm text-muted-foreground" data-testid="studio-access-read-only" data-reason={reason}>
      {line}
    </div>
  );
}

/**
 * Whether a list's create dialog is open, held in the address, so a link or an
 * "All types" create opens it. Offered only where the list offers New.
 */
export function useAccessCreateDialog(offered: boolean): [open: boolean, setOpen: (open: boolean) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const setOpen = (open: boolean) =>
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (open) next.set(STUDIO_ACCESS_NEW_PARAM, STUDIO_ACCESS_NEW_VALUE);
        else next.delete(STUDIO_ACCESS_NEW_PARAM);
        return next;
      },
      { replace: true },
    );
  return [offered && searchParams.get(STUDIO_ACCESS_NEW_PARAM) === STUDIO_ACCESS_NEW_VALUE, setOpen];
}

export function DraftChip(): React.ReactElement {
  const { c } = useStudioAccessCopy();
  return (
    <Badge
      variant="outline"
      className="whitespace-nowrap border-transparent bg-amber-50 text-[11px] font-normal text-amber-800 dark:bg-amber-950 dark:text-amber-200"
      data-testid="studio-access-draft-chip"
    >
      {c('draft')}
    </Badge>
  );
}

export function StudioAccessSetsSection({
  packageId,
  packageName,
  namespace,
  readOnly,
  publishNonce = 0,
  onDraftSaved,
  customization = null,
}: StudioAccessSetsSectionProps): React.ReactElement {
  const data = useStudioAccessSets(packageId, publishNonce);
  const reason = useStudioAccessReadOnly(packageId, readOnly);
  const [searchParams] = useSearchParams();
  const open = searchParams.get(STUDIO_ACCESS_SET_PARAM);
  const customizedIn = useCustomizedIn('permission', packageId, customization);
  if (open) {
    return (
      <StudioAccessSetPage
        key={`${packageId}:${open}`}
        packageId={packageId}
        name={open}
        data={data}
        readOnlyReason={reason}
        customized={customizedIn(open)}
        onDraftSaved={onDraftSaved}
        publishNonce={publishNonce}
      />
    );
  }
  return (
    <StudioAccessSetsList
      packageId={packageId}
      packageName={packageName}
      namespace={namespace}
      data={data}
      readOnlyReason={reason}
      customizedIn={customizedIn}
      onDraftSaved={onDraftSaved}
    />
  );
}

function StudioAccessSetsList({
  packageId,
  packageName,
  namespace,
  data,
  readOnlyReason,
  customizedIn,
  onDraftSaved,
}: {
  packageId: string;
  packageName: string;
  namespace: string | null;
  data: StudioAccessSetsData;
  readOnlyReason: StudioAccessReadOnly;
  customizedIn: (name: string) => boolean;
  onDraftSaved?: () => void;
}): React.ReactElement {
  const { c } = useStudioAccessCopy();
  const navigate = useNavigate();
  const [creating, setCreating] = useAccessCreateDialog(readOnlyReason === null);
  const sets = React.useMemo(() => orderAccessItems(data.sets), [data.sets]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-auto" data-testid="studio-access-sets">
      <div className="flex flex-wrap items-start gap-2 px-4 pt-4 sm:px-6">
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-semibold">{c('sets.title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{c('sets.subtitle')}</p>
        </div>
        {readOnlyReason === null && (
          <Button size="sm" variant="outline" onClick={() => setCreating(true)} data-testid="studio-access-set-new">
            {c('sets.new')}
          </Button>
        )}
      </div>
      <div className="space-y-3 p-4 sm:px-6">
        <StudioAccessReadOnlyLine reason={readOnlyReason} />
        {data.loading ? (
          <div className="space-y-2" role="status" aria-label={c('loading')} data-testid="studio-access-sets-loading">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </div>
        ) : data.error !== null ? (
          <div className="space-y-2" role="alert" data-testid="studio-access-sets-error">
            <p className="text-sm text-destructive">{c('loadFailed', { reason: data.error })}</p>
            <Button size="sm" variant="outline" onClick={() => void data.refresh()}>
              {c('retry')}
            </Button>
          </div>
        ) : sets.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground" data-testid="studio-access-sets-empty">
            {c('sets.empty')}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <Table className="text-sm">
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-[12rem]">{c('sets.colSet')}</TableHead>
                  <TableHead>{c('sets.colPositions')}</TableHead>
                  <TableHead className="whitespace-nowrap">{c('sets.colSuggest')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sets.map((set) => {
                  const used = packagePositionsUsing(set.name, data.positions);
                  const description = accessDescriptionOf(set);
                  const to = studioAccessSetPath(packageId, set.name);
                  return (
                    <TableRow
                      key={set.name}
                      data-set={set.name}
                      data-testid="studio-access-set-row"
                      className="cursor-pointer"
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('a')) return;
                        navigate(to);
                      }}
                    >
                      <TableCell className="align-top">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Link to={to} className="font-medium hover:underline" data-testid="studio-access-set-link">
                            {accessLabelOf(set)}
                          </Link>
                          {isHighPrivilege(set.body, data.declaredCapabilities) && <HighPrivilegeTag />}
                          {set.draft && <DraftChip />}
                        </div>
                        {description && <div className="text-xs text-muted-foreground">{description}</div>}
                        {customizedIn(set.name) && (
                          <div className="text-xs text-muted-foreground" data-testid="studio-access-set-customized">
                            {c('sets.customized')}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="align-top">
                        {used.length === 0 ? (
                          <span className="text-xs text-muted-foreground">{c('sets.unused')}</span>
                        ) : (
                          used.map((p) => accessLabelOf(p)).join('、')
                        )}
                      </TableCell>
                      <TableCell className="align-top">
                        {isSuggested(set.body) ? (
                          <Badge
                            variant="outline"
                            className="border-transparent bg-emerald-50 text-[11px] font-normal text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                            data-testid="studio-access-set-suggested"
                          >
                            {c('sets.suggested')}
                          </Badge>
                        ) : (
                          <span className="text-muted-foreground">{c('sets.none')}</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
      {creating && (
        <NewAccessItemDialog
          type="permission"
          packageId={packageId}
          packageName={packageName}
          namespace={namespace}
          taken={new Set(data.sets.map((s) => s.name))}
          onClose={() => setCreating(false)}
          onCreated={async (name) => {
            // Closed before the item opens, so Back finds the list and not the dialog.
            setCreating(false);
            onDraftSaved?.();
            await data.refresh();
            navigate(studioAccessSetPath(packageId, name));
          }}
        />
      )}
    </div>
  );
}

/**
 * 新建权限集 / 新建岗位 (mockup `newSet`, `newPos`): name, description, the
 * system name folded away; saved as a draft of the package.
 */
export function NewAccessItemDialog({
  type,
  packageId,
  packageName,
  namespace,
  taken,
  onClose,
  onCreated,
}: {
  type: StudioAccessType;
  packageId: string;
  packageName: string;
  namespace: string | null;
  taken: ReadonlySet<string>;
  onClose: () => void;
  onCreated: (name: string) => void | Promise<void>;
}): React.ReactElement {
  const { c } = useStudioAccessCopy();
  const client = useMetadataClient();
  const position = type === 'position';
  const [label, setLabel] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [key, setKey] = React.useState('');
  const [keyTouched, setKeyTouched] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [random] = React.useState(() => Math.random());
  const systemName = keyTouched ? key : accessSetSystemName(label, namespace, () => random, position ? 'position_' : 'permset_');
  const isTaken = taken.has(systemName.trim());

  async function create() {
    const name = systemName.trim();
    if (!label.trim()) {
      setError(c('new.nameRequired'));
      return;
    }
    if (!isValidSetName(name)) {
      setError(c('new.systemNameInvalid'));
      return;
    }
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = position
      ? { name, label: label.trim(), permissionSets: [] }
      : { name, label: label.trim(), objects: {} };
    if (description.trim()) body.description = description.trim();
    const outcome = await saveSetDraft(client, { name, packageId, body, pin: null, create: true, type });
    setBusy(false);
    if (outcome.kind === 'refused') {
      setError(c('save.failed', { reason: refusalSentence(outcome.error) }));
      return;
    }
    toast.success(c(position ? 'pos.created' : 'new.created', { label: label.trim() }));
    await onCreated(name);
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="studio-access-new-dialog" data-type={type}>
        <DialogHeader>
          <DialogTitle>{c(position ? 'pos.new' : 'new.title')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="studio-access-new-label">{c('new.name')}</Label>
            <Input
              id="studio-access-new-label"
              autoFocus
              value={label}
              placeholder={c(position ? 'pos.namePlaceholder' : 'new.namePlaceholder')}
              onChange={(e) => setLabel(e.target.value)}
              data-testid="studio-access-new-label"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="studio-access-new-description">{c('new.description')}</Label>
            <Input
              id="studio-access-new-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              data-testid="studio-access-new-description"
            />
          </div>
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground" data-testid="studio-access-new-system-name">
              {c('new.systemName', { key: systemName })}
            </summary>
            <Input
              className="mt-1 font-mono text-xs"
              value={systemName}
              onChange={(e) => {
                setKeyTouched(true);
                setKey(e.target.value);
              }}
              aria-label={c('new.systemName', { key: '' }).trim()}
              data-testid="studio-access-new-key"
            />
          </details>
          {isTaken && (
            <p className="text-xs text-destructive" data-testid="studio-access-new-taken">
              {c('new.taken', { key: systemName.trim() })}
            </p>
          )}
          <p className="text-xs text-muted-foreground">{c('new.where', { pkg: packageName })}</p>
          {error && (
            <p className="text-sm text-destructive" role="alert" data-testid="studio-access-new-error">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" disabled={busy} onClick={onClose}>
            {c('new.cancel')}
          </Button>
          <Button size="sm" disabled={busy || isTaken} onClick={() => void create()} data-testid="studio-access-new-create">
            {c('new.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
