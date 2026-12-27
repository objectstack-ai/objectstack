// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → positions: one position's page (objectstack#41277; mockup
 * `pos:NAME:sets`): the header — back to the list, the label, its source and
 * people count, a line saying who maintains what — and the tab frame
 * (`positionTabs.tsx`), each tab at its own address below the position.
 *
 * An own position, for a caller who may author, carries Edit and, under More,
 * Delete (which confirms with the head count). An app's position the
 * organization adjusted (objectstack#41800, ADR-0168 D3.2) is marked
 * 「已调整」, and More offers 「对照应用默认」 (read-only) and, to a caller who
 * may adjust it, 「恢复为应用默认」, which deletes the pair's
 * `position_extension` row. Nothing on this page opens Studio (epic ruling of
 * 2026-12-14).
 */

import * as React from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Skeleton,
  cn,
} from '@object-ui/components';
import { ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import { sentenceGap, usePositionsCopy, type PositionsTableKey } from './positionsCopy.js';
import type { WordValues } from './setupAccessWords.js';
import {
  holderCountOf,
  isBuiltinIdentityPosition,
  isEditableSource,
  isEveryone,
  isGuest,
  isPlatformAdmin,
  supplementalSetName,
  type PositionSource,
  type ServedPosition,
} from './positionsModel.js';
import {
  useAdjustIo,
  AdjustedBadge,
  CompareWithAppDefaultDialog,
  SourceBadge,
  positionLabelOf,
  setLabelOf,
  positionAdjustState,
  usePositionSourceOf,
  usePositionsContext,
} from './positionsUi.js';
import { tabsFor } from './positionTabs.js';
import { AdministratorCapabilityNotice } from '@object-ui/fields';
import { setCarriesAdministratorCapability } from '../permission-sets/permissionSetAdjustment.js';
import { PositionFormDialog } from './PositionFormDialog.js';
import { ConfirmWriteDialog, usePositionImpactLabels } from './ConfirmWriteDialog.js';
import { HeldDeleteDialog } from './HeldDeleteDialog.js';
import { isInvitedInto } from './members/membersReads.js';
import { MEMBER_OBJECT, MEMBER_PAGE_SIZE, MEMBER_POSITION_FIELD, memberRowsOf, truncatedAnswer } from './members/membersModel.js';
import { deletePosition, draftUnreadableSentence, refusalSentence, restoreAppDefault } from './positionWrites.js';
import { overviewReturnOf } from './overviewReturn.js';
import { useShellSidebarExpandSlot } from '../../../layout/shellPageActionsSlot.js';
import { HeaderAssistantGroup } from '../HeaderAssistantGroup.js';
import { UpgradeNoticeBanner } from '../upgradeNotices/UpgradeNoticeBanner.js';

function introOf(
  position: ServedPosition,
  source: PositionSource,
  canWrite: boolean,
  c: ReturnType<typeof usePositionsCopy>['c'],
  adjustable = false,
): React.ReactNode {
  if (isEveryone(position.name)) return c('page.intro.everyone');
  if (isGuest(position.name)) return c('page.intro.guest');
  // Held through derived standing, so nobody here decides who holds it.
  if (isPlatformAdmin(position.name)) return c('page.intro.platformAdmin');
  // A caller who cannot write is not told it decides who holds a position, nor
  // that it can change all of it: the read-only banner above says the opposite.
  const intro =
    source.kind === 'app'
      ? c(adjustable ? 'page.intro.appAdjust' : canWrite ? 'page.intro.app' : 'page.intro.appReadOnly', { app: source.app })
      : source.kind === 'platform'
        ? c(
            !canWrite
              ? 'page.intro.platformReadOnly'
              : // An organization identity (owner, administrator, member,
                // external member) is held through each member's role and has
                // no Members tab (objectstack#42249), so the page does not say
                // the caller decides who holds it here: it names where a
                // member's role changes instead.
                isBuiltinIdentityPosition(position.name)
                ? 'page.intro.orgIdentity'
                : 'page.intro.platform',
          )
        : c(canWrite ? 'page.intro.own' : 'page.intro.ownReadOnly');
  // A description's closing full stop is dropped: the intro follows it after a dot.
  const description = typeof position.description === 'string' ? position.description.trim().replace(/[。.]+$/u, '') : '';
  if (!description) return intro;
  // The app wrote it, in its own language: its direction is its own, not the page's.
  return (
    <>
      <span dir="auto">{description}</span> · {intro}
    </>
  );
}

/**
 * The page's own addresses, absolute, read off the location: the position's
 * (`…/position/NAME`) and the list's (`…/position`). Relative links resolve
 * against a splat route's whole match, so they are not used here.
 */
/**
 * Join whole sentences into one paragraph the way the locale writes them
 * ({@link sentenceGap}). Empty parts are dropped.
 */
export function joinSentences(locale: string, sentences: readonly string[]): string {
  return sentences.filter(Boolean).join(sentenceGap(locale));
}

/**
 * The body of the restore-to-app-default confirm: what goes away, what comes
 * back, and who it reaches (`people` null when the count is unknown).
 */
export function restoreConfirmBody(
  { locale, c }: { locale: string; c: (key: PositionsTableKey, values?: WordValues) => string },
  { added, removed, people }: { added: number; removed: number; people: number | null },
): string {
  const who = people === null ? c('remove.whoUnknown') : c('remove.whoCount', { count: people });
  return joinSentences(locale, [
    added > 0 ? c('restore.dropAdded', { count: added }) : '',
    removed > 0 ? c('restore.bringBack', { count: removed }) : '',
    c('restore.effect', { who }),
  ]);
}

export function positionPaths(pathname: string, rest: string): { position: string; list: string } {
  const trimmed = pathname.replace(/\/+$/, '');
  const position = rest ? trimmed.slice(0, trimmed.length - rest.replace(/\/+$/, '').length).replace(/\/+$/, '') : trimmed;
  return { position, list: position.slice(0, position.lastIndexOf('/')) };
}

export function PositionPage(): React.ReactElement {
  const { name = '', '*': rest = '' } = useParams();
  const { pathname, state: routerState } = useLocation();
  const paths = positionPaths(pathname, rest);
  // objectstack#41282 — opened from the access overview: a crumb back to it.
  const overviewReturn = overviewReturnOf(routerState);
  const { data, canWrite } = usePositionsContext();
  const { c, locale } = usePositionsCopy();
  const impactLabels = usePositionImpactLabels(data);
  const navigate = useNavigate();
  const client = useMetadataClient();
  const adjustIo = useAdjustIo();
  const sourceOf = usePositionSourceOf();
  const [editing, setEditing] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [comparing, setComparing] = React.useState(false);
  const [restoring, setRestoring] = React.useState(false);
  const [deleteSupplemental, setDeleteSupplemental] = React.useState(true);
  // objectstack#41585 — the sidebar's expand button leads the crumb row while
  // the sidebar is collapsed; placing it keeps the shell's corner fallback
  // from covering the crumbs.
  const renderSidebarExpand = useShellSidebarExpandSlot();

  const position = data.positions.find((p) => p.name === name);

  if (data.loading) {
    return (
      <div className="space-y-3 p-4 sm:p-6" role="status" aria-label={c('list.loading')} data-testid="position-page-loading">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-96 max-w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (!position) {
    return (
      <div className="space-y-3 p-4 sm:p-6" data-testid="position-page-not-found">
        <p className="text-sm">{data.error ?? c('page.notFound', { name })}</p>
        <Button asChild variant="outline" size="sm">
          <Link to={paths.list}>{c('page.back')}</Link>
        </Button>
      </div>
    );
  }

  const source = sourceOf.position(position);
  const editable = canWrite && isEditableSource(source);
  const count = holderCountOf(position);
  const tabs = tabsFor(position);
  const label = positionLabelOf(position);
  const adjust = positionAdjustState(position, source, canWrite);
  const adjustment = adjust.adjustment;
  const adjusted = adjustment?.adjusted === true;
  const supplemental = supplementalSetName(position.name);
  const supplementalSet = data.setsByName.get(supplemental);
  const supplementalPackage = typeof supplementalSet?._packageId === 'string' ? supplementalSet._packageId : null;
  // S14: the supplemental set is offered for deletion when restoring leaves it
  // used by no position (only this one ever names it).
  const offerSupplementalDelete =
    !!adjustment &&
    adjustment.addedSets.some((a) => a.name === supplemental) &&
    !!supplementalSet &&
    !data.positions.some(
      (p) => p.name !== position.name && Array.isArray(p._grantedPermissionSets) && (p._grantedPermissionSets as Array<{ name?: unknown }>).some((g) => g?.name === supplemental),
    );
  const showMore = editable || adjusted;

  return (
    <div className="flex h-full flex-col overflow-auto" data-testid="position-page" data-position={position.name}>
      <div className="border-b px-4 pt-4 sm:px-6">
        <div className="flex items-center gap-2" data-testid="position-page-crumb-row">
          {renderSidebarExpand?.()}
          <nav className="text-xs">
            {overviewReturn ? (
              <>
                <Link to={overviewReturn.path} className="text-primary hover:underline" data-testid="position-page-overview-crumb">
                  {overviewReturn.label}
                </Link>
                <span className="text-muted-foreground"> / </span>
              </>
            ) : null}
            <Link to={paths.list} className="text-primary hover:underline" data-testid="position-page-crumb">
              {c('page.crumb')}
            </Link>
            <span className="text-muted-foreground"> /</span>
          </nav>
          <HeaderAssistantGroup className="ms-auto shrink-0" />
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <h1 className="text-lg font-semibold" data-testid="position-page-title">
            {label}
          </h1>
          <SourceBadge source={source} />
          {adjusted && <AdjustedBadge />}
          {count !== null && (
            <span className="text-sm text-muted-foreground" data-testid="position-page-people">
              {c('page.people', { count })}
            </span>
          )}
          {showMore && (
            <div className="ms-auto flex items-center gap-1.5">
              {editable && (
                <Button size="sm" variant="outline" onClick={() => setEditing(true)} data-testid="position-edit">
                  {c('page.edit')}
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline" data-testid="position-more">
                    {c('page.more')}
                    <ChevronDown className="ms-1 h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {adjusted && adjustment && (
                    <DropdownMenuItem onSelect={() => setComparing(true)} data-testid="position-compare">
                      {c('page.compare')}
                    </DropdownMenuItem>
                  )}
                  {adjusted && adjust.adjustable && (
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onSelect={() => setRestoring(true)}
                      data-testid="position-restore"
                    >
                      {c('page.restore')}
                    </DropdownMenuItem>
                  )}
                  {editable && (
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onSelect={() => setDeleting(true)}
                      data-testid="position-delete"
                    >
                      {c('page.delete')}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
        </div>
        <p className="mt-1 text-sm text-muted-foreground" data-testid="position-page-intro">
          {introOf(position, source, canWrite, c, adjust.adjustable)}
        </p>
        <nav className="mt-3 flex gap-5 overflow-x-auto text-sm" data-testid="position-tabs">
          {tabs.map((tab) => (
            <NavLink
              key={tab.id}
              to={`${paths.position}/${tab.id}`}
              state={overviewReturn ? routerState : undefined}
              data-testid={`position-tab-link-${tab.id}`}
              className={({ isActive }) =>
                cn(
                  'whitespace-nowrap border-b-2 pb-2',
                  isActive ? 'border-foreground font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
                )
              }
            >
              {tab.label(c, position)}
            </NavLink>
          ))}
        </nav>
      </div>
      <div className="space-y-3 p-4 sm:p-6">
        {/* objectstack#41804 — the app's upgrade touched this position's adjustment. */}
        <UpgradeNoticeBanner type="position_extension" name={position.name} enabled={canWrite && source.kind === 'app'} />
        <Routes>
          <Route index element={<Navigate to={`${paths.position}/${tabs[0].id}`} replace />} />
          {tabs.map((tab) => (
            <Route
              key={tab.id}
              path={tab.id}
              element={<tab.component position={position} source={source} editable={editable} />}
            />
          ))}
          <Route path="*" element={<Navigate to={`${paths.position}/${tabs[0].id}`} replace />} />
        </Routes>
      </div>
      {editing && (
        <PositionFormDialog mode="edit" position={position} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />
      )}
      {comparing && adjustment && (
        <CompareWithAppDefaultDialog positionLabel={label} app={adjust.app} adjustment={adjustment} onClose={() => setComparing(false)} />
      )}
      {restoring && adjustment && adjust.appPackageId && (
        <ConfirmWriteDialog
          testId="position-restore-confirm"
          title={c('restore.title', { position: label, app: adjust.app })}
          body={restoreConfirmBody({ locale, c }, {
            added: adjustment.addedSets.length,
            removed: adjustment.removedSets.length,
            people: count,
          })}
          confirm={c('restore.confirm')}
          changes={{
            added: adjustment.removedSets.map((s) => setLabelOf(data.setsByName, s)),
            removed: adjustment.addedSets.map((s) => setLabelOf(data.setsByName, s.name)),
          }}
          impactChange={{ positionExtension: { extend: position.name } }}
          impactLabels={impactLabels}
          onClose={() => setRestoring(false)}
          onConfirm={async () => {
            const outcome = await restoreAppDefault(client, adjustIo, {
              position: position.name,
              appPackageId: adjust.appPackageId as string,
              deleteSet:
                offerSupplementalDelete && deleteSupplemental
                  ? { name: supplemental, packageId: supplementalPackage ?? '' }
                  : null,
            });
            if (outcome.kind === 'pending-draft') return c('write.pendingDraft');
            if (outcome.kind === 'draft-unreadable') return draftUnreadableSentence(outcome.error, c);
            if (outcome.kind === 'refused') return c('write.failed', { reason: refusalSentence(outcome.error) });
            if (outcome.kind === 'set-left') {
              toast.warning(c('restore.setLeft', { set: setLabelOf(data.setsByName, supplemental), reason: refusalSentence(outcome.error) }));
            } else {
              toast.success(c('restore.done'));
            }
            await data.refresh();
            return null;
          }}
        >
          {adjustment.removedSets.some((name) => data.sets.some((s) => s.name === name && setCarriesAdministratorCapability(s))) && (
            <AdministratorCapabilityNotice />
          )}
          {offerSupplementalDelete && (
            <label className="flex items-start gap-2 text-sm" data-testid="position-restore-delete-supplemental">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={deleteSupplemental}
                onChange={(e) => setDeleteSupplemental(e.target.checked)}
              />
              {c('restore.deleteSet', { set: setLabelOf(data.setsByName, supplemental) })}
            </label>
          )}
        </ConfirmWriteDialog>
      )}
      {deleting && (
        <HeldDeleteDialog
          testId="position-delete-confirm"
          title={c('delete.title', { position: label })}
          body={
            count === null
              ? c('delete.body', { who: c('delete.whoUnknown') })
              : count === 0
                ? c('delete.bodyNobody')
                : c('delete.body', { who: c('delete.whoCount', { count }) })
          }
          confirm={c('delete.confirm')}
          object={MEMBER_OBJECT}
          readRows={async (source, where) => {
            const res = await source.find(MEMBER_OBJECT, { $filter: { [MEMBER_POSITION_FIELD]: position.name, ...where }, $top: MEMBER_PAGE_SIZE });
            const rows = memberRowsOf(res);
            return { rows, truncated: truncatedAnswer(res, rows.length) };
          }}
          heldOtherwise={(source) => isInvitedInto(source, position.name)}
          onClose={() => setDeleting(false)}
          runDelete={async () => {
            const outcome = await deletePosition(
              client,
              position.name,
              typeof position._packageId === 'string' ? position._packageId : null,
            );
            if (outcome.kind === 'pending-draft') return { kind: 'said', sentence: c('write.pendingDraft') };
            if (outcome.kind === 'draft-unreadable') return { kind: 'said', sentence: draftUnreadableSentence(outcome.error, c) };
            return outcome.kind === 'refused' ? outcome : { kind: 'done' };
          }}
          onDone={async () => {
            toast.success(c('delete.done', { position: label }));
            await data.refresh();
            navigate(paths.list);
          }}
        />
      )}
    </div>
  );
}
