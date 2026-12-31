// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The page the design surface draws beside its menu, moved out of
 * `StudioDesignSurface.tsx` unchanged by objectstack#37553 (a move-only
 * split): the "All metadata" area in a package or on the cross-package leg,
 * 概览 Overview with its Pending tab, the sharing overview, and the not-found
 * states. It holds no state: every value is the surface's.
 */

import * as React from 'react';
import type { NavigateFunction } from 'react-router-dom';
import { Button } from '@object-ui/components';
import { Clock, FileQuestion, PackageX } from 'lucide-react';
import { StudioEmptyState } from './StudioEmptyState.js';
import { SETUP_PACKAGES_PATH, setupPackagePath } from '../metadata-admin/packageSource.js';
import { StudioPackageOverviewPage } from './StudioPackageOverviewPage.js';
import type { StudioBaseCustomization } from './StudioPillarKit.js';
import { STUDIO_METADATA_AREA } from './metadataArea.js';
import { StudioMetadataArea } from './StudioMetadataArea.js';
import { StudioOwdOverviewPage } from './StudioOwdOverviewPage.js';
import { StudioAccessSetsSection } from './access/StudioAccessSetsSection.js';
import { StudioAccessPositionsSection } from './access/StudioAccessPositionsSection.js';
import { StudioAccessOverviewSection } from './access/StudioAccessOverviewSection.js';
import {
  STUDIO_ACCESS_OVERVIEW_SECTION,
  STUDIO_ACCESS_POSITIONS_SECTION,
  STUDIO_ACCESS_SETS_SECTION,
} from './access/studioAccessAddress.js';
import { t, tFormat, type SupportedLocale } from '../metadata-admin/i18n.js';
import { DraftChangesPanel } from '../../preview/DraftChangesPanel.js';
import { STUDIO_OVERVIEW_SECTION, STUDIO_OWD_SECTION } from './studioAddress.js';
import type { useStudioPackageApps, useStudioPackageFacts, useStudioSurfaceScope } from './studioSurfaceScope.js';
import type { useStudioSurfaceSave } from './studioSurfaceSave.js';
import type { useStudioChangesSheet, useStudioDraftLedger } from './studioSurfaceDrafts.js';
import type { useStudioPublishAction } from './studioSurfacePublish.js';

export type StudioSurfacePageProps = Pick<
  ReturnType<typeof useStudioSurfaceScope>,
  'allScope' | 'scopeSegment' | 'packageId' | 'tab'
> &
  Pick<
    ReturnType<typeof useStudioPackageFacts>,
    'pkgMissing' | 'pkgNotLoaded' | 'pkgEntry' | 'pkgWritable' | 'readOnly' | 'draftScope' | 'publishReadOnly' | 'pairId' | 'baseLabel'
  > &
  Pick<ReturnType<typeof useStudioSurfaceSave>, 'setHeldEdit' | 'setPillarDirty' | 'confirmLeavePillar'> &
  Pick<ReturnType<typeof useStudioChangesSheet>, 'publishNonce' | 'publishing' | 'setChangesOpen'> &
  Pick<
    ReturnType<typeof useStudioDraftLedger>,
    'onDraftSaved' | 'publishRefusalFor' | 'shownPendingCount' | 'renderPublishRefusal'
  > &
  Pick<ReturnType<typeof useStudioPublishAction>, 'doPublish'> &
  Pick<ReturnType<typeof useStudioPackageApps>, 'packageApp' | 'publishedApps'> & {
    locale: SupportedLocale;
    shellNavigate: NavigateFunction;
    /** objectstack#36908 — where the package-not-found state's way out leads. */
    notFoundExit: string;
    customization: StudioBaseCustomization | null;
    /** objectstack#37139 — the package's 「⋯」 menu, drawn in 概览's header. */
    packageMenu: React.ReactNode;
    /** objectstack#37958 — whether the person may run the package's actions (`manage_metadata`): 概览's Export and revert. */
    canAuthorPackage: boolean;
    /** objectstack#37958 — a revert on 概览 changed what the package holds: the surface re-reads it. */
    onPackageChanged: () => void;
    /** objectstack#37454 — what re-reads 概览's row. */
    overviewRefresh: string;
  };

/** The page beside the menu, chosen by the scope and the route's segment. */
export function StudioSurfacePage({
  allScope,
  scopeSegment,
  packageId,
  tab,
  pkgMissing,
  pkgNotLoaded,
  pkgEntry,
  pkgWritable,
  readOnly,
  draftScope,
  publishReadOnly,
  pairId,
  baseLabel,
  setHeldEdit,
  setPillarDirty,
  confirmLeavePillar,
  publishNonce,
  publishing,
  setChangesOpen,
  onDraftSaved,
  publishRefusalFor,
  shownPendingCount,
  renderPublishRefusal,
  doPublish,
  packageApp,
  publishedApps,
  locale,
  shellNavigate,
  notFoundExit,
  customization,
  packageMenu,
  canAuthorPackage,
  onPackageChanged,
  overviewRefresh,
}: StudioSurfacePageProps): React.ReactElement {
  /* objectui#11272 — every pillar is keyed by package: every piece of
     a pillar's state is the package's (objectui#11203), and a move
     between a base and its `.custom` pair keeps the surface mounted
     (objectstack#43258; any other package mounts a new one). Unkeyed,
     each list effect kept the open item (it keeps the current one
     on a re-read of the same package, a publish or a copilot
     pulse, as it must), its load did not re-run, and an edit saved
     the previous package's item into the next package. The
     cross-package leg is keyed the same way, by its segment; no
     package is open there (`packageId` is `null` on that leg alone). */
  return allScope || packageId === null ? (
    <StudioMetadataArea key={scopeSegment} packageId={null} />
  ) : pkgNotLoaded ? (
    // objectstack#46686 — the server stores the package and has not loaded it:
    // nothing in it can be built here yet, and its row in Setup → Installed
    // Apps says why, with the server's reason where it was refused.
    <StudioEmptyState
      icon={pkgNotLoaded.notLoaded === 'waiting' ? Clock : PackageX}
      testId="studio-package-not-loaded"
      sentence={tFormat(`engine.studio.notLoaded.${pkgNotLoaded.notLoaded}`, locale, { name: pkgNotLoaded.name, id: pkgNotLoaded.id })}
      action={
        notFoundExit === SETUP_PACKAGES_PATH ? (
          <Button type="button" size="sm" variant="outline" onClick={() => shellNavigate(setupPackagePath(pkgNotLoaded.id))}>
            {t('engine.studio.notLoaded.openInSetup', locale)}
          </Button>
        ) : (
          <Button type="button" size="sm" variant="outline" onClick={() => shellNavigate(notFoundExit)}>
            {t('engine.studio.notFound.allMetadata', locale)}
          </Button>
        )
      }
    />
  ) : pkgMissing ? (
    <StudioEmptyState
      icon={PackageX}
      testId="studio-package-not-found"
      sentence={tFormat('engine.studio.notFound.package', locale, { id: packageId })}
      action={
        // objectstack#36908 — Setup → Packages, or the "All metadata"
        // area for one who may not open it: Studio's home, its old
        // way out, was removed.
        <Button type="button" size="sm" variant="outline" onClick={() => shellNavigate(notFoundExit)}>
          {notFoundExit === SETUP_PACKAGES_PATH
            ? t('engine.studio.notFound.packageList', locale)
            : t('engine.studio.notFound.allMetadata', locale)}
        </Button>
      }
    />
  ) : tab === STUDIO_METADATA_AREA ? (
    // objectstack#28561 — keyed by package like the pillars: every
    // page under it holds that package's scope and gate.
    // objectstack#28569 — its form editor customizes an email
    // template or a translation of a read-only base with the
    // Interfaces pillar's customization, and Publish and the
    // pending count are this header's.
    <StudioMetadataArea
      key={packageId}
      packageId={packageId}
      customization={customization}
      publishNonce={publishNonce}
      onDraftSaved={onDraftSaved}
      publishRefusalFor={publishRefusalFor}
      // objectstack#36904, objectstack#36903 — the object and flow designers' reports, as the pillars' are.
      onHeldEditChange={setHeldEdit}
      onReviewChanges={() => {
        setChangesOpen(true);
      }}
    />
  ) : tab === STUDIO_OVERVIEW_SECTION ? (
    // objectstack#37454 (ADR-0084, amended 2026-11-26) — 概览
    // Overview, the package's own page. Its Pending tab is the
    // changes panel in place, wired to the very publish the top
    // bar's Publish runs (`doPublish`), on the same drafts
    // (`draftScope`) and with the same read-only gate.
    // objectstack#37958 (amended 2026-11-28) — its Export, publish
    // history and revert act on the pair too, where there is one.
    <StudioPackageOverviewPage
      key={packageId}
      packageId={packageId}
      packageName={pkgEntry?.id === packageId ? pkgEntry.name : packageId}
      writable={pkgWritable}
      pairId={pairId}
      publishReadOnly={publishReadOnly}
      canManage={canAuthorPackage}
      onChanged={onPackageChanged}
      apps={publishedApps}
      app={packageApp}
      pendingCount={shownPendingCount}
      locale={locale}
      menu={packageMenu}
      refreshKey={overviewRefresh}
      beforeNavigate={confirmLeavePillar}
      navigate={shellNavigate}
      pending={
        <DraftChangesPanel
          embedded
          open
          onOpenChange={() => {}}
          reloadKey={`${publishNonce}:${shownPendingCount ?? ''}`}
          packageId={draftScope}
          onPublish={publishReadOnly ? undefined : doPublish}
          publishing={publishing}
          renderEntryNote={renderPublishRefusal}
          customizationOf={pairId !== null ? baseLabel : undefined}
        />
      }
    />
  ) : tab === STUDIO_ACCESS_OVERVIEW_SECTION ? (
    // objectstack#41283 — Access → Access overview: the package's objects, who can use them, who sees their records.
    <StudioAccessOverviewSection key={packageId} packageId={packageId} readOnly={readOnly} publishNonce={publishNonce} />
  ) : tab === STUDIO_ACCESS_SETS_SECTION ? (
    // objectstack#41283 — Access → Permission sets: the package's own
    // sets, edited as drafts the top bar's Publish publishes.
    <StudioAccessSetsSection
      key={packageId}
      packageId={packageId}
      packageName={pkgEntry?.id === packageId ? pkgEntry.name : packageId}
      namespace={pkgEntry?.id === packageId ? pkgEntry.namespace : null}
      readOnly={readOnly}
      publishNonce={publishNonce}
      onDraftSaved={onDraftSaved}
      customization={customization}
    />
  ) : tab === STUDIO_ACCESS_POSITIONS_SECTION ? (
    // objectstack#41283 — Access → Positions: the package's own positions, drafts as above.
    <StudioAccessPositionsSection
      key={packageId}
      packageId={packageId}
      packageName={pkgEntry?.id === packageId ? pkgEntry.name : packageId}
      namespace={pkgEntry?.id === packageId ? pkgEntry.namespace : null}
      readOnly={readOnly}
      publishNonce={publishNonce}
      onDraftSaved={onDraftSaved}
      customization={customization}
    />
  ) : tab === STUDIO_OWD_SECTION ? (
    // objectstack#36905 (decision 11) — the organization-wide default
    // sharing overview's own route; its unsaved rows gate the header.
    <StudioOwdOverviewPage
      key={packageId}
      packageId={packageId}
      publishNonce={publishNonce}
      readOnly={readOnly}
      onDirtyChange={setPillarDirty}
    />
  ) : (
    // objectstack#26708 — a segment no page has is a not-found
    // state. objectstack#36909 — the retired pillars' segments never
    // reach here: the route redirects them (`StudioPillarRedirect`).
    <StudioEmptyState
      icon={FileQuestion}
      testId="studio-pillar-not-found"
      sentence={tFormat('engine.studio.notFound.pillar', locale, { pillar: tab })}
    />
  );
}
