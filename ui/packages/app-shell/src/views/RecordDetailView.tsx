/**
 * RecordDetailView Component
 *
 * Renders a detail view for a single record, resolved by URL params.
 * Renders via the SchemaRenderer Page pipeline: an authored
 * PageSchema(type='record') when one is assigned, else a canonical
 * default page synthesized from the object definition
 * (`buildDefaultPageSchema`).
 */

import { useState, useEffect, useLayoutEffect, useCallback, useContext, useMemo, useRef, type ReactElement } from 'react';
import { useParams, useHref, useNavigate, useLocation, useSearchParams, Link } from 'react-router-dom';
import { activityRowToFeedItem, buildCommentThreads, CommentsButton, CommentsPage, RecordCommentsInPanelContext, composeImpersonatedActor, IMPERSONATED_ACTOR_FALLBACK, auditEntriesToFeedItems, bodyTableIdsOf, claimQueuedRecord, RECORD_PAGE_TIMELINE_PANEL, RECORD_TIMELINE_PANEL_MAX_ENTRIES, RecordFieldChangesContext, RecordFieldHistoryContext, RecordTimelineTotalContext, RecordViewApprovalsContext, DefaultRecordPageContext, EMPTY_RELATED_ARRANGEMENT, InlineEditSaveBar, InlineEditUploadGateProvider, RECORD_PAGE_DETAILS_WIDTH, RecordBodyTablesContext, RecordFormOpenerContext, RecordMetaFooter, RecordPageColumns, buildDefaultPageColumns, buildDefaultPageSchema, fieldTabIdOfField, recordSitsInQueue, resolveTitleField, useQueueClaimOffered, useRecordEditable, useRecordPageTier } from '@object-ui/plugin-detail';
// objectstack#36075 — the comment panel's unresolved count and the moderator's verdict.
import { unresolvedThreadCount } from '@object-ui/plugin-detail';
import type { RecordFormOpener } from '@object-ui/plugin-detail';
import type { RecordFormOpenOptions } from '../utils/recordFormNavigation.js';
import { Empty, EmptyTitle, EmptyDescription, Button, PageHeaderActions, PageHeaderPhoneContext, PageHeaderTrailingContext, PanelToggles, ObjectIconTile, RecordHeaderBarContext, RecordHeaderStateContext, RecordTopBar, RecordTopBarButton, cn, useRecordStepKeys, type PanelToggleItem, type RecordHeaderBar, type RecordHeaderGroupParts, type RecordHeaderState, type RecordTopBarStepper } from '@object-ui/components';
import { isActingApprover } from '../utils/approvalDecisionFold.js';
import { useAuth, createAuthenticatedFetch } from '@object-ui/auth';
import { ServerReadScope, usePermissions } from '@object-ui/permissions';
import { useDisplayLocale, useLocalization, pickLocalized } from '@object-ui/i18n';
import { ActionProvider, AdapterCtx, useAdapter, useObjectTranslation, useObjectLabel, useActionTextLocalizer, usePageAssignment, isRecordPageOf, useMetadata, RecordContextProvider, RecordWritesWithheldContext, SchemaRenderer, ElementApiRereadScope, createElementApiReread, DiscussionContextProvider, HighlightFieldsProvider, InlineEditProvider, OpenRowEditsContext, resolveApprovalLock, useGlobalUndo, useDataInvalidation, notifyDataChanged, subscribeDataChanges, dataChangeMatches, useRowPredicate, usePredicateScope, usePreviewMode, classifyLoadError, answeredLoadFailure, extractWriteErrorMessage, isExternalWriteRefusal, serverFaultMessage } from '@object-ui/react';
import type { AnsweredLoadFailure } from '@object-ui/react';
import { auditRowDetailsWithheld, buildExpandFields, captureUpdateUndoData, captureUpdateUndoVersions, declaredUserMessage, recordDelete, resolveAffordance, ownRowDeleteOf, refusalToast, relatedLineOrder, resolveRecordIdParamSeed, userActionPredicates, servedPackageId, withoutDeniedFields, type AffordanceGrantPrincipal, type SchemaLike } from '@object-ui/core';
import { toast } from 'sonner';
import { useRecordPresence, PresenceAvatars } from '@object-ui/collaboration';
import { Database, ArrowLeft, ChevronLeft, ChevronRight, Lock, AlertTriangle, RotateCw, Printer, FileText, CheckCircle2, Inbox, X } from 'lucide-react';
import { checkPageRecordPlacesComponent } from '@objectstack/spec/browser-safe';
import { MetadataPanel, useMetadataInspector } from './MetadataInspector.js';
import { SkeletonDetail } from '../skeletons/index.js';
import { ManagedByBadge, SyncedRecordNote, useManagedByNote } from '../components/ManagedByBadge.js';
import { isSetupAppSegment } from '../console/setupApp.js';
import { authoredBodyTableIds, deriveRelatedLists } from '../utils/deriveRelatedLists.js';
import { useRecordTabsConfig } from './RecordTabsConfig.js';
import { pruneUnregisteredRecordPageObjects, recordPageChildObjects } from './recordPageChildObjects.js';
import { stripDiscussionNodes, hasExplicitAttachments, hasExplicitApprovals } from '../utils/pageSchemaIntrospect.js';
import { ActionConfirmDialog, type ConfirmDialogState } from './ActionConfirmDialog.js';
import { localizeDialogNotices } from './ActionDialogNotices.js';
import { ActionParamDialog, type ParamDialogState } from './ActionParamDialog.js';
import { resolveParamDialogCompanion } from './actionDialogCompanion.js';
import { ActionResultDialog, type ResultDialogState } from './ActionResultDialog.js';
import { useActionResultDialogHost } from './ActionResultDialogHost.js';
import { ChangeOwnerDialog } from './ChangeOwnerDialog.js';
import { MoveCompanyDialog } from './MoveCompanyDialog.js';
import { useRecordChangeOwnerOffer } from './changeOwner.js';
import { useRecordMoveCompanyOffer } from './moveCompany.js';
import { FlowRunner, type ScreenSpec } from './FlowRunner.js';
import { useScreenFlowQueue } from '../hooks/useScreenFlowQueue.js';
import { FlowRefusalNotice, type FlowRefusalState } from './FlowRefusalNotice.js';
import { RelatedRecordActionsBridge } from './RelatedRecordActionsBridge.js';
import { useRecordScope } from '../chrome/recordScopes.js';
import { RecordPageShortcuts } from './RecordPageShortcuts.js';
import { RecordChangesScope } from './RecordChangesScope.js';
import { useRecordPageReread } from './recordPageReread.js';
import { confirmUnsavedLeaveTo } from '../chrome/unsavedEdits.js';
import { RecordReadBasisNote } from './RecordReadBasisNote.js';
import { readsByApprovalStepOnly, withRecordWritesWithheld } from './recordReadBasis.js';
import { RecordEditStateController, RecordEditUploadNotice, bodyTablesSaveTogether, isMasterDetailChild, withDetailWritesWithheld, withReadOnlyMasterDetails, type RecordEditHold, type RecordEditStateControl, type RecordEditStateEntry } from './recordEditState.js';
import { documentHref } from './documentHref.js';
import { isRecordPagePushed, useRecordPageScrollMemory } from './recordPagePush.js';
import { phoneRecordHeader } from './recordPhoneHeader.js';
import { usePhoneViewport } from '../hooks/usePhoneViewport.js';
import { PrefetchUpcomingRelatedCounts, RecordDrawerUpcomingContext, RecordPageDrawerHost, RecordPaneBarToggles, leaveRecordPage, useRecordPane, useRecordPaneBar, useRecordPageReturn } from './recordDrawerStack.js';
import { feedReadVerdictOf, useRecordDiscussion, type FeedReadVerdict, type FeedSource, type MentionSuggestion } from './useRecordDiscussion.js';
import { COMMENTS_PANEL_WIDTH, RecordCommentsAside, commentsPanelPlacement, useCommentsPanelOpen, useWindowWidth } from './recordCommentsPanel.js';
import {
  RECORD_PAGE_ACTIVITY_ROWS,
  RECORD_PAGE_ATTACHMENT_ROWS,
  recordPageActivity,
  recordPageComments,
  recordPageAsksFieldAccess,
  recordPageFirstPaintRequestOf,
  recordPageFollowUpRequestOf,
  recordPageOpenTabOf,
  recordPageRecordExpandOf,
  recordPageRelatedLists,
  recordPageRelatedWithOpenTab,
  recordPageRequestOf,
  rememberRecordPageShownTab,
  askRecordPageFollowUp,
  openRecordPageTab,
  recordPageStreamsRequestOf,
  recordPageTimeline,
  seedRecordPageReaders,
  type RecordPageStreamsAsk,
} from './recordPagePayload.js';
import { recordListRowOf } from './recordListRowState.js';
import { applySavedRecordEcho } from './recordSaveEcho.js';
import { authoredRecordPageApplies } from './recordPageSurface.js';
import { withPageTabsUrlSync } from '../utils/pageTabsUrlSync.js';
import { RECORD_ATTACHMENT_PARAM, RECORD_COMMENT_PARAM, RECORD_COMMENTS_PARAM, RECORD_SECTION_PARAM, RECORD_SECTION_OPENED_STATE, RECORD_COMMENTS_PUSHED_STATE as COMMENTS_PUSHED, RECORD_DETAIL_TAB_PARAM, RECORD_DRAWER_PARAM, RECORD_RELATED_ENLARGE_PARAM, RECORD_RELATED_ENLARGE_PUSHED_STATE as RELATED_ENLARGE_PUSHED, RECORD_TRAIL_PARAM, decodeRecordTrail, buildRecordTrailHref } from '../urlParams.js';
import { focusRecordSection, sectionCandidates } from './recordSectionAnchor.js';
import { missingParamOwners, resolveActionParams, withKnownObjects } from '@object-ui/fields';
import { createConsoleServerActionHandler } from '../utils/consoleServerAction.js';
import { withNewTabUrlFastPath } from '../utils/newTabUrlFastPath.js';
import { withPendingRecordApiRefusal } from '../utils/pendingRecordApiRefusal.js';
import { withElementApiRereadOnSuccess } from '../utils/elementApiRereadAfterAction.js';
import { modalActionPackageId } from '../utils/modalActionPackage.js';
import { modalTargetRefusalMessage } from '../utils/modalTargetDiagnostics.js';
import { actionContextOrg } from '../utils/actionContextOrg.js';
import { actionContextUser } from '../utils/actionContextUser.js';
import { editFormLockedByState } from '../utils/editFormLockedByState.js';
import { matchAppBySegment, resolveHostAppSegment } from '../utils/appRoute.js';
import { hostInConsolePath } from '../utils/hostInConsolePath.js';
import { writeActionFields } from '../utils/writeActionFields.js';
import { RelatedReadersContext } from '@object-ui/react';
import { useShellPageActionsSlot, useShellSidebarExpandSlot } from '../layout/shellPageActionsSlot.js';
import { DesignModeHeaderPins, useObjectPins } from '../layout/DesignModeHeaderPins.js';
import { headerReadsPins } from '../layout/designModeHeaderPinsModel.js';
import { useDesignModeActive } from '../layout/designMode.js';
import { DesignModeRecords, designModeRecordSource, useDesignModeRecordRefusal } from './designModeRecords.js';
import { recycleBinRefusalLabelsOf, recycleBinRestoreOf } from '../utils/recycleBinRestore.js';
import { launchConsoleFlow, withAnnouncedUpdateDroppedFields } from '../utils/flowLaunch.js';
import type { TranslateFn } from '@object-ui/i18n';
import { apiActionRefusalResult } from '../utils/flowResponse.js';
import { invitationVerifyEmailPromptPath, isAcceptNeedsVerifiedEmail } from '../console/organizations/orgErrorMessage.js';
import { findDeclaredApiAction, isAttachmentAnswer, isSameOriginApiTarget, readApiActionDoorSuccess, saveAttachmentAnswer, sendApiActionThroughDoor } from '../utils/apiActionDoor.js';
import { browserPrintFallback, printDoorBody, PRINT_FALLBACK_TOAST_MS } from '../utils/printBrowserFallback.js';
import { useNavigationContext, useRecordBreadcrumbTitle } from '../context/NavigationContext.js';
// Audit provenance renders as the one-line <RecordMetaFooter>; the other
// framework-injected bookkeeping columns are hidden from the body outright.
// Both sets are derived, not restated — see record-detail-system-fields.ts.
import { deriveRecordDetailSections } from './recordDetailSections.js';
import type { FeedItem, RecordPageOperation, RecordPagePayload } from '@object-ui/types';
import { arrangedHeaderActions, placedHeaderActions } from '@object-ui/types';
import type { ActionContext, ActionDef, ActionParamDef, ActionResult, ConfirmationHandler, ParamCollectionHandler, ResultDialogOutcome, UndoableOperation } from '@object-ui/core';
import type { ConsoleActionDispatch } from '../consoleActionDispatch.js';
import { useRecordApprovals, openApprovalOf, isSubmitterOf, recordClosedByLock } from '../hooks/useRecordApprovals.js';
import { endedApprovalOutcome } from './endedApprovalOutcome.js';
import { recordDeleteRefusedByLock } from './recordDeleteHeldByMaster.js';
import { useRecordDuplicate } from './recordDuplicateHost.js';
import { RecordAttachmentsPanel } from './RecordAttachmentsPanel.js';
import { AttachmentLinkContext, ATTACHMENTS_TAB, dropAttachmentLinkParams, RecordNotEditableContext, recordRef, type AttachmentLink } from './attachmentLink.js';
import { RecordApprovalsPanel, adminRescueTagParts, adminRescueTagText, stepDisplayText } from './RecordApprovalsPanel.js';
import { ApprovalBandOnceScope, RecordStageMenu, RelatedListConditionsSlotContext } from '@object-ui/plugin-detail';
import { renderRelatedListConditions } from './relatedListConditions.js';
import { DeclaredActionsBar } from './DeclaredActionsBar.js';
import {
  SYS_APPROVAL_REQUEST_OBJECT,
  RECORD_APPROVAL_ACTION_LOCATION,
  RECORD_APPROVAL_EXCLUDED_ACTIONS,
} from './recordApprovalActions.js';
import { useApprovalQueueAdvance } from './approval-decision/approvalQueueAdvance.js';
import { approvalSubjectTitle } from './approval-decision/approvalSubjectTitle.js';
import { RecordReadReportContext, recordReadKey, type RecordReadReport } from './approval-decision/recordReadReport.js';
// Side-effect registration of `record:approvals` — synthesized record pages
// reference the node whenever the record has approval requests (#3461), so
// the type must resolve wherever this view renders, not only under hosts
// that import the app-shell barrel.
import './record-approvals-renderer.js';
import { getRecordDisplayName } from '../utils/index.js';
import { parseAuditValue, collectAuditChanges, collectLookupIds, formatAuditValue, auditImpersonatorId } from '../utils/auditHistoryDisplay.js';
import { useFavorites } from '../hooks/useFavorites.js';
import { recordFavoriteItem } from '../context/FavoritesProvider.js';
import { useRecordFavoriteElsewhere } from '../layout/favoriteOwner.js';
import { usePhoneHomeOpener } from '../layout/phoneHomeReturn.js';
import {
  RECORD_DETAILS_WIDTH_PREFERENCE,
  RECORD_RELATED_ARRANGEMENT_PREFERENCE,
  objectPreferenceScope,
  useWorkspacePreference,
} from '../utils/workspacePreference.js';
import { nativeShare } from '@object-ui/mobile';
import { useActionModal } from '../hooks/useActionModal.js';
import { useDialogRunToasts } from '../hooks/useDialogRunToasts.js';
import { raiseWithUndo, toastUndoFailure } from '../hooks/undoToast.js';
import { servedObjectLabel, servedObjectPluralLabel } from '../hooks/servedObjectLabel.js';
import { BackToHomeButton, NotFoundState } from '../components/NotFoundState.js';
import { RememberedPageFallback } from '../components/RememberedPageFallback.js';
import { ownRowDeleteDoorOf, resolveCascadeDeleteLabels, resolveDeleteClears } from '../hooks/useObjectActions.js';
import { useRecycleBinLink } from '../hooks/useRecycleBinLink.js';
import { useRecentItems } from '../hooks/useRecentItems.js';

interface RecordDetailViewProps {
  dataSource: any;
  objects: any[];
  /**
   * Opens the record form for `record`. `objectName` names the object the
   * record belongs to, which inside a drawer level is the level's and not
   * always the route's (objectstack#33111). `options.focusField` names the
   * field the form opens scrolled to and focused on, when a row's "Edit in
   * form" asked for it (objectstack#40011).
   *
   * Absent when the host mounts no record form (Studio's page preview, the
   * inbox pane): no Edit is drawn that would open one (objectstack#43890). A
   * page drawing body tables keeps its Edit, which edits in place.
   */
  onEdit?: (record: any, objectName?: string, options?: RecordFormOpenOptions) => void;
  /**
   * When provided, this object name overrides the value derived from the
   * current URL (`useParams()`). Used when rendering the detail inside a
   * navigation drawer or split-pane — the parent route owns the URL while
   * the embedded detail is keyed by an in-memory record selection.
   */
  objectNameOverride?: string;
  /**
   * When provided, this record id overrides the value derived from the
   * current URL. See {@link objectNameOverride}.
   */
  recordIdOverride?: string;
  /**
   * `true` when this view is embedded (drawer / split-pane). Suppresses
   * side effects that would conflict with the host route — namely the
   * breadcrumb title publish (the parent route already owns the
   * breadcrumb).
   */
  embedded?: boolean;
}

/**
 * The horizontal inset an authored record page gives its body: the `page`
 * renderer's `p-3 md:p-4 lg:p-6` (`@object-ui/components`
 * `renderers/layout/page.tsx`).
 *
 * objectstack#39987 — the page pads its own sides, and the scroller it is
 * drawn in pads none (as it pads no top, objectstack#35745): the two stacked
 * put the body 48px in at 1024px and wider, against a header row 12px in.
 * So everything else the scroller hosts beside the page (the print page's
 * screen-only chrome, the approval band, the approvals and attachments
 * fallbacks and the provenance footer) takes the page's inset itself, and
 * lines up with the page's own cards (objectstack#27520 row 14).
 */
const RECORD_PAGE_APPEND_INSET = 'px-3 md:px-4 lg:px-6';

/**
 * The side inset of a page laid out by `RecordPageColumns`: its root's `px-3`
 * at every width, the header row's own, so the body lines up with the header
 * (objectstack#39987). What the scroller hosts beside it takes the same.
 */
const RECORD_PAGE_COLUMNS_INSET = 'px-3';

/**
 * The two insets above as a margin, for a bar the scroller hosts that draws
 * its own frame (the inline-edit Save/Cancel bar): its border lines up with
 * the page's cards instead of running to the scroller's edge.
 */
const RECORD_PAGE_APPEND_BAR_INSET = 'mx-3 md:mx-4 lg:mx-6';
const RECORD_PAGE_COLUMNS_BAR_INSET = 'mx-3';

/**
 * The `user` seeded into this view's own `<ActionProvider>` — identity plus, once
 * resolved, the caller's system capabilities.
 *
 * [ADR-0066 D4 / framework#3923] `systemPermissions` is not decoration here: this
 * provider SHADOWS the shell-level one (`useConsoleActionRuntime`) for every
 * action on the record surface, and `ActionEngine.getActionsForLocation` reads the
 * capability gate off `runner.getContext().user.systemPermissions`. The engine
 * fails OPEN on `undefined` (unknown ≠ denied), so shipping identity alone
 * silently un-gated every `record` / `record_page` action that declared
 * `requiredPermissions` — the button rendered, and only the server's 403 stopped
 * it (and only for platform action routes at that).
 *
 * The `permissionsLoaded` gate keeps "no answer yet" apart from "an answer,
 * whatever it is": while `!permissionsLoaded` (no PermissionProvider mounted,
 * or still resolving), `systemPermissions` is omitted entirely so the engine's
 * own fail-open applies. Forwarding `[]` in that window would flip the gate
 * fail-CLOSED and hide gated actions in a standalone embed.
 *
 * [objectui#4656] Once loaded, `systemPermissions` is forwarded AS-IS,
 * `undefined` included — it is NOT collapsed to `[]`. `MePermissionsProvider`
 * now preserves the distinction the engine already keys off: `undefined`
 * means the backend never reported `systemPermissions` at all (a deployment
 * predating ADR-0066), which is exactly the "unknown" case the engine's own
 * `Array.isArray(held)` check fails OPEN on — not "holds nothing". Defaulting
 * it to `[]` here would silently re-introduce the same collapse at this one
 * call site and gate every `record` / `record_page` action closed on
 * such a deployment. A REPORTED empty array still forwards as `[]` and gates
 * strictly, unchanged.
 */
export function resolveActionUser(
  user: Parameters<typeof actionContextUser>[0],
  permissionsLoaded: boolean,
  systemPermissions: string[] | undefined,
): ReturnType<typeof actionContextUser> & { systemPermissions?: string[] } {
  const identity = actionContextUser(user);
  return permissionsLoaded
    ? { ...identity, systemPermissions }
    : identity;
}

// The secondary-field rule moved with the section derivation into
// `recordDetailSections.ts` (objectui#12442); re-exported for the
// cross-surface pin in `richtextSurfaceParity.test.tsx`.
export { isSecondaryField } from './recordDetailSections.js';

/**
 * objectui#13010 — the blocks that draw what this view's feed reads fetch. All
 * three read the DiscussionContext this view provides: its merged
 * `sys_comment` + `sys_activity` rows, and the `sys_user` mention list their
 * comment composer suggests. A page with none of them on screen draws nothing
 * those three reads return.
 */
const FEED_CONSUMER_TYPES: ReadonlySet<string> = new Set([
  'record:discussion',
  'record:chatter',
  'record:activity',
]);
/**
 * objectui#13010 part 5 — the block that draws this view's `sys_audit_log`
 * read: on the synthesized page, the timeline stream (objectstack#27055), a
 * `record:activity` the field changes reach through `RecordFieldChangesContext`.
 * On an assigned page every feed block draws it (`FEED_CONSUMER_TYPES`,
 * objectstack#33996).
 */
const HISTORY_CONSUMER_TYPES: ReadonlySet<string> = new Set(['record:activity']);
/** Where a page tree nests nodes: the keys `pageSchemaIntrospect` walks. */
const PAGE_NODE_KEYS = ['children', 'items', 'body', 'components', 'regions'] as const;
const PAGE_NODE_PROPERTY_KEYS = ['children', 'items'] as const;
/**
 * The keys `withPageTabsUrlSync` descends through. A `page:tabs` node reached
 * through these alone is the one whose active tab is the `?tab=` value; any
 * other strip keeps its selection in its own state, which this view cannot see.
 */
const TABS_URL_SYNC_KEYS: ReadonlySet<string> = new Set(['regions', 'components', 'children']);

/**
 * Whether an authored record page places no component, by the spec's own
 * reading: `checkPageRecordPlacesComponent` (`@objectstack/spec/ui`) refuses a
 * `full` record page whose regions place nothing, because it draws a blank
 * detail panel. The save door refuses one, but a row stored before that
 * refusal, or a page a package registers flat, still arrives here; it is
 * explained where its body would be, never swapped for the default page.
 */
function recordPagePlacesNoComponent(page: Parameters<typeof checkPageRecordPlacesComponent>[0] | null | undefined): boolean {
  if (!page || typeof page !== 'object') return false;
  let refused = false;
  checkPageRecordPlacesComponent(page, { value: page, issues: [], addIssue: () => { refused = true; } });
  return refused;
}

/**
 * Whether a record page is a print page (objectui#11958): it declares `print`
 * as an object. Only an assigned page can; the default page never does.
 */
function pageDeclaresPrintOf(page: unknown): boolean {
  const print = (page as { print?: unknown } | null | undefined)?.print;
  return typeof print === 'object' && print !== null && !Array.isArray(print);
}

/**
 * The fields the highlight strip of a synthesized record page draws: the
 * `fields` of the `record:highlights` blocks among the page's top-level blocks,
 * where a slotted page's own `highlights` slot lands. The default page places
 * no strip, so the list is empty there. A field is read in
 * either form the block accepts, a bare name or a `{ name }` entry, from the
 * block's `properties` bag over its own keys.
 */
function drawnHighlightFieldsOf(page: unknown): string[] {
  const out: string[] = [];
  const regions = (page as { regions?: unknown } | null | undefined)?.regions;
  for (const region of Array.isArray(regions) ? regions : []) {
    const components = (region as { components?: unknown } | null | undefined)?.components;
    for (const node of Array.isArray(components) ? components : []) {
      if ((node as { type?: unknown } | null | undefined)?.type !== 'record:highlights') continue;
      const props = { ...(node as object), ...((node as { properties?: object }).properties ?? {}) } as { fields?: unknown };
      for (const field of Array.isArray(props.fields) ? props.fields : []) {
        const name = typeof field === 'string' ? field : (field as { name?: unknown } | null | undefined)?.name;
        if (typeof name === 'string' && name.length > 0 && !out.includes(name)) out.push(name);
      }
    }
  }
  return out;
}

/**
 * Whether a node of one of `types` is on screen when `page` opens with
 * `activeTab` as its `?tab=` value — that is, whether it is mounted.
 *
 * The one thing that keeps a node off screen here is a `page:tabs` item that
 * is not the active one: the strip mounts only the active item's content. The
 * active item is chosen the way `PageTabsRenderer` chooses it — the `?tab=`
 * value when it names an item, else the first item — and only for a strip
 * whose active tab this view can know. Every case it cannot read answers
 * `true`, which is the eager read this view always made: a strip the URL does
 * not drive, a strip with a conditional item (`visibleWhen` can remove the
 * first one), a strip that carries its own `defaultTab` in either spelling
 * (whether or not `?tab=` is set), and a strip whose items sit under both
 * spellings.
 */
function pageShowsNodeOnOpen(page: unknown, types: ReadonlySet<string>, activeTab: string | undefined): boolean {
  const seen = { synced: new WeakSet<object>(), local: new WeakSet<object>() };
  type PageNode = Record<string, unknown>;
  const asNode = (value: unknown): PageNode | undefined =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as PageNode) : undefined;
  const walk = (value: unknown, synced: boolean): boolean => {
    if (!value || typeof value !== 'object') return false;
    const visited = synced ? seen.synced : seen.local;
    if (visited.has(value)) return false;
    visited.add(value);
    if (Array.isArray(value)) return value.some((entry) => walk(entry, synced));
    const node = value as PageNode;
    if (typeof node.type === 'string' && types.has(node.type)) return true;

    const props = asNode(node.properties);
    let skipItems = false;
    if (node.type === 'page:tabs' && synced) {
      const top = Array.isArray(node.items) ? (node.items as unknown[]) : undefined;
      const nested = Array.isArray(props?.items) ? (props.items as unknown[]) : undefined;
      const raw = top && nested ? undefined : top ?? nested;
      const items = raw?.map(asNode);
      const readable =
        items !== undefined
        && items.length > 0
        && items.every((it) => it !== undefined && (it.visibleWhen === undefined || it.visibleWhen === null))
        // An authored `defaultTab`, in either spelling, makes the strip unreadable
        // whatever `?tab=` says: `SchemaRenderer`'s hoist copies `properties.*`
        // over the node AFTER `withPageTabsUrlSync` writes `?tab=` onto it, so
        // `properties.defaultTab` beats `?tab=` in the renderer.
        && node.defaultTab === undefined && props?.defaultTab === undefined;
      if (items && readable) {
        const values = items.map((it, idx) => (typeof it?.value === 'string' && it.value !== '' ? it.value : `tab-${idx}`));
        const activeIdx = activeTab !== undefined && values.includes(activeTab) ? values.indexOf(activeTab) : 0;
        // The item's content is past `withPageTabsUrlSync`'s reach, so a strip
        // nested in it is one this view cannot read.
        if (walk(items[activeIdx], false)) return true;
        skipItems = true;
      }
    }
    for (const key of PAGE_NODE_KEYS) {
      if (key === 'items' && skipItems) continue;
      if (walk(node[key], synced && TABS_URL_SYNC_KEYS.has(key))) return true;
    }
    if (props) {
      for (const key of PAGE_NODE_PROPERTY_KEYS) {
        if (key === 'items' && skipItems) continue;
        if (walk(props[key], false)) return true;
      }
    }
    return false;
  };
  return walk(page, true);
}

/**
 * The record feed's own read of the activity window (`$top:
 * RECORD_PAGE_ACTIVITY_ROWS`, newest first): the feed's read where the page
 * payload carries no activity, and the 动态 tab's when it opens on a feed that
 * holds only the 动态 panel's rows (objectstack#28737). The actor's record in
 * place of its id, so a row with no `actor_name` names its user instead of
 * reading "System" (objectui#12067); the `record:activity` block's own read
 * passes the same expand.
 */
function activityWindowQuery(objectName: string, recordId: string) {
  return {
    $filter: { object_name: objectName, record_id: recordId },
    $orderby: { timestamp: 'desc' as const },
    $top: RECORD_PAGE_ACTIVITY_ROWS,
    $expand: ['actor_id'],
  };
}

/**
 * `sys_activity` rows as feed items, through `record:activity`'s own reading
 * (`activityRowToFeedItem`). `null` is the ONE outcome that drops a row, and
 * it means exactly one thing: a type the shared table maps to no entry ON
 * PURPOSE (`RECORD_TIMELINE_UNDRAWN_ACTIVITY_TYPES` — their content lives in
 * `sys_comment`, or they are account events rather than record activity).
 * Everything else comes back as an item, including a type nobody has mapped.
 */
function activityRowsToFeedItems(
  rows: readonly any[],
  systemActorLabel: string,
  impersonatedActorTemplate?: string,
  unknownUserLabel?: string,
  agentActorTemplates?: Parameters<typeof activityRowToFeedItem>[4],
): FeedItem[] {
  const mapped: FeedItem[] = [];
  for (const row of rows) {
    const item = activityRowToFeedItem(row, systemActorLabel, impersonatedActorTemplate, unknownUserLabel, agentActorTemplates);
    if (item) mapped.push(item);
  }
  return mapped;
}

/**
 * The translated actor templates of an AI employee (objectstack#41776) and of a connected application
 * (objectstack#42850), placeholders kept for `activityRowToFeedItem` to fill.
 */
function agentActorTemplatesOf(
  t: (key: string, opts: Record<string, string>) => string,
): { actor: string; run: string; app: string; unnamedApp: string } {
  return {
    actor: t('detail.agentActor', { defaultValue: 'AI employee {{agent}} (as {{user}})', agent: '{{agent}}', user: '{{user}}' }),
    run: t('detail.agentRun', { defaultValue: 'run {{run}}', run: '{{run}}' }),
    app: t('detail.connectedAppActor', { defaultValue: '{{app}} (as {{user}})', app: '{{app}}', user: '{{user}}' }),
    unnamedApp: t('detail.connectedApp', { defaultValue: 'Connected app' }),
  };
}

/**
 * `sys_approval_request`'s declared recall. While the decision bar draws it,
 * the DetailView approval band yields its own Recall (objectstack#25877).
 */
const APPROVAL_RECALL_ACTION = 'approval_recall';

/**
 * Which system record-header affordances the record page may offer for this
 * object — the primary `sys_edit` CTA (which also gates the record-body
 * inline-edit session) and the `sys_delete` overflow item.
 *
 * Each bit is the `recordEdit` / `recordDelete` row of the affordance-to-grant
 * map (`resolveAffordance` in `@object-ui/core`, objectui#12082): the object's
 * resolved CRUD affordance (lifecycle bucket + `userActions`) INTERSECTED with
 * the server-resolved effective API operation set (`/me/permissions`
 * `apiOperations`, objectstack#3546) AND the caller's object grant — `update`
 * for Edit, `delete` for Delete. Never a union: a server grant can never
 * re-open an affordance the object's bucket closed, and a permissive bucket
 * default never survives the server denying the operation or the caller
 * lacking the grant. Before the map this gate read no grant at all, so a
 * read-only caller was offered Edit until the record-level probe answered.
 * With no `PermissionProvider` the grant and the operation set both read open,
 * leaving the bucket + `userActions` decision as it always was.
 *
 * Exported so the gate can be unit-tested directly: the record page itself is
 * wired into routing, auth, presence and data fetching too deeply to render in
 * a unit test, and this matrix is the part that must not regress. Same pattern
 * as `defaultListColumnsFromObject` in `ObjectView`.
 */
export function resolveRecordHeaderActionGates(
  objectDef: unknown,
  perms: AffordanceGrantPrincipal | null | undefined,
): { edit: boolean; delete: boolean } {
  const source = {
    objectSchema: objectDef as SchemaLike | null | undefined,
    objectName: (objectDef as { name?: string } | null | undefined)?.name,
    perms,
  };
  return {
    edit: resolveAffordance('recordEdit', source).allowed,
    delete: resolveAffordance('recordDelete', source).allowed,
  };
}

/** `ServerReadScope`'s object list on a record page the server reads no record for (objectstack#39709): one identity, so the scope's value is cached once. */
const NO_SERVER_READ_OBJECTS: readonly string[] = Object.freeze([]);

/** The slots of a named slotted page that declares none: one identity, so the memos on it hold. */
const NO_NAMED_SLOTS: Record<string, unknown> = Object.freeze({}) as Record<string, unknown>;

/**
 * The page a named record page route draws (objectstack#43107). A page name is
 * unique within its package, not across packages, so two installed apps may
 * each ship a record page `document` for one object. The page is the first of
 * these, in the order the print door judges the same request in
 * (`requestedPage` in `@objectstack/service-print`), so what is printed is what
 * was judged:
 *
 *  1. the record page of the object that the app in the route ships;
 *  2. the one the package that ships the object ships (`packageIds`, in order);
 *  3. the first page of that name, for the caller to accept or refuse.
 *
 * `_packageId` is the package a served page belongs to. A page the environment
 * customized is served once, in the shipped page's place and under its package
 * id, so it is the one found here.
 */
function namedRecordPageOf(
  pages: unknown,
  pageName: string,
  objectName: string | undefined,
  packageIds: readonly unknown[],
): Record<string, any> | undefined {
  const named = (Array.isArray(pages) ? pages : []).filter((p) => p?.name === pageName);
  for (const packageId of packageIds) {
    const own = packageId ? named.find((p) => p._packageId === packageId && isRecordPageOf(p, objectName)) : undefined;
    if (own) return own;
  }
  return named[0];
}

/** Gated copies of served rows, keyed on the served row object itself. */
const READABLE_ROWS = new WeakMap<object, { kept: string; row: unknown }>();

/**
 * `withoutDeniedFields` from `@object-ui/core` (objectui#10594) — the record
 * without the fields the loaded permission policy denies on `objectName`, for
 * building the record's TITLE (objectui#10434) and for the row the record
 * page's blocks read, `page:header`'s H1 among them (objectui#10499) — but the
 * SAME gated object for the same served row and the same kept keys
 * (objectui#10499). The record page hands this row to every block through
 * `RecordContext`, so a new object on every render would reach every consumer
 * as a changed record. The cache lives on the served row, a payload object,
 * not on a memoised identity (AGENTS.md #10).
 */
function readableRow<T>(
  record: T,
  perms: Pick<ReturnType<typeof usePermissions>, 'isLoaded' | 'checkField'>,
  objectName: string | undefined,
): T {
  const row = withoutDeniedFields(record, perms, objectName);
  if (row === record || !record || typeof record !== 'object') return row;
  const kept = JSON.stringify(Object.keys(row as object));
  const cached = READABLE_ROWS.get(record as object);
  if (cached && cached.kept === kept) return cached.row as T;
  READABLE_ROWS.set(record as object, { kept, row });
  return row;
}

/**
 * objectstack#35593 — mounted beside the approval's button group wherever a
 * record header draws it, so the page knows a header hosts the decisions and
 * draws no fallback band. A count, not a flag: a phone draws the group in its
 * bottom bar while the header's row may draw it too.
 */
function ApprovalGroupBeacon({ onHosted }: { onHosted: (update: (n: number) => number) => void }) {
  useLayoutEffect(() => {
    onHosted((n) => n + 1);
    return () => onHosted((n) => n - 1);
  }, [onHosted]);
  return null;
}

/** The reader's arrangement is not written while the design mode's tab editor previews the default (objectstack#36499, objectstack#36737). */
const ignoreArrangementChange = (): void => {};

/**
 * objectstack#37487 (S5) — the cited section the record page last opened, as
 * `{ target: RECORD\nANCHOR, opened: CLICK }`, kept beside the component so it
 * outlives a remount or a swapped page root: a record-form overlay pushed over
 * the page (and Back after it) redraws the page without the click's history
 * state, and that redraw is no new click. It is dropped once no record page is
 * mounted any more, so a later visit to the same link opens its section again.
 */
let lastCitedSectionOpen: { target: string; opened: string } | null = null;
let mountedRecordPages = 0;

/**
 * objectstack#37802 — opens the field tab a cited section sits in, once per
 * citation (`citation` spells the record, anchor and chip click, as the
 * section effect's key does), in place of the entry: a tab switch afterwards
 * keeps the citation and opens nothing. Draws nothing.
 */
function OpenCitedFieldTab({
  tab,
  citation,
  open,
}: {
  tab: string;
  citation: string;
  open: (id: string, options?: { replace?: boolean }) => void;
}): null {
  useEffect(() => {
    open(tab, { replace: true });
    // Once per citation: `open` is re-made on every navigation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, citation]);
  return null;
}

/** Whether a cited-section open is a new one, and record it when it is. */
function claimCitedSectionOpen(target: string, opened: string): boolean {
  const last = lastCitedSectionOpen;
  if (last && last.target === target && (opened === '' || opened === last.opened)) return false;
  lastCitedSectionOpen = { target, opened };
  return true;
}

/** The record header's own entries that change a record, or open what does. */
const RECORD_WRITING_SYSTEM_ACTIONS: ReadonlySet<string> = new Set([
  'sys_claim',
  'sys_record_edit_save',
  'sys_edit',
  'sys_duplicate',
  'sys_change_owner',
  'sys_move_company',
  'sys_delete',
]);

export function RecordDetailView({ dataSource: hostDataSource, objects, onEdit, objectNameOverride, recordIdOverride, embedded }: RecordDetailViewProps) {
  // objectstack#46438 — in the app's Design mode the record is read and never
  // written, on its page, in a drawer and in a pane alike: everything below
  // writes through this source, and no field opens for a value it would refuse.
  const designModeRefusal = useDesignModeRecordRefusal();
  const dataSource = designModeRecordSource(hostDataSource, designModeRefusal);
  // objectstack#46519 — a block of the page may write through the shell's adapter.
  const blockAdapter = designModeRecordSource(useAdapter(), designModeRefusal);
  const params = useParams<{
    appName?: string;
    objectName?: string;
    recordId?: string;
    pageName?: string;
  }>();
  const appName = params.appName;
  const objectName = objectNameOverride ?? params.objectName;
  const recordId = recordIdOverride ?? params.recordId;
  const { showDebug } = useMetadataInspector();
  const { user, activeOrganization } = useAuth();
  const navigate = useNavigate();
  // objectui#2257 — the active detail tab is URL-addressable (`?tab=`), so it
  // survives the page subtree remounting (refreshKey-style save refreshes;
  // dev-StrictMode URL churn). Written with `replace` — switching tabs must
  // not stack history entries (Back would page through tabs and fight the
  // overlay contract where Back closes `?form=…`).
  const [tabSearchParams, setTabSearchParams] = useSearchParams();
  // objectstack#46129 — a comment notice about one of the record's files names
  // the file: the page opens at its attachments tab, in either layout.
  const linkedAttachment = embedded ? null : tabSearchParams.get(RECORD_ATTACHMENT_PARAM) || null;
  // A strip reads its tab when it mounts, so a link followed on the record
  // already open, and Back out of one, draw the page again at the address's tab
  // (`usePageTabsAddress` does the same). The page's own way out of a link, a
  // closed file or a tab picked, draws nothing again.
  const attachmentLinkKey = linkedAttachment
    ? [linkedAttachment, tabSearchParams.get(RECORD_COMMENTS_PARAM), tabSearchParams.get(RECORD_COMMENT_PARAM)].join(' ')
    : null;
  const drawnLinkKey = useRef(attachmentLinkKey);
  const leftLink = useRef(false);
  const [linkGeneration, setLinkGeneration] = useState(0);
  useLayoutEffect(() => {
    if (drawnLinkKey.current === attachmentLinkKey) return;
    drawnLinkKey.current = attachmentLinkKey;
    const left = attachmentLinkKey === null && leftLink.current;
    leftLink.current = false;
    if (!left) setLinkGeneration((n) => n + 1);
  }, [attachmentLinkKey]);
  const leaveAttachmentLink = useCallback((params: URLSearchParams) => {
    const linked = dropAttachmentLinkParams(params);
    if (linked) leftLink.current = true;
    return linked;
  }, []);
  const activeTabParam = linkedAttachment ? ATTACHMENTS_TAB : tabSearchParams.get(RECORD_DETAIL_TAB_PARAM) ?? undefined;
  const location = useLocation();
  const handleTabChange = useCallback((value: string) => {
    const sp = new URLSearchParams(window.location.search);
    if (!leaveAttachmentLink(sp) && sp.get(RECORD_DETAIL_TAB_PARAM) === value) return;
    sp.set(RECORD_DETAIL_TAB_PARAM, value);
    // `setSearchParams` is a navigation: without an explicit `state` it drops
    // the entry's history state, losing the list-origin `state.from` that
    // renders the "← All <object>" back link — switching tabs must keep it.
    setTabSearchParams(sp, { replace: true, state: location.state });
  }, [setTabSearchParams, leaveAttachmentLink, location.state]);
  // ── The active tab, `?related=object.field` (objectstack#27055, Target 9;
  // objectstack#27524, Targets 8 and 9) ── One path to a related list's every
  // record and column: a tab of the record's tab row (or a panel's header)
  // opens the list as a full-width table under the header, addressed by the
  // URL so it survives a reload and a shared link. Leaving 「概览」 PUSHES an
  // entry (the browser's Back returns to the page); moving between tabs
  // REPLACES it, so Back, Esc and 「概览」 all return to the page in one step.
  // Closing — Esc or 「概览」 — pops the entry when this view pushed it, and
  // otherwise replaces the URL without the parameter.
  const enlargedRelatedParam = linkedAttachment ? ATTACHMENTS_TAB : tabSearchParams.get(RECORD_RELATED_ENLARGE_PARAM) ?? undefined;
  // `replace`: the address takes the tab in place of its entry — a pinned page
  // narrowed out of its layout keeps the tab it implied (objectstack#35890).
  const openEnlargedRelated = useCallback((id: string, options?: { replace?: boolean }) => {
    const sp = new URLSearchParams(window.location.search);
    const linked = leaveAttachmentLink(sp);
    const open = linked ? ATTACHMENTS_TAB : sp.get(RECORD_RELATED_ENLARGE_PARAM);
    if (open === id && !linked) return;
    sp.set(RECORD_RELATED_ENLARGE_PARAM, id);
    if (open || options?.replace) {
      setTabSearchParams(sp, { replace: true, state: location.state });
      return;
    }
    const state = location.state && typeof location.state === 'object' ? location.state : {};
    setTabSearchParams(sp, { state: { ...(state as object), [RELATED_ENLARGE_PUSHED]: true } });
  }, [setTabSearchParams, leaveAttachmentLink, location.state]);
  const closeEnlargedRelated = useCallback(() => {
    if ((location.state as Record<string, unknown> | null)?.[RELATED_ENLARGE_PUSHED]) {
      navigate(-1);
      return;
    }
    const sp = new URLSearchParams(window.location.search);
    leaveAttachmentLink(sp);
    sp.delete(RECORD_RELATED_ENLARGE_PARAM);
    setTabSearchParams(sp, { replace: true, state: location.state });
  }, [setTabSearchParams, leaveAttachmentLink, location.state, navigate]);
  // The way back to where the page was opened from, which the page's top bar
  // draws (objectstack#27524, Target 7). Prefers an explicit history-state
  // `from` (legacy, in-session only), then falls back to the last ancestor in
  // the `?from=` URL trail — which, unlike history state, survives refresh and
  // shared links. Since the app's top bar draws no record crumb
  // (objectui#12461) this is the only one: each parent's own link carries the
  // trail above it.
  const originFromState = (location.state as any)?.from as { pathname?: string; label?: string } | undefined;
  const originFrom = useMemo<{ pathname?: string; label?: string } | undefined>(() => {
    if (originFromState?.pathname && originFromState?.label) return originFromState;
    const trail = decodeRecordTrail(new URLSearchParams(location.search).get(RECORD_TRAIL_PARAM));
    const parent = trail[trail.length - 1];
    if (!parent) return undefined;
    const baseAppUrl = appName ? `/apps/${appName}` : '';
    const shortId = parent.i.length > 12 ? `${parent.i.slice(0, 8)}…` : parent.i;
    return {
      pathname: buildRecordTrailHref(baseAppUrl, parent, trail.slice(0, -1)),
      label: parent.t || `#${shortId}`,
    };
  }, [originFromState, location.search, appName]);
  // objectstack#27524, Target 7 — a page a list opened knows that list: its
  // top bar steps the list's rows with ↑ ↓ and `j` / `k` (the arrow keys
  // scroll the page) and counts the record among the list's matched total
  // (objectstack#35853: 「第 N 条，共 M 条 · 视图名」). The view's name and the
  // bar's ✕ return to the list as it was left (objectstack#35854). A record
  // drawn in a pane has the pane's bar.
  const rootHref = useHref('/');
  const pageReturn = useRecordPageReturn(embedded ? undefined : recordId);
  const pageStepper = useMemo<RecordTopBarStepper | undefined>(
    () => (pageReturn.stepper && originFromState?.label
      ? { ...pageReturn.stepper, scope: originFromState.label, ...(pageReturn.toList ? { onScope: pageReturn.toList } : {}) }
      : pageReturn.stepper),
    [pageReturn.stepper, pageReturn.toList, originFromState?.label],
  );
  useRecordStepKeys(!embedded && !!pageStepper, pageStepper, { arrows: false });
  // objectstack#36111 — whether the shell draws its top-right button group on
  // this page (off while the top bar stands); the page face draws it in its
  // navigation row, before ✕. A pane or drawer never does: the page under it
  // has the group already.
  const renderShellGroup = useShellPageActionsSlot();
  const shellActions = renderShellGroup !== null && !embedded;
  // objectstack#36112 — the sidebar's expand button opens the page's
  // navigation row while the sidebar is collapsed.
  const renderSidebarExpand = useShellSidebarExpandSlot();
  // `language` is also the language a flow launch reads a refused write's
  // permission line in.
  const { t, language } = useObjectTranslation();
  // The DISPLAY locale the audit-history dates format with (objectui#10442).
  // `language` above stays for what it is: the key into per-locale LABEL maps.
  const displayLocale = useDisplayLocale();
  // The tenant default currency (ADR-0053) a `dynamic` currency diff reads,
  // the same `useLocalization().currency` the record page's cells read.
  // The zone is only what reads the history again: `formatAuditValue` takes it
  // from `@object-ui/core` (objectstack#43356).
  const { currency: tenantCurrency, timezone: displayTimeZone } = useLocalization();
  const { objectLabel, objectPluralLabel, viewLabel: _vLabel, sectionLabel, actionParamText, actionParamOptionLabel, actionDescription, actionSubmitText, actionCancelText, actionNoticeText, actionResultDialog, actionPreflight, fieldLabel, fieldOptionLabel } = useObjectLabel();
  // label + confirmText + successMessage through ONE call (objectui#4265) —
  // the three keys of an `_actions.<name>` bundle entry can no longer be
  // localized apart from one another on this surface.
  const localizeActionTexts = useActionTextLocalizer();
  const { isFavorite, toggleFavorite, refreshLabel: refreshFavoriteLabel } = useFavorites();
  const { addRecentItem } = useRecentItems();
  const [isLoading, setIsLoading] = useState(true);
  // How each activity read ended (refused, objectui#11195; failed,
  // objectstack#29188), stored per record as the discussion unit stores the
  // comment read's, so a refusal or a failure on record A never reaches record
  // B's panel.
  const [activityVerdictByRecord, setActivityVerdictByRecord] = useState<Record<string, FeedReadVerdict>>({});
  // objectstack#29188 — the sources a Retry asked to read again, per record.
  // The feed effect takes them when it runs on the bumped nonce, and reads only
  // those, directly (never from the page payload, which already answered).
  const feedRetryRef = useRef(new Map<string, Set<FeedSource>>());
  const [feedRetryNonce, setFeedRetryNonce] = useState(0);
  // objectstack#28737 — the 动态 stream's count the page payload answered, per
  // record (`recordPageTimeline`): `null` when it carried none.
  const [timelineCountByRecord, setTimelineCountByRecord] = useState<Record<string, { total: number; comments: number } | null>>({});
  // objectstack#28737 — the records whose feed holds only the 动态 panel's
  // activity rows of more: the 动态 tab reads the window when it opens.
  const [activityPeekByRecord, setActivityPeekByRecord] = useState<Record<string, boolean>>({});
  const [mentionSuggestions, setMentionSuggestions] = useState<MentionSuggestion[]>([]);
  // Screen-flow runtime: the paused `screen`-node flows launched from a record
  // action, or from a list on this page, shown one after another
  // (objectstack#36931 — a per-record bulk run can pause many).
  const screenFlows = useScreenFlowQueue();
  const enqueueScreenFlow = screenFlows.enqueue;
  // A record-action flow launch that ended `refused` without pausing (objectui#9973).
  const [flowRefusal, setFlowRefusal] = useState<FlowRefusalState>({ open: false });
  const [historyEntries, setHistoryEntries] = useState<any[] | null>(null);
  const [, setHistoryLoading] = useState(false);
  // objectstack#35412 — a title is read back only for the record it was
  // resolved for. The page stays mounted when it steps to another record (the
  // counter's ↓ ↑, the approvals queue's 「open the next one」), and the
  // breadcrumb, the favourite and the "Recently Accessed" entry never name the
  // new record with the old one's title.
  const routeRecordKey = `${objectName}:${recordId}`;
  const [heldRecordTitle, setHeldRecordTitle] = useState<{ record: string; title: string } | undefined>();
  const recordTitle = heldRecordTitle?.record === routeRecordKey ? heldRecordTitle.title : undefined;
  const objectDef = objects.find((o: any) => o.name === objectName);
  // objectstack#36366 — the object's action arrangement as the header draws
  // it: staged under the design mode, else as served. Keyed on content for the
  // synthesized page's memo below.
  const objectPins = useObjectPins(objectDef as any);
  const recordPinsKey = JSON.stringify(objectPins.record ?? null);
  const designModeOn = useDesignModeActive();
  // objectui#13385 (maintainer ruling, option B) — a record page inside the
  // Setup app draws no floating `ManagedByBadge`; the header's object-label
  // chip carries the badge's note instead. Read off the route's `:appName`, so
  // a `sys_*` object opened in any other app keeps the badge, and every page
  // outside Setup is unchanged. The note keeps the badge's own gate
  // (`useCanAuthorMetadata`, objectui#12194), so it is `null` for a caller who
  // could not see the badge either.
  const inSetupApp = isSetupAppSegment(appName);
  const managedByNote = useManagedByNote((objectDef as any)?.managedBy);

  // Publish record title to the navigation context so the top-bar breadcrumb
  // can display "Acme Platform Upgrade" instead of "#9U1_MmmxjiGR…". Skip
  // when embedded (drawer/split): the parent list route owns the breadcrumb.
  useRecordBreadcrumbTitle(embedded ? undefined : recordTitle);
  // objectstack#43809 — this record among the ones on screen: the ⌘K palette
  // and the single keys act on the top one, by what its header reports here.
  const recordActions = useRecordScope({ appSegment: appName, objectName, recordId, title: recordTitle }, !!embedded);
  // In a pane, the record's title is what its top bar's breadcrumb names
  // (objectstack#27524, Target 7); the pane's slot for the record's ⊟ is there
  // too (`RecordPaneBarToggles` below).
  // The report itself waits for `recordCrumbName` below (objectstack#36235).
  const paneBar = useRecordPaneBar();
  // objectstack#35593 — the page's top bar is the record's one header row: its
  // two slots for the record header (`page:header` draws its name and tags,
  // and its button group, into them), and whether a header holds the bar,
  // which turns the bar's own 「› 记录名」 into 「/」 before the header's name.
  // A pane's bar offers its own slots (`RecordStackDrawer`).
  const [barTitleSlot, setBarTitleSlot] = useState<HTMLElement | null>(null);
  const [barActionSlot, setBarActionSlot] = useState<HTMLElement | null>(null);
  const [barClaimed, setBarClaimed] = useState(false);
  // objectstack#45476 — the record whose header `⋯` is open, remembered for the
  // header that replaces this one: the default page's stands until the pages
  // are read, then the object's own page draws its own.
  const [headerMoreOpenFor, setHeaderMoreOpenFor] = useState<string | null>(null);
  const pageHeaderBar = useMemo<RecordHeaderBar>(
    () => ({ titleSlot: barTitleSlot, actionSlot: barActionSlot, claim: setBarClaimed }),
    [barTitleSlot, barActionSlot],
  );
  // The bar this record's header draws into: the page's, or the pane's (read
  // from above). A record drawn in a host's plain overlay has none.
  const paneHeaderBar = useContext(RecordHeaderBarContext);

  // Use the URL recordId as-is — it contains the actual record id.
  // Navigation code passes `record.id || record._id` directly into the URL
  // without adding any prefix, so no stripping is needed.
  const pureRecordId = recordId;
  // #2269 — "refresh data, don't rebuild UI": after an action/save succeeds
  // we INVALIDATE this record on the bus instead of bumping a key that
  // remounted the whole DetailView (destroying tab/scroll/inline-edit state).
  // `recordInvalidationNonce` is the read side: it bumps when THIS record (or
  // its object) is invalidated by anyone — the form overlay, an action, an
  // undo, or any dataSource write via the MutationEvent bridge.
  const liveRecordNonce = useDataInvalidation(objectName || undefined, pureRecordId || undefined);
  // A write that DELETES this record leaves the page nothing to read: the
  // record is not read again (the delete from this page's own header then
  // navigates away). The delete's mutation event is caught here, in the same
  // synchronous dispatch that invalidates the record on the bus, so the
  // render that event causes already holds the record's reads (the nonce
  // stays at the value it had) and draws the missing state instead of the
  // body, whose readers (the field access, the approvals) would each ask the
  // server for the gone record. Router navigation runs as a transition, so
  // it lands after that render.
  const committedRecordNonce = useRef(liveRecordNonce);
  useEffect(() => {
    committedRecordNonce.current = liveRecordNonce;
  }, [liveRecordNonce]);
  const deletedRecordKey = objectName && pureRecordId ? JSON.stringify([objectName, pureRecordId]) : null;
  const [deletedRecord, setDeletedRecord] = useState<{ key: string; nonce: number } | null>(null);
  useEffect(() => {
    if (!deletedRecordKey || typeof dataSource?.onMutation !== 'function') return;
    const object = String(objectName).toLowerCase();
    return dataSource.onMutation((e: { type?: string; resource?: string; id?: string | number }) => {
      if (e?.type !== 'delete' || e.id == null || String(e.id) !== pureRecordId) return;
      if (String(e.resource ?? '').toLowerCase() !== object) return;
      setDeletedRecord({ key: deletedRecordKey, nonce: committedRecordNonce.current });
    });
  }, [dataSource, deletedRecordKey, objectName, pureRecordId]);
  const recordDeleted = deletedRecord !== null && deletedRecord.key === deletedRecordKey;
  const recordInvalidationNonce = recordDeleted ? deletedRecord.nonce : liveRecordNonce;
  // objectui#12244 — the record load's SECOND trigger: a write to one of this
  // record's related CHILD objects. Bumped by the subscription beside
  // `childRelations` below, which explains why it exists.
  const [childInvalidationNonce, setChildInvalidationNonce] = useState(0);
  const notifyRecordChanged = useCallback(() => {
    if (objectName) notifyDataChanged({ objectName, recordId: pureRecordId || undefined });
  }, [objectName, pureRecordId]);
  // objectstack#30337 — what `refreshAfter: true` refreshes: the spec's "refresh
  // the view after execution", and on this page the view is the record AND its
  // related lists. An action's target may write the CHILDREN (a team's Add
  // Member writes a membership row), and the client cannot know which objects
  // it wrote, so the page refreshes every child object it lists as well: their
  // lists refetch and their counts (keyed on the child) re-count. Read through
  // a ref because the child set is derived further down this component; one
  // synchronous dispatch batch, so the record is still read once (the
  // child-write subscription below and this record's own nonce bump together).
  const pageChildObjectsRef = useRef<string[]>([]);
  const notifyViewChanged = useCallback(() => {
    notifyRecordChanged();
    for (const child of pageChildObjectsRef.current) {
      if (child !== objectName) notifyDataChanged({ objectName: child });
    }
  }, [notifyRecordChanged, objectName]);
  // Manual refresh (objectui#3460) — the producer for `RecordContext.refresh`,
  // which `page:header` turns into the ⟳ button at the end of the header row.
  //
  // Scope is deliberately `'*'`, not this record: the reason a user reaches for
  // refresh is a write made by SOMEONE ELSE (another operator started the work
  // order, a child row got reported) — a write this client never saw, so it
  // cannot know which objects it touched. `'*'` treats everything mounted as
  // stale, so the main record, every related child list and the tab-count
  // badges all refetch in place over the #2269 bus: no remount, so tab /
  // scroll / in-progress inline-edit state all survive.
  const handleManualRefresh = useCallback(() => {
    notifyDataChanged({ objectName: '*' });
  }, []);
  // First phase covers the standalone record ROUTE only. Embedded hosts — the
  // list drawer and the split-pane preview (ObjectView / ObjectDataPage /
  // InterfaceListPage all mount this same view with `embedded`) — wrap it in
  // overlay chrome that already owns its own controls, and the #3460 ruling
  // keeps ⟳ off those surfaces for now. `undefined` is the opt-out
  // `page:header` reads, so nothing renders there.
  const headerRefresh = embedded ? undefined : handleManualRefresh;
  // objectstack#36309 — the header's re-read (`RecordContext.reread`) is not
  // the ⟳: the stage menu draws in a drawer too, and its 409 answer must read
  // the record again there, so every host provides it. Same `'*'` scope as the
  // ⟳: a 409 is exactly a write this client never saw.
  const headerReread = handleManualRefresh;

  // Record-scoped presence ("who else is viewing this record"). The default
  // PresenceProvider source is a no-op, so this resolves to `[]` until a
  // realtime transport (WebSocket-backed source) is wired in by the host
  // app — see `@object-ui/collaboration`'s `<PresenceProvider>`. The
  // PresenceAvatars row is hidden when the array is empty, so the
  // affordance is invisible until the transport lights up.
  const recordPresence = useRecordPresence(objectName, pureRecordId);

  // The drawer of a list drawn in Studio's page editor: the favorites and the
  // recent items are saved on the reader's account, not through the data
  // source, so there they are left alone.
  const previewing = usePreviewMode();
  const favoriteRecord = useMemo(() => {
    if (!objectName || !pureRecordId || previewing) return null;
    return recordFavoriteItem(appName, objectName, pureRecordId, recordTitle);
  }, [appName, objectName, pureRecordId, recordTitle, previewing]);
  const isRecordFavorite = favoriteRecord ? isFavorite(favoriteRecord.id) : false;
  const handleToggleRecordFavorite = useCallback(() => {
    if (favoriteRecord) toggleFavorite(favoriteRecord);
  }, [favoriteRecord, toggleFavorite]);
  // objectstack#39945 — starred in another app: the header star offers that
  // app's choices (「已收藏于 X」) instead of toggling.
  const recordFavoriteElsewhere = useRecordFavoriteElsewhere(appName, favoriteRecord?.id);

  // ─── Page Assignment (Salesforce Lightning-style record Pages) ──────
  // If a PageSchema(type='record') is authored for this object, render
  // it via SchemaRenderer (which dispatches to the registered 'record'
  // PageRenderer in @object-ui/components). Otherwise the no-assignedPage
  // branch synthesizes a canonical Page via `buildDefaultPageSchema(objectDef)`
  // so the default detail page rides the same SchemaRenderer pipeline as
  // custom pages. (ADR-0085 PR4 removed the legacy DetailView monolith and
  // its `renderViaSchema` kill-switch — schema-driven is the only path.)
  //
  // objectui#12715 — the NAMED record page route
  // (`:objectName/record/:recordId/page/:pageName`, `RECORD_NAMED_PAGE_ROUTE`
  // in `console/AppContent.tsx`) names the page in the URL. It is honoured only
  // when that page is a record page of THIS object (`isRecordPageOf`, the same
  // reading the object-based lookup filters with); any other name is refused
  // with a visible not-found state. There is no fallback: while the pages load
  // nothing is drawn, and a refused name never draws the default page or a
  // synthesized one, so a print of this URL can never put a different document
  // on paper. An embedded detail (drawer / split pane) is keyed by its
  // overrides, not by the host route, so it never reads the segment. On the
  // record route itself `requestedPageName` is undefined and the lookup is the
  // object's default record page, exactly as before.
  //
  // The app the record opens in picks its own record page first
  // (`PageSchema.apps`, maintainer ruling A on objectstack#28979): the
  // route's `:appName` segment is resolved to its app and the app's NAME is
  // what the assignment compares, never the segment itself, which carries the
  // package id when the app has one (`appRouteSegment`). Where a package ships
  // two apps, the package id resolves to the first (`matchAppBySegment`), so
  // the second app's scoped page opens under its name segment only. A record
  // drawer reads the same segment: it is opened inside the host route's app.
  //
  // objectstack#42128 — the pages are read the way `usePageAssignment` reads
  // them: the object's own pages (`readRecordPages`, answered from the app
  // bundle for an object it holds) where the provider offers them. ⛔ Never
  // `useMetadata().pages` on the record route: reading it loads the whole page
  // list; only the named page route without that reader reads it.
  const requestedPageName = embedded ? undefined : params.pageName;
  const metadata = useMetadata();
  const metadataApps = metadata.apps;
  const readMetadataItem = metadata.getItem;
  const routeApp = matchAppBySegment(metadataApps, appName);
  const assignment = usePageAssignment(objectName, requestedPageName ? { pageName: requestedPageName } : { app: routeApp?.name });
  const pageAssignmentLoading = assignment.loading;
  const namedPageCandidates: unknown = !requestedPageName
    ? undefined
    : objectName && metadata.readRecordPages
      ? metadata.readRecordPages(objectName).pages
      : metadata.pages;
  // Page names are unique within a package only, so the page is the one of the
  // app in the route (`namedRecordPageOf`). It is picked once, here: the state
  // below judges the page that is drawn. The assignment starts the page reads
  // and says when they are in hand; its own `pageName` answer, the first page
  // of that name whichever package ships it, is not read.
  const routePackageId = (routeApp as { _packageId?: unknown } | undefined)?._packageId ?? appName;
  const objectPackageId = (objectDef as { _packageId?: unknown } | undefined)?._packageId;
  const namedPage = useMemo(
    () => (requestedPageName && !pageAssignmentLoading
      ? namedRecordPageOf(namedPageCandidates, requestedPageName, objectName, [routePackageId, objectPackageId])
      : undefined),
    [requestedPageName, pageAssignmentLoading, namedPageCandidates, objectName, routePackageId, objectPackageId],
  );
  const namedPageState: 'none' | 'pending' | 'accepted' | 'refused' = !requestedPageName
    ? 'none'
    : pageAssignmentLoading
      ? 'pending'
      : isRecordPageOf(namedPage, objectName) ? 'accepted' : 'refused';
  // A named page is read by its `kind`, as the assignment reads the default one.
  const namedSlots = namedPage?.kind === 'slotted' ? namedPage.slots ?? NO_NAMED_SLOTS : null;
  const resolvedPage = requestedPageName ? (namedSlots ? null : namedPage ?? null) : assignment.page;
  const resolvedSlots = requestedPageName ? namedSlots : assignment.slots;
  const namedPageBlocked = namedPageState === 'pending' || namedPageState === 'refused';
  // objectstack#26988 — a related list or rail entry the page lists for an
  // object this install does not hold is left out, by the rule `DashboardView`
  // prunes widgets with: the registered object list. That list is this view's
  // `objects` — the one `deriveRelatedLists` reads below, and on a scoped
  // record route the objects the page binds, each asked by name
  // (objectui#13046). ⛔ Never `useMetadata().objects` here: reading it loads
  // the whole registry the scope exists to spare (objectui#12811). Both the
  // authored page and a slotted page's slots are pruned, so every reader
  // downstream — the effective page, the composed page, and the child-write
  // subscription (objectstack#26890), which has nothing to watch on an object
  // that cannot be written — sees one page. Deferred while the list is empty.
  const registeredObjectNames = useMemo(
    () => new Set<string>(objects.map((o: any) => o?.name).filter(Boolean)),
    [objects],
  );
  // objectstack#36150 — an authored full record page is drawn on the desktop
  // full page only; on a phone and in an embedded host (drawer, split pane)
  // the record takes the standard page (`authoredRecordPageApplies`, which
  // names the two exceptions: a page named in the URL, and the platform
  // pages listed in `OBJECTS_KEEPING_AUTHORED_PAGE`). Slotted pages are the
  // standard page already and keep their slots everywhere.
  const phone = usePhoneViewport();
  const authoredPageHere = authoredRecordPageApplies({ embedded, phone, objectName, requestedPageName });
  const assignedPage = useMemo(
    () => (namedPageBlocked || !authoredPageHere ? null : pruneUnregisteredRecordPageObjects(resolvedPage, registeredObjectNames)),
    [namedPageBlocked, authoredPageHere, resolvedPage, registeredObjectNames],
  );
  const assignedSlots = useMemo(
    () => (namedPageBlocked ? null : pruneUnregisteredRecordPageObjects(resolvedSlots, registeredObjectNames)),
    [namedPageBlocked, resolvedSlots, registeredObjectNames],
  );
  const synthesizedPage = useMemo(() => {
    // Synthesizer drives two cases:
    //   1) no assignedPage at all → pure default detail page
    //   2) assignedSlots (slotted page) → synth with slot overrides
    // In either case the page-record load effect below only needs
    // "is there a page?"; the fully-detailed schema is rebuilt at
    // render time once the synth parts (sections, related, …) are known.
    if (assignedPage) return null;
    if (!objectDef) return null;
    // A named page that is still loading or was refused is never replaced by
    // the synthesized default (objectui#12715).
    if (namedPageBlocked) return null;
    return buildDefaultPageSchema(objectDef as any, assignedSlots ? { slots: assignedSlots } : undefined);
  }, [assignedPage, assignedSlots, objectDef, namedPageBlocked]);
  const effectivePage = assignedPage || synthesizedPage;
  // ─── One page, laid out by its width (objectstack#26678, #27524) ─────
  // The synthesized default page — and a slotted page, which always keeps the
  // default tab strip — is laid out by the width of the container it occupies,
  // by one rule wherever this view is drawn (the page, the split pane, the
  // overlay drawer, the maximized pane): details | the right column from
  // 760 px (wide from 1120), one column below that (`recordPageTierFor`).
  // There is no tabbed tier (objectstack#27524, Target 6). Measured on this
  // view's root, never the viewport. An authored full page is drawn as
  // authored, so it never measures (the slotted `tabs` slot that once opted a
  // page out too retired, objectstack#27053). `null` until the first reading
  // lands (a layout effect, so never painted): the page body is held for that
  // one commit rather than drawn at a width it does not have.
  const [pageRootEl, setPageRootEl] = useState<HTMLDivElement | null>(null);
  const pageColumnsEligible = !assignedPage && !namedPageBlocked;
  // ─── The record's comment panel (objectstack#36075) ──────────────────
  // Offered on the desktop full page, wherever the page draws the platform's
  // own 动态 stream: the default page and a slotted one. That is where the
  // stream gives its comments up to the panel; a page whose author composed
  // it keeps its discussion where the author put it (a page is what its
  // author composes), and an object with feeds off has none. The phone's
  // comment page is its own surface. Open or closed is the reader's, kept in
  // this browser; beside the record it takes 380 px from the page, whose tier
  // is judged on what is left.
  //
  // objectstack#36225 — a record drawn embedded (the side preview, and any
  // drawer a list or a record page opens) has no comment panel and no
  // comments icon: the comments are the full page's, one 「Open as full page」
  // away. Its 动态 stream gives them up all the same, so the preview shows
  // no comment and no composer anywhere.
  const commentsPhone = usePhoneViewport();
  const commentsEligible = !!objectDef && objectDef.enable?.feeds !== false && pageColumnsEligible && !!pureRecordId;
  const commentsPanelOffered = commentsEligible && !commentsPhone && !embedded;
  const commentsLeftToFullPage = commentsEligible && !!embedded;
  // objectstack#36076 — the phone's comment page, on the same pages: a page
  // over the record page, addressed by `?comments=` (empty: the threads; a
  // top-level comment's id: that thread). A phone draws no drawer or pane.
  const commentsPageOffered = commentsEligible && commentsPhone && !embedded;
  // Either surface holds the record's comments, so the 动态 stream gives
  // them up and names its system entries alone — as it does in a preview,
  // whose comments are the full page's.
  const commentsSurfaceOffered = commentsPanelOffered || commentsPageOffered;
  const streamGivesUpComments = commentsSurfaceOffered || commentsLeftToFullPage;
  // objectstack#46129 — beside a linked file, the comment parameters are the
  // file's, so neither surface opens. Closing the file stays on its tab.
  const linkedAttachmentThread = linkedAttachment ? tabSearchParams.get(RECORD_COMMENTS_PARAM) || null : null;
  const linkedAttachmentComment = linkedAttachmentThread ? tabSearchParams.get(RECORD_COMMENT_PARAM) || null : null;
  const dropAttachmentLink = useCallback(() => {
    const sp = new URLSearchParams(window.location.search);
    if (!leaveAttachmentLink(sp)) return;
    sp.set(pageColumnsEligible ? RECORD_RELATED_ENLARGE_PARAM : RECORD_DETAIL_TAB_PARAM, ATTACHMENTS_TAB);
    setTabSearchParams(sp, { replace: true, state: location.state });
  }, [setTabSearchParams, leaveAttachmentLink, location.state, pageColumnsEligible]);
  const attachmentLink = useMemo<AttachmentLink | null>(
    () =>
      linkedAttachment
        ? { attachmentId: linkedAttachment, threadId: linkedAttachmentThread, commentId: linkedAttachmentComment, onClosed: dropAttachmentLink }
        : null,
    [linkedAttachment, linkedAttachmentThread, linkedAttachmentComment, dropAttachmentLink],
  );
  const commentsParam = commentsPageOffered && !linkedAttachment ? tabSearchParams.get(RECORD_COMMENTS_PARAM) : null;
  const commentsPageOpen = commentsParam !== null;
  const commentsPageThread = commentsParam ? commentsParam : null;
  // objectstack#36410 — a comment notice's link (`?comments={thread}`, and
  // `&comment={reply}` for a reply): on the desktop it opens the panel at
  // that thread, whatever this browser last chose, without changing the
  // choice; on the phone the page above opens at it. The comment to scroll
  // to rides with either.
  const commentsLinkParam = commentsPanelOffered && !linkedAttachment ? tabSearchParams.get(RECORD_COMMENTS_PARAM) : null;
  const commentsLinkThread = commentsLinkParam ? commentsLinkParam : null;
  const commentsLinkComment = commentsLinkThread || commentsPageThread ? tabSearchParams.get(RECORD_COMMENT_PARAM) || null : null;
  // Opening pushes an entry (Back and 「‹」 return to the record where it was
  // scrolled: the record stays mounted under the page), a thread pushes one
  // over the list, and 「‹」 pops the entry this view pushed or, on an entry a
  // reload or a link reached, replaces the URL one level up.
  const openCommentsPage = useCallback((thread?: string) => {
    const sp = new URLSearchParams(location.search);
    sp.set(RECORD_COMMENTS_PARAM, thread ?? '');
    // Another thread, or the list: the linked comment was the old thread's.
    sp.delete(RECORD_COMMENT_PARAM);
    sp.delete(RECORD_ATTACHMENT_PARAM);
    const state = location.state && typeof location.state === 'object' ? location.state : {};
    setTabSearchParams(sp, { state: { ...(state as object), [COMMENTS_PUSHED]: true } });
  }, [setTabSearchParams, location.search, location.state]);
  const leaveCommentsPage = useCallback(() => {
    if ((location.state as Record<string, unknown> | null)?.[COMMENTS_PUSHED]) {
      navigate(-1);
      return;
    }
    const sp = new URLSearchParams(location.search);
    if (sp.get(RECORD_COMMENTS_PARAM)) sp.set(RECORD_COMMENTS_PARAM, '');
    else sp.delete(RECORD_COMMENTS_PARAM);
    sp.delete(RECORD_COMMENT_PARAM);
    setTabSearchParams(sp, { replace: true, state: location.state });
  }, [setTabSearchParams, location.search, location.state, navigate]);
  // Closed, the focus goes back to the comments icon that opened the page.
  const commentsPageWasOpen = useRef(false);
  useEffect(() => {
    if (commentsPageWasOpen.current && !commentsPageOpen) {
      document.querySelector<HTMLElement>('[data-record-top-bar] [data-comments-button]')?.focus({ preventScroll: true });
    }
    commentsPageWasOpen.current = commentsPageOpen;
  }, [commentsPageOpen]);
  const [commentsOpenChosen, setCommentsOpenChosen] = useCommentsPanelOpen();
  const commentsOpen = commentsPanelOffered && (commentsOpenChosen || commentsLinkThread !== null);
  // Closing a panel a link opened drops the link's params (replacing the
  // entry), so it stays closed; opening or closing is still the reader's
  // stored choice.
  const setCommentsOpen = useCallback((open: boolean) => {
    if (!open && commentsLinkThread !== null) {
      const sp = new URLSearchParams(location.search);
      sp.delete(RECORD_COMMENTS_PARAM);
      sp.delete(RECORD_COMMENT_PARAM);
      setTabSearchParams(sp, { replace: true, state: location.state });
    }
    setCommentsOpenChosen(open);
  }, [commentsLinkThread, location.search, location.state, setTabSearchParams, setCommentsOpenChosen]);
  const commentsPlacement = commentsPanelPlacement(useWindowWidth());
  const recordPageTier = useRecordPageTier(pageRootEl, {
    enabled: pageColumnsEligible,
    reservedWidth: commentsOpen && commentsPlacement === 'beside' ? COMMENTS_PANEL_WIDTH : 0,
  });
  const pageLaidOut = recordPageTier !== null;
  const columnScope = objectPreferenceScope(objectName ?? '');
  // objectstack#35890 — the width the reader dragged the pinned left column
  // (the details beside the other tabs on a wide full page) to, per object,
  // kept in the console's workspace-preference store — never metadata. With
  // no choice: 400.
  const [detailsWidth, setDetailsWidth] = useWorkspacePreference(
    RECORD_DETAILS_WIDTH_PREFERENCE,
    columnScope,
    RECORD_PAGE_DETAILS_WIDTH,
  );
  // objectstack#27055 — the reader's arrangement of the related cards (order,
  // hidden), per object, in the same store. Laid over the default order by
  // `RelatedCardStack`; never metadata.
  const [relatedArrangement, setRelatedArrangement] = useWorkspacePreference(
    RECORD_RELATED_ARRANGEMENT_PREFERENCE,
    columnScope,
    EMPTY_RELATED_ARRANGEMENT,
  );
  // objectstack#35890 — the tab the laid-out page shows (`RecordPageColumns`
  // tells): on a pinned page it is a tab the address may not name.
  const [shownRecordTab, setShownRecordTab] = useState<string | null>(null);
  // objectstack#42435 — and the next open of this object asks the list it
  // showed at the tab's window (`recordPageOpenTabOf`).
  // objectstack#42591 — and this open's follow-up, when it has not gone out
  // yet, asks the list it shows at the tab's window too (`openRecordPageTab`):
  // the first open of the object has nothing remembered.
  const reportShownRecordTab = useCallback((id: string) => {
    setShownRecordTab(id);
    if (!objectName) return;
    rememberRecordPageShownTab(objectName, !!embedded, id);
    if (recordId) openRecordPageTab(objectName, recordId, id);
  }, [objectName, embedded, recordId]);
  const [pageRecord, setPageRecord] = useState<any>(null);
  // objectstack#34586 — a request opened from the approvals queue: the top
  // bar's 「处理后打开下一条」, and the next request once a decision takes this
  // one out of the reader's queue.
  const approvalQueueSwitch = useApprovalQueueAdvance(
    !embedded && objectName === SYS_APPROVAL_REQUEST_OBJECT ? recordId : undefined,
    pageRecord,
  );
  // 'idle' | 'loading' | 'loaded' | 'missing' | 'forbidden' | 'failed' —
  // distinguishes "haven't tried yet" from each way the read can end. The
  // short-circuits below render a clean empty state for the last three
  // instead of a half-broken page chrome (rail + discussion), one per answer
  // (objectui#11902):
  //
  //   - `missing`   — the read resolved with no record. The adapter answers a
  //     404 that way (`ObjectStackAdapter.findOne` resolves `null`), so this is
  //     the not-found state, and the only one that says "not found".
  //   - `forbidden` — the read was REFUSED: `classifyLoadError`'s `forbidden`
  //     kind (a 403 / `PERMISSION_DENIED`), the shared classifier the list
  //     view's error panel, the activity feed and the attachments panel read.
  //   - `failed`    — every other rejection (a 5xx, a transport error, …). It
  //     says the load failed and offers Retry, which re-runs the same read.
  //
  // Every rejection used to land on `missing`, so a refused read told the
  // viewer the record "may have been deleted" — and they reported a lost record
  // instead of asking for access — and a transient failure looked final.
  //   - `accessEnded` — a `missing` answer that follows this viewer's OWN
  //     approval decision on this record (objectstack#26589, below).
  const [pageRecordStatus, setPageRecordStatus] = useState<
    'idle' | 'loading' | 'loaded' | 'missing' | 'accessEnded' | 'forbidden' | 'failed'
  >('idle');
  // objectstack#35412 — which record `pageRecord` holds (`object:id`). A step
  // to another record reads it in place, so until that read lands `pageRecord`
  // is the record left behind, and nothing names the route's record from it.
  const [pageRecordFor, setPageRecordFor] = useState<string | null>(null);
  // objectstack#29704 — the server's code and sentence for a `failed` read it
  // ANSWERED (a 500 it explained), read by the list page's own rule
  // (`answeredLoadFailure`). `null` = no answer, so the state keeps its
  // "check your connection" sentence, which is only true of that case.
  const [pageRecordFailure, setPageRecordFailure] = useState<AnsweredLoadFailure | null>(null);
  // The record-load effect's own `loadRecord`, for the `failed` state's Retry
  // (objectui#11902). Held so Retry re-runs THE read the page already makes —
  // same request, same cancellation guard — rather than a second read path.
  // Cleared with the effect, so a Retry can never run a superseded load.
  const reloadPageRecordRef = useRef<(() => void) | null>(null);
  // objectstack#27627 — the record page payload the open asked (the layout
  // effect after the header gates below), for the record-load effect to take
  // the record from: `recordKey` is the read it answers (object, record and
  // `$expand`), `generation` the invalidation count when it was asked, so a
  // load after any change reads the record again instead.
  const recordPageRead = useRef<{
    recordKey: string;
    generation: number;
    /** objectstack#41788 — the first request's answer: the record, its field projection and its data lock. */
    payload: Promise<RecordPagePayload | null>;
    /**
     * objectstack#41788 — the follow-up's answer: every other part the open
     * asked (the related lists, the verdicts, the approvals and the streams),
     * sent once `payload` answered.
     */
    parts: Promise<RecordPagePayload | null>;
    /**
     * objectstack#28470 — the feed's record (`object:id`, the thread id) and
     * which of its reads the payload answers: the feed effect takes those
     * from it and reads only the others.
     */
    feedKey: string;
    discussion: boolean;
    activity: boolean;
    /**
     * objectstack#28737 — how many activity rows the payload asked (fewer
     * than the window when it asked the 动态 panel's), and whether it asked
     * the stream's count.
     */
    activityRows: number;
    timeline: boolean;
    /**
     * objectstack#30035 — the stream parts the open asked, as asked: the
     * feed's re-read after a change to this record asks these again.
     */
    streams: RecordPageStreamsAsk;
  } | null>(null);
  // objectstack#30035 — the feed's re-read of the streams the open asked, once
  // this record changed after the open: one ask per record and invalidation
  // count, joined by every later run of the feed effect at that count.
  // objectstack#45464 — or the streams that came with the assistant's turn
  // (`takeTurnStreams` below): `generation` is null while the page is about to
  // read again, and the next run takes them at its count.
  const feedStreamsReread = useRef<{
    feedKey: string;
    generation: number | null;
    streams: RecordPageStreamsAsk;
    payload: Promise<RecordPagePayload | null>;
  } | null>(null);
  const [feedTurnNonce, setFeedTurnNonce] = useState(0);
  // The streams the feed shows, as the turn's request asks them; written below,
  // where the feed says what it shows.
  const turnStreamsRef = useRef<RecordPageStreamsAsk | null>(null);
  // objectstack#26589 — the record this viewer just decided an approval on,
  // as `objectName` + `recordId`. A pending approver with no standing access
  // reads the record only while their step waits (objectstack#26180): the
  // server revokes that read when the step ends, so the re-read that follows
  // their own decision answers 404. That 404 is the read ENDING, not a lost
  // record, and the load below draws `accessEnded` for it, not "Record not
  // found". Only `handleApprovalActionDone` sets it, so any 404 that does not
  // follow this viewer's decision on THIS record is still `missing`: the load
  // compares it with the record it reads, so a move to another record never
  // inherits it. Cleared by a read that answers the record (a viewer with
  // standing access keeps reading it).
  const decidedRecordRef = useRef<string | null>(null);
  // objectstack#46763 — the record this reader reads only because an approval
  // step waits on them, as the server answered with it (`recordReadBasis.ts`):
  // the page draws no write of it but the decision. It holds for as long as the
  // page draws that record, which on the way to the next one is until the next
  // one's answer is in.
  const [stepOnlyRecord, setStepOnlyRecord] = useState<string | null>(null);
  const readBasisRef = useRef<{ record: string; stepOnly: boolean } | null>(null);
  const writesWithheld = stepOnlyRecord !== null
    && (stepOnlyRecord === `${objectName}:${pureRecordId}` || stepOnlyRecord === pageRecordFor);

  // Permissions context.
  //
  // ⚠️ [objectui#7230] THE POSITION IS LOAD-BEARING, not cosmetic. This used to
  // be a `usePermissions()` call ~670 lines below, next to the header's
  // Edit/Delete gates. The record-load effect just below FLS-gates its
  // `$expand`, and that gated list is computed DURING render (objectui#11699)
  // — so reading `perms` there while the binding was still declared below
  // would hit the temporal dead zone and throw
  // `Cannot access 'perms' before initialization`: a crash, not a stale value.
  // The hook moved up; the site below destructures THIS value instead of
  // calling the hook a second time, so the hook order is unchanged in shape.
  // Same structural note PR #7229 recorded for `ListView`'s memo.
  const perms = usePermissions();
  // objectstack#47369 — the delete toast's way to the object's recycle bin.
  const openRecycleBin = useRecycleBinLink(objectName);
  // The record pane this view is drawn in, if any (objectstack#27545): its
  // 「Open as full page」 is the header `⋯`'s last item.
  const recordPane = useRecordPane();

  // What the page-record read below SENDS, held as primitives (objectui#11699).
  //
  // The record-load effect used to depend on three object identities —
  // `effectivePage`, `objectDef` and `perms` — while all it reads from them
  // is a yes/no ("is there a page?") and one list (the relations to expand).
  // Measured on full reloads of a showcase record page, the record's `$expand`
  // read went out twice in sequence, and the second run had changed nothing
  // but `objectDef`'s identity: a JSON-equal definition, with the very same
  // `fields` object, handed down again as a new object by a host re-render.
  // `effectivePage` was the same trap one step removed: the synthesized page
  // is a `useMemo` over `objectDef`, and an assigned page landing replaces it
  // without changing anything the read sends.
  //
  // So the effect keys on the DATA it reads (AGENTS.md #10), never on the
  // objects it reads it from: a new object carrying the same relations, an
  // assigned page taking over from a synthesized one, a discarded memo, or a
  // permission answer that leaves the list as it was does not read the record
  // again; a list that CHANGES does.
  const hasPage = !!effectivePage;
  // Expand lookup/master_detail fields so the page receives display
  // names (e.g. account.name) rather than raw foreign-key IDs. The
  // page subtitle interpolation and record:* renderers depend on this.
  //
  // [objectui#7230] FIELD-LEVEL SECURITY ON `$expand`, the gate
  // objectui#7215 / PR #7229 put on the two projection sites in its scope.
  // `$select` on a denied lookup asks the server for a bare foreign key;
  // `$expand` asks it to RESOLVE the relation and hand back the related
  // record — the larger of the two requests.
  //
  // ⚠️ NO COLUMN LIST IS PASSED HERE, which makes this the sharpest of the
  // family: `buildExpandFields` reads an absent column list as "no column
  // restriction" and falls back to EVERY declared relation on the object,
  // denied ones included. Every record page in the console therefore asked
  // for the object's full relation set by default, not by configuration.
  //
  // Graded as objectui#7215 graded it, by measurement rather than assumption:
  // against ObjectStack this is defence-in-depth, because `plugin-security`'s
  // `FieldMasker.maskRecord` does `delete result[field]` on every unreadable
  // key and objectql's expand path writes the resolved record back under THAT
  // SAME KEY, so one statement removes the expanded object and the bare id
  // alike; the expansion sub-read itself takes the referenced object's full
  // CRUD + RLS + FLS treatment (objectstack#7626). It is load-bearing for a
  // backend that does not strip.
  //
  // ⭐ THE GATE IS ON THE HELPER'S OUTPUT. There is no input to gate on this
  // site, and the output holds only DECLARED reference-bearing fields, so the
  // "`checkField` answers false for an undeclared key" trap is structurally
  // unreachable and a derived / host-joined key is never judged. An
  // unanswered policy filters nothing. The gated list is the effect's
  // dependency (as a string), so an answer that NARROWS it re-reads the record
  // without the denied relation the moment it arrives, and an answer that
  // leaves it as it was reads nothing again (objectui#11699). Pinned in
  // `RecordDetailView.expandFls-7230.test.tsx` and
  // `RecordDetailView.recordOpenRequests-11699.test.tsx`.
  // objectstack#41788 — one helper computes it here and where the record route
  // starts the page's first request (`recordRouteFirstPaintRequestOf`), so the
  // page's request is the route's, and joins it.
  const pageRecordExpand = JSON.stringify(recordPageRecordExpandOf(objectName, objectDef, perms));

  // objectstack#44608 — the assistant beside the page may have written the
  // record: it is read again once the turn is over, and the page with it when
  // it differs. `rowEdits` is what it waits for: the edits under way.
  // objectstack#45359 — when it does not, the related lists that came with it
  // are compared with what the page shows of them (`relatedReaders`).
  const recordPagePlanRef = useRef('');
  // objectstack#45464 — the comments and activity that came with the turn's
  // request: the feed takes them where they differ from its last answer.
  const takeTurnStreams = async (page: RecordPagePayload, streams: RecordPageStreamsAsk, pageRefreshes: boolean) => {
    const turn = { feedKey: `${objectName}:${pureRecordId}`, streams, payload: Promise.resolve(page) };
    // The page's refresh runs the feed's read by itself.
    if (pageRefreshes) {
      feedStreamsReread.current = { ...turn, generation: null };
      return;
    }
    const generation = recordPageGenerationRef.current;
    const opened = recordPageRead.current;
    const held = feedStreamsReread.current?.feedKey === turn.feedKey
      ? feedStreamsReread.current.payload
      : opened?.feedKey === turn.feedKey ? opened.parts : null;
    const last = await held?.catch(() => null);
    const streamsOf = (answer: RecordPagePayload | null | undefined) =>
      JSON.stringify([answer?.discussion, answer?.activity, answer?.timeline]);
    if (streamsOf(last) === streamsOf(page)) return;
    feedStreamsReread.current = { ...turn, generation };
    setFeedTurnNonce((n) => n + 1);
  };
  const { rowEdits, relatedReaders, takeRead: takeRereadRecord } = useRecordPageReread({
    enabled: hasPage && !!pureRecordId && !!objectName && !recordDeleted,
    dataSource,
    objectName,
    recordId: pureRecordId,
    expand: pageRecordExpand,
    relatedLists: () => (recordPagePlanRef.current ? JSON.parse(recordPagePlanRef.current).related : null),
    streams: () => turnStreamsRef.current,
    takeStreams: (page, streams, pageRefreshes) => { void takeTurnStreams(page, streams, pageRefreshes); },
    attachments: () => recordPageStreamsRef.current.attachments !== undefined,
    held: pageRecordFor === routeRecordKey ? pageRecord : null,
    refreshPage: notifyViewChanged,
  });

  useEffect(() => {
    let cancelled = false;
    if (!hasPage || !pureRecordId || !objectName || !dataSource?.findOne) {
      setPageRecord(null);
      setPageRecordStatus('idle');
      return;
    }
    const decidedKey = `${objectName}:${pureRecordId}`;
    const expandFields: string[] = JSON.parse(pageRecordExpand);
    const params = expandFields.length > 0 ? { $expand: expandFields } : undefined;
    // objectstack#27627 — the open's record comes with the page payload when
    // one was asked for this very read and nothing has changed since; a load
    // after a change, a Retry and a `record-changed` signal read it alone.
    const opened = recordPageRead.current;
    const openPayload =
      opened
      && opened.recordKey === JSON.stringify([objectName, pureRecordId, pageRecordExpand])
      && opened.generation === recordInvalidationNonce + childInvalidationNonce
        ? opened.payload
        : null;
    // objectstack#44608 — or it has just been read after an assistant's turn,
    // and that answer is what makes the page read again.
    const reread = takeRereadRecord(objectName, pureRecordId, pageRecordExpand);
    const loadRecord = (fresh = false) => {
      setPageRecordStatus('loading');
      // objectstack#46763 — what lets this reader read the record comes with it,
      // so the page takes both in one step. While only a waiting approval step
      // does, every later read of the page asks again: somebody may share the
      // record since. A right of their own is not asked about twice, and neither
      // is a server that did not say (it refused the part, or has none).
      const known = readBasisRef.current?.record === decidedKey ? readBasisRef.current : null;
      let stepOnly = false;
      const takePage = (page: RecordPagePayload | null) => {
        stepOnly = readsByApprovalStepOnly(page);
        return page?.record ?? null;
      };
      const asksBasis = (known ? known.stepOnly : !!recordPagePlanRef.current) && typeof dataSource.getRecordPage === 'function';
      const findOnePromise = !fresh && reread && !asksBasis
        ? Promise.resolve(reread)
        : !fresh && openPayload
        ? openPayload.then(takePage)
        : asksBasis
        ? dataSource.getRecordPage!(objectName, pureRecordId, recordPageRequestOf({
            expand: expandFields, related: [], explain: [], fieldAccess: false, approvals: false, readBasis: true,
          })).then(takePage)
        : params
          ? dataSource.findOne(objectName, pureRecordId, params)
          : dataSource.findOne(objectName, pureRecordId);
      findOnePromise
        .then((rec: any) => {
          if (cancelled) return;
          if (rec && typeof rec === 'object') {
            decidedRecordRef.current = null;
            setPageRecord(rec);
            setPageRecordFor(decidedKey);
            setPageRecordStatus('loaded');
            readBasisRef.current = { record: decidedKey, stepOnly };
            setStepOnlyRecord(stepOnly ? decidedKey : null);
          } else {
            setPageRecord(null);
            setPageRecordStatus(decidedRecordRef.current === decidedKey ? 'accessEnded' : 'missing');
          }
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setPageRecord(null);
          // objectui#11902 — a rejection is never "not found": the adapter
          // answers a 404 by resolving `null` (the branch above). A refusal is
          // told apart by the shared classifier; anything else is a failed load.
          setPageRecordFailure(answeredLoadFailure(err));
          setPageRecordStatus(classifyLoadError(err) === 'forbidden' ? 'forbidden' : 'failed');
        });
    };
    const reload = () => loadRecord(true);
    reloadPageRecordRef.current = reload;
    loadRecord();

    // Re-sync when any descendant signals the record changed (e.g.
    // DetailView recalling a pending approval). Without this listener,
    // the cached `pageRecord` would stay stale and propagate `pending`
    // back into nested DetailViews via context.
    const onChanged = (ev: Event) => {
      const detail = (ev as CustomEvent).detail || {};
      if (detail.objectName !== objectName || String(detail.recordId) !== String(pureRecordId)) return;
      loadRecord(true);
    };
    window.addEventListener('objectui:record-changed', onChanged as EventListener);
    return () => {
      cancelled = true;
      if (reloadPageRecordRef.current === reload) reloadPageRecordRef.current = null;
      window.removeEventListener('objectui:record-changed', onChanged as EventListener);
    };
    // #2269: recordInvalidationNonce re-runs this fetch in place whenever the
    // record (or its object) is invalidated on the bus; childInvalidationNonce
    // does the same for a write to one of its related children (objectui#12244).
    //
    // objectui#11699: every dependency here is either a primitive or the
    // adapter the read goes through. ⛔ Do not list `objectDef`,
    // `effectivePage` or `perms` here — derive what the read sends from them
    // above instead (AGENTS.md #10).
  }, [hasPage, objectName, pureRecordId, dataSource, pageRecordExpand, recordInvalidationNonce, childInvalidationNonce, takeRereadRecord]);

  // objectstack#33827 — a save to THIS record draws its saved values from the
  // save's own answer, not from the re-read above. The adapter hands the answer
  // over with the write's MutationEvent, in the same dispatch that invalidates
  // the record on the bus and before the write's promise resolves, so the page
  // already holds the saved record when the save's success toast shows. The
  // re-read still runs and replaces it whole (expanded relations, anything the
  // answer leaves out); `applySavedRecordEcho` says what the answer may change.
  useEffect(() => {
    if (!hasPage || !objectName || !pureRecordId || typeof dataSource?.onMutation !== 'function') return;
    const object = objectName.toLowerCase();
    return dataSource.onMutation((e: { type?: string; resource?: string; id?: string | number; record?: unknown }) => {
      if (e?.type !== 'update' || e.id == null || String(e.id) !== pureRecordId) return;
      if (String(e.resource ?? '').toLowerCase() !== object) return;
      setPageRecord((held: unknown) => applySavedRecordEcho(held, e.record, pureRecordId));
    });
  }, [hasPage, dataSource, objectName, pureRecordId]);

  // The loaded record AS THE VIEWER MAY READ IT (objectui#10434,
  // objectui#10499): `withoutDeniedFields` removes the fields the loaded
  // policy denies on this object, `id` kept, which leaves the row
  // ObjectStack's `FieldMasker` already serves. Two readers take it:
  //
  //   - the record title below (breadcrumb, favourite, "Recently Accessed");
  //   - `RecordContext.data`, the row every block of the record page reads.
  //     `page:header` builds the page H1 from it, and `@object-ui/components`
  //     has no permission source of its own, so this hand-off is where its
  //     title ladder gets gated (objectui#10499). On a backend that strips
  //     denied fields the row is unchanged; on one that does not, every block
  //     now reads a denied field exactly as an absent one, as it would on the
  //     stripping backend.
  //
  // Before the policy loads (and with no provider mounted) nothing is removed,
  // the objectui#10411 rule. When nothing is withheld the served object itself
  // comes back. When something is, the gated copy is cached outside React on
  // the served row (`readableRow`), NOT on a `useMemo` (AGENTS.md #10), so a
  // re-render never republishes an equal row as a new object to the page.
  //
  // objectstack#39709 — except where the server read the record through a door
  // the permissions answer does not describe: a pending approver with no object
  // read reads the one record the request is about while their step waits (the
  // rulings on objectstack#26180 and objectstack#39485). The data API served
  // the row, stripped by the reader's own field rules; the answer, which
  // describes the data API's standing rule, grants no read on the object, so
  // both read mirrors fail closed and the page drew nothing it was served.
  // There the page draws the row as served, and its body reads under
  // `ServerReadScope` for this object (`pageTree` below). Keyed on the server's
  // answer alone (the row is held for this route, and the loaded answer grants
  // no read), never on the client's reading of who approves what. A reader
  // whose answer grants the read keeps the mirror above unchanged.
  const serverReadsRecord =
    !!objectName
    && perms.isLoaded
    && pageRecordFor === routeRecordKey
    && !!pageRecord
    && typeof pageRecord === 'object'
    && !perms.check(objectName, 'read').allowed;
  const readablePageRecord = serverReadsRecord ? pageRecord : readableRow(pageRecord, perms, objectName);

  // objectstack#42428 — the row the list showed for this record, when the page
  // was opened from one (`recordListRowState.ts`): handed to the page's blocks
  // as `RecordContext.provisionalData` while the record's own read is out, so
  // the title and the fields the row carries draw at once, marked provisional,
  // and the read's answer replaces them. Only before this record's row is
  // held, and only while its read has not ended another way (not found,
  // refused, failed), so a provisional row never outlives the read. Read
  // through the same mirror as the loaded row, so a field the viewer may not
  // read is not drawn from it either. Keyed on the row's content, so a
  // history-state copy (a tab switch replaces the entry) is the same row.
  const listRowJson = (() => {
    const row = recordListRowOf(location.state, objectName, pureRecordId);
    return row ? JSON.stringify(row) : '';
  })();
  const listRow = useMemo<Record<string, unknown> | null>(
    () => (listRowJson ? JSON.parse(listRowJson) : null),
    [listRowJson],
  );
  const provisionalRecord =
    listRow
    && pageRecordFor !== routeRecordKey
    && (pageRecordStatus === 'idle' || pageRecordStatus === 'loading')
      ? readableRow(listRow, perms, objectName)
      : null;

  // objectstack#35415 — on an approval request's page, what the page's own
  // reads of a record learned (`recordReadReport.ts`): the title links to the
  // record the request is about only where one of them read it. Keyed by
  // `object::id`; collected only on that page, so no other page re-renders on
  // its cards' reads.
  const [readRecords, setReadRecords] = useState<Readonly<Record<string, boolean>>>({});
  const reportRecordRead = useCallback<RecordReadReport>((target, id, readable) => {
    const key = recordReadKey(target, id);
    setReadRecords((prev) => (prev[key] === readable ? prev : { ...prev, [key]: readable }));
  }, []);
  const isRecordRead = (target: string, id: string) => readRecords[recordReadKey(target, id)] === true;

  // Derive a human-readable record title from the loaded record so
  // favourites (record:*) and the breadcrumb show e.g. "Acme Corporation"
  // instead of the raw record id. It reads `readablePageRecord` above, so a
  // denied name pointer or `titleFormat` token reads as an absent one and the
  // resolver falls through to its next rung (objectui#10434). When the policy
  // arrives the readable row changes, which re-derives the title.
  useEffect(() => {
    if (pageRecordFor !== routeRecordKey) return;
    if (!readablePageRecord || typeof readablePageRecord !== 'object' || !objectDef) return;
    const resolved = getRecordDisplayName(objectDef, readablePageRecord);
    if (resolved && resolved !== 'Untitled' && resolved !== recordTitle) {
      setHeldRecordTitle({ record: routeRecordKey, title: resolved });
    }
  }, [readablePageRecord, objectDef, recordTitle, pageRecordFor, routeRecordKey]);

  // Once we have a human-readable title, (a) record this visit into the
  // "Recently Accessed" rail on the home page and (b) self-heal any
  // previously-favorited entry whose label was saved as the raw record id
  // (because the title hadn't loaded yet at the time of the toggle).
  useEffect(() => {
    if (!objectName || !pureRecordId || !appName || previewing) return;
    if (!recordTitle) return;
    const favId = `record:${objectName}:${pureRecordId}`;
    const href = `/apps/${appName}/${objectName}/record/${pureRecordId}`;
    addRecentItem({ id: favId, label: recordTitle, href, type: 'record' });
    refreshFavoriteLabel(favId, recordTitle);
  }, [appName, objectName, pureRecordId, recordTitle, previewing, addRecentItem, refreshFavoriteLabel]);

  // ─── Action Provider Handlers ───────────────────────────────────────

  // Confirm dialog state (promise-based)
  const [confirmState, setConfirmState] = useState<ConfirmDialogState>({ open: false, message: '' });

  // Param collection dialog state (promise-based)
  const [paramState, setParamState] = useState<ParamDialogState>({ open: false, params: [] });
  // The error toasts raised while that dialog runs its action.
  const { holdDuring, holdable } = useDialogRunToasts();

  // Result-dialog state — one-shot reveal of action response data
  // (2FA secrets, OAuth client_secret, recovery codes).
  const [resultDialogState, setResultDialogState] = useState<ResultDialogState>({ open: false });
  // The console shell's holder outlives this page (objectstack#46181).
  const showHostedResult = useActionResultDialogHost();
  const resultDialogHandler = useCallback(
    (spec: any, data: unknown, action?: any) => new Promise<void | ResultDialogOutcome>((resolve) => {
      // Localize title/description/acknowledge + field labels via the
      // `_actions.<action>.resultDialog` convention (metadata literals as
      // fallback); the action's own object wins over the page object.
      const objForI18n = (typeof action?.objectName === 'string' && action.objectName)
        ? action.objectName
        : objectName || objectDef?.name;
      const localized = actionResultDialog(objForI18n, action?.name, spec) ?? spec;
      if (showHostedResult) {
        void showHostedResult(localized, data).then(resolve);
        return;
      }
      setResultDialogState({ open: true, spec: localized, data, resolve });
    }),
    [objectName, objectDef, actionResultDialog, showHostedResult],
  );

  // Typed as the PUBLISHED `ConfirmationHandler`, not a re-spelled copy of its
  // shape (objectui#5835). This view runs its own confirm runtime rather than
  // consuming `useConsoleActionRuntime`, and the inline
  // `(message: string, options?: { title?; confirmText?; cancelText? })` this
  // replaced was a near-duplicate that the compiler had no way to keep in step
  // with the real type — the same drift family as objectui#5610 / objectui#3320.
  //
  // `options` is inert ON THIS PATH and that is not a reason to narrow it. The
  // handler has two callers here and both pass ONE argument: the runner, which
  // gets it as `onConfirm` (the structured `confirm` arm that forwarded a bag
  // was retired, objectui#4314), and the header's `sys_delete` action below,
  // which passes no bag either, exactly like the list view's delete
  // (objectui#11001). The parameter is LIVE elsewhere:
  // `handleDeleteView` in `ObjectView.tsx` calls a `ConfirmationHandler`
  // directly with all three fields localized. One published type, two call
  // paths, one of which never fills the bag — settled KEEP, 2026-08-22 ruling
  // on objectui#5205.
  //
  // The field set this hands `ActionConfirmDialog` must stay identical to the
  // one `useConsoleActionRuntime` hands the same dialog; that parity is pinned
  // by `RecordDetailView.confirmRuntimeParity-5835.test.tsx`, which reads what
  // ARRIVES at the dialog from both runtimes rather than comparing the two
  // declarations to each other.
  const confirmHandler = useCallback<ConfirmationHandler>((message, options) => {
    return new Promise<boolean>((resolve) => {
      setConfirmState({ open: true, message, options, resolve });
    });
  }, []);

  // The SECOND param-collection handler the console mounts, narrowed to the
  // same seam contract as `useConsoleActionRuntime`'s (objectui#5611). It does
  // not read `overrideNotice` itself — it takes the envelope so the two
  // handlers on this seam cannot drift apart from each other, and so a reader
  // added here later has the key declared rather than reaching for a cast.
  const paramCollectionHandler = useCallback((params: ActionParamDef[], action?: ConsoleActionDispatch, interpolate?: (text: string) => string, run?: Parameters<ParamCollectionHandler>[3], interpolateRead?: Parameters<ParamCollectionHandler>[4], notices?: Parameters<ParamCollectionHandler>[5]) => {
    // Async inside, as `useConsoleActionRuntime`'s handler is: a declared
    // `preflight` block is judged by a schema loaded on demand (#40029), and
    // the dialog opens with that verdict made.
    return new Promise<Record<string, any> | null>((resolve) => { void (async () => {
      // Related-list row actions retarget a CHILD object (e.g. sys_member rows
      // on an org record page) and stash the clicked row under
      // `params._rowRecord` — resolve field-backed params against the
      // action's own object and pre-fill `defaultFromRow` from the row, with
      // the page object only as fallback (mirrors useConsoleActionRuntime).
      const actionObject = typeof action?.objectName === 'string' && action.objectName
        ? action.objectName
        : undefined;
      const row = action?.params && !Array.isArray(action.params)
        ? (action.params as Record<string, any>)._rowRecord
        : undefined;
      const paramObject = actionObject || objectName || objectDef?.name || '';
      // `objects` are the open app's. A param may borrow a field of any object
      // (`objectOverride`), so each one missing there is asked for by name, and
      // the param is the field's in every app (objectstack#45510). ⛔ Not the
      // store's `objects`: reading it loads the whole registry (objectui#12811).
      const borrowed = await Promise.all(
        missingParamOwners(params as any, paramObject, objects)
          .map((name) => readMetadataItem('object', name).catch(() => null)),
      );
      const resolved = resolveActionParams(params as any, {
        objectName: paramObject,
        objects: withKnownObjects(objects, borrowed),
        fieldLabel,
        fieldOptionLabel,
        row,
        // Resolves an inline per-locale `label` map (rc.6's widened
        // `I18nLabel`) for the active language — objectui#4163.
        locale: language,
      });
      // Localize param label/placeholder/helpText (see ObjectView for the
      // convention); falls back to the metadata literal.
      const objForI18n = actionObject || objectName || objectDef?.name;
      const localized = (resolved as any[]).map((p: any) => ({
        ...p,
        label: actionParamText(objForI18n, action?.name, p.name, 'label', p.label) ?? p.label,
        placeholder: actionParamText(objForI18n, action?.name, p.name, 'placeholder', p.placeholder) ?? p.placeholder,
        helpText: actionParamText(objForI18n, action?.name, p.name, 'helpText', p.helpText) ?? p.helpText,
        options: Array.isArray(p.options)
          ? p.options.map((o: any) => ({ ...o, label: actionParamOptionLabel(objForI18n, action?.name, p.name, o.value, o.label) }))
          : p.options,
      }));
      const declaredDescription = actionDescription(objForI18n, action?.name, action?.description);
      // The submit button's verb, resolved as `useConsoleActionRuntime`
      // resolves it: the bundle entry first, then the authored `I18nLabel`
      // collapsed to the active language; absent, the dialog says "Confirm".
      const submitText = actionSubmitText(objForI18n, action?.name, pickLocalized(action?.submitText, language) || undefined);
      // The dismiss button's label (`cancelText`), resolved the same way;
      // absent, the dialog says "Cancel".
      const cancelText = actionCancelText(objForI18n, action?.name, pickLocalized(action?.cancelText, language) || undefined);
      // The action's declared notices, resolved as `useConsoleActionRuntime`
      // resolves them (the shared `localizeDialogNotices`).
      const localizedNotices = localizeDialogNotices(
        notices,
        (notice, attr, fallback) => actionNoticeText(objForI18n, action?.name, notice, attr, fallback),
        language,
      );
      setParamState({
        open: true,
        params: localized,
        // Title the dialog as the action rather than the generic "Action
        // parameters" — from `label` alone, the one spelling an action carries
        // for this. The `|| action?.title` fallback that used to sit here read
        // a key declared on no action surface at all — not `@objectstack/spec`'s
        // `ActionSchema` (44 keys walked at spec 17.0.0), not `ActionDef` or its
        // pinned `ACTION_DEF_KEYS` / `SPEC_ACTION_KEYS`, not `@object-ui/types`'
        // renderer view (`ui-action.ts`) or `crud.ts` — and forwarded by none of
        // the four action renderers, so it could not fire from authored
        // metadata. This was the SECOND copy of the limb objectui#4282 removed
        // from `useConsoleActionRuntime`: this view builds its own runtime
        // rather than routing through that hook, so the two param-collection
        // handlers drift as a pair (objectui#5610). Reads exactly one key, like
        // `description` below.
        title: action?.label,
        // `${...}` holes in the description and each `helpText` are filled in
        // the runner's template scope, as `confirmText` is (objectui#12967).
        description: interpolate && declaredDescription ? interpolate(declaredDescription) : declaredDescription,
        submitText,
        cancelText,
        // `variant: 'danger'` paints the submit destructive, the signal the
        // runner's `confirmOptions` hands the param-less confirm dialog.
        ...(action?.variant === 'danger' ? { destructive: true } : {}),
        ...(localizedNotices ? { notices: localizedNotices } : {}),
        interpolate,
        resolve,
        // The runner's `run`, as `useConsoleActionRuntime` forwards it: a
        // refused run keeps what the user typed (objectui#13161), and its error
        // toasts wait for its answer (objectstack#45490).
        run: run && holdDuring(run),
        // The panel above the params, picked as `useConsoleActionRuntime`
        // picks it (objectstack#30205).
        // The action's declared `preflight` read joins the same slot
        // (objectstack#31808): judged against the params the runner handed
        // over, its URL filled by the runner's `interpolateRead`.
        // Its `fields` row labels read the bundle's
        // `…preflight.fields.PATH` strings first (objectstack#31937).
        companion: await resolveParamDialogCompanion(objForI18n, action?.name, row, {
          preflight: action?.preflight
            ? actionPreflight(objForI18n, action?.name, action.preflight)
            : action?.preflight,
          params,
          interpolateRead,
        }),
      });
    })(); });
  }, [objectName, objectDef, objects, fieldLabel, fieldOptionLabel, actionParamText, actionParamOptionLabel, actionSubmitText, actionCancelText, actionNoticeText, actionPreflight, language, readMetadataItem, holdDuring]);

  // Global undo/redo (Ctrl+Z), backed by the dataSource — the success toast's
  // "Undo" button (for `undoable` actions) restores the record's prior values.
  // The confirmation it raises reads the session's language, as the button's
  // own label does (objectui#11056).
  const undoCtl = useGlobalUndo({
    dataSource,
    onUndo: (op: any) => {
      if (op?.objectName) notifyDataChanged({ objectName: op.objectName, recordId: op.recordId });
      else notifyRecordChanged();
      toast.success(t('actions.undone'));
    },
    // objectstack#42809 — the record changed after the action: nothing was
    // written, and the re-read shows the values that were kept.
    onConflict: (op) => {
      notifyDataChanged({ objectName: op.objectName, recordId: op.recordId });
      toast.error(t('form.conflictTitle'), { description: t('actions.undoConflict') });
    },
    onError: (_op, error) => toastUndoFailure(t, error),
  });

  const raiseToast = useCallback((message: string, options?: { type?: string; duration?: number; description?: string; undo?: { label?: string; operation?: UndoableOperation } }) => {
    // objectstack#40960 — an outcome the author toned `error` is still a
    // success (the work was done): its toast keeps the description and the
    // Undo the success variant carries. A failed run passes neither, only
    // how long it stays; with nothing to carry the toast is raised bare.
    if (options?.type === 'error') {
      const id = raiseWithUndo(options.undo, undoCtl, (button) => {
        const errorOptions = {
          ...(options.duration !== undefined ? { duration: options.duration } : {}),
          ...(options.description ? { description: options.description } : {}),
          ...button,
        };
        return Object.keys(errorOptions).length > 0 ? toast.error(message, errorOptions) : toast.error(message);
      });
      // objectstack#46050 — a refusal stays until it is closed; the runner
      // closes it when the action runs again.
      return () => { toast.dismiss(id); };
    }
    // objectstack#37867 — a write that went through with warnings: the
    // runner's success toast on its warning variant, the warnings under the
    // title, the Undo button kept (the same toast a record save raises).
    if (options?.type === 'warning') {
      raiseWithUndo(options.undo, undoCtl, (button) => toast.warning(message, {
        duration: options.duration,
        ...(options.description ? { description: options.description } : {}),
        ...button,
      }));
      return;
    }
    // objectstack#38103 — the notice a hook on the write set, alone, when the
    // runner's success toast is off: the hook's words as an info toast.
    if (options?.type === 'info') {
      // objectstack#40960 — an outcome toned `info` keeps its Undo.
      raiseWithUndo(options.undo, undoCtl, (button) => toast.info(message, {
        duration: options.duration,
        ...(options.description ? { description: options.description } : {}),
        ...button,
      }));
      return;
    }
    // A success toast carries the write's notice under the title when a hook
    // set one (objectstack#38103), and the Undo button when the action has one.
    raiseWithUndo(options?.undo, undoCtl, (button) => toast.success(message, {
      duration: options?.duration,
      ...(options?.description ? { description: options.description } : {}),
      ...button,
    }));
  }, [undoCtl]);
  // A refusal the open param dialog shows gets no toast (objectstack#45490).
  const toastHandler = useMemo(() => holdable(raiseToast), [holdable, raiseToast]);

  // The app an in-place hop from this page is hosted under (objectui#13396).
  // This view's `ActionProvider` shadows the console runtime's for every
  // action on the record page, so its navigator sorts a path the same way
  // that runtime's does (`hostInConsolePath`, objectui#13379): an app-relative
  // `onSuccess.navigate` such as `/crm_opportunity/${result.id}` opens in an
  // app instead of matching no route and landing on Home. The app is the
  // record page's own — the `:appName` of its route. Mounted outside an app
  // route, it falls back to the console runtime's answer
  // (`resolveHostAppSegment` over the shell's published app).
  //
  // The route's own `appName` also goes in as the third argument, so a
  // `type: 'form'` action on this page opens its form inside this app's shell
  // (`/apps/<app>/forms/<name>`) instead of on the app-less `/forms/<name>`
  // (objectui#13433). Only the route's app: outside an app route it is
  // undefined and the form keeps the app-less route.
  const { currentAppName } = useNavigationContext();
  const hostAppSegment = appName ?? resolveHostAppSegment(metadataApps, currentAppName);

  const navigateHandler = useCallback((url: string, options?: { external?: boolean; newTab?: boolean }) => {
    if (options?.external || options?.newTab) {
      window.open(url, '_blank', 'noopener,noreferrer');
    } else {
      // An action that only opens an address is never held, so it asks before
      // it drops what the page has not saved (objectstack#44855). A link the
      // page follows itself comes here too, asked at its click already.
      confirmUnsavedLeaveTo(url, () => { navigate(hostInConsolePath(url, hostAppSegment, appName)); });
    }
  }, [navigate, hostAppSegment, appName]);

  // Authenticated fetch for direct backend calls (absolute `type:'api'`
  // targets below + the flow trigger). Declared before apiHandler.
  const authFetch = useMemo(() => createAuthenticatedFetch(), []);

  // API action handler — absolute HTTP targets go to the backend verbatim
  // (the canonical `type:'api'` semantics); logical targets map to
  // dataSource operations.
  //
  // objectstack#44494 — `pageRecord` is this page's record only once its read
  // has answered: during a step to another record it is the record left behind,
  // and no request is built from it. Until then the page knows its id alone.
  const loadedRecord = pageRecordFor === routeRecordKey ? pageRecord : null;
  const apiHandler = useCallback(async (action: ActionDef, context?: ActionContext) => {
    try {
      const target = action.target || action.name;
      const rowRecord = action.params && !Array.isArray(action.params)
        ? ((action.params as Record<string, any>)._rowRecord as Record<string, any> | undefined)
        : undefined;
      const params: Record<string, any> = { ...(action.params || {}) };
      delete params._rowRecord;

      // Absolute HTTP target — mirror of useConsoleActionRuntime.apiHandler's
      // canonical branch (the action door for a declared same-origin action;
      // otherwise fetch + recordIdParam/bodyExtra/bodyShape + active-org
      // injection for better-auth endpoints). The legacy
      // dataSource.update mapping below MUST NOT see these: routing a
      // better-auth row action (remove_member / update_member_role) through
      // it either silently no-opped (no collected params) or bypassed
      // better-auth with a raw table write on a managed identity table.
      const targetStr = typeof target === 'string' ? target : '';
      if (targetStr.startsWith('/') || /^https?:\/\//i.test(targetStr)) {
        const baseUrl = import.meta.env.VITE_SERVER_URL || '';

        // The action door (objectstack#27611 — see utils/apiActionDoor): a
        // DECLARED action whose target is a path on this origin, looked up in
        // this page's `objects` as the flow launch looks it up. The server
        // assembles the target's request from the declaration and loads the
        // subject row itself, so the click sends that row's id — the stashed
        // row's, else a related-list row's explicit `recordId`, else this
        // page's own for an action on this page's object — and the params bag.
        const doorObject = action.objectName ?? objectName;
        const subjectId = rowRecord?.id
          ?? (action as { recordId?: unknown }).recordId
          ?? (doorObject === objectName ? pureRecordId : undefined);
        // A non-2xx answer, from the door or from the target. objectstack#34706 —
        // an invitation accept refused for an unverified address hands over to
        // the verification-mail screen, as `useConsoleActionRuntime`'s api
        // handler does; the screen owns the messaging, so no toast.
        const refused = (res: { status: number }, json: unknown, sentBody: Record<string, unknown>): ActionResult => {
          // objectstack#42539 — the print door on a deployment that cannot
          // print to a file opens the record's print page for the browser's
          // own print, as the shared runtime does (utils/printBrowserFallback).
          const printFallback = browserPrintFallback({
            target: targetStr, res, json, body: sentBody,
            reportsRefusal: context?.reportsRefusal === true,
            message: t('actions.printInBrowser'),
            navigate: (path) => navigate(path),
            notify: (message) => toast.info(message, { duration: PRINT_FALLBACK_TOAST_MS }),
          });
          if (printFallback) return printFallback;
          if (isAcceptNeedsVerifiedEmail(json)) {
            navigate(invitationVerifyEmailPromptPath(user?.email, subjectId));
            return { success: false };
          }
          return apiActionRefusalResult(res, json, `HTTP ${res.status}`, language);
        };
        if (isSameOriginApiTarget(targetStr) && action.name
            && findDeclaredApiAction(objects, doorObject, action.name, targetStr)) {
          const door = await sendApiActionThroughDoor({
            fetch: authFetch,
            baseUrl,
            action,
            objectName: doorObject!,
            recordId: subjectId,
            params,
          });
          if (!door.answered) return door.result;
          if (!door.res.ok) return refused(door.res, door.json, printDoorBody(action, params, subjectId));
          const answer = readApiActionDoorSuccess(door, `Action "${action.name}"`);
          if (!answer.ok) return { success: false, error: answer.error };
          if (action.refreshAfter === true) notifyViewChanged();
          return { success: true, data: answer.data, reload: action.refreshAfter === true };
        }

        // This page's record, or its id alone until the record is here.
        const thisRecord: Record<string, any> | undefined = loadedRecord
          ?? (pureRecordId != null ? { id: pureRecordId } : undefined);

        // Interpolate `{field}` tokens in the target URL. Source: the stashed
        // row when the dispatch carries one (related-list rows; page:header
        // since objectui#3391), else THIS page's record — but only when the
        // action doesn't retarget another object (a child action interpolated
        // from the parent's fields would hit the wrong record; same guard as
        // the recordIdParam fallback below). Without the page-record fallback,
        // a `record_page` action reaching here through any dispatch path
        // that doesn't stash `_rowRecord` sent the literal `{id}` on the wire.
        const interpolationRecord = rowRecord
          ?? (!action.objectName || action.objectName === objectName
            ? thisRecord
            : undefined);
        let resolvedTarget = targetStr;
        if (interpolationRecord && /\{[a-z_][a-z0-9_]*\}/i.test(resolvedTarget)) {
          resolvedTarget = resolvedTarget.replace(/\{([a-z_][a-z0-9_]*)\}/gi, (_, k) => {
            const v = interpolationRecord[k];
            return v == null ? '' : encodeURIComponent(String(v));
          });
        }
        const url = resolvedTarget.startsWith('http') ? resolvedTarget : `${baseUrl}${resolvedTarget}`;

        const wrap = action.bodyShape && typeof action.bodyShape === 'object' && (action.bodyShape as any).wrap
          ? (action.bodyShape as any).wrap
          : undefined;
        const body: Record<string, any> = wrap ? { [wrap]: params } : { ...params };

        if (action.recordIdParam) {
          const rowField = action.recordIdField || 'id';
          // This site has two sources resolveRecordIdParamSeed doesn't know
          // about — a literal `recordId` override (not a declared ActionDef
          // field; nothing in this repo's metadata sets it today, hence the
          // cast) and the same page-record fallback `interpolationRecord`
          // above uses for `record_page` actions dispatched with no
          // `rowRecord`. Preserve that priority (row -> override ->
          // page record) and let the helper decide — and word — the
          // refusal only once every source has been tried, instead of the
          // silent drop this call site used to fall back to
          // (objectstack#8018, objectui#4669).
          //
          // objectui#5176 — the page-record fallback is not enough on its own,
          // because the header does not wait for the page record. `isLoading`
          // (the only state the <SkeletonDetail> early return reads) is flipped
          // false in a route-keyed microtask, while `pageRecord` lands one
          // `findOne` round-trip later; for that whole window the real header
          // renders with every `record_page` action live. Clicking inside it
          // seeded from `null`, which `resolveRecordIdParamSeed` deliberately
          // abstains on (no value AND no error — "no row context" is not that
          // guard's business), so the request went out naming no record and the
          // backend answered `missing_record_id`. That is the reported "click
          // does nothing, click again and it works".
          //
          // `pureRecordId` is the id this page is ADDRESSED by — read off the
          // URL, present on the first render, and already the fallback the
          // other three dispatch paths in this file use. Seeding a minimal row
          // from it makes this path agree with them. It stays a LAST resort
          // (row and override still outrank it) and keeps the same
          // retarget guard `interpolationRecord` uses, so a child-object action
          // is never handed the parent page's id. An action keyed on some other
          // field via `recordIdField` gets a row without that key, which is the
          // helper's named refusal — deliberately, since the URL carries the
          // record's id and nothing else: refusing beats under-specifying.
          const recordIdOverride = (action as { recordId?: unknown }).recordId;
          const rowHasValue = !!rowRecord && rowRecord[rowField] != null;
          if (!rowHasValue && recordIdOverride != null) {
            body[action.recordIdParam] = recordIdOverride;
          } else {
            const targetsThisRecord = !action.objectName || action.objectName === objectName;
            const thisRecordSeed: Record<string, any> | undefined = targetsThisRecord
              ? thisRecord
              : undefined;
            const seedRecord: Record<string, any> | undefined = rowHasValue
              ? rowRecord
              : (thisRecordSeed ?? rowRecord);
            const seed = resolveRecordIdParamSeed(action, seedRecord);
            if (seed.error) return { success: false, error: seed.error };
            if (seed.value !== undefined) body[action.recordIdParam] = seed.value;
          }
        }

        // better-auth org endpoints resolve the session's active org; pass it
        // explicitly so row actions stay correct mid-org-switch.
        if (/\/api\/v1\/auth\//.test(resolvedTarget) && !body.organizationId && activeOrganization?.id) {
          body.organizationId = activeOrganization.id;
        }
        if (action.bodyExtra && typeof action.bodyExtra === 'object') {
          Object.assign(body, action.bodyExtra);
        }

        const method = (action.method || 'POST').toUpperCase();
        const init: any = {
          method,
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
        };
        if (method !== 'GET' && method !== 'DELETE') init.body = JSON.stringify(body);
        const res = await authFetch(url, init);
        if (!res.ok) {
          let errBody: any = null;
          try { errBody = await res.json(); } catch { /* response body not JSON */ }
          return refused(res, errBody, body);
        }
        // A file (a print PDF, an export) is saved as a download, never read
        // as an empty JSON success (objectstack#39179 item 8): the same guard
        // the shared runtime's direct fetch runs.
        if (isAttachmentAnswer(res)) {
          await saveAttachmentAnswer(res);
          if (action.refreshAfter === true) notifyViewChanged();
          return { success: true, reload: action.refreshAfter === true };
        }
        const data = await res.json().catch(() => ({}));
        if (action.refreshAfter === true) notifyViewChanged();
        return { success: true, data, reload: action.refreshAfter === true };
      }

      // Merge `bodyExtra` constant fields into the update payload. Per the
      // ActionSchema contract these are "applied last; overrides user params",
      // and the PageView/list executeAPI path already honors them. Without this
      // merge, a pure-confirm action (confirmText, no `params` array — the
      // trigger carried entirely in `bodyExtra`) collects empty `params`, so the
      // generic `default` branch below skips the update and the action silently
      // no-ops on the record-detail page while working from a list row.
      if (action.bodyExtra && typeof action.bodyExtra === 'object') {
        Object.assign(params, action.bodyExtra);
      }

      let undo: any;
      switch (target) {
        case 'opportunity_change_stage':
          await dataSource.update(objectName!, pureRecordId!, { stage: params.new_stage });
          break;
        case 'opportunity_mark_won':
          await dataSource.update(objectName!, pureRecordId!, { stage: 'closed_won' });
          break;
        case 'opportunity_mark_lost':
          await dataSource.update(objectName!, pureRecordId!, { stage: 'closed_lost', loss_reason: params.loss_reason });
          break;
        default: {
          // Generic: update record with collected params. Related-list row
          // actions retarget a CHILD record via explicit `objectName`/`recordId`;
          // otherwise the update falls back to this page's record.
          const targetObject = action.objectName ?? objectName;
          const targetId = (action as any).recordId ?? pureRecordId;
          const isThisRecord =
            targetObject === objectName && String(targetId) === String(pureRecordId);
          if (Object.keys(params).length > 0 && targetObject && targetId != null) {
            // The record as the person saw it: the row the action ran on, else
            // this page's record (objectstack#46838).
            const row = rowRecord && String(rowRecord.id) === String(targetId) ? rowRecord : undefined;
            const fieldsOf = targetObject === objectName
              ? objectDef?.fields
              : objects.find((o: any) => o?.name === targetObject)?.fields;
            const write = await writeActionFields({
              dataSource, objectName: targetObject, recordId: String(targetId), values: params, action,
              row, seen: row ?? (isThisRecord ? loadedRecord : undefined), objectFields: fieldsOf,
            });
            if (write.outcome === 'overtaken') {
              notifyDataChanged({ objectName: targetObject, recordId: String(targetId) });
              const asked = Array.isArray(action.actionParams) && action.actionParams.length > 0;
              return { success: false, error: t(asked ? 'form.conflictMessage' : 'detail.concurrentUpdateTitle') };
            }

            // Undoable single-record update: capture the changed fields' prior
            // values from the loaded record so the success toast can offer Undo.
            // Only this page's record has its prior values loaded, so child-row
            // updates skip undo capture.
            //
            // ⛔ A field the record does not CARRY is never captured as `null`
            // (objectui#11082, the objectui#10404 rule). The snapshot is
            // `@object-ui/core`'s `captureUpdateUndoData`, the one capture rule
            // the runner and the console runtime also call. The page record is
            // read with no column list, but the server deletes every field the
            // reader may not read, so an action that writes such a field finds
            // it absent here; `?? null` then made Undo write `null` over its
            // stored value. A `null` the record carries is a real empty value
            // and is captured as one. When any written field is not carried
            // there is no Undo at all: the success toast then has no Undo button.
            //
            // ⛔ A relation is captured as its stored id (objectui#11122). The
            // page record is read with `$expand` on every relation the reader
            // may read, so it carries the related record where the server
            // stores the id; copied verbatim, Undo wrote that record into the
            // reference. The rule reads which fields are relations from this
            // object's field definitions, the same ones that built `$expand`.
            let undoMissing: string[] | undefined;
            if (action.undoable && isThisRecord && loadedRecord && write.outcome === 'written') {
              const { sent, before: record = loadedRecord as Record<string, unknown> } = write;
              const written = Object.keys(sent);
              const undoData = captureUpdateUndoData(written, record, fieldsOf);
              if (undoData) {
                undo = {
                  id: `undo-${targetObject}-${targetId}-${Date.now()}`,
                  type: 'update',
                  objectName: targetObject,
                  recordId: String(targetId),
                  timestamp: Date.now(),
                  // objectui#11080 — the object, never an English verb: the Undo /
                  // Redo toast supplies the verb from a pack key (see the runner's twin).
                  description: action.label || targetObject,
                  undoData,
                  redoData: { ...sent },
                  ...captureUpdateUndoVersions(record, write.updated),
                };
              } else {
                undoMissing = written.filter((k) => captureUpdateUndoData([k], record, fieldsOf) === undefined);
              }
            }
            if (undoMissing) {
              console.warn(
                '[RecordDetailView] `undoable` action succeeded but offers no Undo: the record it ran on '
                + 'does not carry every field it wrote, so their prior values are unknown and an Undo would '
                + 'overwrite stored data. The record page carries a written field when the principal may read it.',
                { action: action.name, missing: undoMissing },
              );
            }
          }
          break;
        }
      }

      const shouldRefresh = action.refreshAfter === true;
      if (shouldRefresh) {
        notifyViewChanged();
      } else if (undo) {
        // Even when refreshAfter isn't set, reflect the change so the user sees
        // it (and the subsequent Undo) on the open record.
        notifyRecordChanged();
      }
      return { success: true, reload: shouldRefresh, undo };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  }, [dataSource, objectName, objectDef, objects, pureRecordId, loadedRecord, authFetch, activeOrganization, language, t, navigate, user?.email]);

  // Client-side modal transport: `type:'modal'` actions open here (Dialog /
  // Sheet / Drawer by `placement`) and render arbitrary SchemaNode content.
  const { modalHandler, modalElement, resolveModalTarget } = useActionModal(dataSource);

  /**
   * Flow action handler — triggered when an Action with `type: 'flow'` is
   * invoked from a record-level location (record, record_page, …) or
   * from a related list on this page. It starts the flow through one of two
   * doors (objectui#12037, triage ruling B; the rule and its reasons live in
   * `utils/flowLaunch`):
   *
   * - a click whose object and `name` resolve to a DECLARED `type: 'flow'`
   *   action with the same target, in this page's `objects`, goes through the
   *   action door, `POST /api/v1/actions/:object/:action`, so every
   *   server-side gate that action declares applies to the click (ADR-0066
   *   D4). A related-list row action addresses the CHILD object and the
   *   child action's declared name, with the child row as `recordId`;
   * - every other flow click stays on `POST /api/v1/automation/:flow/trigger`.
   *   An undeclared flow start has no action gate to apply, and ruling A's
   *   elevation refusal already holds on the trigger route. An object-less
   *   declared action is absent from `objects`, so it keeps that route too,
   *   as every flow click did before.
   */
  const flowHandler = useCallback(async (action: ActionDef, context?: ActionContext) => {
    const flowName = action.target || action.name;
    if (!flowName) {
      return { success: false, error: 'No flow target provided for flow action' };
    }
    try {
      const baseUrl = import.meta.env.VITE_SERVER_URL || '';
      // `_rowRecord` is the client-side row stash (page:header dispatches
      // carry it since objectui#3391) — never part of the trigger contract;
      // strip it exactly like useConsoleActionRuntime's flowHandler does.
      const flowParams = {
        ...(action.params && !Array.isArray(action.params)
          ? (action.params as Record<string, any>)
          : {}),
      };
      delete flowParams._rowRecord;
      // Related-list row actions retarget the flow at a CHILD record via an
      // explicit `recordId` / `objectName`. This page's record stands in only
      // for an action on THIS page's object (header/more actions): a child
      // action with no row — a related list's toolbar — is object-level, and
      // handing it the PARENT's id addressed a child record that does not
      // exist (the action door refuses that subject load with a 404).
      const targetObject = action.objectName ?? objectName;
      const recordId = (action as any).recordId
        ?? (targetObject === objectName ? pureRecordId : undefined);
      // Single source for the door choice, the request, the flow-response
      // rule AND what a launch does with it — shared with
      // useConsoleActionRuntime's copy of this handler (and the interpretation
      // with FlowRunner's resume). This copy once checked only the transport
      // envelope and treated everything else as terminal success, so a run
      // that failed on its first node fired a green toast (#2958) and passed
      // the nested `{code, message}` error through raw (React #31); later, a
      // run that ended `refused` without pausing toasted the action's
      // `successMessage` and refreshed while the refusal was never shown
      // (objectui#9973). See utils/flowLaunch.
      const launch = await launchConsoleFlow<ScreenSpec>({
        fetch: authFetch,
        baseUrl,
        action,
        objectName: targetObject,
        recordId,
        triggerParams: flowParams,
        objects,
        language,
        // The run's `droppedFields` and `refusedWrites` warnings: labels read
        // through this page's data source, the console's adapter.
        droppedFields: { t: t as TranslateFn, fieldLabel, objectLabel, dataSource },
      });
      const judged = launch.judged;
      // Paused at a `screen` node: FlowRunner renders the form + resumes, and
      // refreshes on completion. The pause keeps the action's own toast
      // silent, so its `successMessage` rides along to the run's completion
      // (objectui#12234 — see FlowRunner's header).
      // Queued, not written over, as in useConsoleActionRuntime's copy: each
      // record a per-record bulk run paused shows its screen in turn.
      if (judged.followUp?.kind === 'screen') {
        enqueueScreenFlow({
          flowName: launch.flowName,
          flowLabel: judged.followUp.flowLabel,
          runId: judged.followUp.runId,
          screen: judged.followUp.screen,
          actionSuccessMessage: action.successMessage,
        });
      }
      // Ended `refused`: the Close-only notice carries the engine's sentence,
      // titled with the action the user clicked. A caller that reports the
      // refusal itself (`reportsRefusal`, the per-record bulk fan-out of a
      // list on this page) gets it on `judged.result.refusal` instead, as
      // useConsoleActionRuntime's copy does, so no notice stacks on its result.
      if (judged.followUp?.kind === 'refusal' && context?.reportsRefusal !== true) {
        setFlowRefusal({ open: true, title: action.label, message: judged.followUp.message });
      }
      if (judged.refresh) notifyViewChanged();
      return judged.result;
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  }, [authFetch, pureRecordId, objectName, objects, language, t, fieldLabel, objectLabel, dataSource, enqueueScreenFlow]);

  // Server-side action handler — POST /api/v1/actions/{object}/{action},
  // built from @object-ui/core's `createServerActionHandler` via the shared
  // console wrapper (#2904), exactly like `useConsoleActionRuntime`: core owns
  // the dispatch (name-only identity per ADR-0110 D1 — this copy used to post
  // `target || name`, the drift framework#3935 fixed only in the shared
  // runtime — plus the re-entrancy guard and the /actions envelope rule), the
  // wrapper owns the popup pre-open / `newTabUrl` fast path / `redirectUrl`
  // convention.
  //
  // The record page resolves records against ITSELF, not a grid selection:
  // related-list row actions retarget a CHILD record via an explicit
  // `action.recordId`; header/more actions carry none and use this page's id.
  // The env ref keeps the handler instance stable across renders (authFetch is
  // memoized once) while the thunks read the live record/object.
  const serverActionEnvRef = useRef({ objectName, pureRecordId, notifyViewChanged, t, navigate, fieldLabel, dataSource });
  serverActionEnvRef.current = { objectName, pureRecordId, notifyViewChanged, t, navigate, fieldLabel, dataSource };
  // objectstack#38103 — a declarative update action's stripped fields get the
  // record save's own stripped-fields toast, beside the action's toast (see
  // `withAnnouncedUpdateDroppedFields`), labelled through this host's data source.
  const serverActionHandler = useMemo(
    () => withAnnouncedUpdateDroppedFields(createConsoleServerActionHandler({
      fetch: authFetch,
      baseUrl: () => import.meta.env.VITE_SERVER_URL || '',
      resolveObject: () => serverActionEnvRef.current.objectName,
      resolveRecordId: (action) => ({
        recordId: (action as { recordId?: unknown }).recordId ?? serverActionEnvRef.current.pureRecordId ?? undefined,
      }),
      onRefresh: () => serverActionEnvRef.current.notifyViewChanged(),
      // SPA route hop for a handler-returned `openIn: 'self'` — react-router's
      // own `navigate`, matching the shared console runtime.
      navigate: (url: string) => serverActionEnvRef.current.navigate(url),
      // Read through the env ref so the spinner-tab / popup-blocked copy
      // follows a language switch without invalidating the handler instance
      // (objectui#3321).
      t: (key, englishDefault, values) =>
        String(serverActionEnvRef.current.t(key, { defaultValue: englishDefault, ...values })),
    }), () => ({
      t: serverActionEnvRef.current.t as TranslateFn,
      fieldLabel: serverActionEnvRef.current.fieldLabel,
      dataSource: serverActionEnvRef.current.dataSource,
    })),
    [authFetch],
  );

  // The registered `api` handler: {@link apiHandler}, except that an action
  // declaring `opensInNewTab` + `newTabUrl` takes the server-action handler's
  // zero-roundtrip new-tab path against THIS page's record, sending no request
  // — from the header and its more-menu alike (objectstack#26747). Same
  // composition as `useConsoleActionRuntime`.
  // This page's `api`-bound elements (a `row-table` among them) read again
  // after one of this page's own `api` actions succeeds: the signal is held by
  // the `ElementApiRereadScope` this view mounts inside its `ActionProvider`,
  // made once per mount (a `useState` initializer, AGENTS.md #10).
  const [elementApiReread] = useState(createElementApiReread);
  const apiActionHandler = useMemo(
    () => withPendingRecordApiRefusal(
      withNewTabUrlFastPath(withElementApiRereadOnSuccess(apiHandler, elementApiReread), serverActionHandler),
      objects,
      objectName,
    ),
    [apiHandler, serverActionHandler, elementApiReread, objects, objectName],
  );

  /**
   * `type: 'modal'` dispatch — same rule as the shared console runtime (see
   * `useConsoleActionRuntime.modalActionHandler`): CLIENT-SIDE ONLY. The
   * action's `target` names the PAGE to open — only a page, since the object
   * fallback retired (maintainer ruling on objectstack#6739, PR #4764);
   * rendering it is the whole of what a modal action does.
   *
   * [objectstack#3959 / objectui#3320] This used to fall through to
   * `serverActionHandler` when the target resolved to neither a page nor an
   * object, "so a modal action bound to `engine.registerAction(...)` completes
   * here exactly as it does on a list page". It never ran: the framework's
   * `headlessActionTypeError` rejects `type: 'modal'` over REST with a 400,
   * because a modal has no server dispatch — the fallthrough only converted an
   * authoring mistake (a target naming no page) into a confusing round-trip.
   * objectstack#3959 removed it from the shared runtime; this copy kept the
   * pre-objectstack-ai/objectstack#3959 shape until objectui#3320. An unresolvable target is now
   * reported as what it is. To collect input and then run server-side, declare
   * `type: 'script'` with `params`: the runner collects the same dialog and
   * the handler runs with those values.
   *
   * The refusal WORDING is built by `utils/modalTargetDiagnostics`, shared with
   * `useConsoleActionRuntime.modalActionHandler` and
   * `useActionModal.modalHandler` — see that module for why three hand-written
   * copies of one contract did not survive contact with PR #4764
   * (objectui#4767). Change the contract there, not here.
   */
  const modalActionHandler = useCallback(async (action: ActionDef, context?: ActionContext) => {
    const schema = (action as any).modal ?? action.target ?? (action as any).params?.schema;
    // The package whose page the target names (objectstack#43601).
    const packageId = modalActionPackageId(action, { objects, objectName, hostPackageId: servedPackageId(assignedPage) });
    const descriptor = schema == null
      ? null
      : await (packageId ? resolveModalTarget(schema, packageId) : resolveModalTarget(schema));
    if (descriptor) return modalHandler(descriptor, context);
    return {
      success: false,
      error: modalTargetRefusalMessage({
        actionName: action.name,
        target: schema,
        serverHandlerHint: true,
      }),
    };
  }, [resolveModalTarget, modalHandler, objects, objectName, assignedPage]);

  // ─── Approvals ─────────────────────────────────────────────────────
  // Since ADR-0019 an approval is a flow node: the flow opens the request,
  // there is no manual submit/recall from the record header. This read backs
  // three things: the status badge / edit lock, the approvals panel (#3461),
  // and — since objectui#3055 — the pending `sys_approval_request` row that the
  // object's own SERVER-DECLARED decision actions run against.
  //
  // Not on an approval request's OWN page (objectui#12045): approvals are
  // never opened ON a request, so the read could only answer empty, and the
  // request's decisions are its own declared actions, drawn by
  // `record:approval_decision` over the page record itself. With no object
  // name the hook sends nothing and stays inert.
  const approvals = useRecordApprovals(
    objectName === SYS_APPROVAL_REQUEST_OBJECT ? undefined : objectName,
    pureRecordId,
  );
  // Hold latest approvals snapshot in a ref so the action handler
  // (memoized once inside ActionRunner) always sees fresh state instead of
  // the stale closure captured at the first render.
  const approvalsRef = useRef(approvals);
  approvalsRef.current = approvals;

  // Approval-lock preflight (objectui#2572 item 2): re-read the approval
  // state whenever the record is read again: a saved edit can TRIGGER an
  // approval flow (e.g. a budget change), and so can a write to one of its
  // related children, through an amount rolled up from them
  // (objectstack#46859). Without this re-fetch the page kept the pre-save
  // snapshot: the user could re-enter inline edit, fill a whole draft, and
  // only learn about the lock when Save came back RECORD_LOCKED. Reads only
  // when the generation MOVED (the hook reads on mount itself), and once for a
  // change that bumps both nonces; the ref keeps the effect off the approvals
  // identity. A record deleted from its own page is not asked about, also
  // where its object is a child of itself.
  //
  // objectui#12701 — keyed on the last generation seen, not on "skip the first
  // run": StrictMode replays a mount's effects, and the replay was a second
  // run with nothing invalidated, so the old first-run flag sent a third
  // approvals read on every record open in the console.
  const approvalsGeneration = recordInvalidationNonce + childInvalidationNonce;
  const lastApprovalsGeneration = useRef(approvalsGeneration);
  useEffect(() => {
    if (lastApprovalsGeneration.current === approvalsGeneration) return;
    lastApprovalsGeneration.current = approvalsGeneration;
    if (!recordDeleted) void approvalsRef.current.refresh();
  }, [approvalsGeneration, recordDeleted]);

  // Approval state is TWO signals, not one (objectui#2902).
  //
  // `approvalPending` — an approval is in flight on this record. Drives the
  // status band and the recall affordance, which are meaningful whether or not
  // the record is editable.
  //
  // `approvalLocked` — that approval also forbids edits. The approval node's
  // `lockRecord` policy decides this, and the server enforces exactly that
  // policy in its record-lock `beforeUpdate` hook. Conflating the two (which
  // this used to do) made every `lockRecord: false` node claim the record was
  // locked while the server happily accepted writes — and, worse than the
  // wrong label, `canEdit` below then suppressed the inline-edit affordances
  // entirely, so the "approver may fill in the missing detail" case the flag
  // exists for was unreachable from the console.
  //
  // The record's own `approval_status` field stays a fallback for backends
  // that mirror status onto the record but expose no approvals API. It carries
  // no node granularity, so it can only mean "locked" — the conservative read,
  // and the same one `recordLockedByApproval` applies to a pre-framework#3814 backend.
  //
  // It stands in ONLY while no approvals read has answered (objectui#12220).
  // A read that answered with no pending request means no approval is running:
  // a composition without the approvals service answers `200 { data: [] }` and
  // enforces no lock, so a stale `pending` in the column used to lock the
  // record with nothing to recall. `resolveApprovalLock` is the one rule this
  // page and the DetailView band share; `approvalReadAnswered` below hands the
  // band the same `answered` this call reads.
  //
  // The list serves a request only to its participants, so a reader outside
  // the slate reads it empty while a locking approval runs (objectstack#25934).
  // For them the open approval is the data layer's lock read answering
  // `lockReason: 'approval'` (ADR-0162 D9, `openApprovalOf`), which is rule 1's
  // input exactly. No such answer is no open approval, so rule 2 is unchanged.
  // The approvals-family lock (`recordLock`) still names the approval in the
  // header's tag below; it decides no affordance.
  const lockedForReader = !approvals.pendingRequest && approvals.recordLock?.locked === true;
  const { pending: approvalPending, locked: approvalLocked } = resolveApprovalLock({
    readAnswered: approvals.answered,
    openApproval: openApprovalOf(approvals),
    recordStatus: (pageRecord as any)?.approval_status,
  });
  // ADR-0162 — the record is CLOSED (its own declared closed state, or its
  // master's for a master-detail line), as the data layer's lock read says to
  // every reader, whether or not they may read the state field. "Closed" and
  // "in approval" are different things to tell a reader: a closed record
  // keeps its Edit drawn, greyed, with this sentence, and a record both closed
  // and held reads as closed. Nothing else is shown: not the state field, not
  // its value.
  const recordClosed = recordClosedByLock(approvals);
  const closedLockReason = String(t('detail.lockedClosedTooltip', {
    defaultValue: 'This record can\'t be changed or deleted in its current status.',
  }));
  // objectstack#47607 — why the lock refuses a new owner or company: both are
  // updates of this record, so the server answers them as it answers an edit.
  // Closed is said first, as Edit says it; `undefined` when neither lock holds.
  const ownerLockReason = recordClosed
    ? closedLockReason
    : approvalLocked
      ? String(t('detail.lockedTooltip', { defaultValue: 'This record has a pending approval request; editing is locked' }))
      : undefined;
  // objectstack#35599 — the record page's EDIT STATE (`recordEditState.tsx`):
  // on a page that draws master-detail body tables, Edit turns the overview
  // into a form — the fields become inputs, the body tables editable lines —
  // and one Save writes all of it in one batch. `recordEditEligible` is
  // set where the page's body tables are known (below the early returns,
  // where no hook may run, so as a state update during render) and read by
  // the header's Edit.
  const [recordEditState, setRecordEditState] = useState(false);
  const [recordEditSaving, setRecordEditSaving] = useState(false);
  // The Save label while a file of the edit state uploads (objectstack#44729).
  const [recordEditUploading, setRecordEditUploading] = useState<string | null>(null);
  // The Save label while an earlier attempt is not cleared up (objectstack#45565).
  const [recordEditSaveLabel, setRecordEditSaveLabel] = useState<string | null>(null);
  // Out of the edit state, an upload that holds the header's Edit.
  const [recordEditHeld, setRecordEditHeld] = useState<RecordEditHold | null>(null);
  const recordEditControlRef = useRef<RecordEditStateControl | null>(null);
  const recordEditEnterRef = useRef<RecordEditStateEntry | null>(null);
  const [recordEditEligible, setRecordEditEligible] = useState(false);
  const exitRecordEditState = useCallback(() => setRecordEditState(false), []);
  const enterRecordEditState = useCallback(() => setRecordEditState(true), []);
  useEffect(() => {
    setRecordEditState(false);
  }, [objectName, pureRecordId]);
  // How far the pending node's tally has got (objectstack#4478). Multi-approver
  // nodes — `quorum`, `unanimous`, `per_group` — do not finalize on one
  // decision, so an approver standing on the record needs the count to know
  // whether their click closes the step. Server-computed; `first_response`
  // nodes carry none and the band then shows nothing extra.
  const approvalProgress = approvals.pendingRequest?.decision_progress;
  // Who may RECALL the pending approval (`830ed5803`). Recall is the
  // submitter's lever and the server refuses everyone else, so a non-submitter
  // reading a pending record was being offered a button whose click could only
  // fail. Same source order the approvals panel's Remind gate uses — one
  // `isSubmitterOf` for both, so the two levers cannot disagree about who
  // submitted.
  //
  // `undefined` when there is no pending request to consult: the band is then
  // running off the record's `approval_status` mirror alone (a backend with no
  // approvals API), the host has resolved no identity, and the DetailView keeps
  // its pre-`830ed5803` behaviour rather than hiding on absent information.
  //
  // This gates the AFFORDANCE only. `canEdit` / `approvalLocked` below are
  // untouched by it, and the recall endpoint authorizes the recall itself.
  //
  // A lock the viewer knows only from the record lock is one whose request they
  // cannot read, and the submitter can always read their own: `false`, so the
  // band offers this reader no recall.
  const approvalIsSubmitter = lockedForReader
    ? false
    : isSubmitterOf(approvals.pendingRequest, user?.id);
  // Does this page mount the pending request's declared decision bar
  // (objectui#3055)?
  const approvalBarMounted = approvals.available && !!approvals.pendingRequest;
  // Recall is drawn ONCE per page (objectstack#25877). The bar reports which
  // declared actions it actually draws, after their capability and `visible`
  // gates; while it draws the request's own `approval_recall`, the DetailView
  // approval band keeps its lock badge only. Read off what the bar DRAWS, not
  // off whether it is mounted: before the request's definition loads, or on a
  // backend too old to send a `viewer` block (every declared gate fails
  // closed), the bar draws no recall and the band stays the lever.
  //
  // objectstack#35593 — the bar is the record header's button group, and only
  // a page whose layout has no `page:header` falls back to drawing it as a band
  // of its own above the body (`approvalGroupHosts` counts the headers drawing
  // it). Each reports what it draws into its own list, so the band's
  // unmount, which reports "nothing", never clears what the header draws.
  const [approvalBarDrawn, setApprovalBarDrawn] = useState<string[]>([]);
  const [approvalBandDrawn, setApprovalBandDrawn] = useState<string[]>([]);
  const [approvalGroupHosts, setApprovalGroupHosts] = useState(0);
  const approvalRecallDrawnByHost =
    approvalBarMounted
    && (approvalGroupHosts > 0 ? approvalBarDrawn : approvalBandDrawn).includes(APPROVAL_RECALL_ACTION);

  // A decision landed through the declared-action bar (objectui#3055). The
  // action itself already POSTed and the runtime already toasted; what the HOST
  // owes is a re-read of both halves it renders — the approval state (status,
  // pending row, `viewer` block, tally) and the record itself, whose
  // engine-written mirrors (`approval_status`, stage fields) change with the
  // decision. `refreshAfter: true` on every declared decision action is what
  // calls this.
  //
  // objectstack#26589 — it also marks this record as the one this viewer just
  // decided, BEFORE the re-read goes out, so a 404 that re-read answers draws
  // the ended-access state instead of "Record not found".
  const handleApprovalActionDone = useCallback(() => {
    if (objectName && pureRecordId) decidedRecordRef.current = `${objectName}:${pureRecordId}`;
    void approvalsRef.current.refresh();
    notifyRecordChanged();
    // The bell's and the phone bar's count of waiting approvals (objectstack#47919).
    notifyDataChanged({ objectName: SYS_APPROVAL_REQUEST_OBJECT });
  }, [notifyRecordChanged, objectName, pureRecordId]);

  // Discover reverse references: other objects with lookup/master_detail fields
  // pointing to the current object (e.g., order_item.order → order).
  //
  // Audit FKs (`created_by` / `updated_by` / `owner_id`) are skipped — they
  // exist on virtually every object, and on a `sys_user` page they would
  // produce one related entry per (object × audit-FK) pair (dozens of
  // duplicate "用户偏好 / 邮件模板 / 角色 …" cards in the right rail and
  // tabs). The semantic owner field for a child record is its primary
  // `*_id` lookup; audit attribution belongs in audit views, not in the
  // related-records summary.
  // Detail-page related lists — the read-side mirror of the form's inline
  // master-detail. Derived purely from the relationship graph: every child
  // object whose lookup/master_detail FK references this object becomes a
  // related list (owned `master_detail` children first), unless its FK opts
  // out via `relatedList: false`. The parent's `relatedLists` entry `label`
  // titles a list, and its `columns` override the derived columns. Audit FKs are skipped and
  // children deduped — see `deriveRelatedLists`.
  // Object-level READ gate (objectui#2359): the relationship graph alone
  // decides WHICH lists exist, but the current user's permissions decide
  // which they may SEE. Children the user cannot read are dropped here, so
  // neither the section nor its tab is ever rendered (previously they showed
  // an empty grid + a "New" button that 403'd on save). While permissions
  // are still loading (`isLoaded === false`, e.g. no PermissionProvider in a
  // standalone embed) the gate stays open — fail-open is safe because the
  // server enforces data access regardless; this is purely a UI/DX filter.
  const { can: canOnObject, isLoaded: permissionsLoaded, systemPermissions } = perms;
  // [objectstack#3546] The server-resolved effective API operation set for this
  // object (`/me/permissions` `apiOperations`) and the caller's object grant
  // reach the header's Edit/Delete and the record-body inline-edit gate through
  // `resolveRecordHeaderActionGates(objectDef, perms)`: the affordance-to-grant
  // map asks both itself (objectui#12082), so this view no longer threads
  // either one by hand.
  // objectstack#36499 — an administrator arranges this object's record-page
  // tabs in place, as part of the design mode (objectstack#36737): while the
  // mode is on, the tab row is the editor, and the page is drawn from the
  // object with the draft's `relatedLists` (`tabsConfig.previewObject`), the
  // preview of what the mode's Save writes.
  const canReadChild = useMemo(
    () => (permissionsLoaded ? (name: string) => canOnObject(name, 'read') : undefined),
    [permissionsLoaded, canOnObject],
  );
  const tabsConfig = useRecordTabsConfig({
    objectDef,
    objects,
    // Not while the record's own edit state is open: the record is being
    // edited there, so its tab row is not the layout's (the gate the record's
    // ⋯ entry kept before the tabs joined the design mode).
    enabled: !embedded && !phone && pageColumnsEligible && !recordEditState,
    canRead: canReadChild,
    titleOf: (list) => {
      if (list.title) return list.title;
      const childDef = objects.find((o: any) => o.name === list.childObject);
      return childDef ? servedObjectPluralLabel(childDef, language, objectPluralLabel, list.childLabel) : list.childLabel;
    },
  });
  const tabsObjectDef = tabsConfig.previewObject ?? objectDef;
  const childRelations = useMemo(
    () => deriveRelatedLists(tabsObjectDef, objects, {
      canRead: permissionsLoaded ? (name) => canOnObject(name, 'read') : undefined,
      // A related list is a list of the child's records, so the multi-FK
      // title it composes names it with the plural, as the single-FK title
      // below does (objectui#11733).
      listLabel: (child) => servedObjectPluralLabel(child, language, objectPluralLabel, child.name),
    }),
    [tabsObjectDef, objects, canOnObject, permissionsLoaded, objectPluralLabel, language],
  );

  // [objectui#12244] A write to a CHILD re-reads this record, in place.
  //
  // Every block of this page — the header's highlight strip with its rollups
  // among them — draws from the ONE row the record-load effect above reads, and
  // that read re-ran only for a change to THIS record or object. A child write
  // reaches the bus (objectui#2269) under the CHILD's name: through the
  // console's MutationEvent bridge for a dataSource write (a related-list row
  // delete, the form overlay's save), or through `notifyRelatedChanged` for a
  // row action. Neither matched, so a quote's total stayed stale beside a line
  // list that refreshed, until a reload. A rollup is the server's to compute
  // (a summary field, or a hook rolling the children up); the page's part is
  // only to read the parent again.
  //
  // Reader side, the precedent `record:reference_rail` set for its own rows
  // (objectui#12110 item 4): the WRITER declares what it wrote, the reader
  // knows what it depends on. That covers every child-write path at one seam,
  // and costs one parent read per change, however many lists are mounted.
  //
  // The children are the page's derived related lists, plus the ones its
  // author lists on it (objectstack#26890): an authored page's
  // `record:related_list` blocks and `record:reference_rail` entries may name a
  // child the graph does not derive — its FK opted out with `relatedList:
  // false`, the page being the only place it is shown — and a create through
  // that list left the header's total stale. Keyed by CONTENT (AGENTS.md #10 —
  // `childRelations` and the page are memos). A change both subscriptions
  // match — a `'*'`, or this record when the object references itself — bumps
  // both nonces from one dispatch; React batches the two updates into one
  // render, so the row is still read once.
  const authoredChildObjects = useMemo(() => recordPageChildObjects(effectivePage), [effectivePage]);
  const relatedChildObjectsKey = JSON.stringify(
    Array.from(new Set([...childRelations.map((r) => r.childObject), ...authoredChildObjects])).sort(),
  );
  useEffect(() => {
    const childObjects = JSON.parse(relatedChildObjectsKey) as string[];
    // What `notifyViewChanged` refreshes besides this record (objectstack#30337).
    pageChildObjectsRef.current = childObjects;
    if (childObjects.length === 0) return;
    return subscribeDataChanges((change) => {
      if (childObjects.some((child) => dataChangeMatches(change, child))) {
        setChildInvalidationNonce((n) => n + 1);
      }
    });
  }, [relatedChildObjectsKey]);

  // [objectstack#3821] RECORD-level write gate. Everything above is object
  // scoped — it cannot express "this one record is read-only", which is
  // exactly what a read-only sharing grant is. So the header offered Edit on
  // a record the user may only read: the form opened, the user retyped a
  // field, and the server rejected the save with a 403. Ask the explain
  // engine for the row-level verdict (fail-open; the server stays the
  // authority per the framework's ADR-0124 D1 — server enforces, client is
  // courtesy) and fold it into the same affordance gates.
  //
  // [objectui#13045] An operation the object turns off with a STATIC
  // `userActions` boolean is not asked about: the affordance resolver already
  // hides that affordance (the `false` reaches `resolveRecordHeaderActionGates`
  // from this same `objectDef.userActions` entry), so its verdict would gate
  // nothing on screen and only cost a `security/explain` round trip before the
  // first paint. Only the literal `false` skips. A per-record predicate form,
  // `true`, or an absent entry still asks, and the affordance still follows
  // the verdict.
  const editOffByObject = objectDef?.userActions?.edit === false;
  const deleteOffByObject = objectDef?.userActions?.delete === false;
  // objectstack#40996 — a caller with no `delete` grant on an object with an
  // owner's delete door (the platform's tasks and notes) is offered Delete on
  // a record they own, through that door (the `recordDeleteOwn` row). The
  // record-level verdict answers the DATA door's delete, which refuses this
  // caller, so it is not asked: the owner column decides the offer, and the
  // door decides the write.
  //
  // ADR-0148 D2 — a caller whose whole say is `allowDeleteOwn` is offered it
  // on a record they own too, through the data door: there the record-level
  // verdict answers for this caller, so it is asked and both have to agree.
  const ownDelete = ownRowDeleteOf('recordDeleteOwn', {
    objectSchema: objectDef,
    objectName: objectDef?.name,
    perms,
    userId: perms.userId,
  });
  const deletesThroughOwnDoor = ownDelete?.through === 'door';
  //
  // objectstack#41788 — the verdicts are parts of the open's follow-up request,
  // which the page sends after the record has painted. While a verdict is on
  // the wire for the first time (`'checking'`), or the approval read the same
  // affordances read has not answered, Edit and Delete are drawn disabled with
  // a reason and the fields offer no in-place edit: an affordance is never
  // offered and then withdrawn. Every other uncertainty still fails open.
  const recordWriteVerdict = useRecordEditable(
    objectDef?.name,
    pureRecordId,
    'update',
    !!objectDef?.name && !!pureRecordId && !editOffByObject,
    'checking',
  );
  const recordDeleteVerdict = useRecordEditable(
    objectDef?.name,
    pureRecordId,
    'delete',
    !!objectDef?.name && !!pureRecordId && !deleteOffByObject && !deletesThroughOwnDoor,
    'checking',
  );
  const recordWriteAllowed = recordWriteVerdict !== false;
  const recordDeleteAllowed = recordDeleteVerdict !== false;
  const approvalsChecking = approvals.loading && !approvals.answered;
  const recordWriteChecking = recordWriteVerdict === 'checking' || approvalsChecking;
  const recordDeleteChecking = recordDeleteVerdict === 'checking' || approvalsChecking;

  // [objectstack ADR-0142 D4] Claim — a record that SITS IN an ownership queue
  // (`owner_id` empty, `queue` set) offers its queue's members a Claim button.
  // Whether THIS user may claim it is the server's answer alone: the explain
  // engine's `queue_claim` verdict for a transfer, read by
  // `useQueueClaimOffered`, which offers nothing until it says `admits`. The
  // claim itself is `{ owner_id: <self> }` through the normal update, at the
  // version this page shows, so a lead's claim takes no owned record; a lost
  // race comes back `409 CONCURRENT_UPDATE` and is said as "someone else
  // claimed it", never pre-judged here.
  const sittingInQueue = recordSitsInQueue(pageRecord);
  const claimOffered = useQueueClaimOffered(objectDef?.name, pureRecordId, sittingInQueue !== null);

  // objectstack#35403 — Change Owner: the object offers it (structural
  // eligibility and `userActions.transfer`, the spec's one resolution), the
  // switch's `visibleWhen` admits this record, and the explain engine's
  // `transfer` verdict for this record is a definite allow. The verdict rides
  // the record page's one read below (`explain: ['transfer']`).
  const changeOwnerOffer = useRecordChangeOwnerOffer(objectDef, pureRecordId, pageRecord);
  const [changeOwnerOpen, setChangeOwnerOpen] = useState(false);
  // objectstack#44086 — Move to Another Company, on the same verdict: offered
  // where the record's company is shown (an organization with two or more).
  const moveCompanyOffer = useRecordMoveCompanyOffer(objectDef, pureRecordId, pageRecord);
  const [moveCompanyOpen, setMoveCompanyOpen] = useState(false);
  // objectstack#43804 — Duplicate, offered where New is and the object lets its records be copied.
  const recordDuplicate = useRecordDuplicate({ object: objectDef, recordId: pureRecordId, record: loadedRecord, objects, dataSource, perms });

  // ─── The record page payload (objectstack#27627) ─────────────────────
  // Everything this page asks of the server when it opens, in ONE read
  // (`DataSource.getRecordPage`): the record with the `$expand` above, each
  // related list's total and first rows, the field projection, the header's
  // verdicts (the ones the gates above ask) and the approval state. It goes out
  // in a LAYOUT effect, which React runs before any passive effect of the
  // commit, so every reader of a part — this view's own hooks, a tab badge, a
  // related card, the details block — finds its part on the wire and joins it
  // (`seedRecordPageReaders`) instead of asking. The record-load effect above
  // takes the record from it. Keyed on the plan's CONTENT (AGENTS.md #10).
  // An adapter without `getRecordPage` leaves every reader asking on its own.
  // objectstack#41788 — the read is two requests of that route: the first
  // carries the record, its field projection, its data lock and its read basis,
  // which is all the first paint waits on; the follow-up, sent once the first answered,
  // carries every other part (`recordPagePayload.ts` says which reader joins
  // which answer).
  //
  // objectstack#28546 — so does an approval request's OWN page. The payload is
  // the data API's read (`POST /data/{object}/{id}/page`), and a request is not
  // a data-API record: the approvals service serves it
  // (`GET /approvals/requests/:id`), with the per-caller `viewer` block the
  // decision actions' `visible` predicates read and `pending_approvers` as an
  // array. The data API attaches neither, and refuses the object to an ordinary
  // approver. So a request's page asks each part on its own through the
  // adapter, whose `findOne` the console routes to the approvals service
  // (`routeApprovalRecordReads`); the page never widens what the data API reads.
  //
  // objectstack#28470 — and the record's own streams the page draws when it
  // opens: the discussion and the activity when a block that draws the feed is
  // on screen at open (the 动态 panel of a laid-out page, or a feed block on
  // the tab the page opens on — the same reading `feedConsumerOnScreen` makes
  // below, taken with the page's `?tab=`), and the attachments when the page
  // draws them. They ride the payload the plan asks and never ask one (see
  // `recordPageStreams`), so a later tab switch asks nothing again. A related
  // list names the lookups of its rows to resolve, as `RelatedList`'s own read
  // expands them (every declared reference of the child but the parent's,
  // gated by field-level security), so its rows carry the names the list draws.
  // The audit history gate (the audit read below explains its three
  // preconditions), read here first: the 动态 stream's count names the field
  // changes as one of its sources (objectstack#28737).
  const historyEnabled = useMemo(() => {
    if (!objectDef) return false;
    if (objectDef.name === 'sys_audit_log') return false;
    if (objectDef.enable?.trackHistory !== true) return false;
    return objects.some((o: any) => o.name === 'sys_audit_log');
  }, [objectDef, objects]);
  const feedPageOnOpen = useMemo(
    () => (!effectivePage ? null : objectDef?.enable?.feeds !== false ? effectivePage : stripDiscussionNodes(effectivePage)),
    [effectivePage, objectDef],
  );
  const feedOnOpen = useMemo(() => {
    const page = feedPageOnOpen;
    if (page == null) return false;
    return (pageColumnsEligible && buildDefaultPageColumns(page) !== null)
      || pageShowsNodeOnOpen(page, FEED_CONSUMER_TYPES, activeTabParam);
  }, [feedPageOnOpen, pageColumnsEligible, activeTabParam]);
  const recordPagePlan = useMemo(() => {
    if (!hasPage || !objectName || !pureRecordId || typeof dataSource?.getRecordPage !== 'function') return '';
    if (objectName === SYS_APPROVAL_REQUEST_OBJECT) return '';
    const explain: RecordPageOperation[] = [];
    if (objectDef?.name && !editOffByObject) explain.push('update');
    if (objectDef?.name && !deleteOffByObject && !deletesThroughOwnDoor) explain.push('delete');
    // Claim asks a transfer verdict only of a record sitting in a queue; the
    // payload asks it of every record of an object that has the column, and
    // of every record of an object that offers Change Owner (objectstack#35403)
    // or Move to Another Company (objectstack#44086).
    if (
      changeOwnerOffer.asks
      || moveCompanyOffer.asks
      || (objectDef?.fields && Object.prototype.hasOwnProperty.call(objectDef.fields, 'queue'))
    ) explain.push('transfer');
    const relatedExpand = (child: string, field: string): string[] => {
      const childDef = objects.find((o: any) => o?.name === child) as { fields?: Record<string, any> } | undefined;
      const expandable = buildExpandFields(childDef?.fields as any).filter((f) => f !== field);
      return perms?.isLoaded ? expandable.filter((f) => perms.checkField(child, f, 'read')) : expandable;
    };
    const lineOrder = (child: string, field: string) =>
      relatedLineOrder(objects.find((o: any) => o?.name === child), field, objectName);
    return JSON.stringify({
      expand: JSON.parse(pageRecordExpand) as string[],
      related: recordPageRelatedLists(effectivePage, assignedPage ? undefined : childRelations, relatedExpand, lineOrder),
      explain,
      fieldAccess: recordPageAsksFieldAccess(dataSource),
      approvals: true,
      // objectstack#37773 — the data layer's lock (ADR-0162 D9) rides the same
      // request: Edit and Delete read it, and a closed record is known without
      // a second read.
      dataLock: true,
      // objectstack#46763 — and so does what lets this reader read the record.
      readBasis: true,
    });
  }, [hasPage, objectName, pureRecordId, dataSource, objectDef, editOffByObject, deleteOffByObject, deletesThroughOwnDoor, changeOwnerOffer.asks, moveCompanyOffer.asks, pageRecordExpand, effectivePage, assignedPage, childRelations, objects, perms]);
  recordPagePlanRef.current = recordPagePlan;
  // The stream parts ride whichever payload the plan above asks; they never ask
  // one of their own. So they are read off a ref when the payload goes out, not
  // keyed into the plan: an assigned page landing after a synthesized one (which
  // draws the 动态 panel the assigned one may not) changes them and asks nothing
  // again (objectui#11699). The feed effect reads which streams the payload
  // carries off `recordPageRead`, and asks the rest itself.
  //
  // objectstack#28737 — a page that draws the 动态 panel (the synthesized page
  // laid out in columns) draws the stream's count beside it: the payload counts
  // the stream (`timeline`, over the sources the stream merges), so the page
  // asks only the activity rows the panel draws, unless it opens on the 动态
  // tab, which draws the whole window. The tab reads that window itself when
  // it opens later (the window effect below).
  const timelineDrawnOnOpen = feedOnOpen && pageColumnsEligible && !!feedPageOnOpen && buildDefaultPageColumns(feedPageOnOpen) !== null;
  const timelinePeekOnOpen = timelineDrawnOnOpen && enlargedRelatedParam !== RECORD_PAGE_TIMELINE_PANEL;
  const streamDiscussion = (feedOnOpen || commentsSurfaceOffered) && objectDef?.enable?.feeds !== false;
  const streamActivity = feedOnOpen && objectDef?.enable?.activities !== false;
  const recordPageStreams = {
    ...(streamDiscussion ? { discussion: true } : {}),
    ...(streamActivity ? { activity: timelinePeekOnOpen ? RECORD_TIMELINE_PANEL_MAX_ENTRIES : RECORD_PAGE_ACTIVITY_ROWS } : {}),
    ...(objectDef?.enable?.files === true || hasExplicitAttachments(effectivePage as any)
      ? { attachments: RECORD_PAGE_ATTACHMENT_ROWS }
      : {}),
    ...(timelineDrawnOnOpen && (streamDiscussion || streamActivity)
      ? { timeline: { discussion: streamDiscussion, activity: streamActivity, fieldChanges: historyEnabled } }
      : {}),
  };
  const recordPageStreamsRef = useRef(recordPageStreams);
  recordPageStreamsRef.current = recordPageStreams;
  // objectstack#28470 — whether the page has asked its payload yet, for the
  // feed effect: `false` only while a page that asks one has not. The effect
  // reads which of its reads the payload answers off `recordPageRead` when it
  // runs; a later plan change (an assigned page landing, a grant narrowing an
  // expand) re-runs nothing, as no plan change re-read the feed before.
  const feedPlanReady =
    typeof dataSource?.getRecordPage !== 'function'
    || objectName === SYS_APPROVAL_REQUEST_OBJECT
    || !hasPage
    || recordPagePlan !== '';
  const recordPagePrincipal = perms.userId ?? null;
  const recordPageGeneration = recordInvalidationNonce + childInvalidationNonce;
  const recordPageGenerationRef = useRef(recordPageGeneration);
  recordPageGenerationRef.current = recordPageGeneration;
  // objectstack#42435 — the tab the page opens on, read when the payload goes
  // out (as the streams are, never keyed into the plan): a tab the reader
  // opens after the open asks the page nothing again.
  const openTabOfRef = useRef<() => string | undefined>(() => undefined);
  openTabOfRef.current = () => (objectName ? recordPageOpenTabOf(objectName, !!embedded, enlargedRelatedParam) : undefined);
  useLayoutEffect(() => {
    if (!recordPagePlan || !objectName || !pureRecordId || typeof dataSource?.getRecordPage !== 'function') {
      recordPageRead.current = null;
      return;
    }
    const parsed = JSON.parse(recordPagePlan);
    // objectstack#42435 — the list the page opens as a tab is asked at the
    // tab's window, so the tab's first window joins the follow-up.
    const plan = {
      ...parsed,
      related: recordPageRelatedWithOpenTab(parsed.related, openTabOfRef.current()),
      ...recordPageStreamsRef.current,
    };
    // objectstack#41788 — the first paint waits on the first request alone:
    // the record, its field projection, its data lock and its read basis, the
    // cheapest reads on the server. Every other part is the follow-up's, sent once the
    // first answered, so the first has the server and the link to itself (a
    // page answer sent beside other requests on a slow link took several times
    // as long). A record the first answers no row for (`null`, the record
    // read's 404) is asked nothing more; a refused first refuses the parts too.
    const payload: Promise<RecordPagePayload | null> = dataSource.getRecordPage(objectName, pureRecordId, recordPageFirstPaintRequestOf(plan));
    // objectstack#42591 — the follow-up is built when it goes out, so the tab
    // the page lays out on before then joins it (`openRecordPageTab`).
    const parts = askRecordPageFollowUp({
      objectName,
      recordId: pureRecordId,
      plan,
      first: payload,
      ask: (request) => dataSource.getRecordPage!(objectName, pureRecordId, request),
    });
    recordPageRead.current = {
      recordKey: JSON.stringify([objectName, pureRecordId, JSON.stringify(plan.expand)]),
      generation: recordPageGenerationRef.current,
      payload,
      parts,
      feedKey: `${objectName}:${pureRecordId}`,
      discussion: plan.discussion === true,
      activity: plan.activity !== undefined,
      activityRows: plan.activity ?? 0,
      timeline: plan.timeline !== undefined,
      streams: { discussion: plan.discussion, activity: plan.activity, timeline: plan.timeline },
    };
    seedRecordPageReaders({ payload, followUp: parts, objectName, recordId: pureRecordId, principal: recordPagePrincipal, ...plan });
  }, [recordPagePlan, objectName, pureRecordId, dataSource, recordPagePrincipal]);

  // The records a pane step shows (objectstack#27056's `upcoming`; both
  // neighbours since objectstack#27545): their payloads are asked once this
  // record's has answered, so a step either way opens from an answer already
  // on its way. Keyed on the ids' CONTENT (AGENTS.md #10).
  //
  // A neighbour's open asks the streams the page asks THEN, so its prefetch is
  // keyed on the streams too (objectstack#41789): a stream part that changes
  // after the open — the history source, known once the object list that
  // names `sys_audit_log` has loaded — asks the neighbours again with the
  // request their open will send. This record's own payload is not asked
  // again (the ref above).
  const recordPageStreamsKey = JSON.stringify(recordPageStreams);
  const upcoming = useContext(RecordDrawerUpcomingContext);
  const upcomingKey = upcoming.filter((u) => u.objectName === objectName).map((u) => u.recordId).join('\n');
  useEffect(() => {
    const opened = recordPageRead.current;
    if (!opened || !recordPagePlan || !upcomingKey || !objectName) return;
    if (typeof dataSource?.prefetchRecordPage !== 'function') return;
    let cancelled = false;
    // A neighbour's page asks the streams this one asks, so its prefetch does too.
    // objectstack#41788 — both of its open's requests, asked once this
    // record's follow-up answered, so no prefetch shares the link with this
    // open's own reads.
    // objectstack#42435 — and the tab its open asks at the tab's window.
    const parsed = JSON.parse(recordPagePlan);
    const plan = {
      ...parsed,
      related: recordPageRelatedWithOpenTab(parsed.related, openTabOfRef.current()),
      ...JSON.parse(recordPageStreamsKey),
    };
    const requests = [recordPageFirstPaintRequestOf(plan), recordPageFollowUpRequestOf(plan)].filter((r) => r !== null);
    const prefetch = () => {
      if (cancelled) return;
      for (const upcomingId of upcomingKey.split('\n')) {
        for (const request of requests) dataSource.prefetchRecordPage!(objectName, upcomingId, request);
      }
    };
    opened.parts.then(prefetch, prefetch);
    return () => {
      cancelled = true;
    };
  }, [recordPagePlan, recordPageStreamsKey, upcomingKey, objectName, dataSource]);
  const [claiming, setClaiming] = useState(false);
  const claimingRef = useRef(false);
  const handleClaim = useCallback(async () => {
    const objectName = objectDef?.name;
    const self = perms.userId;
    if (!dataSource || !objectName || !pureRecordId || !self || claimingRef.current) return;
    claimingRef.current = true;
    setClaiming(true);
    try {
      const result = await claimQueuedRecord(dataSource, objectName, pureRecordId, self, pageRecord);
      if (result.outcome === 'claimed') {
        toast.success(t('detail.claimed', { defaultValue: 'You own this record now.' }));
      } else if (result.outcome === 'taken') {
        toast.error(t('detail.claimTaken', { defaultValue: 'Someone else claimed this record first.' }));
      } else if (result.outcome === 'unavailable') {
        // A 404 or 403 straight after a claim: the sentence names no claimant,
        // since a 404 is also what a deleted record answers.
        toast.error(t('detail.claimUnavailable', { defaultValue: 'This record is no longer waiting to be claimed.' }));
      } else {
        toast.error(
          serverFaultMessage(result.error, t)
            ?? extractWriteErrorMessage(result.error)
            ?? t('detail.claimFailed', { defaultValue: 'The claim was not accepted.' }),
        );
      }
      // Every answer moved or confirmed who owns the row: re-read it in place,
      // so the page shows the owner the server now holds (AGENTS.md #8).
      notifyDataChanged({ objectName, recordId: pureRecordId });
    } finally {
      claimingRef.current = false;
      setClaiming(false);
    }
  }, [dataSource, objectDef?.name, pureRecordId, perms.userId, pageRecord, t]);

  // ── Per-record `userActions` predicates — the header's FOURTH gate ────────
  //
  // objectui#4213. `userActions.edit` / `.delete` reached this header in their
  // BOOLEAN form and only in that form: the switch flows through
  // `resolveRecordHeaderActionGates` → the affordance-to-grant map, so
  // `userActions: { delete: false }` hid Delete on the list row AND here. The
  // per-record OBJECT form — `{ visibleWhen: … }`, objectui#2614 — was
  // consumed by the list row alone (`plugin-grid`'s
  // `isBuiltinRowActionVisible`), because the conjunction below is the
  // affordance/permission channel and nothing on this path ever parsed a
  // predicate. An author narrowing "who may edit this object" to "which
  // records may be edited" therefore lost the record page while keeping the
  // list — a key whose scope SHRANK when a predicate was added to it.
  //
  // This is the console end of the same convergence PR #4515 (objectui#4419)
  // made for `plugin-detail`'s `DetailView` header. Three surfaces, one
  // evaluator, one answer: row kebab, `DetailView` header, console record page.
  //
  // These are HOOKS, so they live here — beside the record-level verdicts they
  // join — and not inside `synthSystemActions` below, which is a plain IIFE
  // sitting AFTER the `isLoading` / `!objectDef` / `missing` early returns.
  // Their results are threaded into that IIFE as ordinary values, the same
  // shape PR #4515 used.
  //
  // `userActionPredicates` from `@object-ui/core` is THE parser for this form,
  // shared with the row surfaces. A bare boolean yields NO predicates, which is
  // what keeps the boolean form the affordance resolver's channel alone rather
  // than growing a second definition of it here.
  const editPredicates = useMemo(
    () => userActionPredicates(objectDef?.userActions?.edit),
    [objectDef],
  );
  const deletePredicates = useMemo(
    () => userActionPredicates(objectDef?.userActions?.delete),
    [objectDef],
  );
  /**
   * The object's field definitions, handed to every predicate on this record
   * for the same reason the row kebab passes them: a relation field must bind
   * as the stored FOREIGN KEY rather than whatever `$expand` substituted for it
   * on this surface (the detail fetch expands every relation it can), or
   * `record.owner == os.user.id` answers a different question here than it does
   * on the list.
   */
  const predicateFields = objectDef?.fields;
  /**
   * `visibleWhen` — fails CLOSED, and counts as DECLARED by `!= null` rather
   * than by truthiness, so `visibleWhen: false` hides the affordance instead of
   * reading as "ungated" (the objectui#3492 invariant that
   * `isBuiltinRowActionVisible` restates for the row surfaces). `?? true`
   * expresses the ungated default as a boolean, which `useRowPredicate`
   * short-circuits without touching the engine — so an object with no
   * `userActions` takes no evaluation at all and this gate is a literal `true`.
   *
   * `useRowPredicate` IS the row surfaces' evaluator: `plugin-grid`'s
   * `evalRowActionVisibility` documents itself as mirroring
   * `useRowPredicate(pred, row, { fallback: false, warnOnError: true, label,
   * fields })` exactly, boolean short-circuit included, and is hook-free only
   * because a row loop evaluates a variable number of actions inside one
   * `useMemo`. This header evaluates a fixed arity of one record, so the hook
   * form is that same evaluator without the constraint that shaped the wrapper.
   */
  const editVisible = useRowPredicate(editPredicates?.visibleWhen ?? true, pageRecord, {
    fallback: false,
    warnOnError: true,
    label: 'builtin:edit:visibleWhen',
    fields: predicateFields,
  });
  const deleteVisible = useRowPredicate(deletePredicates?.visibleWhen ?? true, pageRecord, {
    fallback: false,
    warnOnError: true,
    label: 'builtin:delete:visibleWhen',
    fields: predicateFields,
  });
  /**
   * `disabledWhen` — fails SOFT (an unevaluable predicate must not grey a
   * button forever), and the `!= null` gate lives OUTSIDE the evaluation, so
   * `disabledWhen: ''` reads as "no condition" rather than as "disable".
   * Verbatim the posture of `DataTableBuiltinRowActionItem` and of PR #4515.
   */
  const editDisabledPred = useRowPredicate(editPredicates?.disabledWhen, pageRecord, {
    fallback: false,
    warnOnError: true,
    label: 'builtin:edit:disabledWhen',
    fields: predicateFields,
  });
  const deleteDisabledPred = useRowPredicate(deletePredicates?.disabledWhen, pageRecord, {
    fallback: false,
    warnOnError: true,
    label: 'builtin:delete:disabledWhen',
    fields: predicateFields,
  });
  const editDisabledByPredicate = editPredicates?.disabledWhen != null && editDisabledPred;
  const deleteDisabledByPredicate = deletePredicates?.disabledWhen != null && deleteDisabledPred;
  // The sentence a `disabledWhen`-greyed Edit / Delete gives (objectstack#35135):
  // `userActions` declares no reason key, so it is the generic one an
  // authored action without a `disabledReason` gives too.
  const predicateDisabledReason = String(
    t('actions.notAvailableForRecord', { defaultValue: 'Not available for this record' }),
  );
  // objectstack#32756 — the record's state leaves the edit form nothing to
  // edit: every field it shows resolves read-only, at least one by its
  // `readonlyWhen`. Judged by the form's own field-rule evaluator over the
  // same predicate scope the form binds (`editFormLockedByState`), so Edit
  // goes off exactly when the form would open with no control.
  const predicateScope = usePredicateScope();
  const editLockedByState = useMemo(
    () => editFormLockedByState(
      objectDef as any,
      pageRecord as Record<string, unknown> | null | undefined,
      predicateScope,
      // The placed child objects' definitions: a parent's whole-record hand
      // lock locks its inline lines too, unless a child field owns a lock
      // that could open one (objectstack#38249).
      (name) => objects.find((o: any) => o?.name === name),
    ),
    [objectDef, pageRecord, predicateScope, objects],
  );

  // ── Audit history fetch ────────────────────────────────────────────
  // Loads recent sys_audit_log entries for this record so the record page can
  // render a read-only "History" tab (`record:history`). Gated on three preconditions to keep
  // the network and the UI quiet for objects that opt out of history:
  //   1) trackHistory must be explicitly true on the object capabilities
  //      (the framework default is false, so we never speculatively fetch).
  //   2) sys_audit_log must be present in the registered objects list — if
  //      the platform-objects package isn't deployed the tab makes no sense.
  //   3) The object being viewed must not be sys_audit_log itself, to avoid
  //      a recursive tab on the audit log detail page.
  // We request only the safe projection (created_at, action, user_id) so the
  // browser never receives serialized old_value/new_value payloads, which
  // can contain restricted fields. Field-level redaction in PR2 will harden
  // this further once a backend-scoped audit endpoint exists.
  // (`historyEnabled` itself is read further up, where the page payload's
  // `timeline` part names the field changes as a source of the 动态 stream.)

  // ── Capability gates: enable.feeds / enable.activities (objectstack-ai/objectstack#2707) ─────
  // Both are opt-OUT capabilities (spec default `true`): absent enable
  // block/flag = on; only an explicit `false` disables. `feeds:false`
  // hides the discussion panel and skips the sys_comment fetch (the
  // server also rejects new comments with 403 FEEDS_DISABLED);
  // `activities:false` skips the sys_activity timeline fetch/merge (the
  // server stops mirroring CRUD for such objects, so the fetch would be
  // empty anyway — skipping keeps the network quiet).
  const feedsEnabled = objectDef?.enable?.feeds !== false;
  const activitiesEnabled = objectDef?.enable?.activities !== false;
  // `enable.files` (objectstack-ai/objectstack#2727) is opt-IN (spec default `false`): the generic
  // Attachments panel is a new surface, so it only renders when the object
  // explicitly declares it. The server enforces the same gate on
  // sys_attachment creation (403 FILES_DISABLED).
  const filesEnabled = objectDef?.enable?.files === true;

  // ── The feed reads wait for a block that draws them (objectui#13010) ─────
  //
  // The `sys_comment` and `sys_activity` reads below, and the `sys_user`
  // mention list, fill only the DiscussionContext, and only a
  // `record:discussion` / `record:chatter` / `record:activity` block draws it.
  // Read while no such block was mounted, they shared the record read's wave
  // and drew nothing: HotCRM's opportunity page keeps `record:activity` in its
  // Activity tab, so every open paid for a timeline no one had opened. So the
  // reads go out when such a block is on screen, judged on the tree this view
  // renders (`feeds: false` strips the discussion nodes, as below) and the
  // `?tab=` the tab strip writes: at open when the page shows one (the
  // synthesized page's discussion footer, or `?tab=` naming the tab that holds
  // one), else on the tab switch that mounts it. Until then the feed stays in
  // its loading state, which is what such a block shows when it mounts.
  //
  // Once on screen it stays wanted for this view's life. A strip keeps its own
  // selection across a record swap in the same view (a drawer swaps
  // `recordIdOverride` without a remount), while `?tab=` may not follow it, so
  // a reading taken after the swap could say hidden while the block is drawn.
  const feedPage = useMemo(
    () => (feedsEnabled ? effectivePage : stripDiscussionNodes(effectivePage)),
    [feedsEnabled, effectivePage],
  );
  // A laid-out page has no tab strip: every block it composes is on screen
  // at open — the 动态 panel included — so a feed block anywhere in it is
  // (objectstack#26678, objectstack#27524).
  const feedConsumerOnScreen = useMemo(
    () =>
      feedPage != null
      && ((pageLaidOut && buildDefaultPageColumns(feedPage) !== null)
        || pageShowsNodeOnOpen(feedPage, FEED_CONSUMER_TYPES, activeTabParam)),
    [feedPage, activeTabParam, pageLaidOut],
  );
  const [feedConsumerShown, setFeedConsumerShown] = useState(false);
  // Recorded during render, React's pattern for state derived from an earlier
  // render: no effect, and no render that reads the latch unset.
  if (feedConsumerOnScreen && !feedConsumerShown) setFeedConsumerShown(true);
  // The activity is read for a block that draws it; the discussion also for
  // the comment panel (objectstack#36075) and the phone's comment page
  // (objectstack#36076), whose icon counts the threads at open, closed — so
  // the discussion rides the open's payload.
  const activityFeedWanted = feedConsumerOnScreen || feedConsumerShown;
  const feedWanted = activityFeedWanted || commentsSurfaceOffered;

  // The host's own Attachments panel, appended at the page foot for a page
  // that places none (below), is mounted on every open but drawn below the
  // record's content, so its `sys_attachment` read waits until the panel
  // scrolls into view, the way the reference rail's reads do. Held until then
  // by handing the panel no data source: it issues no read and stays in its
  // loading state. Latched for the view's life, like the feed above.
  const [attachmentsFallbackEl, setAttachmentsFallbackEl] = useState<HTMLDivElement | null>(null);
  const [attachmentsFallbackSeen, setAttachmentsFallbackSeen] = useState(false);
  // No observer (SSR / a test environment): read at once, as before.
  const attachmentsFallbackShown = attachmentsFallbackSeen || linkedAttachment !== null || typeof IntersectionObserver === 'undefined';
  useEffect(() => {
    if (attachmentsFallbackShown || !attachmentsFallbackEl) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setAttachmentsFallbackSeen(true);
      },
      { rootMargin: '200px' },
    );
    observer.observe(attachmentsFallbackEl);
    return () => observer.disconnect();
  }, [attachmentsFallbackEl, attachmentsFallbackShown]);

  // ── The audit read waits for the blocks that draw it (objectui#13010 part 5) ──
  //
  // The `sys_audit_log` read below, and the `sys_user` name lookup behind it,
  // fill only the record's field changes. On the synthesized page they are the
  // timeline stream's (objectstack#27055: one stream, no History tab); on an
  // assigned page they join its authored feed blocks, `record:discussion`,
  // `record:chatter` and `record:activity` (objectstack#33996), so an authored
  // `filterMode: 'changes_only'` has something to hold. So, like the feed
  // above, the read goes out when such a block is on screen: on the
  // synthesized page judged by `pageShowsNodeOnOpen` on the page this view
  // synthesizes (a laid-out page, or `?tab=timeline`), on an assigned page
  // exactly when its feed is (`feedConsumerOnScreen`, the tree this view
  // renders and its `?tab=`); else on the tab switch that mounts it. Latched
  // for the view's life for the feed's reason. A page with no such block on
  // screen, or an object without `trackHistory`, reads nothing.
  const historyPage = historyEnabled && !assignedPage && !namedPageBlocked && objectDef ? synthesizedPage : null;
  // On a laid-out page the stream is the 动态 panel, so its read goes out at
  // open (objectstack#26678, objectstack#27524).
  const historyConsumerOnScreen = useMemo(
    () =>
      assignedPage
        ? historyEnabled && feedConsumerOnScreen
        : historyPage != null
          && ((pageLaidOut && buildDefaultPageColumns(historyPage) !== null)
            || pageShowsNodeOnOpen(historyPage, HISTORY_CONSUMER_TYPES, activeTabParam)),
    [assignedPage, historyEnabled, feedConsumerOnScreen, historyPage, activeTabParam, pageLaidOut],
  );
  const [historyConsumerShown, setHistoryConsumerShown] = useState(false);
  if (historyConsumerOnScreen && !historyConsumerShown) setHistoryConsumerShown(true);
  const historyWanted = historyConsumerOnScreen || historyConsumerShown;

  useEffect(() => {
    if (!dataSource || !pureRecordId || !objectDef || !historyEnabled) {
      setHistoryEntries(null);
      return;
    }
    if (!historyWanted) return;
    let cancelled = false;
    setHistoryLoading(true);

    // Pull `old_value` and `new_value` so we can render a per-field diff
    // ("Industry: finance → healthcare") instead of just the action verb.
    // The backend already authorises sys_audit_log row access; column-level
    // redaction would need to happen server-side, not by omitting columns here.
    // `actor` (service/automation principal, ADR-0014 D2) is a newer column —
    // only select it when the registered sys_audit_log schema declares it, so
    // the whole query doesn't fail against older deployments.
    const auditLogDef = objects.find((o: any) => o.name === 'sys_audit_log');
    const hasActorColumn = !!auditLogDef?.fields?.actor;

    dataSource
      .find('sys_audit_log', {
        // A download changes nothing on the record: who took its files is read in the
        // audit log's Downloads list, not in this history.
        $filter: { record_id: pureRecordId, object_name: objectDef.name, action: { $ne: 'download' } },
        $orderby: { created_at: 'desc' },
        $top: 50,
        $select: ['id', 'created_at', 'action', 'user_id', ...(hasActorColumn ? ['actor'] : []), 'old_value', 'new_value', 'metadata'],
      })
      .then(async (res: any) => {
        if (cancelled) return;
        const items: any[] = Array.isArray(res) ? res : res?.data || [];

        // 1) Resolve actor display names + avatars in a single batched call
        //    so the timeline never falls back to a raw UUID.
        //    The administrator of an impersonation session rides the same
        //    read: the writer records them as `metadata.impersonated_by`.
        const impersonators = items.map((it) => auditImpersonatorId(it?.metadata));
        const userIds = Array.from(
          new Set(
            [...items.map((it) => it?.user_id), ...impersonators]
              .filter((v): v is string => typeof v === 'string' && v.length > 0),
          ),
        );
        let userMap = new Map<string, { name?: string | null; image?: string | null }>();
        if (userIds.length > 0) {
          try {
            const usersRes = await dataSource.find('sys_user', {
              $filter: { id: { $in: userIds } },
              $top: userIds.length,
              $select: ['id', 'name', 'email', 'image'],
            });
            const users: any[] = Array.isArray(usersRes) ? usersRes : usersRes?.data || [];
            userMap = new Map(
              users.map((u) => [u.id, { name: u.name || u.email || null, image: u.image || null }]),
            );
          } catch (err) {
            console.warn('[RecordDetailView] Failed to resolve audit user names:', err);
          }
        }

        // 2) Build a label map for the current object so diff lines show
        //    "Industry: …" rather than the snake_case "industry: …".
        const fieldLabels: Record<string, string> = {};
        for (const [name, def] of Object.entries<any>(objectDef.fields || {})) {
          if (def?.label) fieldLabels[name] = def.label;
        }

        // 3) Compute display-worthy diffs (drops computed/hidden/system
        //    fields and empty↔empty no-ops — see auditHistoryDisplay).
        const rawChangesPerItem = items.map((it) =>
          collectAuditChanges(parseAuditValue(it?.old_value), parseAuditValue(it?.new_value), objectDef.fields),
        );

        // 4) Batch-resolve lookup ids → record display labels (one query per
        //    referenced object) so diffs show "紧前计划: 任务A" instead of a
        //    raw id. Best-effort: a failed lookup keeps the raw id.
        const lookupIdsByTarget = collectLookupIds(rawChangesPerItem.flat(), objectDef.fields);
        const lookupLabels = new Map<string, Map<string, string>>();
        await Promise.all(
          Array.from(lookupIdsByTarget.entries()).map(async ([target, ids]) => {
            const targetDef = objects.find((o: any) => o.name === target);
            const titleField = resolveTitleField(targetDef) ?? 'name';
            try {
              const refRes = await dataSource.find(target, {
                $filter: { id: { $in: Array.from(ids) } },
                $top: ids.size,
                $select: ['id', titleField],
              });
              const rows: any[] = Array.isArray(refRes) ? refRes : refRes?.data || [];
              lookupLabels.set(
                target,
                new Map(
                  rows
                    .filter((r) => r?.id != null && typeof r?.[titleField] === 'string' && r[titleField])
                    .map((r) => [String(r.id), r[titleField] as string]),
                ),
              );
            } catch (err) {
              console.warn(`[RecordDetailView] Failed to resolve audit lookup labels for ${target}:`, err);
            }
          }),
        );
        if (cancelled) return;

        // `locale` is spent on the date faces only, so it is the display
        // locale, never the UI language (objectui#10442).
        const fmtCtx = { t, locale: displayLocale, lookupLabels, tenantCurrency };
        const enriched = items.map((it, idx) => {
          const u = it?.user_id ? userMap.get(it.user_id) : undefined;
          // Attribution fallback chain: resolved user name → service/automation
          // principal from the `actor` column (e.g. "svc:flow:<name>") → null
          // (the timeline then shows its localized unknown-user text).
          // A `svc:*` principal is a machine, not a person — render the
          // localized "System" label rather than the raw principal string
          // (framework#4366); the raw value stays available on the entry.
          const rawActor =
            typeof it?.actor === 'string' && it.actor.trim() && it.actor !== it?.user_id
              ? it.actor.trim()
              : null;
          const actorLabel = rawActor?.startsWith('svc:')
            ? t('detail.systemActor', { defaultValue: 'System' })
            : rawActor;
          const changes = rawChangesPerItem[idx].map((c) => ({
            field: c.field,
            label: fieldLabels[c.field] || c.field,
            from: formatAuditValue(objectDef.fields?.[c.field], c.from, fmtCtx),
            to: formatAuditValue(objectDef.fields?.[c.field], c.to, fmtCtx),
          }));
          // A write made from an impersonation session names the
          // administrator beside the user: 「Dev Admin 代王工操作」.
          const adminId = impersonators[idx];
          const userName = u?.name ?? actorLabel;
          const adminName = adminId
            ? (userMap.get(adminId)?.name ?? t('detail.unknownUser', { defaultValue: 'Unknown' }))
            : null;
          return {
            ...it,
            user_name: adminName
              ? composeImpersonatedActor(
                  t('detail.impersonatedActor', { defaultValue: IMPERSONATED_ACTOR_FALLBACK, admin: '{{admin}}', user: '{{user}}' }),
                  adminName,
                  userName ?? t('detail.unknownUser', { defaultValue: 'Unknown' }),
                )
              : userName,
            user_avatar: u?.image ?? null,
            changes: changes.length > 0 ? changes : undefined,
            // A record write served without its values: the stream and the
            // history tab say "Details not shown for now" instead of dropping
            // the entry (`auditRowDetailsWithheld`).
            ...(auditRowDetailsWithheld(it) ? { detailsWithheld: true } : {}),
          };
        });

        setHistoryEntries(enriched);
      })
      .catch((err: any) => {
        if (cancelled) return;
        console.warn('[RecordDetailView] Failed to fetch sys_audit_log:', err);
        // No answer, no field history: a refused (or failed) read holds
        // nothing for the stream's 变更 chip, which `fieldHistoryShown`
        // below withholds while the entries are `null`.
        setHistoryEntries(null);
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => { cancelled = true; };
    // `t` is identity-stable per language; `language` refires the effect on a
    // language switch so the translated values re-localize, and
    // `displayLocale` on a display-locale switch so the dates do, and
    // `displayTimeZone` when the workspace's zone arrives after the read.
    // `recordInvalidationNonce` (objectstack#30035): a change to this record
    // reads its field changes again, the 动态 stream's other source.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSource, pureRecordId, objectDef, historyEnabled, historyWanted, objects, language, displayLocale, displayTimeZone, tenantCurrency, recordInvalidationNonce]);

  // Fetch a directory of active users once per dataSource mount and expose
  // them as @-mention suggestions to the DiscussionContext. Capped at 50 to
  // keep the dropdown tight; hosts can swap in a paginated/server-search
  // implementation later by mounting their own DiscussionContextProvider.
  // Only a comment write reads the list, so it waits until one wants it
  // (objectstack#28470), never the record's open: the composer's first focus
  // (`onMentionSuggestionsWanted` on the DiscussionContext) draws the picker,
  // and a write whose text holds an `@` before then (a reply, an edit) reads it
  // to resolve its mentions (`mentionRosterFor`). One read per data source and
  // user, shared by both: the directory is not the record's.
  const mentionUserKey = JSON.stringify([user?.id ?? null, user?.name ?? null, user?.email ?? null]);
  const mentionRosterRef = useRef<{ dataSource: unknown; userKey: string; read: Promise<MentionSuggestion[]> } | null>(null);
  const readMentionRoster = useCallback((): Promise<MentionSuggestion[]> => {
    const held = mentionRosterRef.current;
    if (held && held.dataSource === dataSource && held.userKey === mentionUserKey) return held.read;
    // Always seed with the current user so the @-mention dropdown shows at
    // least one entry even when the backend has no sys_user directory.
    // Hosts wanting a richer roster should provide it via dataSource.
    const selfSuggestion: MentionSuggestion[] = user
      ? [{
          id: String(user.id),
          label: user.name || user.email || String(user.id),
          avatarUrl: (user as any).image || undefined,
        }]
      : [];
    const read = (async () => {
      try {
        const res = await dataSource.find('sys_user', {
          $top: 50,
          $select: ['id', 'name', 'email', 'image'],
        } as any);
        const rows: any[] = Array.isArray(res) ? res : res?.data || [];
        const fetched = rows
          .map((u) => ({
            id: String(u.id),
            label: u.name || u.email || String(u.id),
            avatarUrl: u.image || undefined,
          }))
          .filter((s) => s.label);
        // Merge: current user first, then directory (de-duped by id).
        const seen = new Set(selfSuggestion.map((s) => s.id));
        const merged = [
          ...selfSuggestion,
          ...fetched.filter((s) => !seen.has(s.id)),
        ];
        return merged.length > 0 ? merged : selfSuggestion;
      } catch {
        // Fall back to just the current user so mentions still work.
        return selfSuggestion;
      }
    })();
    mentionRosterRef.current = { dataSource, userKey: mentionUserKey, read };
    return read;
    // `user` is read through `mentionUserKey`, its id, name and email.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSource, mentionUserKey]);
  const [mentionsWanted, setMentionsWanted] = useState(false);
  const wantMentionSuggestions = useCallback(() => setMentionsWanted(true), []);
  useEffect(() => {
    if (!dataSource || !mentionsWanted) return;
    let cancelled = false;
    void readMentionRoster().then((roster) => {
      if (!cancelled) setMentionSuggestions(roster);
    });
    return () => { cancelled = true; };
  }, [dataSource, mentionsWanted, readMentionRoster]);
  /** The roster a write resolves `text`'s mentions through: read now if the text names someone before the picker did. */
  const mentionRosterFor = useCallback(async (text: string): Promise<MentionSuggestion[]> => {
    if (mentionSuggestions.length > 0 || !dataSource || !text.includes('@')) return mentionSuggestions;
    setMentionsWanted(true);
    return readMentionRoster();
  }, [mentionSuggestions, dataSource, readMentionRoster]);

  // Memoize so the object identity is stable across renders — otherwise
  // any effect that depends on it (e.g. the feed loader below) would
  // re-fire every render and create an infinite request loop.
  //
  // Carries the ADR-0066 D4 capability gate into this view's ActionProvider —
  // see `resolveActionUser` for why that matters (framework#3923).
  const currentUser = useMemo(
    () => resolveActionUser(user, permissionsLoaded, systemPermissions),
    [user?.id, user?.name, user?.email, user?.image, permissionsLoaded, systemPermissions],
  );

  // ── Feed loading signal (objectui#3209) ──────────────────────────────────
  //
  // This view OWNS the discussion fetch (the two `find`s below are the only
  // thing that can fill `feedItems`), so it is the only place that can say
  // "still fetching". Until this existed nobody on the chain could: the
  // panel spent every fetch asserting `No comments yet` — a factual claim
  // about the record — and then contradicted itself when the rows landed.
  // #3205 gave `RecordActivityTimeline` the loading render branch; this is
  // the missing SIGNAL behind it. Same shape as #3165/#3205: produced by the
  // host that owns the fetch, never guessed at the consumer (a "no items yet
  // and just mounted" heuristic down in the timeline would be wrong the
  // moment a record genuinely has no comments).
  //
  // Keyed rather than a plain boolean, deliberately. A `useState(false)` +
  // `setFeedLoading(true)` inside the effect paints the empty state for the
  // frame before the effect runs, and navigating to another record would show
  // the PREVIOUS record's settled state until its effect re-fired. Deriving
  // "the key I would fetch for ≠ the key I have settled" makes the very first
  // render of a record already read as loading, with no reset effect.
  // `record:activity` derives its own flag the same way (`canSelfFetch &&
  // fetched === null`) — one idiom, not two.
  //
  // ── Feed STATE is keyed by the same key (objectui#3268) ─────────────────
  //
  // `feedRecordKey` is the identity of the record a feed row belongs to — the
  // very `thread_id` the rows are stored under server-side. Every write into
  // the feed, fetched or optimistic, goes into that record's slice, and the
  // render reads only the CURRENT key's slice. This view is not remounted
  // between records (no `key=` at any mount site — `console/AppContent.tsx`
  // and the `ObjectView` / `ObjectDataPage` / `InterfaceListPage` drawers just
  // swap `recordIdOverride`, deliberately: #2269 "refresh data, don't rebuild
  // UI"), and both reads below merge by row id — so with one flat `FeedItem[]`
  // record A's comments and activity stayed on record B's panel with B's rows
  // merged in alongside (different ids, so the merge could not dedupe them).
  //
  // Keying rather than clearing is the point:
  //   • "empty for a new record" FALLS OUT of reading a key with no slice —
  //     there is no `setFeedItems([])` racing the fetch that filled it;
  //   • a response that lands AFTER the user navigated away is written under
  //     the key its effect closed over, so it can never bleed into the record
  //     now on screen (the same guarantee `settledFeedKey` gives the loading
  //     flag — one idiom in this file, not two);
  //   • ⛔ optimistic rows (a comment posted but not yet persisted) ride in
  //     their own record's slice, so navigating away and back does not drop
  //     them. Nothing here ever deletes a slice; that is deliberate, and it is
  //     also why coming back to a record shows its rows immediately instead of
  //     a spinner while the re-read confirms them (#3205).
  const feedRecordKey = objectName && pureRecordId ? `${objectName}:${pureRecordId}` : null;
  // The record's comments: their read, their writes, the write gates and the
  // panel's two record verdicts, in the discussion unit other pages mount too.
  const discussion = useRecordDiscussion({
    dataSource,
    objectName,
    recordId: pureRecordId,
    verdictObjectName: objectDef?.name,
    currentUser,
    feedsEnabled,
    objects,
    t,
    confirmHandler,
    authFetch,
    mentionRosterFor,
    verdictsWanted: commentsOpen || commentsPageOpen,
    readOnly: writesWithheld,
  });
  const feedItems = discussion.items;
  const activityVerdict = feedRecordKey ? activityVerdictByRecord[feedRecordKey] : undefined;
  const commentsVerdict = discussion.commentsVerdict;
  const reactionStore = discussion.reactionStore;
  // objectstack#36075 — the feed is read in two steps where the comment panel
  // asks the discussion before any block asks the activity: the key moves
  // when the activity joins, so the feed shows its loading state again until
  // that read answers (the panel keeps the threads it holds meanwhile).
  const feedFetchKey =
    dataSource && feedRecordKey && (feedsEnabled || activitiesEnabled)
      ? (activityFeedWanted || !activitiesEnabled ? feedRecordKey : `${feedRecordKey}#discussion`)
      : null;
  const [settledFeedKey, setSettledFeedKey] = useState<string | null>(null);
  const feedLoading = feedFetchKey !== null && settledFeedKey !== feedFetchKey;
  // objectstack#45464 — what the turn's request asks for the feed: the streams
  // it shows, as the open asked them, else as the feed's own read asks them.
  turnStreamsRef.current = !feedWanted || !feedPlanReady || feedFetchKey === null ? null : {
    ...(feedsEnabled ? { discussion: true } : {}),
    ...(activitiesEnabled && activityFeedWanted
      ? { activity: recordPageRead.current?.streams.activity ?? RECORD_PAGE_ACTIVITY_ROWS }
      : {}),
    ...(recordPageRead.current?.streams.timeline ? { timeline: recordPageRead.current.streams.timeline } : {}),
  };

  // Fetch comments from API.
  //
  // NOTE: Record-level presence ("who else is viewing this record") used to
  // be probed here by `dataSource.find('sys_presence', …)`, but that was an
  // architectural mistake: presence is real-time ephemeral state and does
  // not belong in a regular REST collection. The probe has been removed
  // pending a proper transport-level design (WebSocket-backed
  // `<PresenceProvider>` in @object-ui/collaboration). See ROADMAP for the
  // realtime / OCC plan.
  useEffect(() => {
    if (!dataSource || !objectName || !pureRecordId) return;
    // No block that draws the feed is on screen yet (objectui#13010): nothing
    // is read, and the feed stays in its loading state until one mounts.
    if (!feedWanted) return;
    // The comment read needs to know where reactions are stored; until the
    // registry says, nothing is read and the panel stays in its loading state.
    if (feedsEnabled && reactionStore === null) return;
    // objectstack#28470 — the page payload carries the feed's reads it was
    // asked for: until the page has asked, nothing is read here.
    if (!feedPlanReady) return;
    let cancelled = false;
    const threadId = `${objectName}:${pureRecordId}`;
    // The payload this open asked, when it is this record's: the discussion
    // and the activity it carries are taken from it, never read again. A read
    // it was not asked for is this effect's own, as before.
    // objectstack#29188 — a Retry of this record's failed reads: only those
    // sources are read, each directly, and the page's stream count is left as
    // it stands.
    const retrying = feedRetryRef.current.get(threadId) ?? null;
    if (retrying) feedRetryRef.current.delete(threadId);
    const opened = recordPageRead.current;
    const openedHere = !retrying && opened && opened.feedKey === threadId ? opened : null;
    // objectstack#30035 — a change to THIS record since the open (a save
    // through the edit dialog, an action, an undo: `recordInvalidationNonce`
    // re-runs this effect) leaves the open's payload stale, and the rows the
    // change wrote are not in it. The streams the open asked are asked again,
    // as asked, so the new rows AND the stream's count both come back from the
    // server, read the way the open read them. The activity row a save writes
    // exists before the save answers (the audit writer runs in the update's
    // awaited `afterUpdate` hook), so this one ask after the change sees it:
    // nothing polls. Every run at one invalidation count joins one ask.
    const generation = recordPageGenerationRef.current;
    let fromPage = openedHere;
    // objectstack#45464 — the newest answer is the assistant's turn's, when one
    // came after the open and nothing has changed since.
    const held = feedStreamsReread.current?.feedKey === threadId ? feedStreamsReread.current : null;
    if (held?.generation === null) held.generation = generation;
    if (openedHere && held?.generation === generation) {
      fromPage = {
        ...openedHere,
        parts: held.payload,
        discussion: held.streams.discussion === true,
        activity: held.streams.activity !== undefined,
        activityRows: held.streams.activity ?? 0,
        timeline: held.streams.timeline !== undefined,
      };
    } else if (openedHere && openedHere.generation !== generation) {
      if (typeof dataSource.getRecordPage === 'function') {
        const { streams } = openedHere;
        const payload = dataSource.getRecordPage(objectName, pureRecordId, recordPageStreamsRequestOf(streams));
        feedStreamsReread.current = { feedKey: threadId, generation, streams, payload };
        fromPage = { ...openedHere, parts: payload };
      } else {
        fromPage = null;
      }
    }
    const rereading = fromPage !== null && fromPage !== openedHere;
    // The two reads below run in PARALLEL and are collected here so the
    // loading flag can close over BOTH of them — see the `allSettled` at the
    // end of this effect.
    const inFlight: Promise<unknown>[] = [];

    // objectui#11195 / objectstack#29188: each read's verdict, recorded under
    // THIS record's key when it settles. An answered read clears a refusal or
    // a failure, so a grant the member receives, or a server that recovered,
    // shows on the next read. Returning `prev` for an unchanged verdict keeps
    // the map's identity when nothing moved. Nothing here re-issues a read: a
    // refusal is recorded, never retried, and a failure waits for the panel's
    // Retry.
    const recordActivityVerdict = (verdict: FeedReadVerdict) => {
      setActivityVerdictByRecord(prev =>
        (prev[threadId] ?? 'answered') === verdict ? prev : { ...prev, [threadId]: verdict });
    };

    // The record's discussion, read by the discussion unit: from the payload
    // when this open asked it, else directly.
    const commentsRead = !feedsEnabled || (retrying && !retrying.has('comments'))
      ? null
      : discussion.readComments(fromPage?.discussion ? recordPageComments(fromPage.parts) : null);
    if (commentsRead) inFlight.push(commentsRead);

    // M10.11: Fetch sys_activity rows for this record and merge into the
    // timeline. plugin-audit's writers populate sys_activity on every
    // create/update/delete unless the object opts OUT via an explicit
    // `enable.activities: false` (objectstack-ai/objectstack#2707 — opt-out contract, spec default
    // true), so this surface gives us a Salesforce-style "what happened
    // on this record" feed without any per-app glue.
    //
    // The whole row -> FeedItem reading is `record:activity`'s exported
    // `activityRowToFeedItem` (@object-ui/plugin-detail), NOT a copy of it.
    // This merge and that block read the SAME rows of the SAME system table,
    // so two readings can only ever be a bug.
    //
    // objectui#5878 shared the TYPE TABLE (until then, #5840's `scheduled` ->
    // `event` entry existed in the renderer and not here, so a scheduled
    // meeting rendered on a hand-authored record page and vanished on the
    // console one). objectui#5896 shares the CONSTRUCTION around it, which had
    // drifted the same way one level up: this loop dropped a type the table
    // does not contain SILENTLY, while the block renders it through
    // `UNMAPPED_ACTIVITY_FEED_TYPE` and warns once. `sys_activity.type` is
    // author-extensible (objectstack `88b9d749a`, direction 4, ruled 2026-08-24) and
    // is never validated on write, so that drop made every author-extended
    // row stored, queryable and INVISIBLE on the surface where a shipped
    // producer's rows are most likely to be watched — objectui#5840's failure
    // mode, reached by another route. The helper's docblock carries which
    // types map where and why `commented` / `mentioned` / `login` / `logout`
    // deliberately map to nothing; do not restate it here, and never
    // re-declare the table or rebuild the item by hand.
    //
    // sys_activity is system-owned so a 404 ("table not provisioned",
    // older schemas without activities) is silently tolerated. A REFUSED read
    // is not (objectui#11195): a member the server will not show this record's
    // activity to sees the panel say so, not "no activity". The verdict is
    // `isRefusedFeedRead`, the one the `record:activity` block's self-fetch
    // uses, so the two surfaces cannot disagree about what a refusal is.
    const activityRead: Promise<any> | null = !activitiesEnabled || !activityFeedWanted || (retrying && !retrying.has('activity'))
      ? null
      : fromPage?.activity
        // objectstack#28470 — the payload's activity: the newest rows it
        // asked (the window, or the 动态 panel's, objectstack#28737), the
        // actor expanded.
        ? recordPageActivity(fromPage.parts)
        : dataSource.find('sys_activity', activityWindowQuery(objectName, pureRecordId));
    // objectstack#28737 — the stream's count, when the payload asked it.
    // Collected with the reads, so the panel leaves its loading state with the
    // count it names. A read without the payload holds the whole window and
    // counts its own rows.
    if (retrying) {
      // A Retry keeps the stream's count as it stands.
    } else if (fromPage?.timeline) {
      inFlight.push(recordPageTimeline(fromPage.parts).then((count) => {
        setTimelineCountByRecord(prev => ({ ...prev, [threadId]: count }));
      }));
    } else {
      setTimelineCountByRecord(prev => (prev[threadId] == null ? prev : { ...prev, [threadId]: null }));
    }
    if (activityRead) inFlight.push(activityRead
      .then((res: any) => {
        recordActivityVerdict('answered');
        // objectstack#28737 — the payload asked only the 动态 panel's rows and
        // the record holds more: the 动态 tab reads the window when it opens.
        const answeredPeek = !!fromPage?.activity
          && fromPage.activityRows < RECORD_PAGE_ACTIVITY_ROWS
          && typeof res?.total === 'number'
          && res.total > (res?.data?.length ?? 0);
        setActivityPeekByRecord(prev => {
          const held = prev[threadId] ?? false;
          // objectstack#30035 — a re-read after a change merges the newest
          // rows into what the feed already holds: a feed that holds the
          // window (the 动态 tab read it) still does, so it never asks it again.
          const peek = rereading ? held && answeredPeek : answeredPeek;
          return held === peek ? prev : { ...prev, [threadId]: peek };
        });
        if (!res?.data?.length) return;
        const mapped = activityRowsToFeedItems(
          res.data,
          t('detail.systemActor', { defaultValue: 'System' }),
          t('detail.impersonatedActor', { defaultValue: IMPERSONATED_ACTOR_FALLBACK, admin: '{{admin}}', user: '{{user}}' }),
          t('detail.unknownUser', { defaultValue: 'Unknown' }),
          agentActorTemplatesOf(t),
        );
        if (!mapped.length) return;
        // Merge by id into THIS record's slice (timeline events are
        // append-only); `mergeFeedRows` sorts by createdAt ascending so the
        // activity panel reads as a chronological narrative.
        discussion.mergeRows(threadId, mapped);
      })
      .catch((err: unknown) => { recordActivityVerdict(feedReadVerdictOf(err)); }));

    // The panel leaves the loading state exactly once, when BOTH reads have
    // answered. `allSettled` over promises that already carry their own
    // `.catch` is what makes a FAILED read count as an answer: a 404 from
    // `sys_activity` (deployment without the audit plugin) or a rejected
    // `sys_comment` must land the panel on the empty state, and a REFUSED one
    // on the no-permission state (objectui#11195), never pin it in a permanent
    // spinner. Keyed off `feedFetchKey` so a settle
    // that arrives after the user has navigated to another record cannot
    // clear the new record's loading state.
    Promise.allSettled(inFlight).then(() => {
      if (!cancelled) setSettledFeedKey(feedFetchKey);
    });

    return () => { cancelled = true; };
    // objectstack#30035 — `recordInvalidationNonce`: a change to this record
    // reads its feed again (#2269, refresh data in place), as it reads the
    // record again in the record-load effect above. `discussion` is read, not
    // keyed on: a new object every render, its comment read depends on the
    // primitives listed here (`reactionStore` included).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSource, objectName, pureRecordId, currentUser, feedsEnabled, activitiesEnabled, activityFeedWanted, feedFetchKey, reactionStore, feedWanted, feedPlanReady, feedRetryNonce, recordInvalidationNonce, feedTurnNonce]);

  // objectstack#29188 — the load-failure notice's Retry: read this record's
  // FAILED feed reads again, and only those. The feed shows its loading state
  // until they settle (a panel with rows keeps them), and each read records
  // its new verdict as it lands.
  const handleRetryFeed = useCallback(() => {
    if (!feedRecordKey) return;
    const failed = new Set<FeedSource>();
    if (activityVerdict === 'failed') failed.add('activity');
    if (commentsVerdict === 'failed') failed.add('comments');
    if (failed.size === 0) return;
    feedRetryRef.current.set(feedRecordKey, failed);
    setSettledFeedKey(null);
    setFeedRetryNonce(n => n + 1);
  }, [feedRecordKey, activityVerdict, commentsVerdict]);

  // ── The 动态 tab's activity window (objectstack#28737) ─────────────────
  //
  // A page that opened on the 动态 panel asked only the activity rows the
  // panel draws. The 动态 tab draws the whole stream, so when it opens on a
  // record whose feed holds fewer activity rows than the record has, the
  // window is read here — once per record, merged into its slice by id as the
  // feed's own read merges. A record whose rows the payload held whole (none,
  // or fewer than the panel's) reads nothing.
  // objectstack#35890 — a pinned page opens on its first other tab without
  // naming it: 动态, for a record with no related list.
  const timelineTabOpen = enlargedRelatedParam === RECORD_PAGE_TIMELINE_PANEL
    || shownRecordTab === RECORD_PAGE_TIMELINE_PANEL;
  const activityPeekHeld = feedRecordKey ? activityPeekByRecord[feedRecordKey] === true : false;
  useEffect(() => {
    if (!timelineTabOpen || !activityPeekHeld || !dataSource || !objectName || !pureRecordId || !activitiesEnabled) return;
    const threadId = `${objectName}:${pureRecordId}`;
    setActivityPeekByRecord(prev => ({ ...prev, [threadId]: false }));
    // Written under the record it was read for, so an answer landing after a
    // step to another record fills this one's slice, never the one on screen.
    Promise.resolve(dataSource.find('sys_activity', activityWindowQuery(objectName, pureRecordId)))
      .then((res: any) => {
        const mapped = activityRowsToFeedItems(
          res?.data ?? [],
          t('detail.systemActor', { defaultValue: 'System' }),
          t('detail.impersonatedActor', { defaultValue: IMPERSONATED_ACTOR_FALLBACK, admin: '{{admin}}', user: '{{user}}' }),
          t('detail.unknownUser', { defaultValue: 'Unknown' }),
          agentActorTemplatesOf(t),
        );
        if (!mapped.length) return;
        discussion.mergeRows(threadId, mapped);
      })
      .catch((err: unknown) => {
        // The tab keeps the panel's rows; the stream's count stays the
        // payload's, so it still names the whole stream.
        console.warn('[RecordDetailView] Failed to read the activity window for the 动态 tab:', err);
      });
    // `t` is identity-stable per language.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timelineTabOpen, activityPeekHeld, dataSource, objectName, pureRecordId, activitiesEnabled]);

  // The 动态 stream's count where the payload answered one (objectstack#28737):
  // its total with the comments it counted replaced by the comments the feed
  // holds now, which this view keeps whole and current through its own
  // comment writes. `null` (no count answered): the stream counts its rows.
  const timelineServed = feedRecordKey ? timelineCountByRecord[feedRecordKey] ?? null : null;
  const heldCommentCount = useMemo(() => feedItems.filter((item) => item.type === 'comment').length, [feedItems]);
  // objectstack#36075, objectstack#36076 — where the comment panel or the
  // phone's comment page holds the comments (and in a preview, whose comments
  // are the full page's, objectstack#36225), the 动态 stream names its system
  // entries alone.
  const timelineTotal = timelineServed
    ? Math.max(0, timelineServed.total - timelineServed.comments + (streamGivesUpComments ? 0 : heldCommentCount))
    : null;
  // The comments icon's number: the record's unresolved threads (#36075 item
  // 8; every thread where the deployment stores no resolution), unknown while
  // the read was refused, failed or declined (the row budget).
  const commentThreadCount = useMemo(() => unresolvedThreadCount(buildCommentThreads(feedItems)), [feedItems]);
  const commentsCount =
    commentsVerdict === 'refused' || commentsVerdict === 'failed' || commentsVerdict === 'declined'
      ? null
      : commentThreadCount;
  const commentsButton = commentsPanelOffered ? (
    <CommentsButton count={commentsCount} pressed={commentsOpen} onPressedChange={setCommentsOpen} />
  ) : null;
  // The phone's icon opens the comment page; at touch size.
  const phoneCommentsButton = commentsPageOffered ? (
    <CommentsButton
      count={commentsCount}
      pressed={commentsPageOpen}
      onPressedChange={() => openCommentsPage()}
      className="h-11 min-w-11 px-2 text-sm"
    />
  ) : null;

  // Reset loading on navigation; the page-record effect above owns data
  // fetching. Embedded, a step to the next record is no navigation: the pane
  // keeps the record it shows until the next one arrives, never a blank
  // skeleton between the two (objectstack#27545). A different object still
  // resets.
  const loadingResetRecordId = embedded ? null : recordId;
  useEffect(() => {
    setIsLoading(true);
    queueMicrotask(() => setIsLoading(false));
  }, [objectName, loadingResetRecordId]);

  // Build the synthesized-page inputs — the object-derived parts that
  // `buildDefaultPageSchema` folds into the default record page when no
  // authored Page is assigned. Must be before early returns to keep hook
  // count consistent across renders and avoid React error #310.
  const synthParts = useMemo(() => {
    if (!objectDef) {
      return {} as {
        sections?: Array<Record<string, any>>;
        highlightFields?: string[];
        headerActions?: ActionDef[];
        related?: Array<{ title?: string; objectName: string; relationshipField: string; columns?: any[]; recordLink?: { recordId: string }; tableColumns?: string[]; icon?: string; isPrimary?: boolean; isBody?: boolean; keepsTab?: boolean }>;
        approvals?: { count?: number; node?: Record<string, any> };
      };
    }

    // Build sections (ADR-0085: grouping is the `fieldGroups` semantic
    // role — there is no per-surface sections override; per-page
    // customization goes through an assigned Page schema):
    //   1) sections derived from the object's `fieldGroups`;
    //   2) auto-grouping (primary + collapsible "More details").
    // objectstack#39376 — under the design mode the field area previews the
    // staged field groups (`tabsObjectDef`, the object as the mode draws it).
    const sections = deriveRecordDetailSections(tabsObjectDef, {
      moreDetails: sectionLabel(objectDef.name, 'details', t('detail.sectionMoreDetails', 'More details')),
      ungrouped: t('common.ungroupedSection', 'Other'),
    });

    // Audit fields (created_at/created_by/updated_at/updated_by) are NOT
    // appended as a section here — they are surfaced by `<RecordMetaFooter>`
    // (rendered once by this view, at the page foot, objectui#12307) as a
    // single subtle line below the content, replacing the old card-style
    // "System Information" panel. The inline-edit
    // drawer continues to hide them via `DEFAULT_SYSTEM_FIELDS` in
    // `@object-ui/plugin-detail/RecordDetailDrawer`.

    // Filter actions for the record page header and deduplicate by name.
    // Both record page words are included: `record_page` and `record` (which
    // `actionRendersAt` draws on the record page too). An action folded into
    // the header's ⋯ overflow menu says so with `component: 'action:menu'`,
    // which PageHeaderRenderer routes into the overflow (#2358 trap 2;
    // until protocol 19 the `record_more` location said it, objectstack#36495).
    // The set is `placedHeaderActions` (`@object-ui/types`): the ONE reader an
    // authored `page:header` with `placedActions: true` reads too
    // (objectstack#29951), so the synthesized header and such a page draw the
    // same actions, an action another package places on the object included.
    const recordHeaderActions = (() => {
      // objectstack#36366 — the object's record scope arrangement
      // (`actionLayout.record`): `pinned` chooses which of them are buttons, in
      // order, and `more` orders the rest in ⋯. The same list feeds the side
      // preview (an embedded mount) and the phone's bottom bar (the header's
      // `bar` face). No arm: the header's own choice, as before.
      const base = arrangedHeaderActions<any>(
        placedHeaderActions<any>(objectDef.actions as any[] | undefined),
        objectPins.record,
        'record',
      ).map((a: any) => localizeActionTexts(objectDef.name, a));

      // ⛔ No approval actions are injected here any more (objectui#3055).
      // They used to be two hand-written buttons (approve/reject only, no
      // attachments, own copy, own CLIENT-side approver test) spliced into this
      // header list. They now render from `sys_approval_request`'s OWN declared
      // actions through `<DeclaredActionsBar>` below — the same metadata the
      // approvals list runs, gated by the same server-computed `viewer` block.
      //
      // The header list is the wrong carrier for them and cannot be fixed into
      // one: `action:bar` evaluates a `visible` predicate against THIS page's
      // record (a business record has no `viewer` block) and stamps that same
      // record into `params._rowRecord`, so a declared action targeting
      // `/api/v1/approvals/requests/{id}/…` would resolve `{id}` to the
      // business record's id. The request row has to be the dispatch record,
      // which is exactly what the bar does.
      return base;
    })();

    // Highlight-strip field names from the object's semantic role
    // (ADR-0085). Bare names pass through; `{ name }` descriptors reduce
    // to their name. Empty → undefined below, so the synthesizer
    // auto-derives instead.
    const rawHighlightFields = (objectDef as any).highlightFields ?? [];
    // Drop the record's title field: it is the page H1 and repeating it as
    // the first chip duplicated the name, truncated, right under the
    // heading. Mirrors deriveHighlightFields' declared-list handling —
    // this pre-computed list bypasses that derivation (#2548).
    const titleField = resolveTitleField(objectDef as any);
    const highlightFields: string[] = (Array.isArray(rawHighlightFields) ? rawHighlightFields : [])
      .map((f: any) => (typeof f === 'string' ? f : f?.name))
      .filter((n: any): n is string => typeof n === 'string' && n.length > 0 && n !== titleField);

    // Related child lists from reverse-reference relationships, in
    // `buildDefaultPageSchema`'s `related` shape. `relationshipField` is
    // the FK field on the child pointing back to this record — passed so
    // the related-list renderer can hide the redundant parent-ID column.
    // Nothing is preloaded here: the right column counts its panels up
    // front, in one request set, and a panel reads its first rows once it is
    // in view (`RelatedCardStack`, objectstack#27056); a page drawn as its
    // tab strip reads each list when its tab is shown. Header/row
    // affordances (+ New / View All / row navigation) are wired downstream
    // by `RelatedRecordActionsBridge`.
    // The DEFAULT order of the related lists (objectstack#27055,
    // objectstack#27069): body tables (lists a field group places) first, then the rest,
    // each group in `deriveRelatedLists`' order — the object's declared
    // `relatedLists` first, in that order (`resolveRelatedListOrder`), then
    // discovery order (the child objects as they are served, then each one's
    // fields as declared; the relationship's type orders nothing). It is the
    // order the related column's cards, the 关联 tab and the body tables
    // show to a reader who never arranged them.
    const orderedRelations = [
      ...childRelations.filter((relation) => relation.isPrimary),
      ...childRelations.filter((relation) => !relation.isPrimary),
    ];
    const related = orderedRelations.map(({ childObject, childLabel, referenceField, title: titleOverride, columns: columnsOverride, recordLink, tableColumns, isPrimary, keepsTab, byFieldOnly, sort: inheritedSort, filter: declaredFilter }) => {
      const childObjectDef = objects.find((o: any) => o.name === childObject);
      // objectstack#27055, Target 8 — the record's own BODY: a `lookup` or
      // `master_detail` list (its FK not declaring `relatedList: false`) that
      // one of this object's field groups places (objectstack#35889,
      // objectstack#41413; unplaced, it is a tab). That is
      // `isPrimary`: `deriveRelatedLists` sets it from `@objectstack/spec`'s
      // `isBodyTableRelationship` (objectstack#27478), the one predicate the
      // spec's refusal of a field group naming a side card reads too, so no
      // second copy of the rule lives here.
      const isBody = isPrimary;
      // The parent's `relatedLists` entry `label` wins; else fall back to the
      // localized child-object PLURAL label — the section lists the child's
      // records, so it is named as that object's list page is (objectui#11733).
      const localizedTitle = titleOverride
        || (childObjectDef
          ? servedObjectPluralLabel(childObjectDef, language, objectPluralLabel, childLabel)
          : childLabel);
      return {
        title: localizedTitle,
        objectName: childObject,
        relationshipField: referenceField,
        // Explicit columns from the parent's `relatedLists` entry; when
        // absent the related-list renderer auto-derives them from the child
        // object's fields.
        ...(Array.isArray(columnsOverride) && columnsOverride.length > 0
          ? { columns: columnsOverride }
          : {}),
        // objectstack#46178 — the lookup whose record a row leads to.
        ...(recordLink ? { recordLink } : {}),
        // objectstack#41414 — the placing group's `tableColumns`: the body
        // table draws them, its tab keeps `columns`.
        ...(tableColumns ? { tableColumns } : {}),
        // Row order inherited from the child object's default list view
        // (objectui#5795, ruled direction 1 on objectstack#11345). Already
        // normalized to the array arm by `deriveRelatedLists` — the ListView
        // legacy string dialect (`'seq_no desc'`) is NOT the one the related
        // list's `normalizeSortSpec` reads, so it must never travel verbatim.
        // Absent when the child declares no list-view sort, keeping the
        // synthesized node byte-identical to what it was before.
        ...(inheritedSort && inheritedSort.length > 0 ? { sort: inheritedSort } : {}),
        // The list's own declared scope, from `relatedListFilter` on the FK
        // (objectui#4664). Forwarded onto the SAME `filter` key the
        // component-level `record:related_list` input already uses
        // (objectstack#7118), so both producers land on one read site and one
        // lowering — the declared shape is the platform's existing
        // `FilterCondition`, not a second dialect for derived pages.
        //
        // `RelatedList` ANDs it with `{ [referenceField]: parentId }`, and the
        // tab strip's count probe composes the SAME pair, so the badge and the
        // rows answer one question. Omitted when the FK declared nothing, for
        // the reason the sibling keys are: a `filter: undefined` written onto
        // the node is a different fact from "the author said nothing".
        ...(declaredFilter ? { filter: declaredFilter } : {}),
        ...(childObjectDef?.icon ? { icon: childObjectDef.icon } : {}),
        // The body verdict above: a body list is a table in the Details tab.
        ...(isPrimary ? { isPrimary: true } : {}),
        ...(isBody ? { isBody: true } : {}),
        // objectstack#35889 item 4 — a body table a field group makes one
        // keeps its tab as well.
        ...(keepsTab ? { keepsTab: true } : {}),
        // objectstack#41112 — a pointer list only `child.field` names: the
        // tab strip ranks it by the derivation's own reading.
        ...(byFieldOnly ? { byFieldOnly: true } : {}),
      };
    });

    return {
      sections,
      // Empty → undefined so the synthesizer falls back to its own
      // derivation (highlights) / skips the node (actions, related, history).
      highlightFields: highlightFields.length > 0 ? highlightFields : undefined,
      headerActions: recordHeaderActions.length > 0 ? (recordHeaderActions as ActionDef[]) : undefined,
      related: related.length > 0 ? related : undefined,
      // Approvals tab (#3461) — only when the record actually has requests,
      // so approval-free records carry no dead tab. The node carries the
      // LIVE hook result this view already holds (the same read behind the
      // header decision buttons); like `history`, data flows through the
      // synthesized schema, and the deps below rebuild the page when a
      // decision changes the request set or its tally.
      ...(approvals.available && approvals.requests.length > 0 && {
        approvals: {
          count: approvals.requests.length,
          node: {
            approvals: {
              available: approvals.available,
              requests: approvals.requests,
              pendingRequest: approvals.pendingRequest,
            },
            currentUserId: user?.id,
          },
        },
      }),
    };
  // `approvals.requests` / `approvals.pendingRequest` are in the deps for the
  // Approvals tab payload (#3461) — the tab's node carries the live rows, and
  // the panel's headline is the pending one. (The decision actions no longer
  // ride this list at all — objectui#3055 moved them to the declared-action
  // bar, which reads the pending row directly.)
  // `recordPinsKey`: the record scope arrangement (objectstack#36366), staged under
  // the design mode without `objects` changing.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `objectPins` is keyed on content by `recordPinsKey`
  }, [objectDef?.name, childRelations, t, objectPluralLabel, language, objects, approvals.available, approvals.pendingRequest, approvals.requests, user?.id, recordPinsKey]);
  // objectstack#30344 — whether this record page shows the record's field
  // history: the history gate, AND this reader's audit read answered. A read
  // the server refuses (or that fails) answers nothing, so the stream offers
  // no 变更 chip, as with history off (objectstack#30074); the chip joins
  // the others once the read answers. Nothing waits on it: the page payload
  // still asks the field changes by `historyEnabled`, and the server counts a
  // refused ledger read as no field change (objectstack#28737).
  const fieldHistoryShown = historyEnabled && historyEntries !== null;
  // objectstack#27055, Target 3 — the record's field changes, as feed items of
  // the timeline stream, or of an authored page's feed blocks
  // (objectstack#33996). `null` while there are none to give (no
  // `trackHistory`, the read not made, not landed or not answered).
  const timelineFieldChanges = useMemo(
    () =>
      historyEnabled && historyEntries
        ? auditEntriesToFeedItems(historyEntries, { unknownUser: t('detail.unknownUser', { defaultValue: 'Unknown' }), ...agentActorTemplatesOf(t) })
        : null,
    [historyEnabled, historyEntries, t],
  );

  // objectstack#27058 — the record page on a phone. Its business actions sit
  // in a bar at the bottom of the page (the header draws them there, through
  // `PageHeaderPhoneContext`), its top bar is one way back, a page pushed from
  // a related row has a path row, and going back to a page restores where it
  // was scrolled. A record drawn in a pane is never on a phone. (`phone` is
  // read where the page is assigned, above.)
  const phonePage = phone && !embedded;
  const [phoneActionBarEl, setPhoneActionBarEl] = useState<HTMLDivElement | null>(null);
  // objectstack#36151 — the top bar's right end, where the record's `⋯` is
  // drawn on a phone (Edit among its entries).
  const [phoneMoreEl, setPhoneMoreEl] = useState<HTMLSpanElement | null>(null);
  const [pageScrollerEl, setPageScrollerEl] = useState<HTMLDivElement | null>(null);
  useRecordPageScrollMemory(phonePage ? pageScrollerEl : null, pageRecordStatus === 'loaded');
  const phoneHomeOpener = usePhoneHomeOpener();

  // The trail and the way back the page's top bar is built from (objectstack#27524,
  // Target 7; objectstack#27058, Target 3). They are read before the guard
  // states below because on a phone those states draw the same 「‹」 bar.
  const pageTrail = embedded ? [] : decodeRecordTrail(new URLSearchParams(location.search).get(RECORD_TRAIL_PARAM));
  const objectListPath = appName && objectName ? `/apps/${appName}/${objectName}` : undefined;
  const originPathOnly = originFromState?.pathname?.split('?')[0];
  // An origin that is a list of this object's records (a view of it) is named
  // by the object; any other origin (an inbox, a dashboard) by its own label.
  const originIsObjectList = !!objectListPath && !!originPathOnly
    && (originPathOnly === objectListPath || originPathOnly.startsWith(`${objectListPath}/`));
  const withoutPaneParam = (href: string) => {
    const [path, query = ''] = href.split('?');
    const sp = new URLSearchParams(query);
    sp.delete(RECORD_DRAWER_PARAM);
    const qs = sp.toString();
    return qs ? `${path}?${qs}` : path;
  };
  const crumbClass =
    'min-w-0 truncate rounded px-1 hover:bg-accent hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  const shortRecordId = (id: string) => `#${id.length > 12 ? `${id.slice(0, 8)}…` : id}`;
  // objectstack#35412 — the breadcrumb's name for the route's record. Until
  // the page holds that record it is the object's label (「审批请求」), never
  // the raw id; once it does, the record's title, resolved in this render so
  // the frame that lands the record already draws it. The short id is left
  // only for a loaded record with nothing to be named by.
  const holdsRouteRecord =
    pageRecordFor === routeRecordKey && !!readablePageRecord && typeof readablePageRecord === 'object';
  // ADR-0160 D9 — `?section=ANCHOR`, a passage the assistant cited: once the
  // record is held, the body heading the anchor names is scrolled to and
  // marked (`recordSectionAnchor.ts`); a stale anchor leaves the page at its
  // top. Judged once per record, anchor and chip click: a click carries a
  // fresh `RECORD_SECTION_OPENED_STATE`, so the same chip clicked again opens
  // the section again, while a tab switch (which keeps the state) does not.
  // Opening another section takes the earlier mark off.
  // objectstack#37487 (S5) — the click is the last string value the state
  // carried, kept until a NEW one arrives: a navigation that drops the history
  // state (an overlay's `replace`, a pushed form and Back) is no new click, so
  // it neither re-runs the effect nor scrolls the page back to the heading;
  // `claimCitedSectionOpen` carries the same judgement across a redraw of the
  // page itself (the record-form overlay remounts it without the state).
  const sectionAnchor = tabSearchParams.get(RECORD_SECTION_PARAM) || null;
  const sectionOpenedState = (location.state as Record<string, unknown> | null)?.[RECORD_SECTION_OPENED_STATE];
  const [sectionOpened, setSectionOpened] = useState('');
  if (typeof sectionOpenedState === 'string' && sectionOpenedState !== sectionOpened) {
    setSectionOpened(sectionOpenedState);
  }
  const citedSectionCandidates = useMemo(
    () =>
      holdsRouteRecord
        ? sectionCandidates(objectDef?.fields, readablePageRecord as Record<string, unknown>, sectionAnchor)
        : [],
    [holdsRouteRecord, objectDef?.fields, readablePageRecord, sectionAnchor],
  );
  const citedSectionKey =
    citedSectionCandidates.length > 0
      ? `${routeRecordKey}\n${sectionAnchor}\n${sectionOpened}`
      : null;
  const citedSectionCandidatesRef = useRef(citedSectionCandidates);
  citedSectionCandidatesRef.current = citedSectionCandidates;
  useEffect(() => {
    if (!pageRootEl || !citedSectionKey) return undefined;
    // Claimed when the page would move, so a re-run before that does not spend
    // it; a redraw at a section already opened marks it again and scrolls nothing.
    const target = `${routeRecordKey}\n${sectionAnchor}`;
    const opened = sectionOpened;
    return focusRecordSection(pageRootEl, citedSectionCandidatesRef.current, undefined, () =>
      claimCitedSectionOpen(target, opened),
    );
    // The key spells the record, anchor and click; the effect reads them through it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageRootEl, citedSectionKey]);
  useEffect(() => {
    mountedRecordPages += 1;
    return () => {
      mountedRecordPages -= 1;
      // A remount mounts the next page in the same commit, before this runs.
      setTimeout(() => {
        if (mountedRecordPages === 0) lastCitedSectionOpen = null;
      }, 0);
    };
  }, []);
  const landedRecordName = holdsRouteRecord && !recordTitle && objectDef
    ? getRecordDisplayName(objectDef, readablePageRecord)
    : undefined;
  const recordCrumbName = recordTitle
    || (landedRecordName && landedRecordName !== 'Untitled' ? landedRecordName : undefined)
    || (holdsRouteRecord
      ? (pureRecordId ? shortRecordId(pureRecordId) : '')
      : objectDef ? servedObjectLabel(objectDef, language, objectLabel) : objectName ?? '');
  // objectstack#36235 — the pane's bar names the record by what this page
  // reports, and draws a placeholder until it does. So the report is the
  // record's title once the page holds the record, and the short id only for a
  // held record with nothing to be named by; a read in flight reports nothing,
  // and the bar never reads the raw id while the record loads. A page that
  // settles WITHOUT the record (not found, deleted, access ended, forbidden,
  // failed, the object unknown, the named page refused) reports the name its
  // crumb draws then, the object's label, so the bar's placeholder ends with
  // the read instead of standing over the page's own state.
  const settledWithoutRecord = !isLoading && (
    !objectDef
    || namedPageState === 'refused'
    || recordDeleted
    || pageRecordStatus === 'missing'
    || pageRecordStatus === 'accessEnded'
    || pageRecordStatus === 'forbidden'
    || pageRecordStatus === 'failed'
  );
  // A page with no header to draw closes the `⋯`: a Retry never opens it again.
  useEffect(() => {
    if (settledWithoutRecord) setHeaderMoreOpenFor(null);
  }, [settledWithoutRecord]);
  const paneRecordTitle = recordTitle
    || ((holdsRouteRecord || settledWithoutRecord) && recordCrumbName ? recordCrumbName : undefined);
  useEffect(() => {
    if (embedded && recordId) paneBar?.reportTitle(recordId, paneRecordTitle);
  }, [embedded, paneBar, recordId, paneRecordTitle]);

  // objectstack#27058, Target 3 — the top bar on a phone: one link that
  // returns where the page came from. A top-level page reads
  // 「‹ <object plural>」, the breadcrumb's object half (the record's name is
  // the header title directly below), and returns to the list it was opened
  // from, or to the object's list. A page one level down (Target 8) is named
  // by where it returns, its parent record (「‹ Acme Corp」): pushed from a
  // related row or a lookup it goes back in the history, so the parent comes
  // back where it was scrolled; reached by a `?from=` link it follows the
  // trail's way back. A page the platform home opened reads 「‹ Home」 and
  // returns to the home (objectstack#46639).
  // Right, the counter and ↓ ↑ when the page knows its siblings. No ⊟ (the
  // stack has no right column), no ⤡ (there is no drawer to collapse to).
  const phonePushed = phonePage && isRecordPagePushed(location.state);
  const phoneBackClass =
    'inline-flex min-h-[44px] min-w-0 items-center gap-0.5 rounded-md py-1 pe-2 text-sm font-medium text-foreground transition-colors hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  const phoneBack = phonePage ? (() => {
    // objectstack#46639 — a record the platform home opened returns there; a
    // page that says itself where it was opened from keeps saying it.
    const home = pageTrail.length === 0 && !phonePushed && !originFromState?.pathname ? phoneHomeOpener : null;
    const plural = objectDef ? servedObjectPluralLabel(objectDef, language, objectPluralLabel) : objectName;
    const parent = pageTrail.length > 0 ? pageTrail[pageTrail.length - 1] : undefined;
    const label = home
      ? t('console.nav.phoneHome', { defaultValue: 'Home' })
      : parent
      ? parent.t || shortRecordId(parent.i)
      // A page a list pushed (objectstack#29074) still reads the object's
      // plural, as Target 3 says; a page pushed from a record, of this
      // object or another, reads that record's label.
      : (phonePushed && !(originIsObjectList && !originPathOnly!.startsWith(`${objectListPath}/record/`)))
        || (originFromState?.pathname && !originIsObjectList)
        ? originFromState?.label ?? plural
        : plural;
    const face = (
      <>
        <ChevronLeft className="h-5 w-5 shrink-0 rtl:rotate-180" aria-hidden="true" />
        <span className="truncate">{label}</span>
      </>
    );
    const goBack = t('detail.goBack', { defaultValue: 'Go back' });
    if (phonePushed) {
      return (
        <button type="button" onClick={() => navigate(-1)} className={phoneBackClass} title={goBack} data-record-crumb-back="">
          {face}
        </button>
      );
    }
    const to = home
      ? home
      : pageTrail.length > 0
      ? originFrom?.pathname
      : originFromState?.pathname
        ? (originIsObjectList ? withoutPaneParam(originFromState.pathname) : originFromState.pathname)
        : objectListPath;
    // objectstack#29071 — the way back replaces the record's own history
    // entry, so the browser's Back after 「‹」 does not open the record again.
    // A page pushed from a parent goes back in the history (above); a page a
    // list opened carries no mark that its list is the entry below it, so it
    // cannot pop safely and replaces instead.
    return to ? (
      <Link to={to} replace className={phoneBackClass} title={goBack} data-record-crumb-back="">{face}</Link>
    ) : (
      <span className={phoneBackClass}>{face}</span>
    );
  })() : null;
  // objectstack#28483 — on a phone the console mounts no app bar on a record
  // route, so the record page's 「‹」 bar is the only way off it. Every state
  // the page returns early with (loading, not found, refused, missing, access
  // ended, forbidden, failed) draws that bar above itself on a phone.
  // objectstack#36951 — the screen flow dialog is drawn beside whatever this
  // page draws, at the same place in every answer below: the loading skeleton
  // each object or record change draws, every early state, and the page. Only
  // the dialog holds a run's current step (the queue holds its LAUNCH state),
  // so a dialog the page's own redraw unmounted came back on the step the run
  // first paused on, over a run already past it. Kept mounted, it keeps the
  // step it is on and the values typed into it across a route change it did
  // not make (the browser's Back or Forward). Outside the page's own
  // contexts on purpose: the run's screens are not blocks of this page.
  const screenFlowDialog = (
    <FlowRunner
      key={screenFlows.head?.key}
      state={screenFlows.head?.state ?? null}
      authFetch={authFetch}
      baseUrl={import.meta.env.VITE_SERVER_URL || ''}
      dataSource={dataSource}
      objects={objects}
      onClose={() => { if (screenFlows.head) screenFlows.settle(screenFlows.head.key); }}
      onComplete={() => { if (screenFlows.head) screenFlows.settle(screenFlows.head.key); notifyRecordChanged(); }}
    />
  );
  const withScreenFlow = (page: ReactElement): ReactElement => (
    <>
      {page}
      {screenFlowDialog}
    </>
  );
  const withPhoneBar = (state: ReactElement): ReactElement => withScreenFlow(phonePage ? (
    <div className="flex h-full flex-col bg-background" data-testid="record-page-phone-guard">
      <RecordTopBar leadingTestId="record-page-leading" leading={phoneBack} />
      <div className="min-h-0 flex-1 overflow-auto">{state}</div>
    </div>
  ) : state);

  if (isLoading) {
    return withPhoneBar(<SkeletonDetail />);
  }

  if (!objectDef) {
    return withPhoneBar(
      <NotFoundState
        testId="object-not-found"
        stays={embedded}
        icon={Database}
        title={t('empty.objectNotFound')}
        description={t('console.objectView.objectNotFoundDescription', { objectName })}
        actions={<BackToHomeButton testId="object-not-found-home" />}
      />
    );
  }

  // objectui#12715 — the named record page route. While the pages load,
  // draw the skeleton (never the default page); a name that is not a record
  // page of this object shows the console's page-not-found state. Neither
  // stamps the print root, so a print driver never reads either as ready.
  if (namedPageState === 'pending') {
    return withPhoneBar(<SkeletonDetail />);
  }
  if (namedPageState === 'refused') {
    return withPhoneBar(
      <RememberedPageFallback>
        <div className="flex h-full items-center justify-center p-4">
          <Empty data-testid="record-page-not-found">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
              <FileText className="h-6 w-6 text-muted-foreground" />
            </div>
            <EmptyTitle>{t('empty.pageNotFound')}</EmptyTitle>
            <EmptyDescription>
              {t('empty.pageNotFoundDescription', { name: requestedPageName })}
            </EmptyDescription>
          </Empty>
        </div>
      </RememberedPageFallback>
    );
  }

  // Record-not-found short-circuit. Previously we rendered the page chrome
  // (rail, discussion, breadcrumb with the truncated raw id) even when the
  // record didn't exist, which made invalid links look like a partially-
  // broken page instead of a clean 404.
  // A write deleted the record (`recordDeleted`): it is missing, and no body
  // is drawn, so none of its readers asks the server for it again.
  // Its way out is the object's own list, then Home.
  // The answer stands on a page opened from memory too (`RememberedPageFallback`)
  // for a record this view has shown, and in a drawer, which is not that page.
  const answerStays = embedded || recordDeleted || pageRecordFor === routeRecordKey;
  if (pageRecordStatus === 'missing' || recordDeleted) {
    const listName = servedObjectPluralLabel(objectDef, language, objectPluralLabel);
    return withPhoneBar(
      <NotFoundState
        testId="record-not-found"
        stays={answerStays}
        icon={Database}
        title={t('empty.recordNotFound', { defaultValue: 'Record not found' })}
        description={t('empty.recordNotFoundDescription', {
          defaultValue:
            'The record you are looking for does not exist, may have been deleted, or you may not have access to it.',
        })}
        actions={
          <>
            {objectListPath ? (
              <Button asChild variant="outline">
                <Link to={objectListPath} data-testid="record-not-found-list">
                  {t('empty.backToList', { name: listName, defaultValue: 'Back to {{name}}' })}
                </Link>
              </Button>
            ) : null}
            <BackToHomeButton testId="record-not-found-home" />
          </>
        }
      />
    );
  }

  // objectstack#26589 — the read ended with this viewer's own approval
  // decision: the step that granted it is over (objectstack#26180 revokes it
  // then), so say the decision landed and where their work continues, never
  // that the record does not exist. The read is not kept any longer; the
  // inbox link is the way on.
  if (pageRecordStatus === 'accessEnded') {
    return withPhoneBar(
      <div className="flex h-full items-center justify-center p-4">
        <Empty data-testid="record-access-ended">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
            <CheckCircle2 className="h-6 w-6 text-muted-foreground" />
          </div>
          <EmptyTitle>{t('empty.recordAccessEnded', { defaultValue: 'Decision recorded' })}</EmptyTitle>
          <EmptyDescription>
            {t('empty.recordAccessEndedDescription', {
              defaultValue: 'Your approval step is complete, so your access to this record has ended.',
            })}
          </EmptyDescription>
          {appName && (
            <div className="mt-4">
              <Button asChild variant="outline" size="sm">
                <Link to={`/apps/${appName}/system/approvals`} data-testid="record-access-ended-inbox">
                  <Inbox className="me-1.5 h-4 w-4" />
                  {t('notifications.openApprovalsInbox', { defaultValue: 'Open Approvals Inbox' })}
                </Link>
              </Button>
            </div>
          )}
        </Empty>
      </div>
    );
  }

  // objectui#11902 — a REFUSED read. The refusal is about the object, not this
  // record, so the copy names the object and never implies the record exists:
  // it shows no more than the server's own 403 already says (objectstack#8013).
  // No Retry: retrying a permission decision cannot change it — the same
  // reasoning as the app-level `appAccessDenied` screen in `AppContent`.
  if (pageRecordStatus === 'forbidden') {
    return withPhoneBar(
      <RememberedPageFallback stays={answerStays}>
        <div className="flex h-full items-center justify-center p-4">
          <Empty data-testid="record-access-denied">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
              <Lock className="h-6 w-6 text-muted-foreground" />
            </div>
            <EmptyTitle>
              {t('empty.recordAccessDenied', {
                object: servedObjectLabel({ name: objectName!, label: objectDef?.label }, language, objectLabel, objectName!),
                defaultValue: 'You don’t have access to {{object}} records',
              })}
            </EmptyTitle>
            <EmptyDescription>
              {t('empty.recordAccessDeniedDescription', {
                defaultValue:
                  'You don’t have permission to view records of this type. Contact your administrator if you think you should have access.',
              })}
            </EmptyDescription>
          </Empty>
        </div>
      </RememberedPageFallback>
    );
  }

  // objectui#11902 — the read FAILED (a 5xx, a transport error, …): say so,
  // and offer Retry, which re-runs the page's own record load.
  if (pageRecordStatus === 'failed') {
    return withPhoneBar(
      <div className="flex h-full items-center justify-center p-4">
        <Empty data-testid="record-load-failed">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
            <AlertTriangle className="h-6 w-6 text-muted-foreground" />
          </div>
          <EmptyTitle>
            {t('empty.recordLoadFailed', { defaultValue: 'Couldn’t load this record' })}
          </EmptyTitle>
          <EmptyDescription>
            {pageRecordFailure?.message ?? t('empty.recordLoadFailedDescription', {
              defaultValue: 'Something went wrong while loading it. Check your connection and try again.',
            })}
          </EmptyDescription>
          {pageRecordFailure?.code ? (
            <code
              data-testid="record-load-failed-code"
              className="mt-2 rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground"
            >
              {pageRecordFailure.code}
            </code>
          ) : null}
          <div className="mt-4">
            <Button
              variant="outline"
              size="sm"
              data-testid="record-load-failed-retry"
              onClick={() => reloadPageRecordRef.current?.()}
            >
              <RotateCw className="me-1.5 h-4 w-4" />
              {t('common.retry', { defaultValue: 'Retry' })}
            </Button>
          </div>
        </Empty>
      </div>
    );
  }

  // The authored record page places no component, so its body would be a
  // blank panel for every record. A page is what its author composes, so the
  // default page is not drawn in its place: the panel says what is wrong and
  // how to fix it. Judged on the page as authored, before pruning. Like the
  // refused named page, it stamps no print root.
  if (assignedPage && recordPagePlacesNoComponent(resolvedPage)) {
    return withPhoneBar(
      <div className="flex h-full items-center justify-center p-4">
        <Empty data-testid="record-page-places-no-component">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
            <FileText className="h-6 w-6 text-muted-foreground" />
          </div>
          <EmptyTitle>
            {t('empty.recordPagePlacesNoComponent', { defaultValue: 'This record page has nothing to show' })}
          </EmptyTitle>
          <EmptyDescription>
            {/* A page row with no name gets the sentence that names none. */}
            {resolvedPage?.name
              ? t('empty.recordPagePlacesNoComponentDescription', {
                  name: resolvedPage.name,
                  defaultValue:
                    'The record page "{{name}}" places no component in its regions, so it shows nothing for any record. An administrator can fix it in App Studio: add components to a region, make the page slotted to show the default record page, or delete the page so the default record page shows.',
                })
              : t('empty.recordPagePlacesNoComponentDescriptionUnnamed', {
                  defaultValue:
                    'This record page places no component in its regions, so it shows nothing for any record. An administrator can fix it in App Studio: add components to a region, make the page slotted to show the default record page, or delete the page so the default record page shows.',
                })}
          </EmptyDescription>
        </Empty>
      </div>
    );
  }

  // A page always exists past the guards above — authored (assignedPage)
  // or synthesized (buildDefaultPageSchema).
  // Synthesized pages place `record:attachments` beside the discussion feed
  // (objectstack#4358); the legacy bottom-of-page append below stays only as
  // the fallback for authored pages that don't slot the panel themselves.
  const hasAttachments = hasExplicitAttachments(effectivePage as any);

  // System actions (Edit / Share / Delete) — synthesized for every record
  // page so objects without authored record_page actions still surface
  // the basic affordances.
  //
  // Placement metadata (objectui#2361): the page header now renders up to
  // `maxVisible` inline buttons sorted by `order` (lower = more prominent).
  // Authored business actions default to `order: 0`, so giving the system
  // set high orders (100+) keeps them behind every business action, and
  // `component: 'action:menu'` pins Share/Delete inside the `⋯` overflow
  // menu permanently — Delete must never surface as an inline red button
  // just because an object has few actions.
  // objectstack#44494 — while a step still shows the record left behind, a
  // header button whose dialog or form shows the record opens nothing and says
  // why: the runner's rule for a declared action (`needsRecordValues`).
  const onceRecordIsHere = (run: () => unknown) => () => {
    if (!pageRecord || loadedRecord) return run();
    toast.error(t('actions.recordStillLoading', { defaultValue: 'This record is still loading. Try again in a moment.' }));
    return undefined;
  };
  const offeredSystemActions: ActionDef[] = (() => {
    const objectAffordances = resolveRecordHeaderActionGates(objectDef, perms);
    // Object-level gate AND the record-level verdict (objectstack#3821) AND the
    // object's per-record `userActions` predicate (objectui#4213 — see the
    // evaluation block beside `recordDeleteAllowed` above).
    //
    // The predicate is a FOURTH conjunct: the affordance and permission gates
    // above are untouched, so a predicate that holds can never resurrect a
    // button the bucket closed or the user may not press. It only ever
    // subtracts.
    const affordances = {
      // objectstack#46763: a reader who may only read the record is offered neither.
      edit: !writesWithheld && objectAffordances.edit && recordWriteAllowed && editVisible,
      // objectstack#37195 / ADR-0162 D6: a closed record (either source), and a
      // line held by its MASTER's approval, offer no Delete — the server
      // refuses it — as the grid's row menu does.
      // objectstack#40996: through the owner's delete door, on the caller's own record.
      // ADR-0148 D2: on the `allowDeleteOwn` grant, on the caller's own record.
      delete: !writesWithheld && (ownDelete ? ownDelete.owns(pageRecord as Record<string, unknown> | null) : objectAffordances.delete)
        && (deletesThroughOwnDoor || recordDeleteAllowed)
        && deleteVisible && !recordDeleteRefusedByLock(approvals),
    };
    const items: ActionDef[] = [];
    // [objectstack ADR-0142 D4] Claim, ahead of Edit: on a record sitting in a
    // queue it is the gesture a queue member came for. Offered only on the
    // server's `queue_claim` admission (see `useQueueClaimOffered` above).
    if (!writesWithheld && sittingInQueue !== null && claimOffered && perms.userId) {
      items.push({
        name: 'sys_claim',
        label: t('detail.claim', { defaultValue: 'Claim' }),
        icon: 'hand',
        type: 'script',
        locations: ['record_page'],
        order: 95,
        disabled: claiming || ownerLockReason !== undefined,
        ...(ownerLockReason ? { disabledReason: ownerLockReason } : {}),
        onClick: handleClaim,
      } as any);
    }
    // objectstack#35593 — a record an approval locks draws no Edit at all: the
    // header's approval tag says why it cannot be changed. Every other reason
    // for "off" keeps Edit drawn and greyed, as below — a closed record
    // (ADR-0162) among them, also when an approval holds it too.
    // objectstack#35599 — in the edit state the Edit button's place holds the
    // state's Cancel and Save, through the same system-action props.
    if (affordances.edit && !approvalLocked && !recordClosed && recordEditState) {
      items.push({
        name: 'sys_record_edit_cancel',
        label: t('detail.cancel', { defaultValue: 'Cancel' }),
        icon: 'x',
        type: 'script',
        locations: ['record_page'],
        variant: 'outline',
        order: 99,
        disabled: recordEditSaving,
        onClick: () => recordEditControlRef.current?.cancel(),
      } as any);
      items.push({
        name: 'sys_record_edit_save',
        label: recordEditSaving
          ? t('detail.saving', { defaultValue: 'Saving…' })
          : recordEditUploading ?? recordEditSaveLabel ?? t('detail.save', { defaultValue: 'Save' }),
        icon: 'check',
        type: 'script',
        locations: ['record_page'],
        // objectstack#35816 — Save is the edit state's one filled button, and
        // keeps its place after Cancel, as a form's footer orders them.
        variant: 'primary',
        order: 100,
        disabled: recordEditSaving || recordEditUploading !== null,
        busy: recordEditSaving || recordEditUploading !== null,
        onClick: () => { void recordEditControlRef.current?.save(); },
      } as any);
    }
    // objectstack#43890 — no Edit where its click would have nothing to open.
    const editOpens = recordEditEligible || onEdit !== undefined;
    if (affordances.edit && editOpens && (!approvalLocked || recordClosed) && !recordEditState) {
      const editOff = approvalLocked || recordClosed || editDisabledByPredicate || editLockedByState;
      // objectstack#41788 — off, with its reason, while the verdicts it reads
      // are on their way; any other reason for "off" speaks first.
      const editChecking = recordWriteChecking && !editOff;
      // objectstack#35135 — the reason a predicate-disabled Edit gives. The
      // approval band and the state-lock badge explain their own locks, so
      // the generic sentence is spoken only when `edit.disabledWhen` is what
      // turned Edit off and neither of those draws: one reason at a time.
      // ADR-0162 — a closed record's Edit says it is closed, first.
      const editReason = recordClosed
        ? closedLockReason
        : editDisabledByPredicate && !approvalLocked && !editLockedByState
          ? predicateDisabledReason
          : editChecking
            ? String(t('grid.readOnlyReason.checking', { defaultValue: 'Checking whether this record can be edited…' }))
            : undefined;
      // Single primary Edit CTA → opens the full record form. Inline editing
      // is no longer a standalone header button; it is entered by
      // double-clicking a field (or its hover pencil) in the record body,
      // with the object-editability gate applied at the field-render source
      // (record-details.tsx). See #2401.
      items.push({
        name: 'sys_edit',
        label: t('detail.edit', { defaultValue: 'Edit' }),
        // objectui#12529 — each system entry declares its icon through the
        // same `icon` key the app's actions use, so every row draws one kind
        // of entry. `page:header` keeps this CTA a labelled button in the row
        // at every width: it takes none of the app's `maxVisible` slots and
        // never folds into the `⋯` (objectui#12617). It is an outline button
        // in the header row whether or not the record has app actions
        // (objectstack#36049; before, it drew filled when it had none);
        // `page:header` decides that — no `variant` is declared here for it
        // to read.
        icon: 'pencil',
        type: 'script',
        locations: ['record_page'],
        order: 100,
        // objectui#2572 item 4 — while a shared inline-edit draft is live,
        // the page:header renderer greys this CTA out so the classic form
        // can't be stacked on top of the draft (two competing edit sessions
        // with no reconciliation).
        //
        // objectstack#35599, ruling B (「全部保留」) — on a page drawing body
        // tables both modes stay: inline edit saves the record alone through
        // the save bar, Edit → Save the record and its lines in one batch. So
        // Edit stays pressable during an inline session there, and entering
        // the edit state with unsaved inline changes asks first
        // (`RecordEditStateController`'s discard confirm).
        disableDuringInlineEdit: !recordEditEligible,
        // framework#3794 — an approval-LOCKED record refuses every write (the
        // server answers RECORD_LOCKED), so opening the form only to be
        // rejected on Save after filling a screen is wasted work. Disabled
        // rather than hidden: the user should see the affordance exists and is
        // off, with the lock band next to it saying why. Note this is the
        // LOCK, not the mere presence of an approval — a `lockRecord: false`
        // node keeps Edit live, which is the point of that setting.
        //
        // objectui#4213 — `edit.disabledWhen` composes onto this SAME key
        // rather than opening a second one: `visibleWhen` decides existence,
        // `disabledWhen` decides pressability, and either reason for "off" is
        // the same off. OR, not AND: an approval lock and a declared predicate
        // are independent reasons, and neither may cancel the other. With no
        // predicate declared `editDisabledByPredicate` is `false`, so this is
        // byte-identical to the pre-#4213 `disabled: approvalLocked`.
        //
        // objectstack#32756 — a record whose state locks every field of the
        // edit form is a third reason for the same off, explained beside the
        // header by the `editLockedByState` badge, as the lock band explains
        // the approval lock.
        disabled: editOff || editChecking,
        // `page:header` draws a host action's own `disabledReason` as the
        // button's tooltip and accessible description, and as the second
        // line of its `⋯` entry (the phone bar's, where an off Edit goes).
        ...(editReason ? { disabledReason: editReason } : null),
        // objectstack#36151 — on a phone Edit is an entry of the `⋯` at the
        // top bar's right end, on or off: a field's value is edited by a tap
        // on it, and the bottom bar holds the object's own actions, or is not
        // drawn when it has none. An Edit that is off is still drawn there,
        // off, with its reason (objectstack#35099, objectstack#35135). The
        // desktop row keeps it a button, greyed in place when it is off.
        ...(phonePage ? { component: 'action:menu' } : {}),
        // objectstack#35599 — a page drawing body tables enters its edit state;
        // every other page opens the record form, as before.
        onClick: onceRecordIsHere(() => (recordEditEligible
          ? (recordEditEnterRef.current ? recordEditEnterRef.current.requestEnter() : setRecordEditState(true))
          : (recordEditEnterRef.current
            ? recordEditEnterRef.current.requestForm(() => onEdit?.({ id: pureRecordId }, objectName))
            : onEdit?.({ id: pureRecordId }, objectName)))),
      } as any);
    }
    // objectstack#36737 — the record's tabs are arranged in the design mode
    // (its tab row is the editor while the mode is on), so the `⋯` holds no
    // entry of its own for them.
    // The record's favorites control is the star beside the record's name
    // (objectstack#36246), drawn by `page:header` from the record context
    // below, so the `⋯` holds no second entry. A print page draws no
    // `page:header`, so no name and no star: there the favorites entry stays
    // in the `⋯` of its chrome row, ahead of Share. A record is never a
    // navigation entry, so both toggle the `record:` favorite, which the
    // sidebar draws in its Favorites section at the top.
    if (favoriteRecord && pageDeclaresPrintOf(assignedPage)) {
      items.push({
        name: 'sys_favorite',
        label: isRecordFavorite
          ? t('common.removeFromFavorites', { defaultValue: 'Remove from favorites' })
          : t('common.addToFavorites', { defaultValue: 'Add to favorites' }),
        icon: 'star',
        type: 'script',
        locations: ['record_page'],
        variant: 'outline',
        order: 105,
        component: 'action:menu',
        onClick: handleToggleRecordFavorite,
      } as any);
    }
    // objectstack#43804 — Duplicate, just ahead of Share: the object's create
    // form, filled from this record. A closed or approval-locked record offers
    // it too, since the copy is a new record and this one is only read.
    // Not to a reader who may only read it: the server refuses them the copy (objectstack#46763).
    if (!writesWithheld && recordDuplicate.offered && readablePageRecord) {
      items.push({
        name: 'sys_duplicate',
        label: t('detail.duplicate', { defaultValue: 'Duplicate' }),
        icon: 'copy',
        type: 'script',
        locations: ['record_page'],
        variant: 'outline',
        order: 108,
        component: 'action:menu',
        ...(recordDuplicate.disabled ? { disabled: true, disabledReason: predicateDisabledReason } : {}),
        // The lists drawn as this record's related lists hold records of their
        // own, and attachments belong to this record: neither is copied.
        // Nothing is returned: a menu entry that answers a promise keeps the
        // menu open while it runs, and the form would open over it.
        onClick: () => void recordDuplicate.duplicate([
          ...new Set((synthParts.related ?? []).map((list) => list.title).filter((title): title is string => !!title)),
          ...(filesEnabled ? [t('detail.attachments', { defaultValue: 'Attachments' })] : []),
        ]),
      } as any);
    }
    items.push({
      name: 'sys_share',
      label: t('detail.share', { defaultValue: 'Share' }),
      icon: 'share',
      type: 'script',
      locations: ['record_page'],
      variant: 'outline',
      order: 110,
      component: 'action:menu',
      onClick: async () => {
        // Inside the ObjectStack mobile shell, when it announces `share`: the
        // OS share sheet through the shell, with this record's page link and
        // its title (objectstack-ai/mobile `docs/HYBRID-SHELL.md`, "Files").
        // Only the record URL crosses the bridge. A shell that refuses or
        // fails the call, an older shell and a plain browser take the path
        // below, unchanged.
        const shared = await nativeShare({
          url: window.location.href,
          ...(document.title ? { text: document.title } : {}),
        });
        if (shared.status === 'ok') return;
        try {
          if ((navigator as any).share) {
            await (navigator as any).share({
              title: document.title,
              url: window.location.href,
            });
            return;
          }
        } catch {
          // user dismissed the native share sheet — no-op
          return;
        }
        // Fallback path: clipboard. Surface failure to the user so we
        // never silently no-op (e.g. when clipboard access is denied
        // because the page is not focused or running over http://).
        try {
          await navigator.clipboard.writeText(window.location.href);
          toast.success(t('detail.linkCopied', { defaultValue: 'Link copied to clipboard' }));
        } catch (err: any) {
          toast.error(
            t('detail.linkCopyFailed', { defaultValue: 'Failed to copy link' }) +
              (err?.message ? `: ${err.message}` : ''),
          );
        }
      },
    } as any);
    // objectstack#35403 — Change Owner, in the `⋯` ahead of Share's pane
    // entries: offered only where the object offers it and the explain engine
    // allows this caller to transfer this record (`useRecordChangeOwnerOffer`).
    // The title is fixed; the dialog names the object's own owner field.
    if (!writesWithheld && changeOwnerOffer.offered) {
      items.push({
        name: 'sys_change_owner',
        label: t('console.changeOwner.title', { defaultValue: 'Change Owner' }),
        icon: 'user-cog',
        type: 'script',
        locations: ['record_page'],
        variant: 'outline',
        order: 112,
        component: 'action:menu',
        ...(ownerLockReason || changeOwnerOffer.disabled
          ? { disabled: true, disabledReason: ownerLockReason ?? predicateDisabledReason }
          : {}),
        onClick: onceRecordIsHere(() => setChangeOwnerOpen(true)),
      } as any);
    }
    // objectstack#44086 — after Change Owner, by the same verdict.
    if (!writesWithheld && moveCompanyOffer.offered) {
      items.push({
        name: 'sys_move_company',
        label: t('console.moveCompany.title', { defaultValue: 'Move to Another Company' }),
        icon: 'building-2',
        type: 'script',
        locations: ['record_page'],
        variant: 'outline',
        order: 113,
        component: 'action:menu',
        ...(ownerLockReason ? { disabled: true, disabledReason: ownerLockReason } : {}),
        onClick: onceRecordIsHere(() => setMoveCompanyOpen(true)),
      } as any);
    }
    // objectstack#27545 — in a record pane, the way to this record's full page,
    // the last of the `⋯`'s host entries (the destructive band stays below it,
    // objectui#12529). The bar's `⤢` maximizes in place; it no longer routes.
    if (embedded && recordPane) {
      items.push({
        name: 'sys_open_full_page',
        label: t('detail.openAsFullPage', { defaultValue: 'Open as full page' }),
        icon: 'arrow-up-right',
        type: 'script',
        locations: ['record_page'],
        variant: 'outline',
        order: 115,
        component: 'action:menu',
        onClick: () => recordPane.openAsPage(),
      } as any);
    }
    // objectstack#36149 — a side preview's header draws no copy-id icon after
    // the name; the copy is this `⋯` entry instead.
    if (embedded && paneHeaderBar?.preview && pureRecordId) {
      items.push({
        name: 'sys_copy_record_id',
        label: t('detail.copyRecordId', { defaultValue: 'Copy record ID' }),
        icon: 'copy',
        type: 'script',
        locations: ['record_page'],
        variant: 'outline',
        order: 113,
        component: 'action:menu',
        onClick: async () => {
          const label = t('detail.copyRecordId', { defaultValue: 'Copy record ID' });
          try {
            await navigator.clipboard.writeText(String(pureRecordId));
            toast.success(t('detail.copied', { defaultValue: 'Copied!' }));
          } catch (err: any) {
            // A clipboard the page may not write (not focused, not https) says so.
            toast.error(err?.message ? `${label}: ${err.message}` : label);
          }
        },
      } as any);
    }
    if (affordances.delete) {
      items.push({
        name: 'sys_delete',
        label: t('detail.delete', { defaultValue: 'Delete' }),
        // Last in the `⋯`, behind a separator: `page:header` sets every
        // destructive entry apart at the bottom of the menu (objectui#12529).
        icon: 'trash',
        type: 'script',
        locations: ['record_page'],
        variant: 'danger',
        order: 120,
        component: 'action:menu',
        // objectui#4213 — `delete.disabledWhen` greys the overflow entry, the
        // kebab's rule for the same key. Spread only when it HOLDS: this action
        // declared no `disabled` key before, and `page:header` reads a declared
        // `disabled` by `!= null`, so emitting a bare `false` would say
        // something the object never declared. With no predicate the emitted
        // ActionDef is byte-identical to the pre-#4213 one. The predicate is
        // the only thing that greys Delete, so it carries the same generic
        // reason as Edit (objectstack#35135).
        ...(deleteDisabledByPredicate ? { disabled: true, disabledReason: predicateDisabledReason } : null),
        // objectstack#41788 — off, with its reason, while the verdict and the
        // lock it reads are on their way.
        ...(!deleteDisabledByPredicate && recordDeleteChecking
          ? { disabled: true, disabledReason: String(t('actionDialog.preflight.loading', { defaultValue: 'Checking with the server…' })) }
          : null),
        onClick: onceRecordIsHere(async () => {
          // objectui#11695 — the list's delete copy, from the one shared core
          // (`recordDelete.confirmCopy`): the title names this record by the
          // ADR-0079 resolver over the READABLE row the header title reads
          // (a denied name field reads as absent here too) plus the object
          // label, the body is the list's question (it says the delete is
          // permanent), and the confirm button is "Delete", painted destructive.
          // The success toast names the same record (`recordDelete.successText`).
          const deleteDeps = {
            objectName: objectName!,
            t,
            label: servedObjectLabel({ name: objectName!, label: objectDef?.label }, language, objectLabel, objectName!),
            objectDef,
          };
          const deleteTarget =
            (readablePageRecord as Record<string, unknown> | null | undefined) ?? { id: pureRecordId };
          // objectstack#28472 — and names the objects the delete cascades into,
          // and the references it clears on records that stay (objectstack#47369).
          const [cascadeLabels, clears] = await Promise.all([
            resolveCascadeDeleteLabels(dataSource, objectName!, (name) =>
              servedObjectLabel(objects.find((o: any) => o.name === name) ?? { name }, language, objectLabel, name)),
            resolveDeleteClears(dataSource, objectName!, { language, objectLabel, fieldLabel }, pureRecordId),
          ]);
          const copy = recordDelete.confirmCopy({ ...deleteDeps, cascadeLabels, clears }, { record: deleteTarget });
          // objectui#11001 — asked through this page's own confirm runtime,
          // the in-app `ActionConfirmDialog` the list view's delete asks
          // through too, never the browser's native `window.confirm` (which
          // cannot be themed, and which headless automation dismisses, so the
          // button reads as dead). A cancel settles `false` and leaves the
          // record and the page alone.
          if (
            !(await confirmHandler(copy.message, {
              title: copy.title,
              confirmText: copy.confirmText,
              destructive: true,
            }))
          ) return;
          // ADR-0148 — the delete always asks for the recycle-bin entry id:
          // when one arrives the toast says the record went to the recycle
          // bin, for every caller, and offers Undo when the caller may also
          // restore its own deletes on the object; the undo restores the
          // entry and comes back here.
          const restore = recycleBinRestoreOf(dataSource, objectName!, perms.effectiveObjects);
          const baseAppUrl = appName ? `/apps/${appName}` : '';
          const recordUrl = `${location.pathname}${location.search}`;
          // objectstack#46108 — a refusal stays until it is closed or the delete runs again.
          const refusal = refusalToast(toast, { name: 'delete', objectName, recordId: pureRecordId });
          refusal.close();
          try {
            let entryId: string | undefined;
            const deleteOwn = deletesThroughOwnDoor ? ownRowDeleteDoorOf(dataSource, objectName!) : undefined;
            if (deleteOwn) {
              // objectstack#40996 — the owner's delete door: a platform row it
              // removes never enters the recycle bin, so no entry is asked for.
              await deleteOwn(pureRecordId!);
            } else {
              await dataSource.delete(objectName!, pureRecordId!, {
                onRecycleBinEntry: (id: string) => {
                  entryId = id;
                },
              });
            }
            recordDelete.successToast(
              {
                ...deleteDeps,
                toast,
                restore,
                openRecycleBin,
                refusalLabels: recycleBinRefusalLabelsOf(objectName!, objectDef, (name) =>
                  servedObjectLabel(objects.find((o: any) => o.name === name) ?? { name }, language, objectLabel, name)),
              },
              deleteTarget,
              entryId,
              () => {
                // The server's word on this record was asked again while the
                // record was gone, and is held as a refusal: ask afresh, or the
                // page comes back without its Edit and Delete.
                notifyDataChanged({ objectName: objectName!, recordId: pureRecordId! });
                navigate(recordUrl);
              },
            );
            navigate(`${baseAppUrl}/${objectName}`, { replace: true });
          } catch (err: any) {
            // The words the server marked for the user, when the refusal
            // carries some (objectstack#45485). Else a delete the object's
            // external datasource does not admit (ADR-0015,
            // `EXTERNAL_WRITE_FORBIDDEN`) says the table is read-only, never
            // the gate's diagnostic.
            refusal.raise(
              declaredUserMessage(err)
                ?? (isExternalWriteRefusal(err)
                  ? t('form.readOnlyExternalSource')
                  : serverFaultMessage(err, t) ?? (err?.message || 'Delete failed')),
            );
          }
        }),
      } as any);
    }
    return items;
  })();
  // objectstack#46438 — in the app's Design mode the entries that change a
  // record stay drawn, off, with the reason: Edit's reason is also why no
  // field on the page opens. Share, the full page and a copied id write nothing.
  const synthSystemActions = designModeRefusal === null
    ? offeredSystemActions
    : offeredSystemActions.map((action) => (RECORD_WRITING_SYSTEM_ACTIONS.has(String(action.name))
      ? { ...action, disabled: true, disabledReason: designModeRefusal }
      : action));
  // objectstack#40011 — a row the page cannot edit in place (a credential or a
  // container) offers "Edit in form": the record form the header's Edit opens,
  // at that field. Offered exactly while that Edit is offered and pressable,
  // and on a page drawing body tables too, where Edit enters the edit state
  // instead: the edit state draws no input for these rows, so the form is
  // their one way in there as well.
  const headerEdit = synthSystemActions.find((action) => action.name === 'sys_edit') as
    | { disabled?: boolean }
    | undefined;
  const recordFormOpener: RecordFormOpener | null =
    onEdit && headerEdit && !headerEdit.disabled && objectName && pureRecordId
      ? {
          objectName,
          recordId: String(pureRecordId),
          open: (fieldName) => onEdit({ id: pureRecordId }, objectName, { focusField: fieldName }),
        }
      : null;

  // objectstack#44729 — an Edit that would enter the edit state is off while a
  // file uploads, unless it is off already for a reason of its own. The page's
  // record form, which takes no part in that upload, stays offered above.
  const editUploadHold = recordEditHeld && recordEditEligible && headerEdit && !headerEdit.disabled
    ? { ...recordEditHeld, reason: String(t('detail.editWaitsForUpload', { defaultValue: 'A file is still uploading. You can edit when it finishes.' })) }
    : null;
  const headerSystemActions: ActionDef[] = editUploadHold
    ? synthSystemActions.map((action) => (action.name === 'sys_edit'
      ? { ...action, disabled: true, disabledReason: editUploadHold.reason }
      : action))
    : synthSystemActions;

  // The synth path hands ONLY business actions (authored on objectDef and
  // routed to the record_page location, e.g. Lead.convert) to the page
  // schema. System actions (Edit / Share / Delete) ride through
  // `RecordContext.headerSystemActions` instead, so they reach both
  // synth/slotted pages AND authored full-Lightning pages without
  // mutating the assignedPage tree. `PageHeaderRenderer` dedupes by
  // name so authored business actions still win on collision.
  //
  // objectstack#27058, Target 4 — on a phone the default page's header reads
  // the first two declared text highlights as its subtitle. The page draws no
  // highlight strip, so no highlight list is handed to the synthesizer.
  const phoneHeader = phonePage && !assignedPage
    ? phoneRecordHeader(objectDef, synthParts.highlightFields, readablePageRecord)
    : null;
  const composedPage = assignedPage
    ? effectivePage
    : buildDefaultPageSchema(tabsObjectDef as any, {
        sections: synthParts.sections,
        headerActions: synthParts.headerActions,
        related: synthParts.related,
        approvals: synthParts.approvals,
        // ADR-0085 admits no surface hints: the default page is drawn
        // from the object's semantic roles, and per-page layout goes
        // through an assigned Page schema (`record:reference_rail` stays
        // available there as a renderer capability).
        ...(assignedSlots ? { slots: assignedSlots } : {}),
      });

  // objectui#7298 — A RECORD PAGE SHOWS A DISCUSSION PANEL BECAUSE IT COMPOSES
  // ONE. Maintainer ruling 2026-09-12 (decision batch #120 item 5): *"a page is
  // what its author composes … nothing is appended by default and then removed
  // by a negative flag."* This view used to append `RecordChatterRenderer`
  // below the page whenever the tree placed no `record:discussion` /
  // `record:chatter` node, and the only documented way out was
  // `assignedPage.disableDiscussion = true` — a key `PageSchema` is a
  // `strictObject` about, so authoring it is a hard PARSE ERROR, not a dropped
  // key. The append is gone with the read; the node is now the whole answer,
  // and the panel's own `feed` config is honoured as authored. The synthesized
  // default page still shows the panel because `buildDefaultPageSchema`
  // composes `record:discussion` itself — out-of-the-box record pages are
  // unchanged; AUTHORED pages that relied on the append add one node.
  //
  // `enable.feeds` (objectstack-ai/objectstack#2707) stays the OBJECT's switch and OUTRANKS the page: an
  // object with feeds off shows no panel, declared or not. That is the one half
  // of the ruling this tree did not already do — the old `feedsEnabled` gate
  // sat on the append alone, so a declared (or synthesized) node rendered a
  // panel on a feeds-off object, over a feed the view deliberately never
  // fetched. Pruning the composed tree is what makes the precedence real rather
  // than documented, and it is identity-preserving: a feeds-ON page is handed
  // through untouched.
  const renderedPage = feedsEnabled ? composedPage : stripDiscussionNodes(composedPage);

  // Same split as attachments, but introspected on `renderedPage` — the tree
  // actually rendered — NOT `effectivePage` (#3461): the Approvals tab exists
  // only in the synthParts-aware rebuild above (it depends on runtime request
  // data), so the early `effectivePage` synth never contains it and checking
  // that tree would double-render the panel (tab + bottom fallback).
  const hasApprovalsNode = hasExplicitApprovals(renderedPage as any);
  // The strip this page draws (objectstack#28909), handed to the meta line so
  // it leaves the owner out only when the strip shows it: on a phone the
  // header draws fewer highlights than the object declares.
  const drawnHighlightFields = drawnHighlightFieldsOf(renderedPage);

  // objectstack#26678 / objectstack#27524 — the page as its tier lays it out:
  // the record header, then the details and the right column (the related
  // panels, then 动态 last — objectstack#34590), read off `renderedPage`
  // itself so they hold exactly the blocks the tab strip would (pruning
  // included). `null` for an authored
  // page and for a page whose strip the partition cannot read, which is drawn
  // as written, tabs and all.
  const pageColumns = pageColumnsEligible ? buildDefaultPageColumns(renderedPage) : null;
  // objectstack#39987 — what the page scroller hosts beside the page takes the
  // page's own side inset: a laid-out page's `px-3`, an authored page's.
  const pageAppendInset = pageColumns ? RECORD_PAGE_COLUMNS_INSET : RECORD_PAGE_APPEND_INSET;
  const pageBarInset = pageColumns ? RECORD_PAGE_COLUMNS_BAR_INSET : RECORD_PAGE_APPEND_BAR_INSET;
  // objectstack#37802 — a cited section (`?section=`) whose field sits in one
  // of the object's field tabs (`fieldTabs`): that tab opens first
  // (`OpenCitedFieldTab`, drawn beside the laid-out page), and the section
  // effect above finds the heading once the tab draws it. A cited field the
  // overview draws opens nothing.
  const citedFieldTab =
    pageColumns && citedSectionCandidates.length > 0
      && citedSectionCandidates.every((c) => fieldTabIdOfField(pageColumns, objectDef, c.field) !== null)
      ? fieldTabIdOfField(pageColumns, objectDef, citedSectionCandidates[0].field)
      : null;
  // The child objects' field definitions this view already holds, for the
  // related counts asked up front (objectstack#27056): the relationship's
  // arity is read off them instead of a schema read first.
  const childFieldsOf = (childObject: string) =>
    (objects?.find((o: any) => o?.name === childObject) as { fields?: any } | undefined)?.fields;
  // objectstack#27055, Target 8 — the related lists the synthesized page
  // places in its Details tab are the record's body tables (a page drawn as
  // its strip; the laid-out page reads the same off its details column).
  // objectstack#35597 — an AUTHORED page's body tables are the related lists
  // it places whose relationship is one (a `lookup` / `master_detail` FK not
  // declaring `relatedList: false`): drawn when empty, with the server's totals.
  // A plain computation: this point is below the view's early returns, where
  // no hook may run.
  const bodyTableIds = namedPageBlocked
    ? new Set<string>()
    : assignedPage
      ? authoredBodyTableIds(renderedPage, childRelations)
      : bodyTableIdsOf(renderedPage);

  // objectstack#35599 — the edit state's two inputs read off the body tables:
  // Edit enters it on a page that draws one (and is otherwise the record form),
  // and each table is drawn as an editor only when one batch can carry it
  // (item 5, `bodyTablesSaveTogether`). The page itself is not rewritten: the
  // edit state's controller draws the editors in the body tables' places
  // (`RecordBodyTableEditorSlotContext`).
  // A state update during render (not an effect: no hook may run here), so
  // the header's Edit never reads a stale verdict; React re-renders before
  // committing, and the update is a no-op once the value agrees.
  if (recordEditEligible !== bodyTableIds.size > 0) setRecordEditEligible(bodyTableIds.size > 0);
  const bodyTablesEditable = bodyTablesSaveTogether(objectDef, objects, bodyTableIds);

  // objectstack#27052 / objectstack#27524, Targets 4 and 7 — the record's
  // panel switches, drawn in its top bar after its step group (the page's own
  // bar below; a pane's bar through `RecordPaneBarToggles`). The right-column
  // ⊟ went with the right rail (objectstack#35890), so none is drawn today.
  const panelToggleItems: PanelToggleItem[] = [];
  const panelToggles =
    panelToggleItems.length > 0 ? (
      <PanelToggles
        label={t('detail.panelToggles', { defaultValue: 'Panels' })}
        items={panelToggleItems}
        className="h-7 [&_[data-panel-toggle]]:h-7 [&_[data-panel-toggle]]:w-7"
      />
    ) : null;

  // objectstack#27524, Target 7 / objectstack#35853 — the page's top bar, two
  // rows on a desktop. The navigation row's left end: under a `?from=` trail
  // `←` and the path (each ancestor returns to its page); from a list, ↑ ↓
  // and 「第 N 条，共 M 条 · 视图名」 (the bar draws them from the stepper);
  // from neither, the object's name, returning to the object's list. Its
  // right end: ✕. The record row: the record's name and tags, its buttons
  // and ⊟. A phone keeps one row.
  const objectDefOf = (name: string) => objects.find((o: any) => o?.name === name);
  // objectstack#35593 — where the record header draws the record's name and
  // tags, after the crumb, and the 「/」 that separates the two once it does.
  // Hidden while empty: a page with no `page:header` keeps 「› 记录名」.
  // While a step reads the next record the header still holds the record
  // left, so the bar names the route's record by its object until the page
  // holds it (objectstack#35412), and the header's name waits hidden.
  // objectstack#42428 — or until the header names it from the list's row:
  // the header reads that row only while it holds no record at all, so what
  // it names then is the route's record.
  const barRecordIsRoutes = holdsRouteRecord || (!!provisionalRecord && !readablePageRecord);
  const barNamesRecord = barClaimed && barRecordIsRoutes;
  const barTitleSlotEl = (
    <span
      ref={setBarTitleSlot}
      className="flex min-w-0 items-center empty:hidden"
      hidden={barClaimed && !barRecordIsRoutes}
      data-record-bar-title=""
    />
  );
  // objectstack#35985 — the record row leads with the object's tile: white
  // glyph on the object's colour, gray without one.
  const objectIconName = typeof (objectDef as any)?.icon === 'string' ? ((objectDef as any).icon as string) : undefined;
  const objectColor = typeof (objectDef as any)?.color === 'string' ? ((objectDef as any).color as string) : undefined;
  const objectIcon = objectIconName ? <ObjectIconTile icon={objectIconName} color={objectColor} /> : null;
  const pageLeading = embedded ? null : pageTrail.length > 0 ? (
    <>
      {originFrom?.pathname && (
        <Link
          to={originFrom.pathname}
          aria-label={t('detail.goBack', { defaultValue: 'Go back' })}
          title={t('detail.goBack', { defaultValue: 'Go back' })}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-record-crumb-back=""
        >
          <ArrowLeft className="h-3.5 w-3.5" />
        </Link>
      )}
      <nav
        aria-label={t('common.breadcrumb', { defaultValue: 'Breadcrumb' })}
        className="flex min-w-0 items-center gap-1"
        data-testid="record-page-trail"
      >
        {pageTrail.map((entry, index) => {
          const entryDef = objectDefOf(entry.o);
          return (
            <span key={`${index}:${entry.o}:${entry.i}`} className="flex min-w-0 items-center gap-1">
              <Link to={buildRecordTrailHref(appName ? `/apps/${appName}` : '', entry, pageTrail.slice(0, index))} className={crumbClass}>
                {entryDef ? servedObjectLabel(entryDef, language, objectLabel) : entry.o}{' '}
                <span className="font-medium text-foreground">{entry.t || shortRecordId(entry.i)}</span>
              </Link>
              <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
            </span>
          );
        })}
        <span className="truncate">{objectDef ? servedObjectLabel(objectDef, language, objectLabel) : objectName}</span>
      </nav>
    </>
  ) : pageStepper ? null : (
    <nav
      aria-label={t('common.breadcrumb', { defaultValue: 'Breadcrumb' })}
      className="flex min-w-0 shrink-0 items-center gap-1"
      data-testid="record-page-crumb"
    >
      {(() => {
        const plural = objectDef ? servedObjectPluralLabel(objectDef, language, objectPluralLabel) : objectName;
        const objectCrumbClass = cn(crumbClass, 'shrink-0');
        if (originFromState?.pathname && originFromState?.label) {
          return (
            <Link
              to={originIsObjectList ? withoutPaneParam(originFromState.pathname) : originFromState.pathname}
              className={objectCrumbClass}
              title={originFromState.label}
              data-record-crumb-object=""
            >
              {originIsObjectList ? plural : originFromState.label}
            </Link>
          );
        }
        if (objectListPath) {
          return (
            <Link to={objectListPath} className={objectCrumbClass} data-record-crumb-object="">
              {plural}
            </Link>
          );
        }
        return <span className="shrink-0 px-1">{plural}</span>;
      })()}
    </nav>
  );
  // objectstack#35853 — the bar's record row: the object's icon, then the
  // record's name and tags as the record header draws them into the slot;
  // until it holds the route's record, the bar's own name for it.
  // Who else is on the record, and the managing package: on the page they
  // stand in the record row after the title (objectstack#35745: the page
  // starts right under the bar, so a badge floated over its top-right corner
  // would sit on the tab row). Elsewhere they float, in `sharedChrome` below.
  const recordBadges = (
    <>
      {recordPresence.length > 0 && (
        <PresenceAvatars users={recordPresence} size="sm" maxVisible={3} showStatus />
      )}
      {!inSetupApp && (objectDef as any)?.managedBy !== 'synced' && <ManagedByBadge object={objectDef as any} />}
    </>
  );
  const pageRecordRow = embedded || phonePage ? undefined : (
    <>
      {objectIcon}
      {!barNamesRecord && (
        <span className="min-w-0 truncate text-base font-medium text-foreground" aria-current="page" data-record-page-title="">
          {recordCrumbName}
        </span>
      )}
      {barTitleSlotEl}
      <span className="flex shrink-0 items-center gap-2 empty:hidden" data-record-page-badges="">{recordBadges}</span>
    </>
  );
  // objectstack#36557 — ✕ is the first control of the navigation row, on
  // every desktop face: back to the list the page came from as it was left
  // (objectstack#35854), else the object's default list.
  // Either way it asks first while an edit is unsaved (objectstack#47735).
  const closePage = pageReturn.toList
    ?? (objectListPath ? () => leaveRecordPage(() => navigate(objectListPath), documentHref(rootHref, objectListPath)) : undefined);
  const pageClose = closePage ? (
    <RecordTopBarButton label={t('common.close', { defaultValue: 'Close' })} onClick={closePage} data-testid="record-page-close">
      <X className="h-3.5 w-3.5" />
    </RecordTopBarButton>
  ) : undefined;
  // objectstack#36112 — the comments icon is the group's first button.
  const pageFrame = shellActions ? renderShellGroup?.({ comments: commentsButton }) : undefined;
  // objectstack#27058, Target 8 — the path row of a page one level down
  // (「线索 Mira Costa › 任务」): the `?from=` trail, each ancestor a link, the
  // parent going back in the history when the page was pushed from it.
  const phonePathRow = phonePage && pageTrail.length > 0 ? (
    <nav
      aria-label={t('common.breadcrumb', { defaultValue: 'Breadcrumb' })}
      className="flex min-w-0 shrink-0 items-center gap-1 overflow-x-auto border-b px-2 py-1.5 text-xs text-muted-foreground"
      data-testid="record-page-path"
    >
      {pageTrail.map((entry, index) => {
        const entryDef = objectDefOf(entry.o);
        const face = (
          <>
            {entryDef ? servedObjectLabel(entryDef, language, objectLabel) : entry.o}{' '}
            <span className="font-medium text-foreground">{entry.t || shortRecordId(entry.i)}</span>
          </>
        );
        const isParent = index === pageTrail.length - 1;
        return (
          <span key={`${index}:${entry.o}:${entry.i}`} className="flex min-w-0 shrink-0 items-center gap-1">
            {isParent && phonePushed ? (
              <button type="button" onClick={() => navigate(-1)} className={crumbClass}>{face}</button>
            ) : (
              <Link to={buildRecordTrailHref(appName ? `/apps/${appName}` : '', entry, pageTrail.slice(0, index))} className={crumbClass}>
                {face}
              </Link>
            )}
            <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
          </span>
        );
      })}
      <span className="shrink-0" aria-current="page">{objectDef ? servedObjectLabel(objectDef, language, objectLabel) : objectName}</span>
    </nav>
  ) : null;
  const pageBar = embedded ? null : phonePage ? (
    <>
      <RecordTopBar
        leadingTestId="record-page-leading"
        leading={phoneBack}
        stepper={pageStepper}
        toggles={approvalQueueSwitch ?? undefined}
        comments={phoneCommentsButton}
        // objectstack#36151 — the record's `⋯`, at the bar's right end.
        frame={<span ref={setPhoneMoreEl} className="flex items-center empty:hidden" data-record-phone-more="" />}
      />
      {phonePathRow}
    </>
  ) : (
    <RecordTopBar
      leadingTestId="record-page-leading"
      leading={renderSidebarExpand ? <>{renderSidebarExpand()}{pageLeading}</> : pageLeading}
      stepper={pageStepper}
      actionSlotRef={setBarActionSlot}
      toggles={approvalQueueSwitch || panelToggles ? <>{approvalQueueSwitch}{panelToggles}</> : undefined}
      comments={shellActions ? undefined : commentsButton}
      frame={pageFrame}
      close={pageClose}
      record={pageRecordRow}
    />
  );

  // objectui#11958 (card ② of the objectstack#8346 ruling, M1, zero server) —
  // the record page's "print" action. The page this view renders for the
  // record is the page bound to it, and when that page declares `print` it is
  // a print page: `PageRenderer` mounts its print stylesheet, which puts only
  // the page on paper (this view's own chrome and fallback panels included in
  // what it hides). The action is the browser's print preview of it, and it is
  // offered only where the page declares `print`, so every other record page
  // is unchanged.
  const pageDeclaresPrint = pageDeclaresPrintOf(renderedPage);
  const printHint = t('common.printDialogHint');

  // Shared cross-cutting chrome: lifecycle badge + presence avatars —
  // rendered above the page tree so custom Page-assigned record pages
  // don't lose these affordances. The badge is an authoring aid and
  // draws for an authoring caller only (objectui#12194); the gate
  // lives in `ManagedByBadge`, so an end user sees none here. Inside
  // Setup it is not drawn at all: its note rides the header's
  // object-label chip (`objectLabelNote` below, objectui#13385).
  //
  // The state lock (objectstack#32756) rides here too: the header's Edit is
  // the host's own action, so its reason is the host's to draw (the
  // `page:header` renderer draws a disabled reason for authored actions
  // only), as the DetailView lock band draws the approval lock's. Not while
  // an approval lock already explains a disabled Edit.
  const stateLockLabel = t('detail.lockedByState', { defaultValue: 'Not editable in its current state' });
  // ADR-0162 — a closed record's chip, in the state chip's place: it names no
  // field and no value, so a reader who may not see the state field reads it too.
  const closedLockLabel = t('detail.lockedClosed', { defaultValue: 'Locked' });
  const stateLockChip = recordClosed ? (
    <span
      role="status"
      data-testid="record-closed-lock"
      title={closedLockReason}
      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200"
    >
      <Lock className="h-3 w-3" aria-hidden="true" />
      <span>{closedLockLabel}</span>
    </span>
  ) : editLockedByState && !approvalLocked ? (
    <span
      role="status"
      data-testid="record-state-lock"
      title={stateLockLabel}
      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200"
    >
      <Lock className="h-3 w-3" aria-hidden="true" />
      <span>{stateLockLabel}</span>
    </span>
  ) : null;
  // objectstack#35593 — the bar this record's header draws into: the page's
  // own top bar, or the pane's. With one, the lock a state puts on the record
  // is a tag beside the record's name instead of a floating chip.
  const headerBarForRecord: RecordHeaderBar | null = embedded ? paneHeaderBar : phonePage ? null : pageHeaderBar;

  // objectstack#35593 — the approval's short status tag in the header: 「待你
  // 审批」 for the approver, 「审批中」 for everyone else while the request is
  // pending (or the record lock says one is), 「已退回修改」 / 「已驳回」 for the
  // latest request that ended there, unless the record has ended another way
  // since (objectstack#45520). It opens the approval's detail: today the
  // approvals panel on this page (the 审批 tab takes it over).
  // objectstack#35890 (item 6) — for everyone but the approver, 「审批中 ·
  // 当前步骤」 names the step the request waits at, when it has one.
  // The step is drawn by the approvals panel's own rule (`stepDisplayText`).
  const approvalStep = approvals.pendingRequest
    ? stepDisplayText(approvals.pendingRequest.step_label, approvals.pendingRequest.current_step) ?? ''
    : '';
  const endedOutcome = endedApprovalOutcome(
    approvals.latestRequest?.status,
    loadedRecord,
    (objectDef as { closedStates?: unknown } | undefined)?.closedStates,
  );
  // objectstack#39801 — a request whose step named no one and went to the
  // administrators says so here, to the submitter and to the administrators.
  const approvalTagText = adminRescueTagText(t, approvals.pendingRequest, approvalStep) ?? (approvals.pendingRequest
    ? isActingApprover(approvals.pendingRequest)
      ? t('approvalsInbox.awaitingYourDecision', { defaultValue: 'Awaiting your approval' })
      : approvalStep
        ? t('detail.approvalPendingStep', { step: approvalStep, defaultValue: 'In approval · {{step}}' })
        : t('detail.approvalPending', { defaultValue: 'In approval' })
    : lockedForReader
      ? t('detail.approvalPending', { defaultValue: 'In approval' })
      : endedOutcome === 'returned'
        ? t('approvalsInbox.statusReturned', { defaultValue: 'Returned for revision' })
        : endedOutcome === 'rejected'
          ? t('approvalsInbox.statusRejected', { defaultValue: 'Rejected' })
          : '');
  const approvalTagTone = approvals.pendingRequest && isActingApprover(approvals.pendingRequest)
    ? 'border-primary/30 bg-primary/10 text-primary'
    : endedOutcome === 'rejected' && !approvals.pendingRequest && !lockedForReader
      ? 'border-destructive/30 bg-destructive/10 text-destructive'
      : 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300';
  // Open the record's approvals: the panel where the page draws it, else its
  // 审批 tab (objectstack#35595). The approval tag below and the activity
  // stream's 「看审批」 on an approval entry (objectstack#35723) both open it.
  // A plain function, not a hook: this runs below the page's early returns.
  const openRecordApprovals = () => {
    const panel = pageRootEl?.querySelector('[data-testid="record-approvals-panel"]');
    if (panel) {
      panel.scrollIntoView({ block: 'start', behavior: 'smooth' });
      return;
    }
    // objectstack#35595 — the approvals panel is the page's 审批 tab, not
    // drawn on 概览: open that tab.
    if (pageColumns) openEnlargedRelated('approvals');
    else if (!hasApprovalsNode) handleTabChange('approvals');
  };
  // objectstack#35723 — 「看审批」 only where there are approvals this reader is
  // served, the same condition the page's 审批 tab is drawn on.
  const viewApprovals = approvals.available && approvals.requests.length > 0 ? openRecordApprovals : null;
  // objectstack#39801 — the submitter's 「· 已转交管理员」 tag, cut around its
  // step: the step truncates on a narrow header, the rest never does.
  const approvalTagParts = adminRescueTagParts(t, approvals.pendingRequest, approvalStep);
  const approvalTag = approvalTagText ? (
    <button
      type="button"
      onClick={openRecordApprovals}
      className={cn(
        'inline-flex h-5 shrink-0 items-center rounded-md border px-1.5 text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        approvalTagParts && 'min-w-0 max-w-full',
        approvalTagTone,
      )}
      // The band draws no lock badge once this tag names the approval: the
      // tag carries why the record is locked.
      title={approvalLocked && !recordClosed
        ? t('detail.lockedTooltip', { defaultValue: 'This record has a pending approval request; editing is locked' })
        : undefined}
      data-record-approval-locked={approvalLocked && !recordClosed ? '' : undefined}
      data-testid="record-approval-tag"
    >
      {approvalTagParts ? (
        <>
          <span className="shrink-0 whitespace-pre">{approvalTagParts.lead}</span>
          <span className="min-w-0 truncate" title={approvalTagParts.step} data-testid="record-approval-tag-step">{approvalTagParts.step}</span>
          <span className="shrink-0 whitespace-pre" data-testid="record-approval-tag-rescue">{approvalTagParts.tail}</span>
        </>
      ) : approvalTagText}
    </button>
  ) : null;
  // objectstack#35593 — the record header's state: its tags, and its ONE
  // button group, which is the pending request's levers when the viewer has
  // any (`DeclaredActionsBar`'s header face says which) and the record's own
  // row otherwise. Remind is the submitter's 「催办」 here, so it is not
  // excluded as it was from the band (the approvals panel keeps its own).
  // The pending request's levers, when the viewer has any.
  const approvalGroup = approvalBarMounted
      ? (parts: RecordHeaderGroupParts) => (
        <>
        <ApprovalGroupBeacon onHosted={setApprovalGroupHosts} />
        <DeclaredActionsBar
          objectName={SYS_APPROVAL_REQUEST_OBJECT}
          record={approvals.pendingRequest}
          location={RECORD_APPROVAL_ACTION_LOCATION}
          onDone={handleApprovalActionDone}
          foldOverrides
          headerParts={parts}
          requireRejectReason
          onDrawnActionsChange={setApprovalBarDrawn}
        />
        </>
      )
      : undefined;
  // objectstack#44729 — in the edit state the reason Save waits for an upload
  // stands before the group; a phone's bottom bar draws it above its buttons.
  // After Cancel it is the reason Edit waits for that upload; a phone reads it
  // under Edit in the `⋯`.
  const stateGroup = (recordEditState || editUploadHold?.cancelled) && !phonePage
    ? (parts: RecordHeaderGroupParts) => (
      <>
        <RecordEditUploadNotice face="row" reason={editUploadHold?.reason} />
        {approvalGroup ? approvalGroup(parts) : parts.recordRow}
      </>
    )
    : approvalGroup;
  // objectstack#36366 — under the design mode the group ends with
  // 「Header buttons」 (the record row, or the approval's levers, unchanged),
  // on a header that reads the pins: not on one authored with its own
  // `actions` list, nor on one that draws none of the object's actions.
  const headerTakesPins = headerReadsPins(assignedPage ?? assignedSlots);
  const recordHeaderState: RecordHeaderState = {
    tags: approvalTag || (headerBarForRecord ? stateLockChip : null) ? (
      <>
        {approvalTag}
        {headerBarForRecord ? stateLockChip : null}
      </>
    ) : undefined,
    group: designModeOn && objectDef
      ? (parts: RecordHeaderGroupParts) => (
        <>
        {stateGroup ? stateGroup(parts) : parts.recordRow}
        {parts.face === 'row' && headerTakesPins && (
          <DesignModeHeaderPins
            objectDef={objectDef as any}
            page="record"
            actions={placedHeaderActions<any>((objectDef as any).actions).map((a: any) => localizeActionTexts(objectDef.name, a))}
          />
        )}
        </>
      )
      : stateGroup,
    // objectstack#36366 — the record scope arrangement the header draws, a staged one
    // included, for a page that places the object's actions itself.
    actionLayout: objectPins.record,
    // objectstack#35891 — the stage tag is the stage's menu: the default
    // page draws no stage bar, so the header is where the stage moves.
    stage: (parts) => <RecordStageMenu {...parts} />,
    // objectstack#35415 — an approval request's page is named by the record
    // it asks a decision on, linked to it; else by the request's own title.
    title: objectName === SYS_APPROVAL_REQUEST_OBJECT ? approvalSubjectTitle(readablePageRecord, isRecordRead) : undefined,
    // objectstack#43809 — the ⌘K palette lists every entry the header of the
    // record on top draws, on its page and in a drawer or a pane alike.
    drawnActions: recordActions,
    moreMenu: {
      open: headerMoreOpenFor === routeRecordKey,
      onOpenChange: (open) => setHeaderMoreOpenFor(open ? routeRecordKey : null),
    },
  };
  const sharedChrome = (
    <>
      {!headerBarForRecord && stateLockChip}
      {!pageRecordRow && recordBadges}
    </>
  );

  // objectstack#35595 — where a page drawn as written gets the panels it does
  // not place: its tab strip's 审批 and 附件 tabs, not the page's foot.
  const fallbackTabs = pageColumns
    ? { page: renderedPage, approvals: false, attachments: false }
    : withFallbackRecordTabs(renderedPage, {
        approvals: pureRecordId && !hasApprovalsNode && approvals.requests.length > 0
          ? { approvals: { available: approvals.available, requests: approvals.requests, pendingRequest: approvals.pendingRequest }, currentUserId: user?.id }
          : null,
        attachments: !!(filesEnabled && !hasAttachments && pureRecordId),
      });
  const pageTree = (
    // objectstack#39709 — the record's own object, while the server reads this
    // record for a reader the answer grants no read on (`serverReadsRecord`):
    // the page's blocks draw the row and its fields as served. Only the two
    // READ verdicts move, for this object only; writes, export, actions,
    // related lists of other objects and every other page keep the enclosing
    // answer. Mounted on every record page with no object named otherwise, so
    // the tree keeps its shape and the page's blocks are not remounted when
    // the read lands or is read again.
    <AdapterCtx.Provider value={blockAdapter}>
    <DesignModeRecords refusal={designModeRefusal}>
    <ServerReadScope objects={serverReadsRecord && objectName ? [objectName] : NO_SERVER_READ_OBJECTS}>
    {/* objectstack#35892 — a related tab draws the list page's condition row. */}
    <RelatedListConditionsSlotContext.Provider value={renderRelatedListConditions}>
    <RecordHeaderBarContext.Provider value={headerBarForRecord}>
    <RecordHeaderStateContext.Provider value={recordHeaderState}>
    <RecordReadReportContext.Provider value={objectName === SYS_APPROVAL_REQUEST_OBJECT ? reportRecordRead : null}>
    <div ref={setPageRootEl} className="h-full bg-background overflow-hidden flex flex-col relative" data-record-page-root="">
      {pageBar}
      {/* In a pane, the record's ⊟ goes into the pane's own top bar. */}
      {embedded && paneBar && <RecordPaneBarToggles>{panelToggles}</RecordPaneBarToggles>}
      {/* On a print page the shared chrome joins the print chrome row below,
          so the row's buttons are not drawn under it. On the page it sits
          under the top bar, where it sat before the bar. */}
      {!pageDeclaresPrint && (
        <div
          className={cn(
            'absolute end-2 sm:end-4 z-50 flex items-center gap-2',
            // Under a phone's one 44 px bar row; in a pane, over the page's
            // top-right corner, level with its first row (objectstack#35745).
            pageBar
              ? 'top-12'
              : headerBarForRecord
                ? 'top-3'
                : 'top-2 sm:top-4',
          )}
        >
          {sharedChrome}
        </div>
      )}
      <SyncedRecordNote managedBy={(objectDef as any)?.managedBy} />
      {writesWithheld && <RecordReadBasisNote />}

      <RecordContextProvider
        objectName={objectName!}
        recordId={pureRecordId}
        data={readablePageRecord}
        provisionalData={provisionalRecord}
        // objectstack#39376 — the page's blocks read the object here (a
        // `{ group }` section takes its label and members from it), so under
        // the design mode they draw the staged field layout; elsewhere this
        // is `objectDef` itself.
        objectSchema={tabsObjectDef}
        dataSource={dataSource}
        embedded={embedded}
        refresh={headerRefresh}
        reread={headerReread}
        headerSystemActions={headerSystemActions}
        objectLabelNote={inSetupApp ? managedByNote ?? undefined : undefined}
        // objectstack#36246 — the record's favorite star beside its name, in
        // every face `page:header` draws (the page's bar, a drawer or pane,
        // a phone's header): hollow until the record is a favorite, filled
        // once it is, one press to toggle.
        isFavorite={isRecordFavorite}
        onToggleFavorite={favoriteRecord ? handleToggleRecordFavorite : undefined}
        favoriteElsewhere={recordFavoriteElsewhere}
      >
        {/* objectui#2407 P2 — ONE record-level inline-edit session spanning
            the highlights strip AND the details body (both descend from this
            provider), committed together by the single <InlineEditSaveBar>
            below. `canEdit` carries the object-lifecycle / permission gate
            AND the approval lock (objectui#2572 item 2): a locked record
            hides the pencil affordances and no-ops `enter()`, so users can't
            type into a draft that Save would reject with RECORD_LOCKED.
            `locked` surfaces the approval lock as its own signal so the
            DetailView approval band renders from the SAME dual-source
            `approvalLocked` that gated `canEdit` — engaging even on backends
            that track the lock via approval requests only and never
            materialize an `approval_status` field (objectui#2618).
            `approvalPending` rides alongside it so a node that declares
            `lockRecord: false` still shows its band and recall button while
            leaving the record editable (objectui#2902).

            objectui#4213 — the object's per-record `userActions.edit` predicate
            joins the SAME conjunction, and joins it exactly where
            `approvalLocked` already sits. This expression mirrors the header's
            `sys_edit` gate on purpose (the header CTA and the body pencils are
            one edit affordance in two places), so folding the predicate into
            only one of them would re-create, inside a single file, precisely
            the header-vs-row asymmetry #4213 is about: Edit gone from the
            header while double-click still opened a draft the object says this
            record may not have. `disabledWhen` suppresses the pencils for the
            same reason `approvalLocked` does — a draft Save would reject.
            `editLockedByState` (objectstack#32756) joins for the same
            mirror: a record whose state locks every field has no pencil. */}
        <RecordWritesWithheldContext.Provider value={writesWithheld}>
        <RecordChangesScope unsavedMessage={t('form.unsavedChanges')}>
        <OpenRowEditsContext.Provider value={rowEdits}>
        <RelatedReadersContext.Provider value={relatedReaders}>
        <InlineEditProvider
          canEdit={
            resolveRecordHeaderActionGates(objectDef, perms).edit
            && recordWriteAllowed
            && !recordWriteChecking
            && !approvalLocked
            && !recordClosed
            && editVisible
            && !editDisabledByPredicate
            && !editLockedByState
            && designModeRefusal === null
            && !writesWithheld
          }
          // ADR-0162 — a record both closed and held reads as closed: the band
          // keeps the approval's status, and the closed chip names the lock.
          locked={approvalLocked && !recordClosed}
          approvalPending={approvalPending}
          approvalReadAnswered={approvals.answered}
          approvalProgress={approvalProgress}
          approvalIsSubmitter={approvalIsSubmitter}
          approvalRecallDrawnByHost={approvalRecallDrawnByHost}
          // objectstack#35593 — a header drawing the approval's group draws
          // its tag too, which names the lock; the band drops its badge.
          approvalTagDrawnByHost={approvalGroupHosts > 0}
          lockedReason={t('detail.lockedTooltip', {
            defaultValue: 'This record has a pending approval request; editing is locked',
          })}
        >
        <InlineEditUploadGateProvider>
        <RecordFormOpenerContext.Provider value={recordFormOpener}>
        <AttachmentLinkContext.Provider value={attachmentLink}>
        <RecordNotEditableContext.Provider value={recordWriteAllowed && !writesWithheld ? null : recordRef(objectName!, pureRecordId!)}>
        <RecordEditStateController
          active={recordEditState}
          onExit={exitRecordEditState}
          controlRef={recordEditControlRef}
          enterRef={recordEditEnterRef}
          onEnter={enterRecordEditState}
          discardInlineTitle={t('form.discardTitle', { defaultValue: 'Discard changes?' })}
          discardInlineMessage={t('detail.discardInlineEditsMessage', {
            defaultValue: 'You have unsaved changes to this record\'s fields. Discard them to edit the whole record, or keep editing and save them first.',
          })}
          discardLabel={t('form.discard', { defaultValue: 'Discard' })}
          keepEditingLabel={t('form.keepEditing', { defaultValue: 'Keep editing' })}
          onSavingChange={setRecordEditSaving}
          onUploadingChange={setRecordEditUploading}
          onSaveLabelChange={setRecordEditSaveLabel}
          onEditHeldChange={setRecordEditHeld}
          dataSource={dataSource}
          objectName={objectName}
          recordId={pureRecordId}
          refresh={notifyRecordChanged}
          bodyTableIds={bodyTableIds}
          bodyTablesEditable={bodyTablesEditable}
          bodyTablesReadOnly={bodyTableIds.size > 0 && !bodyTablesEditable}
          readOnlyNotice={t('detail.bodyTablesReadOnlyBulk')}
          unsavedMessage={t('form.unsavedChanges')}
          untouchedNotSaved={(count) => t('form.lineItems.untouchedNotSaved', { count })}
        >
        <HighlightFieldsProvider>
        <DiscussionContextProvider
          items={feedItems as any}
          loading={feedLoading}
          activityDenied={activityVerdict === 'refused'}
          commentsDenied={commentsVerdict === 'refused'}
          activityFailed={activityVerdict === 'failed'}
          // A read the row budget declined could not be loaded either; it
          // offers no Retry, which would send the same read.
          commentsFailed={commentsVerdict === 'failed' || commentsVerdict === 'declined'}
          onRetryFeed={activityVerdict === 'failed' || commentsVerdict === 'failed' ? handleRetryFeed : undefined}
          // The comment writes and the two record verdicts, each handed out by
          // the discussion unit only where its grant allows it (objectui#12082).
          // objectstack#27055: the timeline stream is a `record:activity`,
          // which feeds-off does not strip, so `enable.feeds: false` withholds
          // the comment writes here and the stream shows activity and changes alone.
          onAddComment={discussion.onAddComment as any}
          onAddReply={discussion.onAddReply as any}
          onEditComment={discussion.onEditComment}
          onDeleteComment={discussion.onDeleteComment}
          ownCommentDeletesOnly={discussion.ownCommentDeletesOnly}
          onResolveComment={discussion.onResolveComment}
          moderatesComments={discussion.moderatesComments}
          updatesOthersComments={discussion.updatesOthersComments}
          onToggleReaction={discussion.onToggleReaction as any}
          mentionSuggestions={mentionSuggestions}
          onMentionSuggestionsWanted={wantMentionSuggestions}
        >
        {/* objectstack#27055 — the field changes of the timeline stream,
            for the synthesized page's `record:activity`; on an assigned page,
            for its feed blocks (objectstack#33996). */}
        <RecordCommentsInPanelContext.Provider value={streamGivesUpComments}>
        <RecordFieldChangesContext.Provider value={timelineFieldChanges}>
        {/* objectstack#30074 — whether this record shows its field history
            (objectstack#30344: to this reader, whose audit read answered):
            the stream offers its 变更 chip only while it does. */}
        <RecordFieldHistoryContext.Provider value={fieldHistoryShown}>
        {/* objectstack#28737 — the whole stream's count, for the 动态 panel,
            its tab and the tab row's probe. */}
        <RecordTimelineTotalContext.Provider value={assignedPage ? null : timelineTotal}>
        {/* objectstack#35723 — the stream's 「看审批」 on an approval entry. */}
        <RecordViewApprovalsContext.Provider value={viewApprovals}>
        {/* No `approval` handler in the set below (objectui#3055): the record
            page has no bespoke approval action TYPE any more. A decision is an
            ordinary `type:'api'` action declared on `sys_approval_request` and
            run by the shared runtime the decision bar mounts.
            `org` is the spec-declared `${ctx.org.*}` scope. This provider
            shadows the shell runtime's for every action on the record page, so
            it carries the same `actionContextOrg` projection, or
            `${ctx.org.id}` interpolates empty here (objectui#10918). */}
        <ActionProvider
          context={{
            record: pageRecord || {},
            // The page's own id, known from its address before the record's
            // read answers: `${ctx.recordId}` in a target is it from the first
            // moment (objectstack#44417).
            recordId: pureRecordId,
            // Present only while `record` is not this page's record: the read
            // has not answered, or a step to another record still shows the
            // one left behind. The runner then opens no target that reads a
            // field of the record (`readsPendingRecord`). It leaves in the
            // render the record lands in, so it adds no runner build.
            ...(pageRecord && pageRecordFor === `${objectName}:${pureRecordId}` ? {} : { recordPending: true }),
            objectName,
            // This object's field definitions, published beside `objectName`
            // (objectui#11122): the runner's `operation: 'update'` Undo capture
            // reads them to capture a relation `$expand` filled as its stored id.
            ...(objectDef?.fields ? { objectFields: objectDef.fields } : {}),
            // Its declared actions (objectui#13022): the same capture reads the
            // `patch` of the declaration an update action's `name` names,
            // which is what the platform action route writes.
            ...(Array.isArray(objectDef?.actions) ? { objectActions: objectDef.actions } : {}),
            user: currentUser,
            // The server's origin, as the shell runtime passes it: without it
            // a link to the server opens on the Console's origin when the two
            // differ (objectstack#46231).
            apiBase: import.meta.env.VITE_SERVER_URL || '',
            org: actionContextOrg(activeOrganization),
          }}
          onConfirm={confirmHandler}
          onToast={toastHandler}
          onNavigate={navigateHandler}
          onParamCollection={paramCollectionHandler}
          onResultDialog={resultDialogHandler}
          onModal={modalHandler}
          handlers={{ api: apiActionHandler, flow: flowHandler, script: serverActionHandler, modal: modalActionHandler }}
        >
          {/* The readers this page's own actions ask to read again (see
              `elementApiReread`). Nested inside a `PageView`, this scope
              shadows the page's: an action run here asks only these. */}
          <ElementApiRereadScope reread={elementApiReread}>
          <div className="relative flex-1 overflow-hidden flex flex-row">
            {/* objectstack#35745, objectstack#39987 — no top and no side
                padding here: the record page under it pads its own
                (`RecordPageColumns`, the `page` root), so the tab row sits
                12px under the header and the body one padding in from the
                main column, instead of inside two paddings stacked. What
                else this scroller hosts takes the page's inset. */}
            <div ref={setPageScrollerEl} className="flex-1 overflow-auto pb-3 sm:pb-4 lg:pb-6 scroll-pb-48">
              {/* objectui#12906 — the print page's screen-only chrome. A page
                  that declares `print` holds only the printable component
                  types, and `page:header` is not one of them, so the record's
                  header actions have no block to draw them on such a page.
                  This row draws them: the object's declared `record` / `record_page` actions and the system set the
                  `RecordContextProvider` above hands over (Edit / Share /
                  Delete), through `PageHeaderActions`, the ONE resolver
                  `page:header` draws them with, so each is gated, ordered,
                  folded and dispatched exactly as on any other record page.
                  The row sits outside the print page's root, as the Print
                  button beside it does, so the print stylesheet hides it on
                  paper by the same rule (objectui#11958). A page without
                  `print` draws none of it and keeps its own `page:header`. */}
              {pageDeclaresPrint && (
                <div
                  className={cn('mb-4 mt-3 flex flex-wrap items-center justify-end gap-2', pageAppendInset)}
                  data-record-print-chrome=""
                >
                  {sharedChrome}
                  <PageHeaderActions actions={synthParts.headerActions} />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="gap-1.5"
                    onClick={() => window.print()}
                    aria-label={`${t('list.print')}: ${printHint}`}
                    title={printHint}
                    data-testid="record-print-button"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">{t('list.print')}</span>
                  </Button>
                </div>
              )}
              {/* The pending approval's DECISION ACTIONS (objectui#3055) are no
                  band of their own any more (objectstack#35593): they are the
                  record header's ONE button group (`recordHeaderState` above),
                  in the page's top bar, in a pane's bar, or in a phone's bottom
                  bar. The step, the submitter and the tally the band's status
                  line named are the approvals panel's to show until the
                  审批 tab takes them.

                  The band below is the fallback for a page whose layout has
                  no `page:header` to draw the group in: no header hosts it
                  (`approvalGroupHosts`), so the decisions keep the band they
                  had (objectstack#34361 ruling A), with remind left to the
                  approvals panel. A header that mounts takes them over in
                  its layout effect, before the page paints. */}
              {approvalBarMounted && approvalGroupHosts === 0 && (
                <DeclaredActionsBar
                  className={cn('mb-4 mt-3', pageAppendInset)}
                  objectName={SYS_APPROVAL_REQUEST_OBJECT}
                  record={approvals.pendingRequest}
                  location={RECORD_APPROVAL_ACTION_LOCATION}
                  exclude={[...RECORD_APPROVAL_EXCLUDED_ACTIONS]}
                  onDone={handleApprovalActionDone}
                  foldOverrides
                  foldDecisions
                  requireRejectReason
                  onDrawnActionsChange={setApprovalBandDrawn}
                />
              )}
              {/* objectstack#27058 — on a phone the header's actions are drawn
                  into the bottom bar below, and the default page's header
                  takes its subtitle from the declared text highlights. */}
              <PageHeaderPhoneContext.Provider
                value={phonePage ? { actionBar: phoneActionBarEl, more: phoneMoreEl, subtitle: phoneHeader?.subtitle || undefined } : null}
              >
              <RelatedRecordActionsBridge
                appName={appName}
                objects={objects}
                dataSource={dataSource}
                parentObjectName={objectName}
                parentRecordId={pureRecordId ?? undefined}
                parentTitle={recordTitle}
                /* [#4646] The related-list toolbars under this page evaluate
                   their child objects' `userActions.create` predicates against
                   THIS record — the spec's "record in scope where the toolbar
                   renders". Same record and same field definitions the header's
                   edit/delete predicates above are evaluated against, so one
                   page cannot hold two answers to "is this record frozen". */
                parentRecord={pageRecord}
                parentObjectFields={predicateFields}
                /* objectstack#35599, ruling A (「一起锁」) — while an approval
                   locks this record, or it is closed (ADR-0162 D3: a closed
                   record's master-detail lines are closed with it), its
                   master-detail children draw no New, Edit or Delete: the
                   server refuses each RECORD_LOCKED. */
                serve={approvalLocked || recordClosed || writesWithheld || recordWriteVerdict === false
                  ? (bridge) => {
                    const served = approvalLocked || recordClosed
                      ? withDetailWritesWithheld(bridge, (child, fk) => isMasterDetailChild(objects, objectName, child, fk))
                      // objectstack#47355 — not this reader's to edit.
                      : recordWriteVerdict === false
                        ? withReadOnlyMasterDetails(bridge, objects, objectName, pureRecordId)
                        : bridge;
                    // objectstack#46763 — open to them only while an approval step waits.
                    return writesWithheld ? withRecordWritesWithheld(served, objects, objectName, pureRecordId) : served;
                  }
                  : undefined}
              >
                <RecordPageShortcuts
                  actions={recordActions}
                  recordId={pureRecordId}
                  relations={childRelations}
                  objects={objects}
                  editing={recordEditState}
                />
                {/* objectstack#26678 / objectstack#27524 — the synthesized
                    page's blocks laid out by its width; `?tab=` addresses a
                    strip, so it is read only where the page is drawn as one.
                    Nothing is drawn while the tier is unmeasured (one
                    unpainted commit). */}
                {pageColumns && recordPageTier ? (
                  // A record drawn with no top bar of its own (a host's plain
                  // overlay, not the console's pane) keeps its ⊟ at the end of
                  // the header's action row.
                  <PageHeaderTrailingContext.Provider
                    value={embedded && !paneBar && panelToggles ? panelToggles : null}
                  >
                  {citedFieldTab && citedSectionKey && (
                    <OpenCitedFieldTab tab={citedFieldTab} citation={citedSectionKey} open={openEnlargedRelated} />
                  )}
                  <RecordPageColumns
                    tier={recordPageTier}
                    columns={pageColumns}
                    // objectstack#35890 — a full page pins its details left
                    // beside the other tabs when it has room; a drawer or pane
                    // keeps them as its first tab.
                    fullPage={!embedded}
                    // ADR-0085 (Note of 2026-11-27) — the object's one
                    // declared layout switch, read by the desktop full page
                    // alone: `false` keeps it unpinned, its fields laid out by
                    // width. A phone keeps its one-column field list.
                    pinOverview={phonePage ? undefined : objectDef?.pinOverview}
                    detailsWidth={detailsWidth}
                    onDetailsWidthChange={setDetailsWidth}
                    onShownTabChange={reportShownRecordTab}
                    // objectstack#36499, objectstack#36737 — the design
                    // mode's tab editor previews the default order, the
                    // reader's own arrangement set aside.
                    relatedArrangement={tabsConfig.active ? EMPTY_RELATED_ARRANGEMENT : relatedArrangement}
                    onRelatedArrangementChange={tabsConfig.active ? ignoreArrangementChange : setRelatedArrangement}
                    tabRowEditor={tabsConfig.editor ?? undefined}
                    enlargedRelated={enlargedRelatedParam}
                    onEnlargeRelated={openEnlargedRelated}
                    onCloseEnlargedRelated={closeEnlargedRelated}
                    relatedFieldsOf={childFieldsOf}
                    footer={
                      <RecordMetaFooter
                        data={readablePageRecord}
                        objectSchema={objectDef}
                        objectName={objectName}
                        drawnHighlightFields={drawnHighlightFields}
                      />
                    }
                  />
                  </PageHeaderTrailingContext.Provider>
                ) : pageColumns ? null : (
                  // objectstack#27055 — a synthesized page whose strip cannot
                  // be laid out keeps the record page v3 face as its tab strip
                  // (frameless sections, the highlight grid); an authored page
                  // keeps its own face. Every `record:details` body, authored
                  // or not, draws the empty-sections line (objectstack#35019).
                  //
                  // objectstack#35595 — the approval and the attachments a page
                  // does not place go into its tab strip, as the 审批 and 附件
                  // tabs (`withFallbackRecordTabs`), not the page's foot; and
                  // however many details nodes it places, it draws ONE approval
                  // band (`ApprovalBandOnceScope`, objectstack#35483,
                  // objectstack#35484).
                  <DefaultRecordPageContext.Provider value={!assignedPage && !namedPageBlocked}>
                    <RecordBodyTablesContext.Provider value={bodyTableIds}>
                      {/* A page drawn as its strip is drawn as written: the
                          reader's arrangement belongs to the right column and
                          the tab row (objectstack#27524). */}
                      <ApprovalBandOnceScope>
                        <SchemaRenderer key={linkGeneration} schema={withPageTabsUrlSync(fallbackTabs.page, { defaultTab: activeTabParam, onTabChange: handleTabChange }) as any} />
                      </ApprovalBandOnceScope>
                    </RecordBodyTablesContext.Provider>
                  </DefaultRecordPageContext.Provider>
                )}
              </RelatedRecordActionsBridge>
              </PageHeaderPhoneContext.Provider>
              {/* Approval visibility fallback (objectui#3461) — synthesized
                  pages surface approvals as a TAB (`record:approvals` via
                  buildDefaultTabs); this bottom append fires only for
                  AUTHORED pages that don't place the node, so the read-gated
                  approval story is never lost to a custom layout. Renders
                  nothing when the record has no requests. */}
              {pureRecordId && !hasApprovalsNode && !fallbackTabs.approvals && (
                <RecordApprovalsPanel
                  className={cn('mt-6', pageAppendInset)}
                  approvals={approvals}
                  currentUserId={user?.id}
                />
              )}
              {/* Generic Attachments panel (objectstack-ai/objectstack#2727) — opt-in via
                  `enable.files: true`; the server rejects attachments
                  targeting any other object (403 FILES_DISABLED).
                  Fallback only: synthesized pages already place a
                  `record:attachments` node beside the discussion feed
                  (objectstack#4358), so this bottom append fires only for
                  authored pages that omit the panel. */}
              {filesEnabled && !hasAttachments && pureRecordId && !fallbackTabs.attachments && (
                <div
                  className={cn('mt-6', pageAppendInset)}
                  ref={setAttachmentsFallbackEl}
                  data-record-attachments-fallback=""
                >
                  <RecordAttachmentsPanel
                    objectName={objectName!}
                    recordId={pureRecordId}
                    // Withheld until the panel scrolls into view
                    // (objectui#13010, `attachmentsFallbackShown` above).
                    dataSource={attachmentsFallbackShown ? dataSource : undefined}
                    currentUserId={currentUser?.id}
                  />
                </div>
              )}
              {/* The record's provenance footer, ONCE for the page
                  (objectui#12307). A `record:details` node that reads this
                  page's record no longer draws its own, so a page with two
                  nodes shows one line and a node whose sections are all
                  hidden draws nothing. Placed at the page foot, after the
                  page tree and the bottom appends above, the way this host
                  already places its page-level additions; it is the record's,
                  so it does not move with the active tab. `readablePageRecord`
                  is the row every block on the page reads, and the footer
                  renders nothing when the record carries no audit field. */}
              {/* A laid-out page draws it at the details' foot (objectstack#26678). */}
              {!pageColumns && (
                <DefaultRecordPageContext.Provider value={!assignedPage && !namedPageBlocked}>
                  <RecordMetaFooter
                    className={RECORD_PAGE_APPEND_INSET}
                    data={readablePageRecord}
                    objectSchema={objectDef}
                    objectName={objectName}
                    drawnHighlightFields={drawnHighlightFields}
                  />
                </DefaultRecordPageContext.Provider>
              )}
              {/* Record-level inline-edit Save/Cancel bar (objectui#2407 P2) —
                  commits the whole draft (highlights + body) in ONE atomic OCC
                  update; renders (sticky) only while editing. */}
              {/* objectstack#35599 — the edit state saves through the header's
                  Save (`RecordEditStateController`), so the bar stands down. */}
              {!recordEditState && <InlineEditSaveBar
                className={pageBarInset}
                dataSource={dataSource}
                objectName={objectName}
                recordId={pureRecordId}
                data={pageRecord}
                refresh={notifyRecordChanged}
                fieldLabelFor={(name: string) => (objectDef as any)?.fields?.[name]?.label || fieldLabel(objectName || '', name, name)}
                locked={approvalLocked || recordClosed}
                lockedHint={recordClosed ? closedLockReason : t('detail.lockedTooltip', {
                  defaultValue: 'This record has a pending approval request; editing is locked',
                })}
              />}
            </div>
            {/* objectstack#36075 — the record's comment panel: beside the
                record (which gives it the width), or over it. */}
            {/* objectstack#36076 — the phone's comment page, over the record. */}
            {commentsPageOpen && (
              <CommentsPage
                threadId={commentsPageThread}
                focusCommentId={commentsLinkComment}
                onOpenThread={openCommentsPage}
                onBack={leaveCommentsPage}
                backLabel={recordCrumbName}
                onEngage={discussion.engageComments}
              />
            )}
            {commentsOpen && (
              <RecordCommentsAside
                placement={commentsPlacement}
                onClose={() => setCommentsOpen(false)}
                focusThreadId={commentsLinkThread}
                focusCommentId={commentsLinkComment}
                onEngage={discussion.engageComments}
              />
            )}
            <MetadataPanel
              open={showDebug}
              sections={[{ title: 'Page Schema', data: renderedPage }]}
            />
          </div>
          {/* objectstack#27058, Target 7 — the phone's bottom action bar: the
              header's action row in its bar face (the primary action and one
              more; the `⋯` is in the top bar, objectstack#36151), at the foot
              of the page above the safe area, so the body ends where the bar
              starts. Empty, it is not drawn, and the body runs to the foot. */}
          {phonePage && (
            <div
              ref={setPhoneActionBarEl}
              className="flex shrink-0 flex-col gap-2 border-t bg-background px-4 pt-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] empty:hidden [&:has(>[role=toolbar]:empty)]:hidden"
              data-record-action-bar=""
            >
              {recordEditState && <RecordEditUploadNotice face="bar" />}
            </div>
          )}
          {modalElement}
          </ElementApiRereadScope>
        </ActionProvider>
        </RecordViewApprovalsContext.Provider>
        </RecordTimelineTotalContext.Provider>
        </RecordFieldHistoryContext.Provider>
        </RecordFieldChangesContext.Provider>
        </RecordCommentsInPanelContext.Provider>
        </DiscussionContextProvider>
        </HighlightFieldsProvider>
        </RecordEditStateController>
        </RecordNotEditableContext.Provider>
        </AttachmentLinkContext.Provider>
        </RecordFormOpenerContext.Provider>
        </InlineEditUploadGateProvider>
        </InlineEditProvider>
        </RelatedReadersContext.Provider>
        </OpenRowEditsContext.Provider>
        </RecordChangesScope>
        </RecordWritesWithheldContext.Provider>
      </RecordContextProvider>

      {/* Action Confirm Dialog */}
      <ActionConfirmDialog
        state={confirmState}
        onOpenChange={(open) => {
          if (!open) setConfirmState(s => ({ ...s, open: false }));
        }}
      />

      {/* Action Param Collection Dialog.

          The close is field-preserving and that is load-bearing, not incidental:
          Radix holds the dialog mounted through its 200ms exit animation, so
          whatever this writes is what the user watches fade out. This side was
          already correct; `useConsoleActionRuntime` — the second runtime mounted
          into this same dialog — was the one that blanked, and objectui#6431
          converged it onto this shape. The measurement and the full rationale
          live at that close site; the parity is pinned by
          `RecordDetailView.paramRuntimeParity-6431.test.tsx`. */}
      <ActionParamDialog
        state={paramState}
        onOpenChange={(open) => {
          if (!open) setParamState(s => ({ ...s, open: false }));
        }}
      />

      {/* objectstack#35403 — the Change Owner dialog the header's action opens. */}
      {changeOwnerOffer.offered && objectDef && pageRecord && (
        <ChangeOwnerDialog
          open={changeOwnerOpen}
          onOpenChange={setChangeOwnerOpen}
          objectDef={objectDef as any}
          records={[{ ...pageRecord, id: pureRecordId }]}
        />
      )}

      {/* objectstack#44086 — the dialog Move to Another Company opens. */}
      {moveCompanyOffer.offered && objectDef && pageRecord && (
        <MoveCompanyDialog
          open={moveCompanyOpen}
          onOpenChange={setMoveCompanyOpen}
          objectDef={objectDef as any}
          records={[{ ...pageRecord, id: pureRecordId }]}
        />
      )}

      {/* Action Result Reveal Dialog */}
      <ActionResultDialog
        state={resultDialogState}
        onAcknowledge={() => {
          resultDialogState.resolve?.();
          setResultDialogState({ open: false });
        }}
      />
      {/* The screen flow dialog is not drawn here: `withScreenFlow` below
          draws it beside the page (objectstack#36951). */}
      <FlowRefusalNotice
        state={flowRefusal}
        onClose={() => setFlowRefusal(s => ({ ...s, open: false }))}
      />
    </div>
    </RecordReadReportContext.Provider>
    </RecordHeaderStateContext.Provider>
    </RecordHeaderBarContext.Provider>
    </RelatedListConditionsSlotContext.Provider>
    </ServerReadScope>
    </DesignModeRecords>
    </AdapterCtx.Provider>
  );
  // A drawer draws this view embedded and is its own host. A page is the host
  // of the drawer its related rows and lookups open over it
  // (objectstack#26679): the same in-place stack, drawn by this same view.
  // In a drawer, the record ↑ ↓ shows next has its related counts warmed
  // once this one has loaded (objectstack#27056, Target 4). An open that asks
  // the record page payload from an adapter that prefetches it asks that
  // record's whole payload instead (above), so the counts are not asked twice
  // (objectstack#27627). An open that asks no payload (an approval request's,
  // objectstack#28546) keeps the warm-up.
  if (embedded) {
    return withScreenFlow(
      <>
        {pageTree}
        {recordPagePlan && typeof dataSource?.prefetchRecordPage === 'function' ? null : (
          <PrefetchUpcomingRelatedCounts
            page={renderedPage}
            objectName={objectName}
            dataSource={dataSource}
            fieldsOf={childFieldsOf}
            ready={pageRecordStatus === 'loaded'}
          />
        )}
      </>
    );
  }
  // A phone has no drawer (objectstack#27058): a related row or a lookup
  // pushes its record as a page instead (`RelatedRecordActionsBridge`).
  if (phonePage) return withScreenFlow(pageTree);
  return withScreenFlow(
    <RecordPageDrawerHost
      appName={appName}
      objects={objects}
      pageObjectName={objectName}
      pageRecordId={pureRecordId ?? undefined}
      pageTitle={recordTitle}
      renderRecord={(level) => (
        <RecordDetailView
          dataSource={hostDataSource}
          objects={objects}
          onEdit={onEdit}
          objectNameOverride={level.objectName}
          recordIdOverride={level.recordId}
          embedded
        />
      )}
    >
      {pageTree}
    </RecordPageDrawerHost>,
  );
}

/**
 * objectstack#35595 — a page drawn as written (an authored page, or a
 * synthesized one whose strip cannot be laid out) that does not place the
 * record's approval or attachments panel gets them as tabs of its FIRST
 * `page:tabs` strip — 「附件」 then 「审批」, after its own tabs — instead of
 * at the page's foot. A page with no strip keeps the foot (there is nowhere
 * else to put them). Returns the page unchanged, by reference, when it adds
 * nothing, and says which tab it added.
 */
export function withFallbackRecordTabs(
  page: any,
  add: { approvals: Record<string, unknown> | null; attachments: boolean },
): { page: any; approvals: boolean; attachments: boolean } {
  const none = { page, approvals: false, attachments: false };
  if (!add.approvals && !add.attachments) return none;
  const extra = (): any[] => [
    ...(add.attachments
      ? [{ label: 'Attachments', value: 'attachments', children: [{ type: 'record:attachments', properties: {} }] }]
      : []),
    ...(add.approvals
      ? [{ label: 'Approvals', value: 'approvals', children: [{ type: 'record:approvals', properties: add.approvals }] }]
      : []),
  ];
  let placed = false;
  const visit = (node: any): any => {
    if (placed || !node || typeof node !== 'object') return node;
    if (Array.isArray(node)) {
      let changed = false;
      const next = node.map((child) => {
        const out = visit(child);
        if (out !== child) changed = true;
        return out;
      });
      return changed ? next : node;
    }
    if (node.type === 'page:tabs') {
      const items = node.properties?.items ?? node.items;
      if (!Array.isArray(items)) return node;
      placed = true;
      const nextItems = [...items, ...extra()];
      return node.properties?.items
        ? { ...node, properties: { ...node.properties, items: nextItems } }
        : { ...node, items: nextItems };
    }
    let out = node;
    for (const key of ['regions', 'components', 'children'] as const) {
      const value = node[key];
      if (value === undefined) continue;
      const next = visit(value);
      if (next !== value) out = { ...out, [key]: next };
      if (placed) break;
    }
    return out;
  };
  const next = visit(page);
  return placed ? { page: next, approvals: !!add.approvals, attachments: add.attachments } : none;
}
