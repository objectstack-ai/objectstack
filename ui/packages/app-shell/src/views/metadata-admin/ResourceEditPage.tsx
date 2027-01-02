// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * MetadataResourceEditPage — generic AutoForm-driven editor (Phase 3c).
 *
 * What it does:
 *   1. Fetches the layered view (`GET /meta/:type/:name/layers`) so the user
 *      sees code vs overlay vs effective.
 *   2. Renders a SchemaForm against the JSONSchema in the type's
 *      `/meta/types` registry row.
 *   3. Save → the item's draft PUT, then that one item's publish, so a
 *      Save takes effect at once (objectstack#36902), with automatic
 *      destructive-change handling: a 409 `destructive_change` response
 *      opens a confirmation dialog listing the issues, and on confirm we
 *      retry with `?force=true`.
 *   4. Reset overlay → DELETE (overlay only).
 *   5. References tab → calls `client.references()` and lists
 *      back-pointers so admins know what will break before deleting.
 *
 * Works for any of the 27 metadata types — bespoke editors (Object,
 * Field, View, Permission Matrix) opt out by registering a custom
 * EditPage via `registerMetadataResource()`.
 */

import * as React from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useNavSelDeepLink } from './useNavSelDeepLink.js';
import {
  Save,
  RotateCcw,
  Trash2,
  Loader2,
  AlertTriangle,
  GitCompareArrows,
  Eye,
  Pencil,
  X,
  PanelRightClose,
  PanelRightOpen,
  Maximize2,
  Minimize2,
  MousePointer2,
  SlidersHorizontal,
  FileCode2,
  Send,
  Lock,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@object-ui/components';
import { Badge } from '@object-ui/components';
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@object-ui/components';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@object-ui/components';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@object-ui/components';
import type {
  MetadataLayered,
  MetadataLockState,
} from '@object-ui/data-objectstack';
// The ONE draft-envelope reader (objectui#8181). Its docblock carries the
// read-decoration contract objectui#7603 established here; it was hoisted so
// the three sibling copies could stop re-deriving it.
import { extractDraftBody, formatMetadataError, readDraftChanges, type DraftChange, type MetadataClient } from '@object-ui/data-objectstack';
import { PageShell, WritabilityBadge, defaultReadOnlyHint } from './PageShell.js';
import { ResourceDetailHeader } from './ResourceDetailHeader.js';
import { useCodePageHeld } from '../../layout/DesignModePageHold.js';
import { AppDesignModeBanner, useAppDesignModeTarget } from './AppDesignModeLink.js';
import {
  PackagedItemReadOnlyBanner,
  packagedItemReadOnlyOwner,
  usePackagedItemReadOnlyReason,
} from './packagedItemReadOnly.js';
import { PAGE_HEADER_MARK, PackagedItemCustomizationMark, servedCustomizationOf } from '../PackagedItemCustomizationMark.js';
import {
  ItemToolTabPanel,
  ItemToolTabStrip,
  offeredItemToolTabs,
  useItemToolTab,
  type ItemTabId,
} from '../item-tools/ItemToolTabs.js';
import { hasItemTypeTabs, useItemTypeTabs } from '../item-tools/itemTypeTabs.js';
import { registerBuiltinItemTypeTabs } from './builtin-item-type-tabs.js';
import { MetadataTypeActions } from './MetadataTypeActions.js';
import { computeDraftChangeCount } from './DraftReviewPanel.js';
import { DraftReviewSheet } from './DraftReviewSheet.js';
import { useDraftReviewArrival } from './useDraftReviewArrival.js';
import {
  DRAWER_METADATA_ID_SCOPE,
  type SchemaFormIssue,
} from './SchemaForm.js';
import { ResourceDetailsForm, readItemPath } from './ResourceDetailsForm.js';
import {
  collectPageComponentIds,
  formDeclaresWidget,
  type ObjectActionOption,
  type ObjectFieldOption,
  type RegistryItemOption,
  type WidgetContext,
} from './widgets.js';
import {
  conditionScopeForMetadataType,
  conditionRootsForMetadataType,
  conditionSubjectsForMetadataType,
} from './conditionScope.js';
import { mapLoaded, usePickerLoad } from './loadState.js';
import { fetchStoreRetrieval, type KnowledgeStoreRetrieval } from './knowledgeRetrieval.js';
import { loadAgentSkillCatalog, type AgentSkillCatalog } from './agentSkillCatalog.js';
import { useCapabilityAudienceLoader } from './useCapabilityAudienceLoader.js';
import {
  useMetadataClient,
  useMetadataTypes,
  type RichMetadataTypeEntry,
} from './useMetadata.js';
// objectui#11773 — the draft save's optimistic-concurrency guard and its dialog.
import {
  draftReceiptVersion,
  isDraftVersionConflict,
  isPublishConflictKeptEditing,
  publishedBasis,
  publishedPinOf,
  readDraftForSave,
  useDraftSaveGuard,
  loadDraftPinSchemas,
  type PublishedBasis,
} from './DraftConflictDialog.js';
import { settleDraftRead } from './draftVersionGuard.js';
import { usePackageCreateAsk } from './PackageCreateAsk.js';
// objectstack#36902 — Save takes effect at once; the AI draft's notice is the designers'.
import { isAiDraft, publishDetailSave, type DetailPublishOutcome } from './detailSaveAtOnce.js';
import { watchingAdvisories, withHeldSaveAdvisories } from '../../providers/saveAdvisoryToast.js';
import { agentSaveRefusalSentence } from './agentSaveRefusal.js';
import { AgentPlanNotice, agentPlanSentence, isTypeWithheldByPlan } from './AgentPlanUpgrade.js';
import { StudioAiDraftNotice, aiDraftDiscardConfirmUnsaved } from '../studio-design/StudioAiDraftNotice.js';
import {
  forceLifts,
  isOutsidePackageRule,
  outsidePackageUse,
  publishFailureOf,
  publishRefusal,
  type StudioRefusal,
} from '../studio-design/metadataError.js';
import { publishCreated, STUDIO_SAVE_TOAST_ID } from '../studio-design/studioSaveBar.js';
import { useObjectTranslation, useReloadAppTranslations } from '@object-ui/i18n';
import { holdsTexts, useHeldEdits, useHeldTextNote } from '../ownItemTexts.js';
import { emitMetadataRefresh, subscribeMetadataRefresh } from '../../assistant/assistantBus.js';
// objectstack#29148 — the one strip a Studio editor draws for a refused draft read.
import { OwnTextsUnread } from '../OwnTextsUnread.js';
import { StudioRefusalStrip } from '../studio-design/StudioRefusalStrip.js';
import { OutsidePackageRemedy } from '../studio-design/OutsidePackageRemedy.js';
import {
  BUNDLE_MEMBER_PARAM,
  bundleMemberOf,
  getMetadataResource,
  resolveResourceConfig,
  listAnchorsFor,
} from './registry.js';
import { useCreateDerive, deriveDefaultCreateFields } from './createDerive.js';
import { RelatedPanel, type RelatedTarget } from './RelatedPanel.js';
import { MetadataDetailDrawer } from './MetadataDetailDrawer.js';
import { useReferencesScan } from '../item-tools/ReferencesPanel.js';
import {
  getMetadataPreview,
  useRegisteredMetadataPreview,
  type MetadataSelection,
} from './preview-registry.js';
import { readFields } from './previews/object-fields-io.js';
import { inNavEntryAsAdded, judgeNavEntriesAsAdded } from './previews/navEntryAsAdded.js';
import { declaredFieldOptions } from './previews/useObjectFields.js';
import { usePicklistAddOptionOffered } from './previews/PicklistPreview.js';
import { useRegisterAssistantEditor, type AssistantEditorContext } from '../../assistant/assistantBus.js';
import { useRegisteredMetadataInspector } from './inspector-registry.js';
import { useRegisteredMetadataDefaultInspector } from './default-inspector-registry.js';
import { DisabledControlReason, InspectorReadOnlyReason } from './inspectors/_shared.js';
import { isZhLocale, useMetadataLocale, t, tFormat, translateMetadataType, translateSchemaIssue, translateValidationMessage } from './i18n.js';
import { missingValueDetail } from './missingValueDetail.js';
import { useLocalizedCreateSchema } from './create-form-locale.js';
import { JsonSourceEditor } from '../item-tools/JsonSourceEditor.js';
import { validateMetadataDraft, hasClientValidator, type DraftMode } from './clientValidation.js';
import { METADATA_ITEM_NAME_PATTERN, MetadataItemNameSchema } from '@objectstack/spec/shared';
import {
  DraftVerdictContext,
  draftEnvelopeDiagnostics,
  editedItemDiagnostics,
  withServerOnlyErrors,
  type ServerDiagnostics,
} from './draftVerdict.js';
import { describeIssuePath, issuePathDrawnBy, issueSlicePath, issueSliceFingerprint } from './issuePath.js';
import { validationSummary } from './validationSummary.js';
import { OPEN_ROW_LIST_REASON, brokenOpenRowLists } from './OpenRowListEditor.js';
import { buildCreateModeBody, namedCreateBody, seedStructuralDefaults, unsetSeedPlaceholders } from './createBody.js';
import { createDraftHoldsEdit } from './createDraftEdits.js';
import { errorCodeIs, errorCodeIsAnyOf } from '@object-ui/types';
import { useCanAuthorMetadata, useCanReadAuthoringTrail } from '../../hooks/useCanAuthorMetadata.js';
import { usePhoneViewport } from '../../hooks/usePhoneViewport.js';
import { environmentScopeSuffix, isEnvironmentScope, useWalledCatalogReadOnly } from './catalog-scope.js';
import { PositionHoldersSection } from './PositionHoldersSection.js';
import { PositionPermissionSetsSection } from './PositionPermissionSetsSection.js';
import { PositionHoldersSetupLink } from './SetupAssignmentsLink.js';
import { CatalogItemActiveSwitch } from './CatalogActiveSwitch.js';
import { FlowLedgerSwitch } from '../studio-design/FlowLedgerSwitch.js';
import { isFlowSwitchedOn } from '../studio-design/FlowOffMark.js';
import { useActionLedger } from '../setup/packagedActionLedger.js';
import { standaloneActionObjectName } from '../setup/packagedActions.js';
import { useMetadataAreaHost } from './metadataAreaHost.js';
import { studioCreateLandsInApp } from '../studio-design/studioAppEdit.js';
import { createTakenSentence, findTakenIdentifier } from '../studio-design/StudioPillarKit.js';
import { declarationOnlyAuthoredObject } from './sharing-rule-catalog.js';
import { useDiscardQuestion } from '../../chrome/DiscardQuestion.js';
import { useRegisterUnsavedEdits } from '../../chrome/unsavedEdits.js';
import { useNavigationWrites } from '../../hooks/useNavigationSync.js';
import { RefusalMessage } from '../../components/RefusalMessage.js';
import { authoredBuffer, authoredPublished, editsAuthoredLayers, type AuthoredLayers } from './authoredObjectBuffer.js';
import { clearPublishChecksShown, markPublishChecksShown } from '../../preview/publishChecksShown.js';
import { boundObjectEdited, boundObjectNameOf, clearFieldsMissingFrom, fieldPickerRows } from './boundObjectRebind.js';

/** What an environment section is handed: the item's name and its definition on screen. */
interface EnvironmentSectionProps {
  name: string;
  draft: Readonly<Record<string, unknown>>;
}

/**
 * objectui#7611 — the Setup half of an item, rendered under its definition in
 * the ENVIRONMENT scope (`catalog-scope.ts`), in this order. Keyed by type and
 * internal to this page; the permission set's half lives in its own editor,
 * `PermissionMatrixEditPage`, which renders `AssignedUsersSection`.
 *
 * A position has two: who holds it, and — objectstack#26187 — what each
 * permission set it names grants, read-only, one preview per set.
 */
const ENVIRONMENT_SECTIONS: Readonly<Record<string, ReadonlyArray<React.ComponentType<EnvironmentSectionProps>>>> = {
  position: [PositionHoldersSection, PositionPermissionSetsSection],
};

/** The item's active switch (`CatalogActiveSwitch.tsx`), for a catalog type the area's item page carries it on. */
function catalogActiveSection(type: string): React.ComponentType<EnvironmentSectionProps> {
  function CatalogActiveSection({ name, draft }: EnvironmentSectionProps) {
    const label = typeof draft.label === 'string' ? draft.label : undefined;
    return <CatalogItemActiveSwitch type={type} name={name} label={label} />;
  }
  return CatalogActiveSection;
}

/**
 * objectstack#34724 (ADR-0146 D4 as amended 2026-11-17) — a standalone
 * `action` item of a read-only app package, on its page in Studio's "All
 * metadata" area: the activation ledger's switch, the one the object's Actions
 * view draws for an embedded action (`ObjectActionsPanel`), over the same
 * doors and hook (`setup/packagedActionLedger.ts`). The flip addresses the
 * action's owning object as the runtime registers it (`standaloneActionObjectName`,
 * `global` for an object-less action). A platform package's action carries no
 * switch: the hook offers none for a package not served as an app package.
 */
function ActionItemLedgerSwitch({
  packageId,
  name,
  draft,
  locale,
}: {
  packageId: string;
  name: string;
  draft: Readonly<Record<string, unknown>>;
  locale: string;
}) {
  const ledger = useActionLedger(packageId);
  const objectName = standaloneActionObjectName(draft);
  if (ledger.loadError) {
    return (
      <p role="alert" data-testid="action-ledger-load-error" className="text-xs text-muted-foreground">
        {tFormat('engine.studio.actions.ledger.loadFailed', locale, { message: ledger.loadError })}
      </p>
    );
  }
  if (!ledger.offered) return null;
  const enabled = ledger.enabledOf(name);
  const label = typeof draft.label === 'string' && draft.label ? draft.label : name;
  const refusal = ledger.refusalOf(objectName, name);
  return (
    <div data-testid="action-ledger-bar" className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <FlowLedgerSwitch
          checked={enabled}
          reading={enabled ? 'on' : 'off'}
          busy={ledger.busyKey === `${objectName}:${name}`}
          walledReason={ledger.walled ? t('engine.studio.actions.ledger.walled', locale) : undefined}
          hint={t('engine.studio.actions.ledger.hint', locale)}
          testId="action-ledger-switch"
          locale={locale}
          onToggle={() =>
            void ledger
              .toggle(objectName, name, {
                http: (status) => tFormat('engine.studio.auto.ledger.toggleFailedHttp', locale, { status }),
                network: t('engine.studio.auto.ledger.toggleFailed', locale),
              })
              .then((now) => {
                if (now === null) return;
                toast.success(
                  tFormat(now ? 'engine.studio.auto.ledger.switchedOn' : 'engine.studio.auto.ledger.switchedOff', locale, {
                    label,
                  }),
                );
              })
          }
        />
      </div>
      {refusal && (
        <p role="alert" data-testid="action-ledger-refusal" className="whitespace-pre-line text-xs text-destructive">
          {refusal}
        </p>
      )}
    </div>
  );
}

/**
 * objectstack ADR-0146 D1/D7 (#28561) — the same sections under Studio's "All
 * metadata" area, which draws no assignment: who holds a position is Setup's
 * Position Members page, linked in its place. What each set grants stays, a
 * read of the definition.
 *
 * N-28 (M-1 ruling A) — and the item's active switch, first: Setup's catalog
 * list, which carried it, retired, and the switch moved with the item into
 * Studio. A position and a declared sharing rule draw this page; a permission
 * set draws its own editor, which mounts the same switch.
 */
const AREA_ENVIRONMENT_SECTIONS: Readonly<Record<string, ReadonlyArray<React.ComponentType<EnvironmentSectionProps>>>> = {
  position: [catalogActiveSection('position'), PositionHoldersSetupLink, PositionPermissionSetsSection],
  sharing_rule: [catalogActiveSection('sharing_rule')],
};

/**
 * ADR-0010 §3.6 lock state -> the lock banner's headline sentence.
 *
 * Keyed on `MetadataLockState` — which derives from `packages/spec`'s own
 * `z.enum` — so a fifth state added upstream fails `type-check` HERE, naming
 * the label that is missing. That is the strictness the audit panel's
 * `LOCK_STATE_ZH` has had since objectui#5004 and this banner did not: its
 * title used to be three independent `&&` branches with no `else`.
 *
 * `Exclude<…, 'none'>` because `none` never banners — `isLocked` gates the
 * whole box on `lock && lock !== 'none'`. Typing the record over exactly the
 * states that CAN reach the screen keeps the two rules from drifting apart,
 * and still fails on a state added to the union.
 */
const LOCK_BANNER_TITLE_KEY: Record<Exclude<MetadataLockState, 'none'>, string> = {
  'no-overlay': 'engine.edit.lockNoOverlay',
  'no-delete': 'engine.edit.lockNoDelete',
  full: 'engine.edit.lockFull',
};

/**
 * The banner's headline for whatever `lock` ACTUALLY arrived — including a
 * value the lookup above has never heard of (objectui#5024).
 *
 * The compile-time half cannot be the whole fix. `MetadataLockState` types what
 * this repo may WRITE; it constrains nothing about what a server may SEND,
 * because `MetadataClient.layered()` casts the wire value in unchecked:
 *
 *   ...(body.lock !== undefined ? { lock: body.lock as MetadataLayered['lock'] } : {}),
 *
 * over a raw `res.json()` body — no parse, no allowlist, no default. So a
 * back end that grows a fifth state reaches this banner with no code change
 * here at all. Measured rather than assumed: feeding `no-publish` through this
 * page opened the amber box, drew the padlock and the border, and left the
 * title `<div>` empty. An exhaustive `satisfies` alone would have type-checked
 * green over that exact render.
 *
 * Hence a sentence for the unrecognised value, carrying the raw token: the
 * operator who meets this is the only person able to report which state their
 * server actually sent, and a generic "this is locked" would take that away.
 * `String(lock)` rather than a cast — the same unchecked path can hand us a
 * number or an object, and this must not throw on the way to explaining itself.
 */
function lockBannerTitle(
  lock: MetadataLayered['lock'],
  locale: string | undefined,
): string {
  if (
    typeof lock === 'string' &&
    Object.prototype.hasOwnProperty.call(LOCK_BANNER_TITLE_KEY, lock)
  ) {
    return t(LOCK_BANNER_TITLE_KEY[lock as Exclude<MetadataLockState, 'none'>], locale);
  }
  return tFormat('engine.edit.lockUnknown', locale, { state: String(lock) });
}

/**
 * Metadata types whose canvas IS the primary create-time authoring
 * surface, so we render the preview/inspector split during create
 * instead of the centered basic-info form. Object-level basics stay
 * editable via the no-selection default inspector. Other types keep
 * the conventional "name it first, design after save" create flow.
 */
const CREATE_MODE_CANVAS_TYPES = new Set<string>(['object', 'report', 'dataset', 'doc']);

/**
 * Top-level metadata keys that a type's canvas PreviewComponent owns and
 * edits visually (e.g. the object designer owns `fields` + `fieldGroups`).
 * These must never surface in the inspector's fallback SchemaForm — the
 * no-selection panel would otherwise render a raw JSON editor for data
 * the user is already editing on the canvas.
 */
const CANVAS_OWNED_KEYS: Record<string, string[]> = {
  object: ['fields', 'fieldGroups'],
  // The doc editor (`previews/DocPreview`, objectui#10188): the Markdown body,
  // its per-locale variants and the book-section placement are written there.
  doc: ['content', 'translations', 'group'],
};


/**
 * The software-package binding this editor is authoring under, read from the
 * ONE place the save->publish loop states it: `?package=` on the editor URL.
 *
 * ## Why this is a function and not two inline reads
 *
 * Both steps of the loop send this value — `doSave` binds the draft row to the
 * package (`PUT ?package=`), and since objectstack `9e04c3e35`, `doPublish` states the
 * same package on the promotion (`POST .../publish?package=`) so objectstack-ai/objectstack#9612's
 * package-closure narrowing at the runtime publish gate is reachable from an
 * HTTP-driven promotion at all. One value, one spelling, both steps — which
 * means one derivation too. A second inline copy in the publish path would be
 * free to drift from the save path (most easily on the `'all'` fold below),
 * and the two calls would then disagree about which package the edit belongs
 * to while both looking correct in isolation.
 *
 * ## The `'all'` fold
 *
 * `?package=all` is the metadata list's "show everything" scope, NOT a package
 * literally named `all`; the framework's normaliser folds `all` and the empty
 * value together to mean "env-local overlay, no package". Folded here to
 * `undefined` so both callers OMIT the parameter rather than sending it empty.
 * The two are the same to that normaliser today, so this is not a behaviour
 * difference against the current server — omit-when-unbound is simply the
 * shape this door already had, and the loop's two calls must not disagree.
 *
 * Read at call time rather than per render because the editor URL's package
 * scope can move under the component (`setSearchParams`), and the value that
 * must be stated is the one in force when the request is issued.
 *
 * Deliberately NOT `ownerPackageId` (the router-read `?package=` used to scope
 * layered/draft READS): that one does not fold `'all'`, so reusing it here
 * would send `package=all` as if it were a package id.
 */
function readActivePackageBinding(): string | undefined {
  try {
    const p = new URLSearchParams(window.location.search).get('package');
    return p && p !== 'all' ? p : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The item as its package ships it (the layered read's `code`), handed to a
 * scoped inspector so an undone change restores it (objectstack#37031).
 */
function shippedLayerOf(layered: MetadataLayered<unknown> | null): Record<string, unknown> | null {
  const code = layered?.code;
  return code && typeof code === 'object' && !Array.isArray(code) ? (code as Record<string, unknown>) : null;
}

/**
 * [ADR-0171 D5] The published item as this page's Save would send it unedited,
 * read from `layers` and again at a Save: what went live since is put into it.
 */
function publishedItem(
  client: Pick<MetadataClient, 'layered'>,
  type: string,
  name: string,
  scope: { packageId?: string; member?: string },
  layers: unknown,
): PublishedBasis {
  const { toDraft, fromDraft } = getMetadataResource(type) ?? {};
  return publishedBasis(
    layers as AuthoredLayers,
    (read) => {
      const body = authoredPublished(type, read);
      const draft = toDraft ? toDraft(body) : body;
      return fromDraft ? fromDraft(draft) : draft;
    },
    () => client.layered<Record<string, unknown>>(type, name, scope),
  );
}

/**
 * Whether a layered answer this page already read holds no layer at all: no
 * packaged baseline, no customisation row, no effective value. That is what
 * `MetadataClient.layered()` resolves for the server's 404, an item that has
 * never been saved (objectui#11799). `null` (nothing read yet) is not that
 * answer.
 *
 * A draft-mode save or a draft discard makes no layer, so after either one
 * such an item still has none, and asking `/layers` again only logs the same
 * 404.
 */
function holdsNoLayer(layered: MetadataLayered<unknown> | null): boolean {
  return !!layered && layered.code == null && layered.overlay == null && layered.effective == null;
}

/**
 * Whether the published item is another one than the page loaded
 * (objectstack#48074): the stored row by its version, and what the package's
 * files hold by its text, which a development server takes over from a
 * recompiled package. `null` for either (not loaded, not answered) says nothing.
 */
function publishedItemMoved(loaded: MetadataLayered<unknown> | null, served: MetadataLayered<unknown> | null): boolean {
  if (!loaded || !served) return false;
  return loaded.overlayVersion !== served.overlayVersion || JSON.stringify(loaded.code) !== JSON.stringify(served.code);
}

/**
 * Decide whether the validation-diagnostics banner should render at all.
 *
 * The gate has two reasons to stay hidden:
 *   - `loadFailed` — the layered/draft fetch itself failed, so the form is
 *     sitting on empty defaults. Any required-field issues the client
 *     validator produces are an artefact of the empty form, not a verdict on
 *     the item; the explicit "failed to load" banner already tells the real
 *     story. Suppress so a transport failure never masquerades as a broken
 *     item.
 *   - no diagnostics source — there is neither a server `_diagnostics`
 *     payload nor a client-side validator for this type, so there is nothing
 *     to show.
 */
export function shouldRenderDiagnostics(opts: {
  loadFailed: boolean;
  hasDiag: boolean;
  hasClientValidator: boolean;
}): boolean {
  if (opts.loadFailed) return false;
  return opts.hasDiag || opts.hasClientValidator;
}

/**
 * The `view-ref` picker's catalog: the views bound to `objectName`, as
 * `{ name, label }`, first occurrence of each name kept.
 *
 * A row's binding is read under `object` alone (objectui#11013, ruling 甲 on
 * objectstack#20051). The spec declares `object` on every `view` member, and
 * declares neither `objectName` nor `object_name`, which this filter used to
 * read first and last. Extracted so the reading is assertable without opening
 * the picker (Radix portals its options on open).
 */
export function viewRefCatalog(
  rows: ReadonlyArray<Record<string, unknown>> | null | undefined,
  objectName: string,
): Array<{ name: string; label?: string }> {
  const seen = new Set<string>();
  return (rows || [])
    .filter((v) => v?.object === objectName)
    .map((v) => ({ name: v?.name as string, label: (v?.label as string) || undefined }))
    .filter((v) => !!v.name && !seen.has(v.name) && seen.add(v.name));
}

export interface MetadataResourceEditPageProps {
  type?: string;
  name?: string;
  /** When true, this is the Create flow (skip initial fetch). */
  createMode?: boolean;
  /**
   * When true, the editor is rendered inside another surface (e.g.
   * the Related drawer). Hides Related-tab and URL-sync so the inner
   * page does not fight the outer page for `?tab` / `?open`.
   */
  embedded?: boolean;
}

/**
 * A served verdict without its load-time findings on the fields the type's
 * `requiredRows` names (objectstack#43588): the page judges those from the
 * draft on screen (`requiredRowIssues`), so the served finding would repeat
 * the reason and outlive the edit that answers it. It is an error on the
 * published item and a warning on a pending draft, so both lists are read.
 */
function withoutRequiredRowFindings<
  D extends { errors?: ReadonlyArray<{ path: string }>; warnings?: ReadonlyArray<{ path: string }> },
>(type: string, diagnostics: D | undefined): D | undefined {
  const judgedHere = getMetadataResource(type)?.requiredRows?.({});
  if (!judgedHere || !diagnostics) return diagnostics;
  const others = (entries: ReadonlyArray<{ path: string }>) => entries.filter((e) => !(e.path in judgedHere));
  return {
    ...diagnostics,
    ...(diagnostics.errors ? { errors: others(diagnostics.errors) } : {}),
    ...(diagnostics.warnings ? { warnings: others(diagnostics.warnings) } : {}),
  };
}

export function MetadataResourceEditPage({
  type: typeProp,
  name: nameProp,
  createMode = false,
  embedded = false,
}: MetadataResourceEditPageProps) {
  // Tiny dispatcher: a registered Custom EditPage / CreatePage is a
  // different component type than MetadataResourceEditPageImpl, so React
  // will unmount/remount when the registry-driven branch wins or loses
  // (e.g. navigating from `/object/new` → `/object/sales_order`). Doing
  // the dispatch INSIDE the impl below would leak hooks between
  // branches and trigger "Rendered more hooks than during the previous
  // render". We therefore keep this outer dispatcher hook-free apart
  // from `useParams`, which is unconditional.
  // The built-in types' tabs, registered before the page below first renders
  // (`item-tools/itemTypeTabs.ts`); idempotent, and no load-time side effect.
  registerBuiltinItemTypeTabs();
  const params = useParams<{ type?: string; name?: string }>();
  const type = typeProp ?? params.type ?? '';
  const name = nameProp ?? params.name ?? '';

  const customConfig = getMetadataResource(type);
  if (customConfig?.EditPage && !createMode) {
    const Custom = customConfig.EditPage;
    return <Custom type={type} name={name} />;
  }
  if (customConfig?.CreatePage && createMode) {
    const Custom = customConfig.CreatePage;
    return <Custom type={type} />;
  }

  return (
    <MetadataResourceEditPageImpl
      type={type}
      name={name}
      createMode={createMode}
      embedded={embedded}
    />
  );
}

/** The two catalogs the single `client.get('object', …)` call yields. */
type ObjectCatalog = {
  fields: ObjectFieldOption[];
  actions: ObjectActionOption[];
  /** The object these catalogs were read for (objectstack#41517): a rebind clears against its own object's catalog only. */
  object?: string;
};

/**
 * The field and action catalogs of one served object document, as the
 * pickers read them. A field's declared `multiple: true` rides along: the
 * `filter-builder` widget reads it to offer a list-valued column membership
 * and the empty checks only (`operatorsForField`). Its declared `options` ride
 * along too, read by `declaredFieldOptions`: the widget's builder draws a
 * picklist column's value as a picker over them and stores the option's
 * `value`, so a picklist filter holds a value the column can match.
 *
 * @internal exported for tests
 */
export function objectCatalogOf(obj: { fields?: Record<string, any> | Array<any> } | null | undefined): ObjectCatalog {
  const fieldOf = (name: unknown, f: any): ObjectFieldOption => {
    const options = f && typeof f === 'object' ? declaredFieldOptions(f) : undefined;
    return {
      name: name as string,
      label: f?.label,
      type: f?.type,
      ...(f?.multiple === true ? { multiple: true } : {}),
      ...(options ? { options } : {}),
      // The platform's two marks, booleans only (the spec declares both
      // `z.boolean()`): `field-multi` leaves a column carrying both out of its
      // add picker (`isStudioHiddenSystemField`).
      ...(f?.system === true ? { system: true } : {}),
      ...(f?.hidden === true ? { hidden: true } : {}),
    };
  };
  const raw = obj?.fields;
  const list = Array.isArray(raw)
    ? raw.map((f: any) => fieldOf(f?.name, f))
    : raw && typeof raw === 'object'
      ? Object.entries(raw).map(([name, f]: [string, any]) => fieldOf(name, f))
      : [];
  const rawActions = (obj as any)?.actions;
  const acts = Array.isArray(rawActions)
    ? rawActions.map((a: any) => ({ name: a?.name, label: a?.label, locations: a?.locations })).filter((a: any) => !!a.name)
    : [];
  return { fields: list.filter((f) => !!f.name), actions: acts };
}

/**
 * A refusal the SERVER returned for this document, held against the draft
 * slices its issue paths named (`9073cf018`).
 *
 * Not `issues`: that state is overwritten wholesale by the debounced live Zod
 * pass 200ms after any edit, so a server verdict parked there is gone by the
 * author's next keystroke — which is part of why the wedge this closes was
 * silent. This record survives edits until the named slice actually moves.
 */
interface SaveRefusal {
  /**
   * The slices that were LOCALISABLE at refusal time. ⛔ May be empty, and an
   * empty list gates nothing: a refusal we cannot tie to any part of the
   * document must fail open rather than block a Save the author has no
   * described way to unblock.
   */
  held: Array<{ slicePath: string; fingerprint: string; label: string }>;
  /** What the server said, kept for the Save button's explanation. */
  summary: string;
}

/** The value at a dot-joined path (numeric segments index arrays), or `undefined`. */
function valueAtPath(root: unknown, path: string): unknown {
  let cursor: unknown = root;
  for (const seg of path === '' ? [] : path.split('.')) {
    if (Array.isArray(cursor) && /^\d+$/.test(seg)) cursor = cursor[Number(seg)];
    else if (cursor && typeof cursor === 'object') cursor = (cursor as Record<string, unknown>)[seg];
    else return undefined;
  }
  return cursor;
}

const SELECTION_IDENTITY_KEYS = ['id', 'name', 'key'] as const;

/** The path of the first object under `node` that a selection `id` names, depth-first. */
function findSelectionPath(node: unknown, id: string, path: string[], depth: number): string | null {
  if (!node || typeof node !== 'object' || depth > 8) return null;
  const entries: Array<[string, unknown]> = Array.isArray(node)
    ? node.map((v, i) => [String(i), v])
    : Object.entries(node as Record<string, unknown>);
  for (const [seg, child] of entries) {
    if (!child || typeof child !== 'object' || Array.isArray(child)) continue;
    const named =
      (!Array.isArray(node) && seg === id) ||
      SELECTION_IDENTITY_KEYS.some((k) => (child as Record<string, unknown>)[k] === id);
    if (named) return [...path, seg].join('.');
  }
  for (const [seg, child] of entries) {
    const found = findSelectionPath(child, id, [...path, seg], depth + 1);
    if (found !== null) return found;
  }
  return null;
}

/**
 * objectstack#27629 — the draft slice a scoped inspector's selection edits, as
 * a path `issueSliceFingerprint` reads: the selection id read as a path
 * (a page block's `regions[0].components[0]`), else the first object whose
 * `id` / `name` / `key`, or map key, is the id (an object's field). `''`, the
 * whole document, for the default inspector and for an id no draft value
 * carries: any edit then ends the hold, so it can release early but can never
 * wedge Save.
 */
function selectionSlicePath(draft: Record<string, unknown>, selection: MetadataSelection | null): string {
  if (!selection || selection.id === '') return '';
  const asPath = selection.id.replace(/\[(\d+)\]/g, '.$1').replace(/^\./, '');
  const atPath = valueAtPath(draft, asPath);
  if (atPath && typeof atPath === 'object') return asPath;
  return findSelectionPath(draft, selection.id, [], 0) ?? '';
}

/** What the held line calls a kept selection: its own label, the item's identity, or its id. */
function heldSelectionLabel(
  draft: Record<string, unknown>,
  held: { selection: MetadataSelection | null; slicePath: string },
  itemName: string,
): string {
  const { selection } = held;
  if (!selection) return itemName;
  if (selection.label && selection.label.trim() !== '') return selection.label.trim();
  const item = valueAtPath(draft, held.slicePath);
  if (held.slicePath !== '' && item && typeof item === 'object') {
    for (const k of [...SELECTION_IDENTITY_KEYS, 'label']) {
      const v = (item as Record<string, unknown>)[k];
      if (typeof v === 'string' && v.trim() !== '') return v.trim();
    }
  }
  return selection.id;
}

interface MetadataResourceEditPageImplProps {
  type: string;
  name: string;
  createMode: boolean;
  embedded: boolean;
}

function MetadataResourceEditPageImpl({
  type,
  name,
  createMode,
  embedded,
}: MetadataResourceEditPageImplProps) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // objectstack#38149 — a create whose address names no package asks for one
  // first; the answer is held for this form, so a retried Save reuses it.
  const { ask: askPackage, dialog: packageAskDialog } = usePackageCreateAsk();
  const chosenCreatePackageRef = React.useRef<string | null>(null);
  // ADR-0048 — the owning package of the item being edited, carried on the
  // edit URL as `?package=` (emitted by the metadata list links). Scopes the
  // layered/draft read so a same-name collision resolves to the right
  // package's item. NOT the active Studio app's package — Studio edits items
  // across all installed packages.
  const ownerPackageId = searchParams.get('package') ?? undefined;
  // objectstack#26649 — the bundle member this page edits, carried on the edit
  // URL as `?member=` by the list's row link (`bundleMemberField`): every
  // by-name read and write below addresses it, so two locales of one template
  // open, publish, reset and discard as two items. Absent (never empty) for
  // the canonical member and for a type with no members.
  const bundleMember = searchParams.get(BUNDLE_MEMBER_PARAM) || undefined;
  const memberScope = bundleMember ? { member: bundleMember } : {};
  // ADR-0048 — every layered re-read below asks the stack the load read: at
  // the owning package, when the URL names it. A layered read naming no
  // package is refused for a name two packages hold, and the refusal is shown
  // as the step's error.
  const layeredScope = { ...(ownerPackageId ? { packageId: ownerPackageId } : {}), ...memberScope };
  const client = useMetadataClient();
  // objectstack#28680 — a page or dashboard this editor publishes for the
  // first time, or deletes, writes app navigation here, at the site.
  const navigationWrites = useNavigationWrites();
  const { entries, loading: typesLoading } = useMetadataTypes(client);
  const entry: RichMetadataTypeEntry | undefined = entries.find((t) => t.type === type);
  const config = resolveResourceConfig(type, entry);
  // Hoist `schema` to the top: it's a pure derivation of entry/config
  // and several create-mode hooks below need it. Keeping it down here
  // would put those hooks *after* the loading early-return, which
  // breaks the rules of hooks when navigating new→edit (a different
  // number of hooks runs across renders of the same instance).
  const locale = useMetadataLocale();
  // objectstack#39710 — the create form's words in the reader's language
  // (`./create-form-locale.ts`); a hook, so it runs on every render.
  const createSchema = useLocalizedCreateSchema(type, createMode ? config.createSchema : undefined, locale);
  const schema =
    (createMode && createSchema
      ? createSchema
      : (entry?.schema as Record<string, unknown> | undefined)) ??
    (config.defaultSchema as Record<string, unknown> | undefined);
  // objectui#11939 — the designer registries, read so that this page re-renders
  // when a preview or inspector for `type` is registered after its first render
  // (a designer that arrives in a lazily loaded chunk). Hooks, so they are read
  // here, above the auto-design effect that depends on the preview and above
  // the `loading` early return; the read sites below use these values. The two
  // reads inside `doSave` / `doReset` stay plain `getMetadataPreview` calls:
  // they run in an event handler and read the registry as it is at that moment.
  const registeredPreview = useRegisteredMetadataPreview(type);
  // objectstack#41899 — a type whose page is a designer stays in edit mode:
  // one with a canvas, or one that contributes tabs of its own instead (the
  // agent, whose canvas retired). Its header offers Save, never Edit / Cancel,
  // and a Save keeps it editing, as it did while the agent had a canvas.
  const designerType = !!registeredPreview || hasItemTypeTabs(type);
  const registeredInspector = useRegisteredMetadataInspector(type);
  const registeredDefaultInspector = useRegisteredMetadataDefaultInspector(type);
  // Which DOOR this page is (objectstack#5316): a create draft is authored here
  // and judged by the strict authoring schema; an edit draft is a body that came
  // back out of storage. Hoisted to one name because it now also decides whether
  // a client validator exists at all — some schemas are author-shape-only and
  // gate `create` only (objectui#3561, `AUTHOR_SHAPE_ONLY_TYPES`).
  const draftMode: DraftMode = createMode ? 'create' : 'edit';

  const [layered, setLayered] = React.useState<MetadataLayered<any> | null>(null);
  const identityField = config.identityField ?? 'name';
  const [draft, setDraft] = React.useState<Record<string, unknown>>(() =>
    createMode ? { ...(config.createDefaults ?? {}), [identityField]: '' } : {},
  );
  // objectstack#42846 — the create draft as nobody has touched it: the state
  // above, plus the seed's defaults when they are folded in. What the draft
  // holds beyond it is the author's (`createDraftHoldsEdit`).
  const [untouchedCreateDraft, setUntouchedCreateDraft] = React.useState(draft);
  const { state: refsState, load: loadReferences } = useReferencesScan(client, type, name);
  const [loading, setLoading] = React.useState(!createMode);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Distinguishes "the layered/draft fetch itself failed" (network/500/
  // timeout) from "we loaded an item that fails validation". Without it a
  // failed load renders the form with empty defaults and the client
  // validator fires spurious "name/label/regions required" diagnostics,
  // making a transport failure look like a structurally broken item. Set
  // in the load catch block, reset at the start of each load.
  const [loadFailed, setLoadFailed] = React.useState(false);
  // objectstack#44285 — the client whose LOAD of this item got no answer, `null`
  // otherwise. ⛔ Set by the load effect alone: `loadFailed` also stands for a
  // refused draft and for the re-read after a save or a publish, and neither is
  // a load to run again on the metadata-refresh pulse (see `outsidePulse`).
  const [unloadedBy, setUnloadedBy] = React.useState<typeof client | null>(null);
  // The item the edit buffer below is for.
  const bufferOfRef = React.useRef<string | null>(null);
  // objectstack#29148 — the pending draft's read was REFUSED (`403`), which is
  // not "no draft": a draft nobody here may read still exists. No buffer is
  // installed over it (the published body is not offered to edit), every write
  // this page offers is withheld, and the page shows why instead of the editor.
  const [draftRefused, setDraftRefused] = React.useState<StudioRefusal | null>(null);
  const [issues, setIssues] = React.useState<SchemaFormIssue[]>([]);
  // objectstack#43585 — the last summary that names its problems, a line each:
  // while it is the error on screen it is shown whole, never folded.
  const [namedSummary, setNamedSummary] = React.useState<string | null>(null);
  // In create mode, hold back validation noise until the author has actually
  // edited a field. A blank new-item form firing 3 red "required" errors before
  // the user types anything reads as broken, not helpful (the save path still
  // validates). Flips true on the first real edit.
  const [createDirty, setCreateDirty] = React.useState(false);
  // objectstack#27865 — one message per mistake. `revealIssues` ends the create
  // form's show-on-touch deferral once Save is attempted; `inlineIssueFields`
  // is the path prefixes the form or default inspector reports it draws
  // inline (a row, mounted, not deferred), which the summary banner and the
  // refusal line leave out (`issuePathDrawnBy`, objectstack#35628).
  const [revealIssues, setRevealIssues] = React.useState(false);
  const [inlineIssueFields, setInlineIssueFields] = React.useState<ReadonlySet<string>>(() => new Set());
  const inlineIssueFieldsRef = React.useRef(inlineIssueFields);
  React.useEffect(() => {
    inlineIssueFieldsRef.current = inlineIssueFields;
  });
  // objectstack#28179 — the rows the form on screen offers whose served layout
  // says `required: true` (`onRequiredRowFieldsChange`). The flag is a layout
  // override the Zod need not share, so neither the live pass nor the server
  // judges it: this page does, below (`requiredRowIssues`).
  const [requiredRowFields, setRequiredRowFields] = React.useState<ReadonlySet<string>>(() => new Set());

  // Wrap setDraft so that editing a field clears any *server-side*
  // diagnostic issues whose path begins with that field. The user
  // gets immediate visual feedback — the red ring disappears as
  // they type — and the form re-validates on save. We diff at the
  // top-level segment, which matches how Zod's `issue.path[0]`
  // identifies the offending field.
  // objectstack#41517 — the object an author's edit rebound the form to, held
  // until that object's field catalog loads and the picked fields it lacks are
  // cleared (`boundObjectRebind.ts`). Set only here, on the edit channel: a
  // draft that is loaded is never pruned.
  const rebindPendingRef = React.useRef<string | null>(null);
  const boundFormRef = React.useRef<unknown>(entry?.form);
  React.useEffect(() => {
    boundFormRef.current = entry?.form;
  });
  const handleDraftChange = React.useCallback(
    (next: Record<string, unknown> | ((prev: Record<string, unknown>) => Record<string, unknown>)) => {
      setDraft((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        const rebound = boundObjectEdited(prev, resolved, boundFormRef.current);
        if (rebound !== undefined) rebindPendingRef.current = rebound;
        const changed = new Set<string>();
        const keys = new Set([...Object.keys(prev ?? {}), ...Object.keys(resolved ?? {})]);
        for (const k of keys) {
          if (!Object.is(prev?.[k], resolved?.[k])) changed.add(k);
        }
        if (changed.size > 0) {
          setCreateDirty(true);
          setIssues((prevIssues) =>
            prevIssues.filter((i) => {
              const head = (i.path ?? '').split('.')[0];
              return !changed.has(head);
            }),
          );
        }
        return resolved;
      });
    },
    [],
  );
  // objectui#12866 — a create draft carries the spec create seed's STRUCTURAL
  // defaults (a dataset's `count` measure), so the designer shows before the
  // first save what the save writes. The seed rides the `/meta/types` entry,
  // which `useMetadataTypes` reads AFTER the first render, so the draft is
  // built without it and the defaults are folded in once, when it arrives.
  // Only keys the draft does not hold yet are added: anything the author (or
  // `createDefaults`, which `buildCreateModeBody` lets the draft win over)
  // already set is left alone, and an absent key is exactly the one the save
  // fills from the seed. The seed's placeholder identity stays out, as it
  // stays out of the save body (`seedStructuralDefaults`, objectui#12810). A
  // type with `createBuildBody` builds its own body and is not seeded.
  const specCreateSeedForDraft = (entry as { createSeed?: Record<string, unknown> } | undefined)?.createSeed;
  const draftSeededRef = React.useRef(false);
  React.useEffect(() => {
    if (!createMode || draftSeededRef.current || config.createBuildBody || !specCreateSeedForDraft) return;
    draftSeededRef.current = true;
    const defaults = seedStructuralDefaults(specCreateSeedForDraft, config.createSeedPlaceholders);
    const withDefaults = (prev: Record<string, unknown>) => {
      const missing = Object.keys(defaults).filter((key) => !(key in prev));
      if (missing.length === 0) return prev;
      const next = { ...prev };
      // A copy: the designer must never hold (and patch) the registry entry's own arrays.
      for (const key of missing) next[key] = structuredClone(defaults[key]);
      return next;
    };
    setDraft(withDefaults);
    setUntouchedCreateDraft(withDefaults);
  }, [createMode, config.createBuildBody, config.createSeedPlaceholders, specCreateSeedForDraft]);
  const [destructiveIssues, setDestructiveIssues] = React.useState<
    null | Array<{ kind?: string; code?: string; path?: string; message?: string }>
  >(null);
  const canForce = destructiveIssues === null || forceLifts(destructiveIssues);
  const [pendingItem, setPendingItem] = React.useState<unknown>(null);

  // ── Create-mode form harness ──────────────────────────────────────
  //
  // Apply the registry's `createDerive` rules live (label→name slug,
  // singular→plural, etc.). The hook is a no-op when not in create
  // mode or when no rules are declared, so we always mount it.
  const onCreatePatch = React.useCallback(
    (patch: Partial<Record<string, unknown>>) => {
      handleDraftChange((d) => ({ ...(d as Record<string, unknown>), ...patch }));
    },
    [handleDraftChange],
  );
  const { markTouched: markCreateFieldTouched, underivable } = useCreateDerive({
    rules: config.createDerive,
    draft,
    onPatch: onCreatePatch,
    enabled: !!createMode,
  });
  // objectstack#28232 — a label the slug rule cannot turn into a name leaves
  // Name empty; the form says so under it until the author types one.
  const createFieldNotes =
    underivable.length > 0
      ? Object.fromEntries(underivable.map((f) => [f, t('engine.create.nameNotDerived', locale)]))
      : undefined;

  // Effective hidden-fields for create mode: collapse the form to just
  // the identity inputs declared by the type (or required-fields ∪
  // label/name as a sensible default). Edit mode keeps the full form.
  //
  // The complement-set is what SchemaForm consumes (it hides paths
  // listed in `hiddenFields`), so we invert the allowlist here.
  const createFieldList = React.useMemo(() => {
    if (!createMode) return undefined;
    if (config.createFields && config.createFields.length > 0) return config.createFields;
    const props = (schema?.properties as Record<string, unknown> | undefined) ?? undefined;
    const required = (schema?.required as readonly string[] | undefined) ?? undefined;
    return deriveDefaultCreateFields(props, required);
  }, [createMode, config.createFields, schema]);

  const effectiveHiddenFields = React.useMemo<string[] | undefined>(() => {
    // Keys edited on the canvas (fields, fieldGroups) are never shown in
    // the inspector's SchemaForm fallback — otherwise deselecting reveals
    // a raw JSON editor for data the canvas already owns.
    const canvasOwned = CANVAS_OWNED_KEYS[type] ?? [];
    if (!createMode || !createFieldList) {
      if (canvasOwned.length === 0) return config.hiddenFields;
      return Array.from(new Set([...(config.hiddenFields ?? []), ...canvasOwned]));
    }
    const props = (schema?.properties as Record<string, unknown> | undefined) ?? {};
    const allow = new Set(createFieldList);
    const hidden = Object.keys(props).filter((k) => !allow.has(k));
    // Preserve any registry-declared `hiddenFields` too — they remain
    // hidden in create mode even if they appeared in `createFields`.
    if (config.hiddenFields) {
      for (const k of config.hiddenFields) if (!hidden.includes(k)) hidden.push(k);
    }
    // Canvas-owned keys are hidden regardless of the create allowlist.
    for (const k of canvasOwned) if (!hidden.includes(k)) hidden.push(k);
    return hidden;
  }, [createMode, createFieldList, schema, config.hiddenFields, type]);

  const effectiveFieldOrder = React.useMemo<string[] | undefined>(() => {
    if (createMode && createFieldList) return createFieldList;
    return config.fieldOrder;
  }, [createMode, createFieldList, config.fieldOrder]);

  // Mark a top-level field as user-touched so create-mode derivations
  // (label→name slug, etc.) leave it alone going forward. Wraps the
  // standard onChange so the rest of the form is unaffected.
  //
  // objectui#12680 — every surface on which the author edits the draft's
  // top-level keys writes through this: the generic SchemaForm, the curated
  // default inspector (a designer's home panel, where the object, report and
  // dataset Name / Label fields live) and the Source tab's JSON editor. When
  // only SchemaForm did, a Name typed in the object designer was never marked,
  // so the label→name rule replaced it on the next Label keystroke, and a name
  // written in the Source tab was re-derived from the label beside it. The
  // touched set lives in this page, so it outlives the inspector panel, which
  // the Properties / Source tabs remount.
  const handleCreateAwareChange = React.useCallback(
    (next: Record<string, unknown> | ((prev: Record<string, unknown>) => Record<string, unknown>)) => {
      if (createMode) {
        const before = draft;
        const resolved = typeof next === 'function' ? next(before) : next;
        const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(resolved ?? {})]);
        for (const k of keys) {
          if (!Object.is(before?.[k], resolved?.[k])) markCreateFieldTouched(k);
        }
      }
      handleDraftChange(next);
    },
    [createMode, draft, handleDraftChange, markCreateFieldTouched],
  );
  // Live client-side Zod validation. Debounced 200ms so we don't run
  // on every keystroke through a complex AutoForm tree. When a client
  // schema exists for `type` (spec 7.x exports per-type schemas under
  // /data, /ui, /automation, /ai, /system, /kernel), we replace the
  // `issues` state with Zod's output — same schemas the server runs,
  // so behavior matches the post-save diagnostics but appears live.
  // Types without a client schema keep the existing server-only flow.
  React.useEffect(() => {
    if (!hasClientValidator(type, draftMode)) return;
    let cancelled = false;
    const handle = window.setTimeout(() => {
      // Pass the live server schema so the client never flags fields the
      // running server now treats as optional (cross-repo spec-skew root-cure).
      //
      // `mode` picks the gate (objectstack#5316): a create draft is AUTHORED
      // here and judged by the strict authoring schema, while an edit draft is
      // a body that came back out of storage and is judged by the same wire
      // schema the server runs. Judging a stored body by the authoring schema
      // made this editor reject bodies the server accepts — e.g. a view that
      // had been pinned or reordered carries `isPinned` / `sortOrder`.
      //
      // objectui#10202 — in edit mode the pass judges the body the save SENDS,
      // `fromDraft(draft)`, the same serialiser `doSave` applies before
      // `client.save`. A key that serialiser drops is not the author's to fix:
      // an object's served picklist options (the door refuses them beside
      // `picklist`) used to surface here as "`picklist` and `options` cannot
      // both be declared" on a draft whose save sends neither pair. Read from
      // the registry by `type`, so no memoised identity keys this effect.
      const fromDraft = createMode ? undefined : getMetadataResource(type)?.fromDraft;
      let judged: Record<string, unknown> = draft;
      if (fromDraft) {
        try {
          judged = fromDraft(draft);
        } catch {
          judged = draft;
        }
      }
      void validateMetadataDraft(
        type,
        judged,
        entry?.schema as { required?: unknown } | undefined,
        { mode: draftMode },
      ).then((res) => {
        if (cancelled) return;
        setIssues(res.issues);
      });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [type, draft, entry?.schema, draftMode, createMode]);
  // objectstack#28179 — an offered row whose served layout says `required:
  // true`, left unset, is a located "required" issue on that field, for every
  // type. Only where the override is STRICTER than the schema: a field the
  // schema requires already has its own verdict (the live pass's message, the
  // server's refusal) and keeps it, and a value the schema defaults is never
  // unset. Computed from the draft, never from the debounced live pass, so it
  // holds the same Save it is shown beside (`doSave`).
  const requiredRowIssues = React.useMemo<SchemaFormIssue[]>(() => {
    const props = (schema?.properties ?? {}) as Record<string, { default?: unknown } | undefined>;
    const schemaRequired = Array.isArray(schema?.required) ? (schema.required as unknown[]).map(String) : [];
    const unset = (v: unknown) =>
      v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);
    const out: SchemaFormIssue[] = [];
    // objectstack#43588 — a field the type cannot work without says why.
    const reasons = config.requiredRows?.(draft as Record<string, unknown>) ?? {};
    for (const [field, reasonKey] of Object.entries(reasons)) {
      if (unset(readItemPath(draft as Record<string, unknown>, field))) {
        out.push({ path: field, message: t(reasonKey, locale) });
      }
    }
    for (const field of requiredRowFields) {
      if (field in reasons) continue;
      if (schemaRequired.includes(field) || props[field]?.default !== undefined) continue;
      if (unset(readItemPath(draft as Record<string, unknown>, field))) {
        out.push({ path: field, message: t('engine.validation.fieldRequired', locale) });
      }
    }
    // objectstack#43587 — the name a create form asks for, where no client
    // validator judges the draft (a seed's schema states no name to judge).
    if (createSchema && identityField in props && !hasClientValidator(type, 'create') && unset(draft[identityField])) {
      out.push({ path: identityField, message: t('engine.validation.nameRequired', locale) });
    }
    // objectstack#39767 — and a name typed there that the server's save door
    // refuses for every type: judged by that door's own rule, on create alone
    // (an item stored under an older name stays editable).
    const typedName = draft[identityField];
    if (
      createMode && identityField in props && !hasClientValidator(type, 'create')
      && typeof typedName === 'string' && !unset(typedName)
    ) {
      const refused = MetadataItemNameSchema.safeParse(typedName).error?.issues[0];
      if (refused) {
        out.push({
          path: identityField,
          message: refused.message,
          detail: { code: 'invalid_format', format: 'regex', pattern: METADATA_ITEM_NAME_PATTERN.source },
        });
      }
    }
    return out;
  }, [requiredRowFields, config.requiredRows, draft, schema, locale, createMode, createSchema, identityField, type]);
  // objectstack#47411 — a menu entry just added to an app names no target yet.
  // Until the author edits it or saves, that is not said as an error.
  const shownIssues = React.useMemo(
    () => (issues.some((i) => inNavEntryAsAdded(draft, i.path)) ? issues.filter((i) => !inNavEntryAsAdded(draft, i.path)) : issues),
    [issues, draft],
  );
  // Issues to DISPLAY (banner + inline). Suppressed on a pristine create form
  // so a blank new item doesn't open covered in required-field errors.
  const displayIssues = React.useMemo(
    () => (createMode && !createDirty ? [] : requiredRowIssues.length > 0 ? [...shownIssues, ...requiredRowIssues] : shownIssues),
    [createMode, createDirty, shownIssues, requiredRowIssues],
  );
  // Per-item draft pending publish (mode=draft saves land here).
  // When non-null, the editor is "viewing the draft" and we surface
  // Publish / Discard-draft actions.
  const [hasDraft, setHasDraft] = React.useState(false);
  // objectstack#38833 — a draft change made outside this tab was seen while the
  // page held unsaved edits: the load re-runs once it holds none (see the
  // outside-change check below `isDirty`).
  const [outsideDraftBehind, setOutsideDraftBehind] = React.useState(false);
  // objectstack#26707 — the pending draft's own `_diagnostics`, kept from each
  // draft read (load, save, publish) before its decorations are stripped.
  const [draftDiagnostics, setDraftDiagnostics] = React.useState<ServerDiagnostics | undefined>(undefined);
  // The server verdict on the body on screen (see `draftVerdict.ts`).
  const serverDiagnostics = React.useMemo(
    () => withoutRequiredRowFindings(type, editedItemDiagnostics({ hasDraft, draftDiagnostics, layered })),
    [type, hasDraft, draftDiagnostics, layered],
  );
  // Server-computed diagnostics handed to a canvas Preview (e.g. the flow
  // Problems panel + on-canvas badges). Errors prefer the live client-side Zod
  // issues when a client validator exists (so they track every keystroke);
  // warnings stay server-sourced. Mirrors the read-only banner's source
  // selection, flattened to a path-keyed, severity-tagged list.
  const previewDiagnostics = React.useMemo<
    Array<{ path?: string; message: string; severity: 'error' | 'warning'; code?: string }>
  >(() => {
    // objectstack#26707 — the verdict on the body on screen: the pending
    // draft's (which carries what its publish would refuse) while one is held.
    const diag = serverDiagnostics;
    // objectstack#30038 — a served error keeps its rule id (`code`), so the
    // flow Problems list can word a refusal it knows in the Console's language.
    const errs = (hasClientValidator(type, draftMode)
      ? withServerOnlyErrors(displayIssues, diag?.errors)
      : (diag?.errors ?? [])
    ).map((i) => ({
      path: i.path,
      message: translateSchemaIssue(i, locale),
      code: 'code' in i && typeof i.code === 'string' && i.code ? i.code : undefined,
    }));
    const warns = (diag?.warnings ?? []).map((i) => ({
      path: i.path,
      message: translateValidationMessage(i.message, locale),
    }));
    return [
      ...errs.map((e) => ({
        path: e.path || undefined,
        message: e.message,
        severity: 'error' as const,
        ...(e.code ? { code: e.code } : {}),
      })),
      ...warns.map((w) => ({ path: w.path || undefined, message: w.message, severity: 'warning' as const })),
    ];
  }, [serverDiagnostics, displayIssues, type, locale, draftMode]);
  const [publishing, setPublishing] = React.useState(false);
  // Bumped by destructive operations (rollback / discard-draft) to
  // force the load effect to refetch layered + draft state.
  const [reloadKey, setReloadKey] = React.useState(0);
  // objectui#11773 — the pin of the row the editor's draft was built on (the
  // load's draft read, then each save's receipt), sent by every draft save of
  // an existing item. A conflict's "reload" re-runs the load effect, the same
  // way a discard does.
  const reloadFromServer = React.useCallback(() => setReloadKey((k) => k + 1), []);
  const {
    save: saveDraftVersioned,
    recordRead: recordDraftRead,
    forget: forgetDraftVersion,
    recordPublished: recordPublishedVersion,
    publish: publishPinned,
    // objectstack#37440 — the version the page's own Save wrote, which pins its publish.
    heldDraftVersion,
    liveBody,
    dialog: draftConflictDialog,
  } = useDraftSaveGuard(client, reloadFromServer);
  // objectstack#36902 — the pending draft's per-key provenance (`draftChanges`),
  // `null` with no draft or none recorded: an AI-written draft gets the
  // designers' notice and its discard (decision 1), a person's the
  // "unpublished changes" line with its own Publish and Discard (decision 14).
  const [draftChanges, setDraftChanges] = React.useState<DraftChange[] | null>(null);
  // objectstack#36902 — why the item's own publish was refused, in the
  // designers' words (`publishRefusal`), the server's text behind Details.
  const [publishRefused, setPublishRefused] = React.useState<StudioRefusal | null>(null);
  const [discardingAiDraft, setDiscardingAiDraft] = React.useState(false);

  // Form edit mode. The form is read-only by default — admins land in a
  // "view" state and must click Edit to mutate, mirroring the Salesforce /
  // Notion convention. createMode is always editing (you can't view what
  // doesn't exist yet). Truly read-only types (no allowEnvironmentOverlay) stay
  // read-only regardless.
  const [editing, setEditing] = React.useState<boolean>(!!createMode);
  // Currently selected sub-element (e.g. a dashboard widget). The
  // preview emits this; the inspector consumes it. Must live above
  // any early returns to preserve hook order — reset on item
  // navigation or when leaving edit mode below.
  const [selection, setSelection] = React.useState<MetadataSelection | null>(null);
  React.useEffect(() => {
    setSelection(null);
  }, [type, name]);
  // ── Why the live client Zod `issues` are NOT a term in this gate ──
  //
  // Two author-time error sources reach this page and only one of them gates
  // Save. The asymmetry is intended; it is recorded here because its absence
  // read as a defect from outside (objectui#6980). The discriminator is
  // whether the SERVER is a backstop for the class:
  //
  //  - Inspector issues (a CEL predicate that does not parse) have none.
  //    objectui#4306 measured a dangling-operator formula saving 200 with a
  //    success toast and publishing as the live field definition, and the
  //    runtime authoring gate reports its findings only as ADVISORY on an
  //    already-SUCCESSFUL save (#4133). The client is the only gate, so it
  //    must block.
  //  - Schema issues DO have one. `saveMetaItem` runs the same contract, and
  //    `doSave` below already maps its refusal (422 / INVALID_METADATA /
  //    INVALID_PAYLOAD) back into these same inline issues. A schema-invalid
  //    draft cannot land, so the live Zod pass is a PREVIEW of the server's
  //    verdict rather than the thing standing between the draft and storage.
  //
  // That leaves only the failure the client can cause by itself: being
  // STRICTER than the server. objectui bundles `@objectstack/spec` on a caret
  // range while the server ships its own copy, so the two skew — and skew in
  // that direction is not hypothetical: objectstack#5316 (stored views
  // carrying the platform's own `isPinned` / `sortOrder`), the `report`
  // `objectName`/`columns` drift pinned by `clientValidation.skew.test.tsx`,
  // and the flow node-type shim are three landed instances. (That third shim
  // has since been retired — the published `FlowNodeSchema.type` is an open
  // string on spec 17.2.0, so the enum mismatch it suppressed can no longer be
  // produced; objectui#6982. The skew CLASS it was an instance of is what this
  // paragraph is about, and that has not gone away.)
  //
  // `clientValidation.ts`'s root-cure covers exactly ONE class of that skew: a
  // TOP-LEVEL required field, absent from the draft, that the live server
  // marks optional (`path.length === 1`). It cannot cover the rest. Measured
  // on the bundled spec 17.2.0, 14 of the 15 wired schemas reject an
  // undeclared key, and `unrecognized_keys` arrives at `path.length` 0 (root)
  // or 2 (e.g. `nodes.0`) — which that filter passes straight through. So a
  // server that gains one authorable key would, under a blocking gate,
  // dead-bolt Save for every author using it, on a draft the server accepts,
  // with no on-screen editor able to take the key back out. That is the same
  // wedge every gate in this family is built to avoid — see the stamp on
  // `blockingReport` below, and its siblings in `ObjectFieldInspector`,
  // `ConditionBuilder` and `ConditionalFormattingEditor`.
  //
  // So schema issues are surfaced loudly — banner, inline field errors,
  // `previewDiagnostics` — and left advisory; the server has the last word.
  // Pinned by `ResourceEditPage.schemaAdvisory.test.tsx`. One bounded
  // exception, outside this gate: a create whose NAME the live pass refuses is
  // held in `doSave` (objectstack#27865) — the create form always offers that
  // input, so no skew can wedge it.
  //
  // ⭐ THE BOUNDARY, stated so a later reader can apply it (`9073cf018`).
  // "Advisory" is about a verdict this client PREDICTS, and it is the whole of
  // what is advisory. It has never covered a verdict the server RETURNED:
  //
  //   server-REFUSED  →  BLOCKS   (`saveRefusal` / `refusalBlocking` below)
  //   server-ACCEPTED →  advisory (this paragraph, unchanged)
  //
  // The two cannot overlap, and that is a property of the mechanism rather
  // than a promise: only a 422 arms the blocking half, and a draft the server
  // accepts does not produce one. So the dead-bolt this paragraph exists to
  // prevent — Save wedged shut on a draft the server would have taken — stays
  // unreachable. What ended with `9073cf018` is only the client's habit of
  // re-sending a document the server had ALREADY refused, on every later edit,
  // while reporting nothing. ⛔ Do not read the blocking half as licence to
  // gate Save on the live Zod pass: that is the skew case, and it is still
  // advisory. Both halves are pinned in `ResourceEditPage.schemaAdvisory.test.tsx`.
  // Blocking author-time issues reported by the scoped inspector (e.g. a CEL
  // formula that does not parse) — Save must refuse them rather than publish a
  // malformed definition (objectui#4306).
  //
  // The count is STAMPED with the selection it describes: it is the open
  // inspector's live verdict, and never reads as another selection's. A
  // component that has gone away cannot retract its last verdict, so the host
  // never waits for one.
  const [blockingReport, setBlockingReport] = React.useState({ key: '', count: 0 });
  // Covers BOTH inspector branches. With no selection the editor renders the
  // registered DEFAULT inspector instead, and that surface hosts CEL too (a
  // hook's guard, an action's predicates, a view's formatting rules) — so it
  // gets its own stamp rather than sharing the scoped one (objectui#4527).
  // Distinct keys are what stop one branch's verdict from gating the other.
  const selectionKey = selection
    ? `${type}:${name}:${selection.kind}:${selection.id}`
    : `${type}:${name}:default`;
  // objectstack#27629 — the verdict belongs to the DRAFT, not to the selection
  // (the ruling on objectstack#27485, ported here from Studio's Data pillar).
  // Expiring it with the selection released Save the moment
  // the author cleared or changed it, while the broken text stayed in the
  // draft. So each selection's last live verdict is kept with the stamp of the
  // draft slice it judged (`selectionSlicePath`, fingerprinted the way a server
  // refusal's slice is) and holds, with the inspector closed, while the draft
  // still carries that slice: an edit to it, the item's removal or the next
  // load ends it. Nothing is left shut with nothing to fix: the held line names
  // the item and its "Show me" reopens it, and the open inspector's live
  // verdict always wins.
  const [inspectorVerdicts, setInspectorVerdicts] = React.useState<
    Record<string, { selection: MetadataSelection | null; slicePath: string; count: number; stamp: string | undefined }>
  >({});
  const liveInspectorReport = blockingReport.key === selectionKey;
  const openSlicePath = React.useMemo(() => selectionSlicePath(draft, selection), [draft, selection]);
  const openSliceStamp = issueSliceFingerprint(draft, openSlicePath);
  React.useEffect(() => {
    if (!liveInspectorReport) return;
    const kept = { selection, slicePath: openSlicePath, count: blockingReport.count, stamp: openSliceStamp };
    setInspectorVerdicts((prev) => {
      const was = prev[selectionKey];
      if (was && was.count === kept.count && was.stamp === kept.stamp && was.slicePath === kept.slicePath) return prev;
      return { ...prev, [selectionKey]: kept };
    });
  }, [liveInspectorReport, selection, selectionKey, openSlicePath, blockingReport.count, openSliceStamp]);
  // The kept verdicts that hold, and the open inspector's live one.
  const inspectorHeld: Array<{ selection: MetadataSelection | null; slicePath: string }> = [];
  let inspectorBlocking = liveInspectorReport ? blockingReport.count : 0;
  for (const [key, kept] of Object.entries(inspectorVerdicts)) {
    if (key === selectionKey && liveInspectorReport) continue;
    if (kept.count > 0 && kept.stamp !== undefined && issueSliceFingerprint(draft, kept.slicePath) === kept.stamp) {
      inspectorHeld.push({ selection: kept.selection, slicePath: kept.slicePath });
      inspectorBlocking += kept.count;
    }
  }

  // ── The SERVER's refusal is not advisory — and it is DOCUMENT-scoped ──
  //
  // Everything above is about a verdict the CLIENT predicts, and the ruling
  // there stands untouched: a live Zod issue stays advisory. This is the other
  // kind of verdict — one the SERVER returned, on the wire, about THIS exact
  // document. `doSave`'s 422 branch records it here.
  //
  // ⭐ Why this does not narrow the advisory ruling above. That ruling is
  // conditioned, in its own words, on the server ACCEPTING the draft: the wedge
  // it exists to prevent is a dead-bolt "on a draft the server accepts, with no
  // on-screen editor able to take the key back out". A refusal cannot be armed
  // by a draft the server accepts — there is no 422 to arm it with. So the skew
  // this page fears (client stricter than server) structurally cannot reach
  // this term: it holds only what the server has ALREADY refused, and so
  // refuses only what is already refused one layer down. Nothing is predicted
  // here; the discriminator is observed. Both halves are pinned by
  // `ResourceEditPage.schemaAdvisory.test.tsx`.
  //
  // ⭐ Why it is DOCUMENT-scoped where `inspectorBlocking` is SELECTION-scoped.
  // The measured wedge (`9073cf018`) is an author who adds a Lookup field
  // with an empty target, then selects an unrelated already-saved field and
  // renames it. `inspectorBlocking` above expired with the selection then (it
  // keeps a verdict with the draft since objectstack#27629, but only one an
  // inspector reported, and the server's refusal is not one) — so it was
  // already gone by that second step, and every later auto-save PUTs the half-filled
  // document again and is refused again, while the designer renders the rename
  // as applied and the server has none of it. ⛔ The fix is NOT to widen that
  // stamp: a selection-scoped term cannot carry a document-scoped invariant.
  // This term has no selection in it at all, which is exactly why it survives.
  const [saveRefusal, setSaveRefusal] = React.useState<SaveRefusal | null>(null);
  // The wire body the server's issue paths address. `fromDraft` is the same
  // serialiser `doSave` applies before `client.save`, so arming and gating read
  // the same shape by construction rather than by coincidence.
  const refusalProbeBody = React.useCallback(
    (d: Record<string, unknown>): Record<string, unknown> => {
      try {
        return config.fromDraft ? config.fromDraft(d) : d;
      } catch {
        return d;
      }
    },
    [config],
  );
  // Outstanding while ANY slice the refusal named is still byte-identical to
  // what the server refused. Editing the offending field — or deleting it —
  // changes that slice and releases the block; editing an UNRELATED field does
  // not, which is the whole point. A refusal that localised nothing
  // (`held: []`) is deliberately open: see `issueSliceFingerprint`.
  const refusalBlocking = React.useMemo(() => {
    if (!saveRefusal) return 0;
    const body = refusalProbeBody(draft);
    return saveRefusal.held.filter(
      (h) => issueSliceFingerprint(body, h.slicePath) === h.fingerprint,
    ).length;
  }, [saveRefusal, draft, refusalProbeBody]);
  // One item's refusal must never follow the author to the next item. Declared
  // here rather than beside the sibling `setSelection(null)` effect above only
  // because the state it clears is declared here.
  React.useEffect(() => {
    setSaveRefusal(null);
    setInspectorVerdicts({});
    setPublishRefused(null);
  }, [type, name]);
  React.useEffect(() => {
    if (!editing) setSelection(null);
  }, [editing]);

  // Snapshot of the last saved draft. Used by Cancel to revert in-flight
  // edits, and as the source-of-truth when entering edit mode.
  const draftSnapshotRef = React.useRef<Record<string, unknown> | null>(null);
  // objectstack#47973 — counts the documents installed: the translations
  // typed over one (`ownTexts` below) go with it, unless `keepTexts` says
  // that its save left them unwritten.
  const [installs, setInstalls] = React.useState(0);
  const installDraft = React.useCallback((doc: Record<string, unknown>, keepTexts = false) => {
    setDraft(doc);
    draftSnapshotRef.current = doc;
    if (!keepTexts) setInstalls((n) => n + 1);
  }, []);

  // Last successful save timestamp — surfaced as "Saved HH:MM" indicator
  // next to the Save button. objectstack#36902 — there is no auto-save: a
  // Save makes the item live, so it is the author's to press (as #36511 did
  // for the designers).
  const [lastSavedAt, setLastSavedAt] = React.useState<Date | null>(null);

  // Prefetch object name list once — fuels the `ref:object` widget.
  // We don't block render on it; the widget shows a "Loading…" state.
  //
  // objectui#5170: this used to be `objectNames: string[]` + `objectsLoading:
  // boolean`, and the catch wrote `setObjectNames([])` — the exact value a
  // successful list of zero objects writes — then flipped loading to false, with
  // no error state, no banner and not even a `console.error`. The picker
  // rendered as a completed, empty list and told the operator "object_name (no
  // objects detected)". See {@link usePickerLoad}.
  //
  // Each entry keeps its authored label and its served `isSystem` mark from the
  // SAME response, so the picker can offer the label, and list the platform's
  // own objects apart (objectstack#41697), without a second list read;
  // `objectNames`, `objectLabels` and `objectSystemNames` are all derived from
  // this one state below.
  const objectsState = usePickerLoad<Array<{ name: string; label?: string; isSystem?: true }>>(
    React.useCallback(async () => {
      const list = (await client.list('object')) as Array<{ name?: string; label?: unknown; isSystem?: unknown }>;
      return list
        .filter((x): x is { name: string; label?: unknown; isSystem?: unknown } => !!x?.name)
        .map((x) => ({
          name: x.name,
          ...(typeof x.label === 'string' && x.label.trim() ? { label: x.label } : {}),
          ...(x.isSystem === true ? { isSystem: true as const } : {}),
        }))
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    }, [client]),
  );
  // Field catalog of the draft's bound/source object — fuels field-picker
  // widgets (e.g. the interface-page filter-mode selector). For a page the
  // source is `interfaceConfig.source` (interface mode) or the bound
  // `object`; other types fall back to their own `object`/`objectName`.
  // objectstack#37309 — and last, the path the type's form declares on its
  // field-picker rows (`dependsOn`, under the composites they sit in), so a
  // knowledge source's pickers offer the fields of its `source.object`.
  const sourceObjectName: string | undefined = boundObjectNameOf(draft, entry?.form);
  // The field catalog and the action catalog come from ONE `client.get('object',
  // …)` call, so they succeed together and fail together — one `LoadState` for
  // the pair, not two that could disagree (objectui#5170).
  const objectCatalogState = usePickerLoad<ObjectCatalog>(
    React.useMemo(
      () =>
        sourceObjectName
          ? async () => {
              const obj = (await client.get('object', sourceObjectName)) as { fields?: Record<string, any> | Array<any> } | null;
              return { ...objectCatalogOf(obj), object: sourceObjectName };
            }
          : null,
      [client, sourceObjectName],
    ),
  );
  // objectstack#41517 — after the author rebinds the form to another object,
  // clear the picked fields that object lacks, once ITS catalog has loaded
  // (the tag keeps a catalog still on screen for the previous object out).
  React.useEffect(() => {
    const pending = rebindPendingRef.current;
    if (!pending) return;
    // Disarm when the draft no longer binds that object (a cancel or a reset
    // replaced the buffer) or its catalog could not be read: a later read by
    // any other path must not prune.
    if (sourceObjectName !== pending || objectCatalogState.status === 'error') {
      rebindPendingRef.current = null;
      return;
    }
    if (objectCatalogState.status !== 'loaded' || objectCatalogState.data.object !== pending) return;
    rebindPendingRef.current = null;
    const names = new Set(objectCatalogState.data.fields.map((f) => f.name));
    const rows = fieldPickerRows(entry?.form);
    if (rows.length === 0) return;
    handleDraftChange((prev) => clearFieldsMissingFrom(prev, rows, names));
  }, [objectCatalogState, sourceObjectName, entry?.form, handleDraftChange]);

  // View catalog of the source object — fuels the `view-ref` picker for
  // `interfaceConfig.sourceView` so the author chooses an existing view
  // instead of typing (and mistyping) a name. Views are standalone metadata
  // keyed to their object via `object` ({@link viewRefCatalog}); the LIST
  // endpoint returns name + label, which is all the picker needs.
  const objectViewsState = usePickerLoad<Array<{ name: string; label?: string }>>(
    React.useMemo(
      () =>
        sourceObjectName
          ? async () =>
              viewRefCatalog(
                (await client.list('view')) as Array<Record<string, any>>,
                sourceObjectName,
              )
          : null,
      [client, sourceObjectName],
    ),
  );

  // The permission-set catalog — fuels the `ref-multi:permission` picker
  // (objectui#12126), which the position form's `permissionSets` row declares
  // (ADR-0131 D4: a reference to a declared item is by machine name, resolved
  // registry-first). Loaded only when the form on screen declares that widget,
  // so no other editor sends the request. The list is the whole registry, not
  // one package's: a position names permission sets from the environment
  // catalog, platform-shipped sets included (ADR-0131 D3).
  const declaresPermissionSets = formDeclaresWidget(
    createMode && config.createSchema ? undefined : entry?.form,
    'ref-multi:permission',
  );
  const permissionSetsState = usePickerLoad<RegistryItemOption[]>(
    React.useMemo(
      () =>
        declaresPermissionSets
          ? async () => {
              const rows = (await client.list('permission')) as Array<{ name?: string; label?: string }>;
              return rows
                .filter((r): r is { name: string; label?: string } => typeof r?.name === 'string' && !!r.name)
                .map((r) => ({ name: r.name, label: r.label }))
                .sort((a, b) => a.name.localeCompare(b.name));
            }
          : null,
      [client, declaresPermissionSets],
    ),
  );

  // cloud#5879 — the skills an agent may name, for the `ref-multi:skill`
  // picker: every listed skill judged for the agent's package by the rule the
  // publish door and the hosted run share (`agentSkillCatalog.ts`). Loaded only
  // when the form on screen declares that widget, and again when the agent's
  // package is known (the layered read answers it) or moves.
  const declaresAgentSkills = formDeclaresWidget(
    createMode && config.createSchema ? undefined : entry?.form,
    'ref-multi:skill',
  );
  // The package the agent is bound to: the layered read's, else the one the
  // address names, else the one a create's save binds to (the same read the
  // save path makes).
  const agentSkillPackageId =
    (layered?.packageId as string | undefined) ??
    (ownerPackageId && ownerPackageId !== 'all' ? ownerPackageId : undefined) ??
    (declaresAgentSkills ? readActivePackageBinding() : undefined);
  const agentSkillsState = usePickerLoad<AgentSkillCatalog>(
    React.useMemo(
      () =>
        declaresAgentSkills
          ? () => loadAgentSkillCatalog((packageId) => client.list('skill', packageId ? { packageId } : {}), agentSkillPackageId)
          : null,
      [client, declaresAgentSkills, agentSkillPackageId],
    ),
  );

  // objectstack#38692 phase 1a — the store a knowledge source binds to (the
  // one its `adapter` names, else the deployment's) and the retrieval modes it
  // runs, for the `knowledge-retrieval-mode` picker. Loaded only when the form
  // on screen declares that widget, and again when the source names another
  // store.
  const declaresRetrievalMode = formDeclaresWidget(
    createMode && config.createSchema ? undefined : entry?.form,
    'knowledge-retrieval-mode',
  );
  const draftAdapter =
    typeof (draft as { adapter?: unknown } | null)?.adapter === 'string' && (draft as { adapter: string }).adapter.trim()
      ? (draft as { adapter: string }).adapter.trim()
      : undefined;
  const knowledgeRetrievalState = usePickerLoad<KnowledgeStoreRetrieval>(
    React.useMemo(
      () => (declaresRetrievalMode ? () => fetchStoreRetrieval(draftAdapter) : null),
      [declaresRetrievalMode, draftAdapter],
    ),
  );

  // objectstack#34908 — the audience catalog for the `ref-multi:capability`
  // picker (a list view's or a dashboard's `requiredPermissions`): the
  // capabilities the environment knows, the permission sets granting each and
  // the positions holding them. The picker reads it through this loader once
  // it is on screen, so a form without that row, or with it in a closed
  // section, sends no request.
  const loadCapabilityAudience = useCapabilityAudienceLoader(client);

  // Component ids placed on the page being edited — fuels the `ref:component`
  // picker so a page variable's `source` (the component that writes it) is
  // chosen from the real canvas components, not a free-text id. Derived from
  // the live draft so newly-added components appear immediately; a no-op empty
  // list for non-page types (they carry no `regions`).
  const componentIds = React.useMemo(
    () => (type === 'page' ? collectPageComponentIds(draft) : []),
    [type, draft],
  );

  // Each loader's `LoadState` reaches the pickers WHOLE (objectui#5228).
  //
  // This used to project each one down into a pair — the catalog array plus a
  // `*Loading` flag — with the failure arm sent alongside on a separate
  // `catalogErrors` record. That projection is what let a failed load arrive as
  // `[]`, byte-identical to a load that completed and found nothing, with the
  // rule that a picker must consult the side channel first living in a doc
  // comment. Handing the union over intact deletes both the projection and the
  // rule: a consumer cannot reach the list without the compiler having seen it
  // decide what a failure renders as.
  //
  // `objectFields` and `objectActions` are DERIVED FROM ONE STATE rather than
  // loaded twice, because they come from one `client.get('object', …)` request:
  // they succeed together and fail together, and `mapLoaded` is what makes that
  // true by construction instead of by two independent states happening to
  // agree.
  const widgetContext = React.useMemo<WidgetContext>(
    () => ({
      // objectui#8167 — this page is the generic editor for EVERY metadata
      // type, so it is the one host that cannot state a single verdict: it
      // derives one per type from the ruled table. Hard-coding a value here
      // would put one tier's scope in front of every other tier's authors,
      // which is the shape the ruling refused by name.
      conditionScope: conditionScopeForMetadataType(type),
      // objectui#9953 — the scope above and this vocabulary answer two
      // DIFFERENT questions, and this page is where both have to be answered
      // per type: `action`, `hook` and `validation` all rule `record`, but only
      // the first is evaluated where `user` is bound. Deriving it here is the
      // same move as the line above, applied to the fact that line cannot
      // carry.
      conditionSubjects: conditionSubjectsForMetadataType(type),
      // objectui#9856 — the same move once more, on the question the two lines
      // above cannot answer between them: what the raw editor's autocomplete
      // may OFFER. The builder's own default narrows a record-scoped mount to
      // what every host binds, so the `action` tier — evaluated in the browser
      // — is the one that has to declare that it binds more. Derived per type
      // here for the reason the scope is: this page edits every metadata type.
      conditionRoots: conditionRootsForMetadataType(type),
      objectNames: mapLoaded(objectsState, (list) => list.map((o) => o.name)),
      objectLabels:
        objectsState.status === 'loaded'
          ? new Map(objectsState.data.flatMap((o) => (o.label ? [[o.name, o.label] as const] : [])))
          : undefined,
      objectSystemNames:
        objectsState.status === 'loaded'
          ? new Set(objectsState.data.flatMap((o) => (o.isSystem ? [o.name] : [])))
          : undefined,
      objectFields: mapLoaded(objectCatalogState, (catalog) => catalog.fields),
      objectActions: mapLoaded(objectCatalogState, (catalog) => catalog.actions),
      objectViews: objectViewsState,
      componentIds,
      permissionSets: permissionSetsState,
      loadCapabilityAudience,
      knowledgeRetrieval: knowledgeRetrievalState,
      agentSkills: agentSkillsState,
    }),
    [
      type,
      objectsState,
      objectCatalogState,
      objectViewsState,
      componentIds,
      permissionSetsState,
      loadCapabilityAudience,
      knowledgeRetrievalState,
      agentSkillsState,
    ],
  );

  // Load layered view + initial draft.
  React.useEffect(() => {
    if (createMode) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setLoadFailed(false);
    setUnloadedBy(null);
    setDraftRefused(null);
    // objectstack#44285 — another item's content leaves the page before this
    // one is read, as on a fresh page: if the read fails, what the page holds is
    // no edit of this item. A re-read of the same item keeps what is on screen.
    const bufferOf = JSON.stringify([type, name, bundleMember ?? null]);
    if (bufferOfRef.current !== bufferOf) {
      bufferOfRef.current = bufferOf;
      setDraft({});
      draftSnapshotRef.current = null;
      setLayered(null);
      setIssues([]);
      setHasDraft(false);
      setDraftChanges(null);
      setDraftDiagnostics(undefined);
      setOutsideDraftBehind(false);
    }
    (async () => {
      try {
        const scope = {
          ...(ownerPackageId ? { packageId: ownerPackageId } : {}),
          ...(bundleMember ? { member: bundleMember } : {}),
        };
        // objectui#11773 — the draft is read at the address `doSave` writes
        // (`readActivePackageBinding`, the folded `?package=`), so the version
        // it serves is the one that save compares against.
        const draftPackage = readActivePackageBinding();
        const [lay, draftRead, pinSchemas] = await Promise.all([
          client.layered<any>(type, name, scope),
          // Draft reads are best-effort — a 404/error must not block
          // the page; readers without overlay-write permission still
          // see the published item.
          readDraftForSave<any>(client, type, name, draftPackage, bundleMember),
          // The pin schemas load beside the reads, before the cancel check, so
          // a load that is cancelled installs nothing (objectstack#40029).
          loadDraftPinSchemas(),
        ]);
        if (cancelled) return;
        // objectstack#29148 — a refused draft read installs nothing: no
        // buffer, no pin, so no save door has a body to send.
        if ('refused' in draftRead) {
          setLayered(lay);
          setDraftRefused({
            message: t('engine.studio.refusal.draftUnreadable', locale),
            detail: formatMetadataError(draftRead.refused),
          });
          setLoadFailed(true);
          setLoading(false);
          return;
        }
        // objectstack#41277 — a draft read that failed, where the layers serve
        // no `draft` to tell a pending draft from none, installs nothing too: a
        // buffer seeded from the published layer would be saved unpinned over a
        // draft this page never read.
        // objectstack#41348 — nor where they serve a pending draft (no read
        // served its version) or were read at another package than the draft;
        // only `draft: null` at the draft read's own address stands in for it,
        // pinned "no draft row" (`settleDraftRead`).
        const settled = settleDraftRead(draftRead, lay, (ownerPackageId || undefined) === draftPackage);
        if (!settled) {
          setLayered(lay);
          setDraftRefused({
            message: tFormat('engine.edit.loadFailed', locale, {
              type,
              name: name ?? '',
              message: formatMetadataError(draftRead.failed),
            }),
          });
          setLoadFailed(true);
          setUnloadedBy(client);
          setLoading(false);
          return;
        }
        const draftResp = settled.answer;
        setLayered(lay);
        // objectstack#26707 — a pending draft is judged by its own read, whose
        // verdict carries what its publish would refuse.
        const loadDraftDiagnostics = extractDraftBody(draftResp) ? draftEnvelopeDiagnostics(draftResp) : undefined;
        setDraftDiagnostics(loadDraftDiagnostics);
        // Surface server-computed load-time validation errors as inline
        // SchemaForm issues — operators see what's wrong with the
        // saved metadata immediately, not just on the next Save round-trip.
        const loadDiag = withoutRequiredRowFindings(type, loadDraftDiagnostics ?? (lay as any)?._diagnostics as
          | { valid: boolean; errors?: Array<{ path: string; message: string }> }
          | undefined);
        if (loadDiag && loadDiag.valid === false && Array.isArray(loadDiag.errors)) {
          setIssues(
            loadDiag.errors.map((e) => ({
              path: e.path || '',
              message: e.message,
            })),
          );
        } else {
          setIssues([]);
        }
        // Draft envelope from the framework is `{ type, name, item }`;
        // an empty/missing item means "no pending draft".
        const draftReal = extractDraftBody(draftResp);
        // Prefer the pending draft as the editing baseline — the
        // operator is mid-flight on this item and should see their
        // own in-progress state, not the last published version.
        // A served draft is the WHOLE document (objectui#10765): the server
        // stores a `?mode=draft` body raw and its `?state=draft` read returns
        // that row raw, and every writer of a draft sends a full document —
        // so `type` and every other inherited field are already inside it.
        // ⛔ Never spread the draft over `effective`: a spread cannot express
        // deletion, so a key the author cleared came back from the PUBLISHED
        // layer on every reload and the next save sent it again. The
        // baseline is only for an item that has no pending draft at all.
        const baseline = (lay.effective ?? lay.code ?? {}) as Record<string, unknown>;
        // objectstack#29793, objectstack#30786 — a type whose served reads are
        // translated (an object, a view, an app, a dashboard, …) is edited as
        // its author wrote it: the stored draft as-is, else the published item
        // as authored (`authoredBuffer`). Its served draft is translated for
        // this console's locale (an object's governed besides), so it is never
        // the buffer; a draft whose stored copy was not served installs
        // nothing, as above.
        const authored = editsAuthoredLayers(type) ? authoredBuffer(type, lay as AuthoredLayers, draftReal) : null;
        if (authored?.kind === 'unserved') {
          setDraftRefused({ message: t('engine.studio.refusal.draftUnreadable', locale) });
          setLoadFailed(true);
          setLoading(false);
          return;
        }
        const rawInitial: Record<string, unknown> = authored ? authored.body : draftReal ?? baseline;
        // Normalise the wire shape into the editor's draft shape (e.g.
        // `view` unwraps an expanded ViewItem's `config` into a
        // `{ list | form }` family key). No-op for types without a hook.
        const initial = config.toDraft ? config.toDraft(rawInitial) : rawInitial;
        installDraft(initial);
        // objectstack#27629 — kept inspector verdicts judged the buffer this load replaces.
        setInspectorVerdicts({});
        // objectui#11773 — the next save is pinned to what the draft read
        // served: its version, or "no draft row" when none was pending.
        recordDraftRead(type, name, draftPackage, settled.pin);
        // objectstack#36902 — and the Save's publish is pinned to the published
        // row the layers served (objectstack#36601), at the address it writes.
        // ADR-0171 D5 — and holds what went live since.
        recordPublishedVersion(type, name, draftPackage, publishedPinOf(pinSchemas, lay), publishedItem(client, type, name, scope, lay));
        setHasDraft(!!draftReal);
        setDraftChanges(draftReal ? readDraftChanges(draftResp) : null);
        // objectstack#38833 — the buffer is the server's again.
        setOutsideDraftBehind(false);
        setLoading(false);
      } catch (err: any) {
        if (!cancelled) {
          // A failed fetch is a LOAD error, not a validation error: flag it
          // so the diagnostics banner suppresses the spurious required-field
          // issues the empty-default form would otherwise produce, and make
          // the top error banner explicit about what actually went wrong.
          setLoadFailed(true);
          setUnloadedBy(client);
          setError(
            tFormat('engine.edit.loadFailed', locale, {
              type,
              name: name ?? '',
              message: err?.message ?? String(err),
            }),
          );
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, type, name, ownerPackageId, bundleMember, createMode, reloadKey, locale, recordDraftRead, recordPublishedVersion]);

  // Related drawer state. `null` = closed. We avoid querystring round-
  // trips on every keystroke; URL state is best-effort sync via effect
  // below.
  const [relatedTarget, setRelatedTarget] = React.useState<RelatedTarget | null>(null);

  const hasAnchors = React.useMemo(
    () => !createMode && !embedded && listAnchorsFor(type).length > 0,
    [type, createMode, embedded],
  );

  // objectui#12475 — History and Audit read the authoring-trail doors, which
  // objectstack#23546 narrowed to `studio.access` / `manage_metadata`: a
  // `setup.access`-only caller is offered neither entry, and neither sheet is
  // mounted for that caller. Unknown fails open.
  const canReadTrail = useCanReadAuthoringTrail();

  // objectstack#36901 (epic objectstack#36890 decision 8) — the item tools are
  // TABS of this page (`item-tools/ItemToolTabs.tsx`): details, the canvas of
  // a type that registers one, related, references, history (with the audit
  // log) and source (with the layered comparison). Each is offered on the
  // conditions its old sheet was: related for a type with anchors, history
  // for a caller who may read the authoring trail (objectui#12475). The open
  // tab is the address's `?tab=`, seeded on first render (objectui#12496), and
  // the retired sheets' values still open their tab (`layers` → Source,
  // `audit` → History). A create draft and an item embedded in another surface
  // have the details alone: the parent page owns the address.
  const hasCanvas = !createMode && !embedded && !!registeredPreview;
  // objectstack#41899 (ADR-0146 D1's note of 2026-12-19) — tabs the type
  // contributes (`item-tools/itemTypeTabs.ts`): an agent's Test run, Runs and
  // Background. The hook is told the open tab one render late (it only
  // refreshes reads on a tab change) and opens tabs through the page's own
  // address writer.
  const [typeTabOpen, setTypeTabOpen] = React.useState<ItemTabId>('details');
  const selectTabRef = React.useRef<(tab: ItemTabId) => void>(() => undefined);
  const typeTabs = useItemTypeTabs(type, {
    enabled: !embedded && !createMode,
    name: createMode ? '' : name,
    draft,
    baseline: !createMode ? ((layered?.effective as Record<string, unknown> | undefined) ?? undefined) : undefined,
    packageId: !createMode
      ? ((layered?.packageId as string | undefined) ?? (ownerPackageId && ownerPackageId !== 'all' ? ownerPackageId : undefined))
      : undefined,
    hasDraft: !createMode && hasDraft,
    activeTab: typeTabOpen,
    selectTab: (tab) => selectTabRef.current(tab),
    locale,
  });
  const contributedTabIds = typeTabs.tabs.map((tab) => tab.id).join('\u0000');
  const offeredTabs = React.useMemo(
    () =>
      createMode || embedded
        ? (['details'] as ItemTabId[])
        : offeredItemToolTabs({
            preview: hasCanvas,
            related: hasAnchors,
            trail: canReadTrail,
            contributed: contributedTabIds ? contributedTabIds.split('\u0000') : [],
          }),
    [createMode, embedded, hasCanvas, hasAnchors, canReadTrail, contributedTabIds],
  );
  const itemTab = useItemToolTab(offeredTabs, { enabled: !embedded && !createMode, aliases: typeTabs.aliases });
  selectTabRef.current = itemTab.select;
  React.useEffect(() => {
    setTypeTabOpen(itemTab.location.tab);
  }, [itemTab.location.tab]);
  // The draft review is the header's status chip (decision 8), opened here.
  const [reviewOpen, setReviewOpen] = React.useState(false);

  // ADR-0033 Phase B — `?review=1` arrival (the chat's "Review N change(s)"
  // and the Packages page's per-draft link): read the item afresh, then open
  // the review once the draft is loaded, and drop the query param
  // (`useDraftReviewArrival`, shared with the permission set's matrix).
  useDraftReviewArrival({
    enabled: !createMode,
    loading,
    hasDraft,
    reload: () => setReloadKey((k) => k + 1),
    open: () => setReviewOpen(true),
  });

  // Inspector tabs: properties form vs raw JSON source view. Source view
  // is for power users who need to edit fields the form doesn't expose
  // (e.g. nested arrays). Tracked locally — not persisted between
  // navigations since most users live in the form 99% of the time.
  const [inspectorTab, setInspectorTab] =
    React.useState<'properties' | 'source'>('properties');

  // Below the phone breakpoint the preview stacks above the inspector. Only the
  // group's orientation follows the width, never the tree: crossing the
  // breakpoint must not remount the form.
  const phone = usePhoneViewport();

  // Designer-style split-panel state. The inspector (right form panel)
  // can collapse to give the preview the full canvas. The collapsed
  // state is persisted in localStorage so the user's preference sticks
  // across navigations.
  const inspectorStorageKey = 'metadata-edit:inspector-collapsed';
  const inspectorSizeStorageKey = 'metadata-edit:inspector-size';
  const [inspectorCollapsed, setInspectorCollapsed] = React.useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(inspectorStorageKey) === '1';
  });
  // Remember the user's preferred inspector size so collapsing then
  // re-expanding restores it instead of leaving a sliver. react-resizable-
  // panels' built-in expand() returns to the size right before collapse
  // which is often near 0, hence the explicit memory. The value is a
  // PERCENT (the panel's `asPercentage`, stored as a bare number) and is
  // handed to the panel as a `%` string, never as a number (pixels in v4).
  const lastInspectorSizeRef = React.useRef<number>(38);
  // Hydrate from localStorage on mount.
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const v = Number(window.localStorage.getItem(inspectorSizeStorageKey));
    if (Number.isFinite(v) && v >= 22 && v <= 80) {
      lastInspectorSizeRef.current = v;
    }
  }, []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const inspectorPanelRef = React.useRef<any>(null);
  const toggleInspector = React.useCallback(() => {
    setInspectorCollapsed((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(inspectorStorageKey, next ? '1' : '0');
      }
      return next;
    });
  }, []);
  // Drive the imperative panel resize from a state-change effect rather
  // than inside the setter — the latter runs before React has committed
  // the new state and react-resizable-panels can race with its own
  // onResize observer, producing tiny re-expanded sizes.
  // ⚠️ resize() treats numeric values as **pixels**; pass a string to
  // get a percentage. resize(38) → 38px (~2.7%); resize('38%') → 38%.
  React.useEffect(() => {
    const handle = inspectorPanelRef.current;
    if (!handle) return;
    if (inspectorCollapsed) {
      handle.resize?.('0%');
    } else {
      const target = lastInspectorSizeRef.current || 38;
      handle.resize?.(`${target}%`);
    }
  }, [inspectorCollapsed]);

  // Canvas-local UX state — preview-only view (hides design chrome
  // without dropping dirty edits) and fullscreen (canvas takes over the
  // viewport so designers can focus). Both are session-scoped.
  const [previewOnly, setPreviewOnly] = React.useState(false);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  // Lock body scroll while fullscreen so the underlying page can't peek
  // through and the user's scroll position is preserved on exit.
  React.useEffect(() => {
    if (typeof document === 'undefined') return;
    if (!isFullscreen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [isFullscreen]);
  // Escape exits fullscreen. objectstack#36900 — not an Escape a dialog over
  // the page (the command palette, a confirm) already took to close itself:
  // Radix's dismissable layer marks the one it acts on `defaultPrevented`.
  React.useEffect(() => {
    if (typeof window === 'undefined' || !isFullscreen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        setIsFullscreen(false);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullscreen]);

  // ── Is this item a packaged ARTIFACT, or org-authored content? ────────
  // The two-tier authorization model (PR-10d.7) applies a different gate to
  // each: overlaying a code-shipped artifact needs `allowEnvironmentOverlay`, while
  // authoring org content needs only `allowRuntimeCreate`. Several call sites
  // below key off the answer, so it is derived ONCE here — the previous two
  // in-place copies are how the two drifted from the server (objectui#4308).
  //
  // A non-null `code` layer is NOT by itself proof of a packaged artifact: it
  // only proves that SOME package tagged the item, and org-authored items
  // carry a package tag too. Two exclusions cover that, and they mirror the
  // server rather than guessing alongside it:
  //
  //   1. `_packageId === 'sys_metadata'` — the save-path sentinel for a
  //      published org item, excluded by the protocol's own
  //      `isArtifactBacked` / `lookupArtifactItem`.
  //   2. `provenance === 'org'` (ADR-0010) — the axis that actually separates
  //      tenant-authored content from code-shipped artifacts. The sentinel in
  //      (1) holds only on the save path: boot-time rehydration of
  //      `sys_metadata` re-registers each row under its REAL package id, so a
  //      tenant's own item reads back with a code-looking `_packageId`. The
  //      framework hit exactly this and fixed it by asking provenance instead
  //      (`isTenantAuthored`, cloud#970) — an app the user had just built went
  //      un-editable at the first kernel rebuild. This page still carried the
  //      pre-cloud#970 spelling, which is objectui#4308: an object published
  //      into a WRITABLE package was mis-tiered as a packaged artifact, so
  //      this pillar alone showed the "provided by an installed package"
  //      lock while Studio treated it as editable and the server accepted the
  //      PUT.
  //
  // The server ships the answer on the layered envelope, so we read it rather
  // than re-deriving package writability from a third source. `provenance`
  // describes `code` here (the server resolves it from `code ?? overlay`, and
  // this branch already requires `code != null`); `undefined` means "no
  // opinion" (older server / unstamped item) and keeps the conservative
  // artifact reading, matching the `lock*` flags below.
  //
  // Deliberately NOT loosened: a genuine code package still reports
  // `provenance: 'package'` and stays read-only here, per the objectui#4036
  // ruling — "a code-defined package is read-only; customize in a writable
  // package" is one rule, and this change only stops it firing on packages
  // that are not code-defined.
  const isArtifactItem =
    !createMode
    && layered?.code != null
    && (layered.code as { _packageId?: string } | null)?._packageId !== 'sys_metadata'
    && layered?.provenance !== 'org';

  // ── objectui#4886 — ONE verdict decides the reset/delete verb ──────────
  //
  // Which verb the destructive control carries is a server question, and the
  // server already answers it: `resolveLockState` computes
  // `resettable = artifactBacked` and ships it on the layered envelope. This
  // page used to re-derive that answer TWICE, differently — the render side
  // asked `isArtifactItem`, `doReset()` asked `layered?.code != null` — and
  // the two disagree for a published org-own item, whose `code` layer is a
  // rehydrated `sys_metadata` row: the button rendered `Trash2` /
  // "Delete" and then executed the reset branch (refetch, stay on the page)
  // after asking "Reset overlay for …?". A button that said delete, asked
  // reset, and did reset.
  //
  // Honest tri-state. `resettable` is `boolean | undefined`:
  //   • `true`      — a package baseline exists behind the overlay, so
  //                   "Reset overlay" is the truthful verb: peel the overlay,
  //                   the code default remains, stay on the page.
  //   • `false`     — nothing to reset TO. The entry IS its `sys_metadata`
  //                   row, so the DELETE the button issues removes it
  //                   outright: `deleteMetaItem` hard-deletes the row, writes
  //                   a `delete` tombstone, and retires the item's registry
  //                   entry because no layer under it can serve the name. The
  //                   server says so in its own receipt for exactly this
  //                   population — `Deleted <type> '<name>' — it no longer
  //                   exists.`, as against `… reset to artifact default.` for
  //                   the backed one. "Delete" is the honest verb and the
  //                   confirm dialog is the consent gate — the maintainer's
  //                   2026-08-17 ruling on this card.
  //   • `undefined` — the server has NO OPINION (pre-ADR-0010 envelope, or a
  //                   transport that drops the flag). The old
  //                   `layered?.resettable !== false` read collapsed this into
  //                   `true`, i.e. it promised a baseline that may not exist.
  //                   We do not guess in the server's name: fall back to this
  //                   page's own conservative tier (`isArtifactItem`), which
  //                   is exactly what the render side already used before this
  //                   change — so a legacy server keeps its legacy rendering,
  //                   and render + confirm + execute still read ONE value.
  //
  // `??` (not `||`) on purpose: `false` from the server is an ANSWER, and must
  // not fall through to the client heuristic.
  const resettableVerdict: boolean | undefined = layered?.resettable;
  const isResetSemantic = !createMode && (resettableVerdict ?? isArtifactItem);

  // ── Can THIS item be written? Decided once, read by every gate below ────
  //
  // Two-tier authorization (PR-10d.7):
  //   - artifact-backed items need allowEnvironmentOverlay
  //   - org-authored items need allowEnvironmentOverlay OR allowRuntimeCreate
  //   - createMode is always writable (the server will gate on intent)
  // Which tier this item is in is `isArtifactItem` above.
  //
  // The type flags answer for a TYPE, and the server answers for the ITEM:
  // `editable`, the ADR-0010 protection envelope's write verdict, served on
  // the layered read this page already loads. `undefined` means "no opinion"
  // (older server / non-lockable item) and keeps the legacy behaviour; `false`
  // is an answer.
  //
  // objectui#12169 — the item answer is the only one that can tell two items
  // of the same type apart. ADR-0131 D6 seals managed content: the
  // `OS_METADATA_WRITABLE` hatch opens a type's items that no package ships,
  // and never an item a package ships. So on a hatch-elevated type
  // `allowEnvironmentOverlay` is true for both, and the server's `editable`
  // is `false` for the packaged one (objectstack `servedLockState`, through
  // the same seal predicate the write door asks). ⛔ This page does not read
  // `overrideSource` to tell the hatch from the registry opt-in: that would
  // be a client copy of the seal rule, and the served answer already holds
  // the server's.
  //
  // Hoisted above the designer auto-on effect below, which used to carry its
  // own copy of the type half without the item half. That copy put a sealed
  // item's canvas into design mode with nothing to save it with.
  const lockEditable = layered?.editable !== false;
  // objectui#12982 — a declaration-only catalog (declared sharing rules) is
  // read-only in the environment scope whatever the type entry offers: the
  // items an environment authors are records of another object
  // (`sharing-rule-catalog.ts`), so a save here would author a second kind.
  const declarationOnly = isEnvironmentScope(searchParams) && !!declarationOnlyAuthoredObject(type);
  const canWriteByType = declarationOnly
    ? false
    : createMode
      ? !!(entry?.allowEnvironmentOverlay || entry?.allowRuntimeCreate)
      : isArtifactItem
        ? !!entry?.allowEnvironmentOverlay
        : !!(entry?.allowEnvironmentOverlay || entry?.allowRuntimeCreate);
  const itemWritable = canWriteByType && (createMode || lockEditable);
  // objectstack#43141 — the plan has no customer agents, so a new one cannot
  // be saved: the page says so above the form and holds both save doors. An
  // agent that exists still opens, and its save is the server's to answer.
  const planWithheld = createMode && isTypeWithheldByPlan(type);

  // ── …and may THIS CALLER write it? The caller tier, decided here too ────
  //
  // objectui#7611 — the metadata door refuses every save without
  // `manage_metadata` (measured on objectstack main: 403 "Saving a metadata
  // item requires the `manage_metadata` capability."), so a caller without it
  // gets the read-only page and the reason, not a Save that fails at the end.
  // Unknown fails open (`useCanAuthorMetadata`).
  //
  // objectui#12183 — and under a wall the security catalog is the platform
  // operator's: every door refuses a non-operator's write of a position,
  // permission set or capability, `manage_metadata` or not (objectstack
  // ADR-0131 D3, `catalog-scope.ts`). `walledDeciding` is the wall where it is
  // the gate to NAME: where the item tier would otherwise admit the write.
  //
  // Hoisted above the designer auto-on effect below, which reads `canWrite`
  // (objectui#7611 pointer 6117177535): reading the item tier alone, it put a
  // caller the server refuses into design mode with nothing to save it with.
  const canAuthor = useCanAuthorMetadata();
  const walled = useWalledCatalogReadOnly(type);
  const walledDeciding = walled && itemWritable;
  // objectstack ADR-0146 D1 (#28561) — under Studio's "All metadata" area, a
  // read-only package withholds every write this page offers: save, source
  // save, publish, discard, reset, delete and rollback all read `canWrite`.
  // The overlay save included, which the server would accept on a code
  // package's item of an overlay-allowed type. Outside the area, no change.
  const areaHost = useMetadataAreaHost();
  const hostReadOnly = !!areaHost?.readOnly;
  // objectstack#40208 (ruling 7406020670, term 3) — on a shared picklist whose
  // page offers Add option, the package's reason names that add, never "switch
  // packages": the preview's own predicate decides, so the two cannot disagree.
  const picklistAddOption = usePicklistAddOptionOffered(type === 'picklist' ? draft : null);
  // objectstack#42387 — and on a Setup-written type, Setup is named: no
  // package Studio can switch to writes it (`defaultReadOnlyHint`).
  const hostReadOnlyHint = picklistAddOption ? t('engine.studio.pkg.picklistAddOptionHint', locale) : defaultReadOnlyHint(type, locale);
  // objectstack#39472 — a read-only package's app is customized in the
  // console's design mode: under the area the page says so and links there.
  const appDesignMode = useAppDesignModeTarget(name, type === 'app' && hostReadOnly && !createMode);
  // objectstack#29148 — and none while the pending draft's read is refused.
  // objectstack#42831 — nor on a package's item with no package bound: a save
  // here would name none, which the server refuses (403) except for the few
  // package-less writes `packagedItemReadOnly.tsx` lists. Read off the binding
  // the writes send (`readActivePackageBinding`), so the two cannot disagree.
  const packagedOwner = packagedItemReadOnlyOwner({
    packaged: itemWritable && isArtifactItem && !hostReadOnly,
    binding: readActivePackageBinding(),
    layered,
  });
  const packagedReason = usePackagedItemReadOnlyReason(packagedOwner, layered, locale);
  const canWrite = itemWritable && canAuthor && !walled && !hostReadOnly && packagedOwner === null && !draftRefused;
  // objectstack#47973 — the item's own names where a translation stored in its
  // writable package covers them, as an app installed as a copy stores every
  // language: the form, the canvas and the inspectors show and edit the one in
  // the session's language, and the Save writes it beside the item. `draft`
  // stays the document as stored, which the Source tab shows.
  const ownTexts = useHeldEdits({
    client,
    type,
    name,
    packageId: canWrite && !createMode && !loading ? readActivePackageBinding() : null,
    doc: draft,
    reads: installs,
    generation: installs,
  });
  const { language: session } = useObjectTranslation();
  const reloadAppTranslations = useReloadAppTranslations();
  const shownDraft = ownTexts.shown;
  const editOwnTexts = ownTexts.edit;
  const shownRef = React.useRef({ draft, shownDraft });
  React.useLayoutEffect(() => {
    shownRef.current = { draft, shownDraft };
  });
  /** An edit channel of the document as stored, for a surface that shows `shownDraft`. */
  const overShown = React.useCallback(
    (commit: typeof handleDraftChange): typeof handleDraftChange =>
      (next) => {
        if (!ownTexts.held) return commit(next);
        const from = shownRef.current;
        const { doc, shown } = editOwnTexts(from.draft, typeof next === 'function' ? next(from.shownDraft) : next);
        // Two edits in one event build on each other.
        shownRef.current = { draft: doc, shownDraft: shown };
        commit(doc);
      },
    [ownTexts.held, editOwnTexts],
  );
  const handleShownDraftChange = React.useMemo(() => overShown(handleDraftChange), [overShown, handleDraftChange]);
  const handleShownChange = React.useMemo(() => overShown(handleCreateAwareChange), [overShown, handleCreateAwareChange]);
  const textNote = useHeldTextNote(holdsTexts(draft, ownTexts.held), ownTexts.held, locale);
  const textNoteLine = textNote && (
    <p role="note" className="mb-3 text-2xs leading-snug text-muted-foreground" data-testid="resource-text-language-note">
      {textNote}
    </p>
  );
  /** Write the pending translations, as the item was `saved`; the reason when they were refused, which keeps them on the page. */
  async function saveOwnTexts(saved: Record<string, unknown> | null): Promise<string | null> {
    if (ownTexts.pending.size === 0) return null;
    try {
      await ownTexts.save(client, { pendingDraft: t('designer.field.translationPendingDraft', locale) }, saved);
    } catch (err) {
      return formatMetadataError(err);
    }
    await reloadAppTranslations(session);
    emitMetadataRefresh();
    return null;
  }
  // Auto-enable design mode for designer-capable types. We do this once
  // per (type,name) navigation so the user lands in the productive
  // state instead of having to click "Edit". An item this caller cannot
  // write (`canWrite` false) keeps the old behavior. The check happens inside
  // the effect to avoid hook-order issues with the early `loading`
  // return below.
  const designerAutoOnRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    designerAutoOnRef.current = null;
  }, [type, name]);
  React.useEffect(() => {
    if (createMode || embedded || loading) return;
    const key = `${type}/${name ?? ''}`;
    if (designerAutoOnRef.current === key) return;
    if (!designerType) return;
    // The gate the Save button below reads (`canWrite`), not a copy of it. An
    // in-place copy of the artifact heuristic answered differently from the
    // Save gate for one item (objectui#4308), a copy of the type half alone
    // opened a sealed item in design mode (objectui#12169), and the item tier
    // alone opened it for a caller the server refuses (objectui#7611).
    if (!canWrite) return;
    designerAutoOnRef.current = key;
    setEditing(true);
  }, [type, name, createMode, embedded, loading, canWrite, designerType]);

  // Keyboard shortcut: Cmd/Ctrl+\ toggles the inspector. This is the
  // designer convention shared by Figma, VS Code (Cmd+B), Sketch — `\`
  // sits next to Return so it's reachable one-handed.
  React.useEffect(() => {
    if (typeof window === 'undefined' || embedded) return;
    function onKey(e: KeyboardEvent) {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.shiftKey || e.altKey) return;
      if (e.key !== '\\') return;
      // Ignore when typing in an editor (textarea / contenteditable).
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      e.preventDefault();
      toggleInspector();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [embedded, toggleInspector]);

  React.useEffect(() => {
    if (typeof window === 'undefined' || embedded) return;
    // `?open=` on first mount restores the Related drawer target. `?tab=` is
    // read by `useItemToolTab`'s initializer, not here (objectui#12496).
    const sp = new URLSearchParams(window.location.search);
    const open = sp.get('open');
    if (open && open.includes(':')) {
      const [t, n] = open.split(':', 2);
      if (t && n) setRelatedTarget({ kind: 'metadata', type: t, name: n });
    }
    // intentionally empty deps — first mount only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reflect drawer target into the URL so refresh/share works.
  React.useEffect(() => {
    if (typeof window === 'undefined' || embedded) return;
    const url = new URL(window.location.href);
    if (relatedTarget?.kind === 'metadata') {
      url.searchParams.set('open', `${relatedTarget.type}:${relatedTarget.name}`);
    } else {
      url.searchParams.delete('open');
    }
    window.history.replaceState({}, '', url.toString());
  }, [relatedTarget, embedded]);

  function labelForIssuePath(path: string): string {
    const key = path.split('.')[0];
    if (!key) return path;
    // Resolve the human label for the HEAD segment from the form/schema.
    const headLabel = ((): string => {
      const formForLabels = (createMode && config.createSchema ? undefined : entry?.form);
      const sections = Array.isArray(formForLabels?.sections) ? formForLabels.sections : [];
      for (const section of sections) {
        const fields = Array.isArray(section?.fields) ? section.fields : [];
        for (const field of fields) {
          if (typeof field === 'string') {
            if (field === key) return field;
          } else if (field?.field === key) {
            return String(field.label ?? key);
          }
        }
      }
      const props = (schema?.properties ?? {}) as Record<string, any>;
      // A create form's row names itself in the reader's language (`formField`).
      return String(props[key]?.formField?.label ?? props[key]?.title ?? key);
    })();
    // For a NESTED path (e.g. `widgets.2.layout`) append a readable trail naming
    // the offending element + sub-field, so a terse "Widgets: Invalid input"
    // becomes "Widgets → priority_split → layout".
    return describeIssuePath(headLabel, path, draft);
  }

  async function doSave(force: boolean) {
    setSaving(true);
    setError(null);
    setPublishRefused(null);
    setIssues([]);
    // objectstack#47973 — only a translation was typed: the item itself is not written.
    if (!createMode && !draftDiffers && ownTexts.pending.size > 0) {
      const refused = await saveOwnTexts(draft);
      if (refused !== null) setError(refused);
      else {
        setInstalls((n) => n + 1);
        setLastSavedAt(new Date());
        const label = typeof shownDraft.label === 'string' && shownDraft.label.trim() ? shownDraft.label.trim() : name;
        toast.success(tFormat('engine.studio.save.done', locale, { items: label }), { id: STUDIO_SAVE_TOAST_ID });
      }
      setSaving(false);
      return;
    }
    // objectstack#47973 — refused before the item is written: its name and its translation stay as they were.
    if (await ownTexts.blocked(client)) {
      setError(t('designer.field.translationPendingDraft', locale));
      setSaving(false);
      return;
    }
    judgeNavEntriesAsAdded(draft);
    if (createMode) {
      setRevealIssues(true);
      setCreateDirty(true);
    }
    // objectstack#39998 — the name a create's pinned write is in flight for,
    // so a `409 METADATA_CONFLICT` it draws is told as a taken name.
    let pinnedCreateName: string | undefined;
    try {
      // Ensure identity is set on create, and that any `createDefaults`
      // / `createBuildBody` shape (e.g. `{ fields: {} }` for object,
      // or `{ list: { data: { object } } }` for view) is present so
      // the saved body satisfies its JSONSchema. User-supplied values
      // always win over the defaults.
      // Prefer the server's authoritative create seed (from /meta/types — the
      // single source of truth in @objectstack/spec) over the locally hardcoded
      // createDefaults, so the create shape can't drift from the spec's required
      // fields (the dashboard-`layout` / action-`body` 422 family). `createSeed`
      // is a runtime field absent from the bundled GetMetaTypes type, hence the cast.
      const specCreateSeed = (entry as { createSeed?: Record<string, unknown> } | undefined)?.createSeed;
      let builtBody = createMode
        ? buildCreateModeBody(config, draft, specCreateSeed)
        // Edit mode: serialise the editor draft back to the wire shape
        // (inverse of `toDraft` — e.g. `view` folds the `{ list | form }`
        // family key back into the ViewItem `config` wrapper).
        : (config.fromDraft ? config.fromDraft(draft) : draft);
      // Async create-time augmentation (e.g. seed a record page's regions from
      // the bound object's synthesized default). Best-effort — a failure leaves
      // the un-augmented body. User/builder-supplied keys win over the seed.
      if (createMode && config.createSeed) {
        try {
          const seeded = await config.createSeed(draft, { client });
          if (seeded && typeof seeded === 'object') {
            // Seed wins over the empty defaults (`builtBody` already folded the
            // user's draft in, which only carries default-empty `regions`).
            builtBody = { ...(builtBody as Record<string, unknown>), ...seeded };
          }
        } catch { /* seed is best-effort; proceed with the un-augmented body */ }
      }
      const savedName = String(
        (builtBody as Record<string, unknown>)[identityField] ?? draft[identityField] ?? name,
      );
      const itemToSave = createMode
        ? namedCreateBody(builtBody, identityField, savedName, entry?.schema)
        : builtBody;
      if (!savedName) {
        // Said once: a form that draws it at the Name field says it there.
        if (!requiredRowIssues.some((issue) => issue.path === identityField)) {
          setError(t('engine.validation.nameRequired', locale));
        }
        setSaving(false);
        return;
      }
      // objectstack#27865 — a create whose NAME the client validator refuses is
      // held: no request, and the refusal is the inline error on the Name field
      // (revealed above). The verdict is the live pass's own, run here on the
      // same draft so a Save inside its debounce cannot slip past it.
      //
      // ⭐ This is the one place a predicted verdict holds Save, and it is
      // bounded so the dead-bolt the advisory ruling at `blockingReport`
      // guards against stays out of reach: only the create door, and only the
      // identity field — an input the create form always offers, so a client
      // stricter than the server can never wedge the author, who can always
      // type a name both accept. Every other live issue stays advisory, and an
      // edit is never held here.
      if (createMode && hasClientValidator(type, 'create')) {
        const verdict = await validateMetadataDraft(
          type,
          draft,
          entry?.schema as { required?: unknown } | undefined,
          { mode: 'create' },
        );
        if (verdict.issues.some((issue) => issue.path === identityField)) {
          setIssues(verdict.issues);
          setSaving(false);
          return;
        }
      }
      // objectstack#28179 — an unset row the served form marks `required:
      // true` holds the save, create or edit: no request, and the refusal is
      // the inline error `displayIssues` already draws on that field. The
      // server accepts the body (the override is stricter than its Zod), so
      // nothing else would refuse it. Bounded like the Name hold above: only
      // rows the form on screen offers and the author can edit report, so the
      // author can always fill what holds the save.
      if (requiredRowIssues.length > 0) {
        setSaving(false);
        return;
      }
      // objectstack#43587 — so does a list of open rows whose text is not a
      // list of objects. Its editor says so under the text; named here only
      // where that editor is not on screen (the Source tab).
      const brokenRows = brokenOpenRowLists(schema, draft);
      if (brokenRows.length > 0) {
        const unseen = brokenRows.find((field) => !inlineIssueFieldsRef.current.has(field));
        if (unseen) setError(`${labelForIssuePath(unseen)}: ${t(OPEN_ROW_LIST_REASON, locale)}`);
        setSaving(false);
        return;
      }
      // objectui#12810 — a create never saves the seed's placeholder identity
      // (`buildCreateModeBody` leaves it out). One the author left unset that
      // the type requires — a dataset's base object — is refused HERE, named,
      // with no request sent, as an empty name is above.
      const unsetPlaceholders = createMode
        ? unsetSeedPlaceholders(
            config,
            itemToSave as Record<string, unknown>,
            specCreateSeed,
            (entry?.schema as { required?: unknown } | undefined)?.required,
            identityField,
          )
        : [];
      if (unsetPlaceholders.length > 0) {
        setError(
          tFormat('engine.validation.seedPlaceholderUnset', locale, {
            fields: unsetPlaceholders.map((key) => `“${labelForIssuePath(key)}”`).join(', '),
          }),
        );
        setSaving(false);
        return;
      }
      // objectstack#36902 (epic objectstack#36890 decision 1) — a Save takes
      // effect at once, as the designers' Save does (objectstack#36511): the
      // item's draft (`PUT ?mode=draft`), then that one item's own publish
      // (`publishDetailSave`), never the package's batch. The draft binds to
      // the active software package (`?package=`) when the URL carries one;
      // the publish names the same package and member.
      //
      // objectstack#38149 (ADR-0070 D3, ADR-0084's amendment of 2026-11-26) —
      // a create whose address names no package (a deep link, Studio's
      // cross-package leg, Setup's catalog) asks the person to pick a package
      // or create one before anything is written. The answer is held for this
      // form, so a retried Save reuses it, and the item opens under it. It is
      // NOT written into the address before the save: on Studio's cross-package
      // leg a `?package=` moves the page into that package's area, which would
      // remount the form mid-save. Cancel writes nothing.
      let activePackage = readActivePackageBinding() ?? (createMode ? chosenCreatePackageRef.current ?? undefined : undefined);
      if (createMode && !activePackage) {
        const chosen = await askPackage({ typeLabel: translateMetadataType(type, locale, entry?.label ?? type), type });
        if (!chosen) {
          setSaving(false);
          return;
        }
        chosenCreatePackageRef.current = chosen;
        activePackage = chosen;
      }
      // objectstack#39998 — a create never saves over an item its package
      // already holds, published or as a draft: the first-write pin below
      // refuses only a draft, so over a published item the publish would
      // replace it live. The same name in another package is allowed
      // (ADR-0150 D2/D9).
      // objectstack#43566 — a create's address names no member: the one it
      // writes is its body's own, and every step below names it, so the publish,
      // its take-back, the re-read and the landing all address the draft saved.
      const memberField = config.bundleMemberField;
      const savedMember = createMode ? bundleMemberOf(itemToSave as Record<string, unknown>, memberField) : bundleMember;
      const savedMemberScope = savedMember ? { member: savedMember } : {};
      const takenScope = {
        ...(activePackage ? { packageId: activePackage } : {}),
        ...(memberField ? { bundle: { memberField, ...savedMemberScope } } : {}),
      };
      if (createMode) {
        const taken = await findTakenIdentifier(client, type, savedName, locale, takenScope);
        if (taken) {
          setError(createTakenSentence(type, translateMetadataType(type, locale, entry?.label ?? type), taken, locale));
          setSaving(false);
          return;
        }
      }
      const saveOptions = {
        force,
        mode: 'draft' as const,
        ...(activePackage ? { packageId: activePackage } : {}),
      };
      // The draft pending before this save — the AI assistant's, or a
      // person's from before Save took effect at once. A refused publish keeps
      // it, now carrying these edits; with none, it takes back the one this
      // save wrote.
      const hadDraft = !createMode && hasDraft;
      // objectstack#28680 — whether this save gives the item its first layer.
      const firstPublish = createMode || holdsNoLayer(layered);
      // objectui#11773 — a create, with nothing read, is the first-write pin
      // (`If-None-Match: *`): the door refuses it where the name already holds
      // a draft instead of writing over it, and reads it as a create. A save of
      // the item this editor loaded sends the pin its load or last save held.
      // objectstack#37440 — the version this Save's own draft write returned, which pins its publish.
      let draftVersion: string | undefined;
      // objectui#7611 — a type whose edit page writes the live item creates
      // it live too (`createLive`): nothing is left in the draft to publish.
      // objectstack#38149 — a create names a package now (the ask above), so
      // such a type takes the draft-and-publish path like every other.
      const createsLive = createMode && !!config.createLive && !activePackage;
      const writeItem = async (): Promise<DetailPublishOutcome | 'live' | 'reloaded'> => {
        if (createMode) {
          // objectstack#39998 — and states it IS a create (`createOnly`): the
          // pin alone covers only this lifecycle's row, so a published item with
          // no pending draft would pass it. The door refuses a name held in the
          // package in either lifecycle, the race the check above cannot close.
          pinnedCreateName = savedName;
          const receipt = await client.save<any>(type, savedName, itemToSave, { ...(createsLive ? { force } : saveOptions), ifNoneMatch: '*', createOnly: true });
          pinnedCreateName = undefined;
          draftVersion = draftReceiptVersion(receipt);
        } else if ((await saveDraftVersioned(type, savedName, itemToSave, saveOptions)) === 'reloaded') {
          // The author chose the saved version; the load effect replaces the draft.
          return 'reloaded';
        } else {
          draftVersion = heldDraftVersion(type, savedName, activePackage);
        }
        if (createsLive) return 'live';
        // objectstack#34818 — a flow whose Problems tab lists the draft's
        // publish checks: the author has read them (`publishChecksShown.ts`).
        const reviewedChecks = type === 'flow' && (draftDiagnostics?.warnings?.length ?? 0) > 0;
        if (reviewedChecks) markPublishChecksShown(type, savedName);
        try {
          return await publishDetailSave(
            client,
            {
              type,
              name: savedName,
              ...(activePackage ? { packageId: activePackage } : {}),
              ...savedMemberScope,
              ...(draftVersion ? { draftVersion } : {}),
            },
            hadDraft,
            // objectstack#36601 — pinned to the published row the load read.
            // objectstack#36963 — a create read nothing, so its publish asserts
            // there is none (`If-None-Match: *`, `publishCreated`) beside the
            // draft pin: an item another writer published under the name since
            // the check is refused, never replaced.
            createMode ? publishCreated : publishPinned,
          );
        } finally {
          if (reviewedChecks) clearPublishChecksShown(type, savedName);
        }
      };
      // objectstack#42980 — the draft write's advisories wait for the publish's
      // answer: told once the item is live, dropped when the publish is refused.
      // A create written live has no publish to wait for, so its toast is not held.
      const { result: written, announced } = await watchingAdvisories({ type, name: savedName }, () =>
        createsLive
          ? writeItem()
          : withHeldSaveAdvisories({ type, name: savedName }, writeItem, (w) => typeof w === 'object' && w.kind === 'published'),
      );
      if (written === 'reloaded') return;
      const wroteDraft = written !== 'live';
      if (written !== 'live') {
        const live = written;
        // The published row moved and the author chose to reload it.
        if (live.kind === 'reloaded') return;
        if (live.kind === 'refused') {
          // objectstack#36902 item 6 — nothing went live: the reason is shown,
          // and the edits stay on the page, unsaved.
          if (live.draftDiscarded) {
            setHasDraft(false);
            setDraftChanges(null);
            if (!createMode) recordDraftRead(type, savedName, activePackage, { ifNoneMatch: '*' });
          }
          // objectstack#36963 — a create's publish refused `409
          // METADATA_CONFLICT` (the code, never the prose): another writer
          // holds the name, published since the check or in the create's own
          // draft. Said in the translated taken-name sentence, naming the
          // holder's label as the check reads it, as the draft write's refusal is.
          if (createMode && isDraftVersionConflict(live.error)) {
            const held = await findTakenIdentifier(client, type, savedName, locale, takenScope).catch(() => null);
            setError(createTakenSentence(type, translateMetadataType(type, locale, entry?.label ?? type), held ?? { name: savedName, label: '' }, locale));
            return;
          }
          // A host that refused the agent's publish for its plan names the
          // reason; it is said in the user's language, the host's own
          // sentence behind Details.
          const planRefusal = type === 'agent' ? agentSaveRefusalSentence(live.error, locale) : undefined;
          if (planRefusal !== undefined) {
            setPublishRefused({ message: planRefusal, detail: formatMetadataError(live.error) });
            return;
          }
          setPublishRefused(
            isPublishConflictKeptEditing(live.error)
              ? { message: live.error instanceof Error ? live.error.message : String(live.error) }
              : publishRefusal(publishFailureOf(type, savedName, live.error), type, itemToSave as Record<string, unknown>, locale, activePackage),
          );
          return;
        }
      }
      // objectstack#42846 — the item is live: said once, in the words the object
      // designer's Save says it in, before the re-reads below, whose failure is
      // no refusal of this save. A save that landed with findings has said it:
      // their toast opens with "Published".
      // objectstack#47388 — a switched-off flow is saved, not running, and the
      // findings' toast does not say so: this one stands beside it. The flow's
      // own `status` is its switch: this page never saves a flow a package
      // ships, whose switch is the activation ledger's.
      const savedBody = liveBody(type, savedName, activePackage);
      const { label: savedLabel, status: savedStatus } = savedBody ?? (itemToSave as Record<string, unknown>);
      const savedOff = type === 'flow' && !isFlowSwitchedOn(savedStatus);
      if (savedOff || !announced) {
        toast.success(
          tFormat(savedOff ? 'engine.studio.save.savedOff' : 'engine.studio.save.done', locale, {
            items: typeof savedLabel === 'string' && savedLabel.trim() ? savedLabel.trim() : savedName,
          }),
          { id: STUDIO_SAVE_TOAST_ID },
        );
      }
      const textsRefused = await saveOwnTexts(savedBody);
      // Refresh layered + draft state after save — scope to the same package
      // as the initial load (ADR-0048) so a same-name collision re-reads this
      // package's own row, not another's.
      const refreshScope = { ...(ownerPackageId ? { packageId: ownerPackageId } : {}), ...savedMemberScope };
      // objectui#11799 — a create's page navigates to the item, whose load
      // reads it afresh, so `/layers` is not asked here.
      // objectstack#29793, objectstack#30786 — …except for a type whose buffer
      // IS a layer (`editsAuthoredLayers`).
      const layerless = !editsAuthoredLayers(type) && createMode;
      const [lay, draftRead] = await Promise.all([
        layerless ? layered : client.layered<any>(type, savedName, refreshScope),
        // objectui#11773 — read at the address the next save writes, so its answer pins that save.
        readDraftForSave<any>(client, type, savedName, activePackage, savedMember),
      ]);
      if (!layerless) setLayered(lay);
      if (wroteDraft && firstPublish && !activePackage) {
        // objectstack#28680 — a package-less page or dashboard made live for
        // the first time joins app navigation. Not awaited: each app write
        // reports itself (a toast with Undo, or its failure).
        void navigationWrites.created(type, savedName, lay?.effective ?? itemToSave);
      }
      if ('refused' in draftRead) {
        setDraftRefused({
          message: t('engine.studio.refusal.draftUnreadable', locale),
          detail: formatMetadataError(draftRead.refused),
        });
        setLoadFailed(true);
        return;
      }
      // objectstack#41348 — a re-read that failed is not "no draft" either: it
      // pins the next save only where the layers, read at the same package,
      // say none is pending (`settleDraftRead`); else the editor closes onto
      // the load's failure, as its load does. A create pins nothing here: its
      // page navigates to the item, whose load reads it afresh.
      const settled = createMode ? draftRead : settleDraftRead(draftRead, lay, (ownerPackageId || undefined) === activePackage);
      if (!settled) {
        setDraftRefused({
          message: tFormat('engine.edit.loadFailed', locale, {
            type,
            name: savedName,
            message: formatMetadataError(draftRead.failed),
          }),
        });
        setLoadFailed(true);
        return;
      }
      const draftResp = settled.answer;
      const draftReal = extractDraftBody(draftResp);
      setHasDraft(!!draftReal);
      setDraftChanges(draftReal ? readDraftChanges(draftResp) : null);
      setDraftDiagnostics(draftReal ? draftEnvelopeDiagnostics(draftResp) : undefined);
      if (!createMode) {
        // What remains pins the next save (normally "no draft row") and its publish.
        recordDraftRead(type, savedName, activePackage, settled.pin);
        recordPublishedVersion(type, savedName, activePackage, publishedPinOf(await loadDraftPinSchemas(), lay), publishedItem(client, type, savedName, refreshScope, lay));
      }
      // The served draft is the whole document the save just stored (see the
      // load effect, objectui#10765): take it as-is. ⛔ Not spread over
      // `effective` — that is the PUBLISHED layer, and a spread would bring a
      // key this save deleted straight back into the editor, invisibly, for
      // the next save to send. The baseline is only for a save that left no
      // draft row to read back.
      const freshBaseline = (lay?.effective ?? itemToSave) as Record<string, unknown>;
      // objectstack#29793, objectstack#30786 — the refreshed buffer of a type
      // with translated reads is the stored draft the save wrote, else the
      // published item as authored (see the load effect); with no layer at
      // all, the document this save just sent.
      const authored = editsAuthoredLayers(type) ? authoredBuffer(type, lay as AuthoredLayers, draftReal) : null;
      if (authored?.kind === 'unserved') {
        setDraftRefused({ message: t('engine.studio.refusal.draftUnreadable', locale) });
        setLoadFailed(true);
        return;
      }
      const authoredFresh = authored && Object.keys(authored.body).length > 0 ? authored.body : authored ? itemToSave : null;
      const rawFresh: Record<string, unknown> = authoredFresh ?? draftReal ?? freshBaseline;
      // Re-normalise the refreshed wire shape so the editor keeps showing
      // the canonical draft shape after a save (e.g. the backend re-expands
      // a view into the ViewItem `config` wrapper).
      const fresh = config.toDraft ? config.toDraft(rawFresh) : rawFresh;
      installDraft(fresh, textsRefused !== null);
      if (textsRefused !== null) setError(textsRefused);
      setLastSavedAt(new Date());
      setDestructiveIssues(null);
      setPendingItem(null);
      // The server took this document, so whatever it refused before is
      // settled. Cleared HERE and not on edit: an edit elsewhere in the
      // draft is not evidence the refused part was fixed — that conflation
      // is the wedge itself.
      setSaveRefusal(null);
      // Stay in design mode after save for designer-capable types so the
      // user keeps their inspector context. Non-designer types fall back
      // to the previous "exit edit on save" UX.
      const stayInEditing = !createMode && (!!getMetadataPreview(type) || hasItemTypeTabs(type));
      if (!createMode && !stayInEditing) setEditing(false);
      if (createMode) {
        // Preserve the active query string (notably `?package=…`) so the
        // post-create navigation lands on the item in the SAME package the
        // author was working in. Without this the param is dropped and the
        // editor falls back to the user's default package, where the freshly
        // saved draft doesn't exist — so it reloads a blank form.
        const landing = new URLSearchParams(searchParams);
        if (activePackage) landing.set('package', activePackage);
        if (savedMember) landing.set(BUNDLE_MEMBER_PARAM, savedMember);
        const qs = landing.toString();
        navigate(`../${encodeURIComponent(savedName)}${qs ? `?${qs}` : ''}`, {
          relative: 'path',
          // objectstack#36906 — in a Studio package's area a new dashboard or
          // report opens in its app at once, so the create's own entry is
          // replaced: Back from the app lands on the list, not on an empty
          // create page.
          replace: studioCreateLandsInApp(areaHost?.packageId, type),
        });
      }
    } catch (err: any) {
      // `err` is the client's parsed `MetadataError`: `MetadataClient`'s
      // `parseError` has already read every live wire shape onto `message`,
      // `issues` and `code` — the REST door's top-level `issues` and the HTTP
      // dispatcher's `error.details.issues` alike. Both branches below read
      // those fields. ⛔ Never `err.body`: re-reading the raw envelope is a
      // second parse, and the one this page had knew only the REST shape, so a
      // refusal the dispatcher served showed `[object Object]` with an empty
      // field path (objectui#11379).
      const parsedIssues: unknown[] = Array.isArray(err?.issues) ? err.issues : [];
      // Map destructive change → confirmation dialog.
      if (err?.status === 409 && errorCodeIs(err, 'DESTRUCTIVE_CHANGE')) {
        setDestructiveIssues(parsedIssues as Array<{ kind?: string; code?: string; path?: string; message?: string }>);
        setPendingItem(draft);
      }
      // objectstack#39998 — the create's first-write pin refused: the name was
      // taken after the check above read it. Said in the translated sentence,
      // never the door's wire text.
      else if (pinnedCreateName !== undefined && err?.status === 409 && errorCodeIs(err, 'METADATA_CONFLICT')) {
        setError(
          createTakenSentence(
            type,
            translateMetadataType(type, locale, entry?.label ?? type),
            { name: pinnedCreateName, label: pinnedCreateName },
            locale,
          ),
        );
      }
      // ADR-0070 D1/D3 — the kernel rejects authoring into a read-only
      // code/installed package (`writable_package_required`, also HTTP 422,
      // so this MUST precede the generic invalid_metadata branch below).
      // Surface an actionable message guiding the author to pick or create a
      // writable base rather than mangling it into phantom field issues.
      else if (errorCodeIs(err, 'WRITABLE_PACKAGE_REQUIRED')) {
        setError(t('engine.package.writableRequired', locale));
      }
      // Map schema validation → inline field errors.
      else if (err?.status === 422 || errorCodeIsAnyOf(err, ['INVALID_METADATA', 'INVALID_PAYLOAD'])) {
        let mapped: SchemaFormIssue[] = parsedIssues.map((x: any) => {
          const path = Array.isArray(x.path) ? x.path.join('.') : String(x.path ?? '');
          const message = String(x.message ?? 'Invalid');
          const detail = missingValueDetail({ code: x.code, message }, draft, path === '' ? [] : path.split('.'));
          return { path, message: translateSchemaIssue({ message, detail }, locale) };
        });
        // Backend's invalid_metadata sometimes returns a flat string like
        // "<type>/<name> failed spec validation: <path>: <message>".
        // Parse it into a single inline issue + summary so users see the
        // real problem instead of "0 issues".
        const raw: string = String(err?.message ?? '');
        if (mapped.length === 0 && raw) {
          const m = raw.match(/failed spec validation:\s*(.+?):\s*(.+)$/);
          if (m) {
            mapped = [{ path: m[1].trim(), message: translateValidationMessage(m[2].trim(), locale) }];
          } else {
            mapped = [{ path: '', message: translateValidationMessage(raw, locale) }];
          }
        }
        setIssues(mapped);
        // Hold the refusal against the draft slices the server named, so the
        // next Save cannot re-send the same refused document behind an
        // unrelated edit (`9073cf018`). Paths that do not localise are
        // DROPPED rather than kept as a wildcard: a refusal we cannot tie to a
        // slice must gate nothing at all.
        const probe = refusalProbeBody(draft);
        const held: SaveRefusal['held'] = [];
        const seenSlices = new Set<string>();
        for (const m of mapped) {
          const slicePath = issueSlicePath(m.path);
          if (seenSlices.has(slicePath)) continue;
          const fingerprint = issueSliceFingerprint(probe, slicePath);
          if (fingerprint === undefined) continue;
          seenSlices.add(slicePath);
          held.push({ slicePath, fingerprint, label: labelForIssuePath(m.path) });
        }
        // objectstack#35499 — a root slice has no label: it is skipped, never
        // joined as an empty name, and a refusal held only at the root says
        // the root entry's own message.
        const heldLabels = held.map((h) => h.label).filter((label) => label !== '');
        setSaveRefusal({
          held,
          summary:
            heldLabels.length > 0
              ? heldLabels.join(', ')
              : (mapped.find((m) => !m.path)?.message ?? ''),
        });
        // objectstack#27865 — a refusal the form draws in full on its fields is
        // said there, once. Only where the summary banner reads these issues
        // (a client validator exists), so a field that leaves the screen still
        // has its message somewhere. Judged by the drawn path prefixes, the
        // rows the form places an issue on (objectstack#35499, objectstack#35628).
        const drawnInline =
          hasClientValidator(type, draftMode) &&
          mapped.every((m) => !!m.path && issuePathDrawnBy(inlineIssueFieldsRef.current, m.path));
        if (drawnInline) {
          setError(null);
        } else if (mapped.length === 1 && !mapped[0].path) {
          setError(mapped[0].message);
        } else if (mapped.length === 1) {
          setError(`${labelForIssuePath(mapped[0].path)}: ${mapped[0].message}`);
        } else {
          const summary = validationSummary({
            issues: mapped,
            drawn: inlineIssueFieldsRef.current,
            labelFor: labelForIssuePath,
            locale,
          });
          if (summary.undrawn) setNamedSummary(summary.text);
          setError(summary.text);
        }
      } else {
        // A host that refused the agent's save for its plan names the reason
        // (`details.reason`); it is said in the user's language, and any
        // other refusal shows the host's own sentence.
        setError((type === 'agent' ? agentSaveRefusalSentence(err, locale) : undefined) ?? err?.message ?? String(err));
      }
    } finally {
      setSaving(false);
    }
  }

  // objectui#13333 — the reset / delete and the discard-draft confirmations
  // are asked in the console's in-app AlertDialog (the idiom `PackagesPage`
  // uses), never the browser's native `confirm()`. One slot holds whichever
  // is open; its copy is computed when it opens, from the body loaded then.
  const [pendingConfirm, setPendingConfirm] = React.useState<{
    kind: 'reset' | 'delete' | 'discard' | 'discardAi';
    title: string;
    description: string;
    actionLabel: string;
    item: string;
  } | null>(null);

  // objectstack#43645 — Cancel asks first over an unsaved edit.
  const discardQuestion = useDiscardQuestion();

  /** The item's own label from its loaded body, trimmed; empty when it carries none. */
  function ownItemLabel(): string {
    return typeof draft.label === 'string' ? draft.label.trim() : '';
  }

  function doReset() {
    const confirmKey = isResetSemantic
      ? 'engine.edit.resetConfirm'
      : 'engine.edit.deleteConfirm';
    const vars = {
      type,
      name: name ?? '',
      typeLabel: translateMetadataType(type, locale, entry?.label ?? type),
      item: ownItemLabel() || (name ?? ''),
    };
    setPendingConfirm({
      kind: isResetSemantic ? 'reset' : 'delete',
      title: tFormat(confirmKey, locale, vars),
      description: tFormat(`${confirmKey}Body`, locale, vars),
      actionLabel: t(isResetSemantic ? 'engine.edit.reset' : 'engine.edit.delete', locale),
      item: vars.item,
    });
  }

  async function runReset(resetSemantic: boolean) {
    // Two semantics, ONE verdict — see `isResetSemantic` above. Both this
    // handler and the button that triggers it read that single value, so the
    // icon, the `title`, the confirm text and the branch taken here can no
    // longer disagree about the same entry (objectui#4886). The wire call is
    // the same `DELETE /meta/:type/:name` either way; what differs is what
    // the server does with it and therefore what we must tell the user:
    //   - baseline present: the overlay row is dropped and the code default
    //     is what remains → "Reset overlay", refetch layered, stay put.
    //   - no baseline: the overlay row IS the entry, so the same DELETE
    //     destroys it → "Delete", and the current URL no longer refers to
    //     anything, so navigate back to the list.
    // `resetSemantic` is the verdict the confirm was opened with, so the
    // branch taken is the one the dialog asked about.
    setSaving(true);
    setError(null);
    try {
      // objectui#12335 — name the package whose row this removes: the SAME
      // binding the save and the publish of this loop state, read from the
      // same source, so the row reset is the row the loop wrote. Absent (not
      // empty) when the editor holds no binding; the door then resolves the
      // item's one package itself, and an item two packages hold is refused
      // `409 RESOURCE_CONFLICT`, which the `catch` below shows with the door's
      // own sentence, as every refused write on this page is shown.
      const activePackage = readActivePackageBinding();
      // The body being deleted, read before the DELETE: its provenance decides
      // whether the delete writes navigation (objectstack#28680).
      const deletedBody = layered?.effective;
      const answer = await client.reset<{ reset?: boolean; message?: string } | undefined>(type, name, {
        ...(activePackage ? { packageId: activePackage } : {}),
        ...memberScope,
      });
      // objectstack#43370 — the door answers `200` with `reset: false` when it
      // removed nothing (a customization stored under no package, an item
      // somebody else removed first), and `message` says why. The page shows
      // it, and stays: no way back to the list, no navigation write.
      const nothingRemoved = answer?.reset === false;
      // objectstack#44202 — …and when a customization still shows after a reset
      // that removed one, `message` says which row that is and how to remove it.
      let stillCustomized = false;
      // objectui#11773 — the buffer below is re-read from the layers, with no
      // draft read behind it, so nothing pins its next save. A delete that
      // removed nothing re-reads nothing: the buffer is still the loaded one,
      // and keeps the pins it was loaded with.
      if (resetSemantic || !nothingRemoved) forgetDraftVersion();
      // objectstack#28680 — a real delete (no baseline remains) of a
      // package-less page or dashboard drops it from app navigation. A reset
      // leaves the item in place, so it writes nothing. Not awaited: each app
      // write reports itself (a toast with Undo, or its failure).
      if (!resetSemantic && !activePackage && !nothingRemoved) {
        void navigationWrites.deleted(type, name, deletedBody);
      }
      if (resetSemantic) {
        const lay = await client.layered<any>(type, name, layeredScope);
        setLayered(lay);
        stillCustomized = lay?.overlay != null;
        // objectstack#36902 — the next Save's publish is pinned to the row read.
        recordPublishedVersion(type, name, activePackage, publishedPinOf(await loadDraftPinSchemas(), lay), publishedItem(client, type, name, layeredScope, lay));
        // objectstack#29793 — the published item as its author wrote it.
        const fresh = authoredPublished(type, lay as AuthoredLayers);
        installDraft(fresh);
        // Designer-capable types stay in design mode; allow the auto-on
        // effect to re-trigger after this reset.
        if (getMetadataPreview(type) || hasItemTypeTabs(type)) {
          designerAutoOnRef.current = null;
        } else {
          setEditing(false);
        }
      } else if (!nothingRemoved) {
        // No artifact baseline → return to the list view (in its scope).
        navigate(`../${scopeSuffix}`, { relative: 'path' });
      }
      if ((nothingRemoved || stillCustomized) && answer?.message) setError(answer.message);
    } catch (err: any) {
      setError(err?.message ?? String(err));
    } finally {
      setSaving(false);
    }
  }

  // objectstack#36902 (decision 14) — publish a draft that was already pending
  // (a person's from before Save took effect at once): that one item, pinned
  // like a Save's publish. Mirrors `doSave`'s refresh pattern so the editor
  // stays in sync with the new baseline.
  async function doPublish() {
    setPublishing(true);
    setError(null);
    setPublishRefused(null);
    try {
      // State the SAME package the save step already stated — read from the
      // same single source, so the two calls of one loop can never disagree.
      // Absent (not empty) when the designer holds no binding: the framework
      // branches on the KEY BEING PRESENT downstream, where a present-but-null
      // package pins the draft lookup to unbound rows and a packaged draft
      // stops being found (`no_draft`) — see objectstack `9e04c3e35`'s own warning.
      const activePackage = readActivePackageBinding();
      // objectstack#28680 — whether this publish is the item's first: before
      // it, the item held no layer at all (its body lived only in the draft).
      const firstPublish = holdsNoLayer(layered);
      // objectstack#34818 — a flow whose Problems tab is listing the draft's
      // publish checks: the author has read them, so the post-publish toast
      // keeps its one title line (`publishChecksShown.ts`). Marked for this
      // publish's flight only.
      const reviewedChecks = type === 'flow' && (draftDiagnostics?.warnings?.length ?? 0) > 0;
      if (reviewedChecks) markPublishChecksShown(type, name);
      try {
        // objectstack#36601 — pinned to the published row the load read.
        const outcome = await publishPinned(client, type, name, {
          ...(activePackage ? { packageId: activePackage } : {}),
          ...memberScope,
        });
        // The published row moved and the author chose to reload it.
        if (outcome === 'reloaded') return;
      } catch (err) {
        // objectstack#36902 item 6 — the refusal's reason, in the designers' words.
        setPublishRefused(
          isPublishConflictKeptEditing(err)
            ? { message: err instanceof Error ? err.message : String(err) }
            : publishRefusal(publishFailureOf(type, name, err), type, refusalProbeBody(draft), locale, readActivePackageBinding()),
        );
        return;
      } finally {
        if (reviewedChecks) clearPublishChecksShown(type, name);
      }
      emitMetadataRefresh();
      // objectui#11773 — the draft is re-read at the address the next save
      // writes, so its answer pins that save (see the load effect).
      const [lay, draftRead] = await Promise.all([
        client.layered<any>(type, name, layeredScope),
        readDraftForSave<any>(client, type, name, activePackage, bundleMember),
      ]);
      // objectstack#29148 — a draft that remains after the publish and whose
      // read is refused is not "no draft": nothing is installed over it.
      if ('refused' in draftRead) {
        setLayered(lay);
        setDraftRefused({
          message: t('engine.studio.refusal.draftUnreadable', locale),
          detail: formatMetadataError(draftRead.refused),
        });
        return;
      }
      // objectstack#41348 — nor is a draft that remains after the publish and
      // whose re-read failed, unless the layers at the same package say none
      // remains (`settleDraftRead`).
      const settled = settleDraftRead(draftRead, lay, (ownerPackageId || undefined) === activePackage);
      if (!settled) {
        setLayered(lay);
        setDraftRefused({
          message: tFormat('engine.edit.loadFailed', locale, {
            type,
            name: name ?? '',
            message: formatMetadataError(draftRead.failed),
          }),
        });
        return;
      }
      const draftResp = settled.answer;
      setLayered(lay);
      // objectstack#28680 — a package-less page or dashboard published for the
      // first time is created: it joins app navigation here. A later publish
      // of the same item is an update and writes nothing. Not awaited: each
      // app write reports itself (a toast with Undo, or its failure).
      if (firstPublish && !activePackage) {
        void navigationWrites.created(type, name, lay.effective);
      }
      const draftReal = extractDraftBody(draftResp);
      setHasDraft(!!draftReal);
      setDraftChanges(draftReal ? readDraftChanges(draftResp) : null);
      setDraftDiagnostics(draftReal ? draftEnvelopeDiagnostics(draftResp) : undefined);
      // After a publish the promoted body IS `effective` and the draft row is
      // normally gone; a draft that does remain is a whole document and is
      // taken as-is (objectui#10765). ⛔ Not spread over `effective`: the
      // spread cannot express deletion and would resurrect a published key
      // the draft had cleared.
      const freshBaseline = (lay.effective ?? draft) as Record<string, unknown>;
      // objectstack#29793, objectstack#30786 — the buffer of a type with
      // translated reads after the publish: the stored draft that remains,
      // else the promoted body as authored.
      const authored = editsAuthoredLayers(type) ? authoredBuffer(type, lay as AuthoredLayers, draftReal) : null;
      if (authored?.kind === 'unserved') {
        setDraftRefused({ message: t('engine.studio.refusal.draftUnreadable', locale) });
        setLoadFailed(true);
        return;
      }
      const rawFresh: Record<string, unknown> = authored ? authored.body : draftReal ?? freshBaseline;
      // Same wire-to-editor normalisation the load and save refreshes apply.
      const fresh = config.toDraft ? config.toDraft(rawFresh) : rawFresh;
      installDraft(fresh);
      // objectui#11773 — the publish dropped the draft the held version named;
      // the re-read says what the next save is pinned to (normally "no draft
      // row").
      recordDraftRead(type, name, activePackage, settled.pin);
      recordPublishedVersion(type, name, activePackage, publishedPinOf(await loadDraftPinSchemas(), lay), publishedItem(client, type, name, layeredScope, lay));
    } catch (err: any) {
      setError(err?.message ?? String(err));
    } finally {
      setPublishing(false);
    }
  }

  // Discard the pending draft (`DELETE ?state=draft`). The published
  // overlay is untouched; the editor reverts to showing the live body.
  function doDiscardDraft() {
    // objectui#12690 — the confirm and the toast name the item by the label
    // its loaded body carries (the one the assistant context above reads),
    // and by the machine `type/name` only when it carries none. Read once,
    // when the confirm opens, before the discard swaps the body.
    const item = ownItemLabel() || `${type}/${name ?? ''}`;
    setPendingConfirm({
      kind: 'discard',
      title: tFormat('engine.edit.discardDraftConfirm', locale, { item }),
      description: t('engine.edit.discardDraftConfirmBody', locale),
      actionLabel: t('engine.edit.discardDraft', locale),
      item,
    });
  }

  // objectstack#36902 (decision 1, the designers' rule of objectstack#36660) —
  // drop the AI assistant's draft of this one item, at the package and member
  // it was read at (`DELETE /meta/:type/:name?state=draft`), back to the live
  // version. Edits not yet saved go with it, so they are asked about first,
  // in the page's in-app confirm (objectui#13333), not the native one.
  function discardAiDraft() {
    if (isDirty) {
      setPendingConfirm({
        kind: 'discardAi',
        title: t('engine.studio.aiDraft.discard', locale),
        // objectstack#38302 — an item that holds no layer was never published: the discard deletes it.
        description: aiDraftDiscardConfirmUnsaved(locale, !holdsNoLayer(layered)),
        actionLabel: t('engine.studio.aiDraft.discard', locale),
        item: ownItemLabel() || `${type}/${name ?? ''}`,
      });
      return;
    }
    void runDiscardAiDraft();
  }

  async function runDiscardAiDraft() {
    setDiscardingAiDraft(true);
    setError(null);
    setPublishRefused(null);
    try {
      const activePackage = readActivePackageBinding();
      await client.reset(type, name, {
        state: 'draft',
        ...(activePackage ? { packageId: activePackage } : {}),
        ...memberScope,
      });
      setHasDraft(false);
      setDraftChanges(null);
      // The load installs the live version and pins the next save to it.
      setReloadKey((k) => k + 1);
      // The ledger behind Changes re-reads, one item fewer.
      emitMetadataRefresh();
    } catch (err) {
      setError(
        tFormat('engine.studio.aiDraft.discardFailed', locale, {
          reason: formatMetadataError(err),
        }),
      );
    } finally {
      setDiscardingAiDraft(false);
    }
  }

  async function runDiscardDraft(item: string) {
    setSaving(true);
    setError(null);
    try {
      // objectui#12335 — the draft row the save wrote at `?package=` is
      // discarded at that same address, as `doReset` above does for the
      // active row; package-less when the editor holds no binding.
      const activePackage = readActivePackageBinding();
      await client.reset(type, name, {
        state: 'draft',
        ...(activePackage ? { packageId: activePackage } : {}),
        ...memberScope,
      });
      // objectui#11773 — the discard dropped the draft the held version named,
      // and no draft read follows it: nothing pins the next save.
      forgetDraftVersion();
      // objectui#11799 — a discard makes no layer: an item this page loaded
      // with no layer still has none, and `/layers` would answer 404.
      const lay = layered && holdsNoLayer(layered) ? layered : await client.layered<any>(type, name, layeredScope);
      setLayered(lay);
      // objectstack#36902 — the next Save's publish is pinned to the row read.
      recordPublishedVersion(type, name, activePackage, publishedPinOf(await loadDraftPinSchemas(), lay), publishedItem(client, type, name, layeredScope, lay));
      // objectstack#29793 — the published item as its author wrote it.
      const fresh = authoredPublished(type, lay as AuthoredLayers);
      installDraft(fresh);
      setHasDraft(false);
      setDraftChanges(null);
      setDraftDiagnostics(undefined);
      emitMetadataRefresh();
      // objectui#12303 — the discard is said, naming what it discarded, through
      // the console's shared toast (`sonner`, the one Studio's publish uses).
      // Only here, after the DELETE and the re-read landed: a refused discard
      // goes to the `catch` below and keeps showing its error instead.
      toast.success(tFormat('engine.edit.draftDiscarded', locale, { item }));
    } catch (err: any) {
      setError(err?.message ?? String(err));
    } finally {
      setSaving(false);
    }
  }

  // Dirty detection: cheap structural comparison via JSON. The draft is
  // small (a single metadata record) so this is fine on each render.
  // Used to surface an "unsaved" indicator next to the Save button.
  // Must be declared BEFORE any early returns to preserve hook order.
  const draftDiffers = React.useMemo(() => {
    if (createMode) return createDraftHoldsEdit(draft, untouchedCreateDraft);
    const snap = draftSnapshotRef.current;
    if (!snap) return false;
    try {
      return JSON.stringify(draft) !== JSON.stringify(snap);
    } catch {
      return false;
    }
  }, [draft, createMode, untouchedCreateDraft]);
  const isDirty = draftDiffers || ownTexts.pending.size > 0;

  // objectstack#38833 — the item's draft state follows a change made outside
  // this tab. `hasDraft` (the header's "Unpublished draft" chip, the
  // unpublished-changes strip and the AI draft's notice) was set only by this
  // page's own load, save, publish and discard, so a publish of the item from
  // MCP, REST or another tab left the page offering Discard and Publish on a
  // draft that no longer existed until a browser reload. The metadata-refresh
  // pulse is the signal: `usePendingDrafts` sends it when its focus refetch or
  // `PENDING_DRAFTS_POLL_MS` poll finds the ledger moved (objectstack#32592
  // phase 1), and every publish path in this tab sends it too. On a pulse the
  // page reads the item's own draft once, at the address its saves write, and
  // acts only when the draft's presence differs from what the page shows, or,
  // with no draft, the published item does (objectstack#48074: `os push`, which
  // leaves no draft). A pulse sent while this page itself writes asks for the
  // draft alone: that write reads the published item back where it changes it.
  //  - no unsaved edit: the page's own load re-runs, so the buffer, the layers,
  //    both pins and the marks are the server's again;
  //  - unsaved edits: ⛔ the buffer is never replaced. A draft that went away
  //    takes its marks with it (the edits stay on screen, unsaved; their Save
  //    meets the conflict dialog, since the draft its pin names is gone), and
  //    a draft that appeared shows nothing yet. Either way the load re-runs
  //    once the page holds no unsaved edit (`outsideDraftBehind`, declared beside
  //    `hasDraft`: the load clears it).
  // ⛔ A published change under a pending draft never re-runs the load: the
  // load pins the draft's publish to the published version it reads, and the
  // publish would then replace that change without a question. Left alone, it
  // meets the conflict dialog.
  // A pulse that arrives while the page loads, saves, publishes or discards is
  // checked after that settles; an unchanged answer changes nothing.
  // objectstack#44285 — a page whose load got no answer runs that load again on
  // the pulse instead: there is no loaded draft state to compare. Unsaved edits
  // (a re-read of the same item failed under them) hold it the same way. A
  // client that was never answered is replaced on the same pulse
  // (`useMetadataClient`), and that alone starts the load.
  const [outsidePulse, setOutsidePulse] = React.useState({ sent: 0, byOthers: 0 });
  const [outsidePulseChecked, setOutsidePulseChecked] = React.useState(outsidePulse);
  const ownWrite = saving || publishing || discardingAiDraft;
  const ownWriteRef = React.useRef(ownWrite);
  ownWriteRef.current = ownWrite;
  React.useEffect(() => subscribeMetadataRefresh(() => {
    const byOthers = ownWriteRef.current ? 0 : 1;
    setOutsidePulse((prev) => ({ sent: prev.sent + 1, byOthers: prev.byOthers + byOthers }));
  }), []);
  const outsideCheckHeld = createMode || loading || ownWrite;
  // A change seen under unsaved edits, and the page now holds none.
  const outsideRelease = outsideDraftBehind && !isDirty;
  React.useEffect(() => {
    if ((outsidePulse.sent === outsidePulseChecked.sent && !outsideRelease) || outsideCheckHeld || !name) return;
    let cancelled = false;
    const pulse = outsidePulse;
    if (unloadedBy) {
      if (unloadedBy !== client) return;
      setOutsidePulseChecked(pulse);
      setOutsideDraftBehind(isDirty);
      if (!isDirty) setReloadKey((k) => k + 1);
      return;
    }
    void (async () => {
      const read = await readDraftForSave(client, type, name, readActivePackageBinding(), bundleMember);
      // A refused read (403) and a failed one (no answer, no pin) say nothing
      // about the draft: the page keeps what it shows. "No draft" is a `null`
      // answer pinned `If-None-Match: *` (`draftPinOf`).
      const unread = 'refused' in read || (read.answer === null && read.pin === null);
      const pending = !('refused' in read) && !!extractDraftBody(read.answer);
      // No draft, here or there: the page shows the published item, asked for
      // at the address of its load. A failed read says nothing about it.
      const ownPulse = pulse.byOthers === outsidePulseChecked.byOthers;
      const served = cancelled || outsideRelease || ownPulse || unread || hasDraft || pending
        ? null
        : await client.layered<any>(type, name, {
            ...(ownerPackageId ? { packageId: ownerPackageId } : {}),
            ...(bundleMember ? { member: bundleMember } : {}),
          }).catch(() => null);
      if (cancelled) return;
      setOutsidePulseChecked(pulse);
      // The load reads the item as it is now. The flag is cleared here, not by
      // the load: a load that fails or returns early must not leave it set, or
      // this effect would re-run straight away and reload again, unbounded.
      if (outsideRelease) {
        setOutsideDraftBehind(false);
        setReloadKey((k) => k + 1);
        return;
      }
      if (unread || (pending === hasDraft && !publishedItemMoved(layered, served))) return;
      if (!isDirty) {
        setReloadKey((k) => k + 1);
        return;
      }
      if (!pending) {
        setHasDraft(false);
        setDraftChanges(null);
        setDraftDiagnostics(undefined);
      }
      setOutsideDraftBehind(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [outsidePulse, outsidePulseChecked, outsideRelease, outsideCheckHeld, client, type, name, ownerPackageId, bundleMember, hasDraft, layered, isDirty, unloadedBy]);

  // The write gates — hoisted above the early `loading` return so the
  // keyboard / blocker effects below can read them. The item
  // half (`itemWritable`: the type tier and the served `editable`) and the
  // caller half (`canWrite`) are decided once, next to the designer auto-on
  // effect above.
  // ADR-0010 — server-computed lock flags. undefined means "no opinion"
  // (older server / non-lockable item) → preserve legacy behaviour.
  // `deletable` is the lock gate for BOTH verbs, not just the delete one:
  // reset and delete are the same `DELETE /meta/:type/:name` call, and the
  // server gates it once, through `evaluateLockForDelete` (`assertLockAllowsDelete`
  // runs on every `deleteMetaItem`, artifact-backed or not). `resettable` is
  // NOT a permission — it is `artifactBacked`, i.e. "is there a baseline to
  // reset to", which is why it now drives the VERB (`isResetSemantic`) and no
  // longer doubles as the button's lock gate (objectui#4886).
  const lockDeletable = layered?.deletable !== false;
  const lockReason = layered?.lockReason;
  const isLocked = layered?.lock && layered.lock !== 'none';
  const readOnly = !canWrite && !createMode;
  const envScope = isEnvironmentScope(searchParams);
  const scopeSuffix = environmentScopeSuffix(searchParams);
  const environmentSections =
    envScope && !createMode && !embedded ? (areaHost ? AREA_ENVIRONMENT_SECTIONS : ENVIRONMENT_SECTIONS)[type] : undefined;

  // #2272 — designer deep-link: `?sel=nav:<id>` selects the nav item with
  // that spec `id` (stable across reorders, unlike the positional selection
  // ids the canvas/inspector exchange internally), applied once per
  // param/item. The nav selection mirrors back to the URL (replace — no
  // history spam, same convention as ADR-0047 `uf_*`) so the designer's
  // selected menu is shareable and survives reload; a non-nav selection
  // clears the param. objectui#11153 — one hook with the Studio Interfaces
  // pillar's copy: the param is kept until the item has loaded, and the
  // write state it reads waits for the type registry (`entry` decides
  // `canWrite`). On an item this page cannot write, the link selects the nav
  // item WITHOUT entering editing: the preview marks it and the inspector
  // opens on it read-only.
  useNavSelDeepLink({
    enabled: type === 'app',
    scope: name,
    draft,
    loaded: !loading,
    readOnly: typesLoading ? undefined : readOnly,
    selection,
    onApply: (hit, { enterEditing }) => {
      if (enterEditing) setEditing(true);
      setSelection({ kind: 'nav', id: hit.selectionId, label: hit.label });
    },
  });

  // objectstack#36902 — no auto-save timer: a Save makes the item live, so it
  // is sent only by the button, ⌘S and the destructive-change confirmation.
  // Keep doSave fresh for the shortcut without re-binding it on every render.
  const doSaveRef = React.useRef(doSave);
  React.useEffect(() => {
    doSaveRef.current = doSave;
  });

  // Keyboard shortcut — ⌘S / Ctrl+S triggers save when dirty. Not on a page the
  // app's Design mode holds (objectstack#46519): `inert` stops no window key.
  const heldInDesignMode = useCodePageHeld();
  React.useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        if (heldInDesignMode || !canWrite || readOnly) return;
        if (!editing && !createMode) return;
        e.preventDefault();
        // Second save door — the shortcut must respect the same gate as the
        // button (objectui#4306).
        if (!saving && !planWithheld && (createMode || isDirty) && inspectorBlocking === 0 && refusalBlocking === 0) {
          doSaveRef.current(false);
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [heldInDesignMode, canWrite, readOnly, editing, createMode, saving, isDirty, inspectorBlocking, refusalBlocking, planWithheld]);

  // Leave guard (objectui#13231) — registered with the shell's unsaved-edits
  // seam, which guards every departure it can see while the draft is dirty:
  // the browser-native "leave site?" prompt on a tab close / reload, an in-app
  // link click (intercepted before the router consumes it — cheaper and more
  // compatible than useBlocker, which requires a data router; the host app
  // uses BrowserRouter), and the shell's own departures from its header,
  // workspace and sidebar menus, which navigate from a button no link
  // listener sees.
  useRegisterUnsavedEdits(isDirty, t('engine.edit.unsavedLeaveConfirm', locale));

  // Publish "what's being edited" to the global AI chat so the agent can
  // act on the open item (and offer item-specific starter prompts). Kept
  // to a light summary — the agent can `describe_object` for full detail.
  // Declared above the early returns to satisfy the Rules of Hooks.
  const assistantEditorCtx = React.useMemo<AssistantEditorContext | null>(() => {
    if (embedded) return null;
    const itemName = String((draft as any).name ?? name ?? '');
    if (!itemName) return null;
    const ctx: AssistantEditorContext = {
      type,
      name: itemName,
      label: typeof (draft as any).label === 'string' ? (draft as any).label : undefined,
    };
    if (type === 'object') {
      ctx.fields = readFields((draft as any).fields).entries.slice(0, 60).map((e) => ({
        name: e.name,
        type: typeof e.def.type === 'string' ? (e.def.type as string) : undefined,
        label: typeof e.def.label === 'string' ? (e.def.label as string) : undefined,
        required: !!e.def.required || undefined,
      }));
    }
    return ctx;
  }, [embedded, type, name, draft]);
  useRegisterAssistantEditor(assistantEditorCtx);

  // objectstack#36901 — the page's frame. On its own route the item fills the
  // content pane under the one Studio detail header (`ResourceDetailHeader`:
  // × back to the list, ‹ › through it, the tabs, the page's actions); embedded
  // in another surface it keeps the compact `PageShell` row and no tabs. The
  // loading and refused states draw the same frame, so the header (and its
  // list read for ‹ ›) is not mounted twice.
  const packageLabel =
    (layered?.packageId as string | undefined) ?? (ownerPackageId && ownerPackageId !== 'all' ? ownerPackageId : undefined);
  // objectstack#47973 — the name its box shows, which may be a translation.
  const itemLabel = typeof shownDraft.label === 'string' && shownDraft.label.trim() !== '' ? shownDraft.label : name;
  // objectstack#42831 — a customized item says so here too, and its Restore
  // names the customization package ("Reset overlay" named none: 403).
  const customization = packagedOwner !== null ? servedCustomizationOf(layered?.effective, packagedOwner) : null;
  const customizationMark = customization && canAuthor && !walled && lockDeletable && (
    <PackagedItemCustomizationMark
      type={type}
      name={name}
      member={bundleMember}
      label={itemLabel}
      customization={customization}
      client={client}
      className={PAGE_HEADER_MARK}
      onRestored={() => setReloadKey((k) => k + 1)}
    />
  );
  const renderFrame = (
    body: React.ReactNode,
    extras: { actions?: React.ReactNode; tabs?: React.ReactNode } = {},
  ): React.ReactElement =>
    embedded ? (
      <PageShell
        entry={entry ?? { type, label: type }}
        itemName={createMode ? '(new)' : name}
        subtitle={createMode ? t('engine.edit.createNew', locale) : undefined}
        readOnly={packagedOwner !== null}
        actions={customizationMark ? <>{customizationMark}{extras.actions}</> : extras.actions}
      >
        {body}
      </PageShell>
    ) : (
      <div className="flex h-full min-h-0 flex-col overflow-hidden" data-testid="resource-detail">
        <ResourceDetailHeader
          testId="resource-detail-header"
          type={type}
          name={createMode ? '' : name}
          pager={!createMode}
          tabAddress={itemTab.address}
          locale={locale}
          label={createMode ? t('engine.edit.createNew', locale) : itemLabel}
          apiName={createMode ? undefined : name}
          typeLabel={translateMetadataType(type, locale, entry?.label ?? type)}
          packageLabel={packageLabel}
          meta={<WritabilityBadge entry={entry} readOnly={hostReadOnly || packagedOwner !== null} locale={locale} compact readOnlyHint={hostReadOnlyHint} />}
          // The mark leads the actions, where Studio's own item editor draws it.
          primaryAction={
            extras.actions || customizationMark ? (
              <div className="flex items-center gap-1">
                {customizationMark}
                {extras.actions}
              </div>
            ) : undefined
          }
          tabs={extras.tabs}
          // objectstack#36892 — the header's Esc is document-wide and yields
          // only to an event already handled. The canvas fullscreen is no
          // Radix overlay: its own Esc listener is on `window`, after the
          // document's, so while it is open Esc must leave the page alone.
          closeOnEscape={!isFullscreen}
        />
        <div className="min-h-0 flex-1 overflow-auto">{body}</div>
      </div>
    );

  // The names are typed over what their stored translations show, so the page
  // opens once those are read (objectstack#47973).
  if (loading || ownTexts.reading) {
    return (
      <DraftVerdictContext.Provider value={serverDiagnostics}>
        {renderFrame(
          <div className="p-6 text-sm text-muted-foreground flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />{' '}
            {tFormat('engine.edit.loadingItem', locale, { type, name })}
          </div>,
        )}
      </DraftVerdictContext.Provider>
    );
  }

  // objectstack#29148 — a pending draft this caller may not read: the strip
  // says why, with the server's sentence behind Details, and no editor opens
  // over the published body.
  if (draftRefused) {
    return (
      <DraftVerdictContext.Provider value={serverDiagnostics}>
        {renderFrame(
          <div className="p-6">
            <StudioRefusalStrip refusal={draftRefused} locale={locale} className="px-3 py-2 text-sm" />
          </div>,
        )}
      </DraftVerdictContext.Provider>
    );
  }

  if (ownTexts.unread) {
    return (
      <DraftVerdictContext.Provider value={serverDiagnostics}>
        {renderFrame(
          <div className="p-6">
            <OwnTextsUnread name={name} texts={ownTexts} locale={locale} />
          </div>,
        )}
      </DraftVerdictContext.Provider>
    );
  }

  // `schema`, `createFieldList`, `effectiveHiddenFields`,
  // `effectiveFieldOrder`, and `handleCreateAwareChange` are all
  // hoisted to the top of the component (next to the rest of the
  // create-mode harness) to avoid placing hooks *after* the loading
  // early-return.

  // Banner variant: when type ships with allowRuntimeCreate but this
  // specific item is locked because it comes from a code package, we
  // show a different message inviting the user to create their own.
  const showArtifactLockedBanner =
    // objectui#7611 — and only for a caller who could author the new item
    // (objectui#12183: under a wall, the operator).
    // Never in a read-only package's area: that package takes no new item.
    readOnly && isArtifactItem && !!entry?.allowRuntimeCreate && canAuthor && !walled && !declarationOnly && !hostReadOnly && packagedOwner === null;

  // Preview tab — opt-in via `registerMetadataPreview()`. Hidden in
  // create mode (nothing to preview yet) and inside the embedded
  // drawer (the parent context owns the preview surface).
  //
  // Exception: a few types host their primary authoring surface IN the
  // canvas (object → field designer). For those we light the canvas up
  // during create too, so authors design fields immediately instead of
  // round-tripping through a save first. Object-level basics (name,
  // label, …) stay editable via the default inspector shown when no
  // field is selected, so naming still works before any field exists.
  const showPreviewInCreate = CREATE_MODE_CANVAS_TYPES.has(type);
  const PreviewComponent =
    !embedded && (!createMode || showPreviewInCreate)
      ? registeredPreview
      : undefined;

  // The id scope for THIS editor's form (objectui#5092). Embedded means we are
  // mounted inside `MetadataDetailDrawer`, which slides over a page that is
  // still rendering its own form: without a scope segment both forms emit the
  // same `mdf-{field}` ids for every field name they share, and the drawer's
  // labels — later in document order — resolve to the page's controls.
  // The page editor passes `undefined` and its ids stay exactly as they were.
  const formIdPath = embedded ? DRAWER_METADATA_ID_SCOPE : undefined;

  // Optional scoped inspector for the selected sub-element (e.g. a
  // dashboard widget). Registered separately via
  // `registerMetadataInspector()` so a type can opt in independently
  // of having a Preview, and so plugins can swap implementations.
  const InspectorComponent = registeredInspector;
  // Optional "home" inspector shown when there is NO selection, replacing
  // the generic whole-draft SchemaForm with a curated panel (e.g. the View
  // type + fields manager). Falls back to SchemaForm when unregistered.
  const DefaultInspectorComponent = registeredDefaultInspector;

  // Cancel edits: revert the draft to the last saved snapshot and exit
  // edit mode. Safe to call even with no snapshot (no-op).
  function doCancelEdit() {
    if (draftSnapshotRef.current) {
      setDraft(draftSnapshotRef.current);
    }
    ownTexts.cancel();
    setIssues([]);
    setError(null);
    // Cancel reverts the draft to the last saved snapshot, so the document the
    // server refused no longer exists to be refused.
    setSaveRefusal(null);
    setPublishRefused(null);
    setEditing(false);
  }

  // When the form is "live" but not yet in edit mode, it renders as
  // read-only. createMode is always editing; truly read-only types
  // (no allowEnvironmentOverlay) ignore the editing toggle entirely.
  // objectui#12183 — the create form too: under a wall its Save is not offered,
  // so its fields are not either.
  const formReadOnly = readOnly || walledDeciding || (!editing && !createMode);

  // objectstack#29079 — why the scoped inspector is read-only, as the sentence
  // the notice above the editor gives for the cause in force, in the notices'
  // order. The inspector is shared by hosts whose causes differ, so the host
  // names the cause (`MetadataInspectorProps.readOnlyReason`). View mode owes
  // no sentence: the inspector exists only beside a designer canvas, and a
  // designer type enters editing whenever it can be written (the auto-on
  // effect above) and offers no Edit button to point at. A form without a
  // canvas does offer one, so its view mode stays unexplained here too.
  const walledSentence = () =>
    tFormat('engine.catalog.readOnly.walled', locale, {
      type: translateMetadataType(type, locale, entry?.label ?? type),
    });
  // objectstack#42402 — the same sentence for the page's write verdict alone,
  // edit mode aside: the related-item drawer takes it, since an embedded item
  // is saved into this page's document.
  const writeReadOnlyReason = ((): string | undefined => {
    if (!readOnly) return undefined;
    if (walledDeciding) return walledSentence();
    if (hostReadOnly) return appDesignMode ? t('engine.edit.appDesignModeHint', locale) : hostReadOnlyHint;
    if (isLocked) return [lockBannerTitle(layered?.lock, locale), lockReason].filter(Boolean).join(' ');
    if (declarationOnly) return t(`engine.catalog.declaredOnly.hint.${type}`, locale);
    if (!canAuthor) return t('engine.edit.capabilityReadOnly', locale);
    if (packagedOwner !== null) return packagedReason;
    if (showArtifactLockedBanner) return tFormat('engine.edit.artifactLockedBanner', locale, { type });
    return tFormat('engine.edit.readOnlyTypeBanner', locale, { flag: 'OS_METADATA_WRITABLE', type });
  })();
  const inspectorReadOnlyReason = ((): string | undefined => {
    if (!formReadOnly) return undefined;
    if (walledDeciding) return walledSentence();
    return writeReadOnlyReason;
  })();

  // objectstack#29897 — the panels the page draws itself (the default
  // inspector shown with nothing selected, and the generic form) carry the
  // same reason, through the wrapper the scoped inspectors use. The page wraps
  // them, so no registered default inspector has to honour a new prop.
  const withReadOnlyReason = (panel: React.ReactNode) => (
    <InspectorReadOnlyReason
      readOnly={formReadOnly}
      reason={inspectorReadOnlyReason}
      label={t('engine.edit.inspector.properties', locale)}
      testId="metadata-properties-readonly-reason"
    >
      {panel}
    </InspectorReadOnlyReason>
  );

  // The shortcut hint, or why Save is withheld. Enabled (or mid-save) it is
  // the button's accessible name and tooltip both, so the word drawn beside
  // the icon (objectui#13337) leaves the name a reader hears unchanged; a
  // withheld Save keeps its name "Save" and is described by it instead.
  const saveTitle = saving
    ? t('engine.edit.saving', locale)
    : planWithheld
      ? agentPlanSentence(locale)
      : inspectorBlocking > 0
        // Neutral: the inspector channel carries more than CEL faults (a
        // dataset dimension with no field, for one), so the title names no one
        // kind (objectui#6900, ruling 5831744213).
        ? t('perm.inspector.saveBlocked', locale)
        : refusalBlocking > 0
          ? tFormat('engine.validation.serverRefused', locale, {
              issue: saveRefusal?.summary ?? '',
            })
          : !createMode && !isDirty
            ? t('engine.edit.noChanges', locale)
            : `${t('engine.edit.save', locale)} (⌘S)`;
  const saveDisabled =
    saving || planWithheld || (!createMode && !isDirty) || inspectorBlocking > 0 || refusalBlocking > 0;
  // Why Save is withheld, while it is: the same sentence as `saveTitle`. A save
  // in flight is no withholding, so it gives none.
  const saveReason = saveDisabled && !saving ? saveTitle : undefined;

  // Action group rendered identically in either the PageShell header
  // (form-only types) or the canvas toolbar (types with a PreviewComponent).
  // Centralising it lets us merge the two top bars into one when a
  // designer is present, saving a full row of vertical chrome.
  const actionsNode = (
    <>
      {/* Declarative type-level actions (GAP-1) — e.g. datasource
          "Test connection". Only on a saved item: record_page actions
          template `${ctx.recordId}` from the item name, which `(new)`
          drafts don't have yet. */}
      {!createMode && (
        <MetadataTypeActions
          entry={entry}
          location="record_page"
          recordId={name}
          onAfter={() => setReloadKey((k) => k + 1)}
        />
      )}
      {!createMode && canWrite && layered?.overlay && lockDeletable && (
        <Button
          variant="ghost"
          size="sm"
          onClick={doReset}
          disabled={saving}
          data-testid="reset-or-delete-button"
          title={
            isResetSemantic
              ? t('engine.edit.reset', locale)
              : t('engine.edit.delete', locale)
          }
          className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
        >
          {isResetSemantic ? (
            <RotateCcw className="h-3.5 w-3.5" data-testid="reset-icon" />
          ) : (
            <Trash2 className="h-3.5 w-3.5" data-testid="delete-icon" />
          )}
        </Button>
      )}
      {/* Edit-mode toggle.
          - Designer types (with PreviewComponent): always editing.
            The Design / Preview toggle in the canvas toolbar takes the
            place of an Edit / Cancel binary — users switch to Preview
            to see the rendered result, no "leave edit mode" needed.
          - Form-only types: keep the Salesforce-style Edit / Cancel
            convention (View → click Edit → mutate → Save or Cancel).
          - createMode: always editing, Save only.
          - Truly read-only types (no allowEnvironmentOverlay): no buttons. */}
      {canWrite && !createMode && !editing && !PreviewComponent && !designerType && (
        <Button size="sm" onClick={() => setEditing(true)} className="h-7">
          <Pencil className="h-3.5 w-3.5 me-1" />
          {t('engine.edit.edit', locale)}
        </Button>
      )}
      {canWrite && (editing || createMode) && (
        <SaveStatusIndicator
          saving={saving}
          isDirty={isDirty}
          // The same two terms that disable Save: while either holds, no save
          // is coming, so the chip must not promise one. Read, never recomputed.
          held={inspectorBlocking > 0 || refusalBlocking > 0}
          heldReason={saveTitle}
          lastSavedAt={lastSavedAt}
          createMode={!!createMode}
          locale={locale}
        />
      )}
      {canWrite && !createMode && editing && !PreviewComponent && !designerType && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            isDirty
              ? discardQuestion.ask({ lost: [t('engine.studio.save.cancelLoses', locale)], onDiscard: doCancelEdit })
              : doCancelEdit()
          }
          disabled={saving}
          className="h-7 w-7 p-0"
          title={t('engine.cancel', locale)}
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      )}
      {/* TWO validation terms here, and the live client Zod `issues` are
          still neither of them — that asymmetry is on purpose. The
          discriminator is who refused, not how bad it looks:
            - `inspectorBlocking` — an author-time fault the server does NOT
              catch (a CEL predicate that does not parse), live for the open
              selection and kept with the draft slice it judged after that
              (objectui#4306 / #6980, objectstack#27629);
            - `refusalBlocking` — a 422 the server DID return for this exact
              document, DOCUMENT-scoped so it survives a selection change
              (`9073cf018`).
          `issues` — the live client Zod pass — stays advisory, because the
          only failure the client can cause on its own is being STRICTER than
          the server. The reasoning, and the measurement behind all three, is
          at `blockingReport` and `saveRefusal` above. ⛔ Do not add
          `issues.length` to this gate without reading it. */}
      {canWrite && (editing || createMode) && (
        // A Save withheld for a reason keeps its name "Save" and gives the
        // reason the header Publish's way — a focusable wrapper with a
        // tooltip, both it and the button described by it — never as a
        // `title` or name on a disabled button no one can reach. Enabled, or
        // mid-save, the button is as it was.
        <DisabledControlReason reason={saveReason} testId="resource-save-reason">
          {(describedBy) => (
            <Button
              size="sm"
              onClick={() => doSave(false)}
              disabled={saveDisabled}
              className="h-7 gap-1 px-2.5 text-xs relative"
              aria-label={saveReason ? undefined : saveTitle}
              aria-describedby={describedBy}
              title={saveReason ? undefined : saveTitle}
              data-testid="resource-save"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {/* objectui#13337 — labelled, not an icon alone. */}
              <span>{t('engine.edit.save', locale)}</span>
              {isDirty && !saving && (
                <span
                  aria-hidden
                  className="absolute -top-0.5 -right-0.5 inline-block h-2 w-2 rounded-full bg-amber-300 ring-2 ring-background"
                />
              )}
            </Button>
          )}
        </DisabledControlReason>
      )}
      {/* objectstack#36902 — no Publish here: Save makes the item live. A
          draft that was already pending is published or discarded from its
          own line above the editor (decision 14). */}
    </>
  );

  // objectstack#36901 (decision 8) — the draft review is a status chip in the
  // header, not a sheet trigger among the tools: shown while a draft is
  // pending, it opens the review (ADR-0033 Phase B), as `?review=1` does.
  // objectstack#36902 — a pending draft some key of which the AI assistant wrote.
  const aiDraft = !createMode && hasDraft && isAiDraft(draftChanges);
  const draftChangeCount = hasDraft && !createMode ? computeDraftChangeCount(layered?.effective ?? null, draft) : 0;
  const reviewChip =
    !createMode && hasDraft ? (
      <button
        type="button"
        data-testid="resource-review-trigger"
        onClick={() => setReviewOpen(true)}
        title={t('designer.draftReview.title', locale)}
        className="inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded bg-amber-400/15 px-2 text-[11px] text-amber-700 hover:bg-amber-400/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-amber-300"
      >
        <GitCompareArrows className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{t('engine.studio.unpublishedDraft', locale)}</span>
        {draftChangeCount > 0 && (
          <span className="tabular-nums opacity-80">· {tFormat('designer.draftReview.badge', locale, { n: draftChangeCount })}</span>
        )}
      </button>
    ) : null;

  // objectstack#36901 (decision 8) — the body the open tab draws. The canvas
  // (Preview) and the details form edit the ONE draft this page holds, and the
  // header's Save and ⌘S save it whichever tab is open (decision 4):
  // a tab switch keeps every unsaved edit, so it asks nothing. A create draft
  // draws the canvas when its type authors there (`CREATE_MODE_CANVAS_TYPES`).
  const activeTab = itemTab.location.tab;
  const canvasOpen = !!PreviewComponent && (createMode || activeTab === 'preview');
  const toolTab =
    activeTab === 'references' || activeTab === 'history' || activeTab === 'source'
      ? (activeTab as 'references' | 'history' | 'source')
      : null;
  const contributedTab = typeTabs.tabs.find((tab) => tab.id === activeTab);
  const tabStrip =
    offeredTabs.length > 1 ? (
      <ItemToolTabStrip
        tabs={offeredTabs}
        active={activeTab}
        onSelect={(tab) => itemTab.select(tab)}
        counts={refsState.status === 'loaded' ? { references: refsState.items.length } : undefined}
        labels={Object.fromEntries(typeTabs.tabs.map((tab) => [tab.id, tab]))}
        locale={locale}
      />
    ) : undefined;
  const toolTabBody = contributedTab ? (
    <div data-testid={`item-tab-panel-type-${contributedTab.id}`}>{contributedTab.render()}</div>
  ) : activeTab === 'related' && hasAnchors ? (
      <div data-testid="item-tab-panel-related">
        <RelatedPanel type={type} name={name} parentItem={draft} onOpen={(target) => setRelatedTarget(target)} />
      </div>
    ) : toolTab ? (
      <ItemToolTabPanel
        tab={toolTab}
        view={itemTab.location.view}
        onViewChange={(view) => itemTab.select(toolTab, view)}
        type={type}
        name={name}
        packageId={ownerPackageId}
        className=""
        // Source edits this page's draft, on the gate the form is editable on.
        source={{
          value: draft,
          onChange: formReadOnly ? undefined : handleCreateAwareChange,
          issues: displayIssues.map((i) => ({ path: i.path ?? '', message: i.message })),
        }}
        layered={layered}
        references={{ state: refsState, load: loadReferences }}
        // The rollback door asks the capability and wall verdicts the save
        // door asks, so it is offered on Save's gate (objectui#12183: a walled
        // tenant was offered it, refused).
        onRolledBack={canWrite ? () => setReloadKey((k) => k + 1) : undefined}
        locale={locale}
      />
    ) : null;

  const page = renderFrame(
    <>
      <div
        className={
          canvasOpen
            ? 'flex h-full min-h-0 flex-col'
            : 'p-6 space-y-6 max-w-7xl'
        }
      >
        {(planWithheld || error || publishRefused || readOnly || hasDraft || isLocked || walledDeciding) && (
          <div
            className={
              canvasOpen
                ? 'px-6 pt-4 space-y-3'
                : 'space-y-3'
            }
          >
            {planWithheld && <AgentPlanNotice locale={locale} />}
            {error && (
              // objectstack#33346 (row 147) — wraps anywhere: a refusal can be one
              // unbroken token (a Zod enum list `"text"|"textarea"|…`), which ran
              // past the viewport at 1440 px; the whole text stays on screen.
              <div data-testid="resource-edit-error" className="text-sm text-destructive border border-destructive/30 rounded p-3 bg-destructive/5 min-w-0 [overflow-wrap:anywhere]">
                <RefusalMessage text={error} marked={error === namedSummary} />
              </div>
            )}
            {isLocked && (
              <div className="text-xs text-amber-900 border border-amber-300/70 bg-amber-50/70 rounded-md px-3 py-2.5 dark:text-amber-200 dark:border-amber-700/40 dark:bg-amber-950/20 flex items-start gap-2.5">
                <Lock className="h-3.5 w-3.5 mt-0.5 shrink-0 opacity-80" />
                <div className="flex-1 min-w-0">
                  <div className="font-medium" data-testid="lock-banner-title">
                    {lockBannerTitle(layered?.lock, locale)}
                  </div>
                  {lockReason && <div className="mt-0.5 opacity-90">{lockReason}</div>}
                  {layered?.lockDocsUrl && (
                    <a
                      href={layered.lockDocsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-flex items-center gap-1 text-amber-800 underline hover:text-amber-900 dark:text-amber-200 dark:hover:text-amber-100"
                    >
                      <span>{isZhLocale(locale) ? '查看文档' : 'View docs'} <span className="rtl:inline-block rtl:-scale-x-100">→</span></span>
                    </a>
                  )}
                  {layered?.packageId && (
                    <div className="mt-0.5 text-amber-700 dark:text-amber-300/80">
                      <code className="font-mono">{layered.packageId}{layered.packageVersion ? `@${layered.packageVersion}` : ''}</code>
                    </div>
                  )}
                </div>
                {/* When this locked item ships from a code package the
                    user can still author their own copy — fold that CTA
                    into the lock banner instead of stacking a second,
                    near-identical amber notice below it. */}
                {showArtifactLockedBanner && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="shrink-0 h-7 bg-background/60"
                    onClick={() => navigate(`../new${scopeSuffix}`, { relative: 'path' })}
                  >
                    {t('engine.list.create', locale)}
                  </Button>
                )}
              </div>
            )}
            {/* objectstack#36902 item 6 — the item's own publish was refused:
                nothing went live, and the reason says why. */}
            {publishRefused && (
              <StudioRefusalStrip refusal={publishRefused} locale={locale} className="px-3 py-2 text-sm" />
            )}
            {/* objectstack#36902 (decision 1) — the AI assistant's draft is the
                version on screen: Save makes it live too, and its discard
                drops that one item's draft, the designers' line. */}
            {aiDraft && (
              <StudioAiDraftNotice
                locale={locale}
                published={!holdsNoLayer(layered)}
                onDiscard={canWrite ? discardAiDraft : undefined}
                busy={discardingAiDraft || saving || publishing}
              />
            )}
            {/* objectstack#36902 (decision 14) — a person's draft from before
                Save took effect at once: marked as unpublished changes, and
                published or discarded here, this one item. */}
            {hasDraft && !createMode && !aiDraft && (
              <div
                data-testid="resource-unpublished-changes"
                role="status"
                className="text-xs text-emerald-900 border border-emerald-300 bg-emerald-50 rounded p-3 dark:text-emerald-200 dark:border-emerald-700/50 dark:bg-emerald-950/30 flex items-center gap-3"
              >
                <Send className="h-3.5 w-3.5 shrink-0" />
                <span className="flex-1">{t(canWrite ? 'engine.edit.unpublishedChanges' : 'engine.edit.unpublishedChangesReadOnly', locale)}</span>
                {canWrite && (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={doDiscardDraft}
                      disabled={saving || publishing}
                      className="h-7"
                      data-testid="resource-draft-discard"
                    >
                      {t('engine.edit.discardDraft', locale)}
                    </Button>
                    <Button
                      size="sm"
                      onClick={doPublish}
                      disabled={saving || publishing || isDirty}
                      title={isDirty ? t('engine.edit.unpublishedPublishDirty', locale) : undefined}
                      className="h-7 bg-emerald-600 hover:bg-emerald-700 text-emerald-50"
                      data-testid="resource-draft-publish"
                    >
                      {publishing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        t('engine.edit.publish', locale)
                      )}
                    </Button>
                  </>
                )}
              </div>
            )}
            {/* When the item is already flagged via the lock banner above,
                this read-only notice is redundant (and its CTA has been
                folded into the lock banner). Only render it for the
                non-locked read-only cases. */}
            {/* objectui#12183 — under a wall the server rule is the reason,
                not a missing permission: the capability does not admit a
                tenant there. Shown on the create page too, whose Save the
                wall withholds the same way. */}
            {walledDeciding && (
              <div
                data-testid="walled-catalog-readonly-banner"
                className="text-xs text-amber-800 border border-amber-300/70 bg-amber-50/70 rounded-md px-3 py-2.5 dark:text-amber-200 dark:border-amber-700/40 dark:bg-amber-950/20 flex items-start gap-2"
              >
                <Lock className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                <span>
                  {tFormat('engine.catalog.readOnly.walled', locale, {
                    type: translateMetadataType(type, locale, entry?.label ?? type),
                  })}
                </span>
              </div>
            )}
            {declarationOnly && (
              <div
                data-testid="declared-readonly-banner"
                className="text-xs text-muted-foreground border rounded-md px-3 py-2.5 bg-muted/30 flex items-start gap-2"
              >
                <Lock className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                <span>{t(`engine.catalog.declaredOnly.hint.${type}`, locale)}</span>
              </div>
            )}
            {/* objectstack ADR-0146 D1 (#28561) — in a read-only package's
                area the package is the reason, so it is the one named. */}
            {appDesignMode && <AppDesignModeBanner target={appDesignMode} locale={locale} />}
            {hostReadOnly && !createMode && !appDesignMode && (
              <div
                data-testid="package-readonly-banner"
                className="text-xs text-amber-800 border border-amber-300/70 bg-amber-50/70 rounded-md px-3 py-2.5 dark:text-amber-200 dark:border-amber-700/40 dark:bg-amber-950/20 flex items-start gap-2"
              >
                <Lock className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                <span>{hostReadOnlyHint}</span>
              </div>
            )}
            {hostReadOnly && !createMode && type === 'action' && areaHost?.packageId && (
              // The package that ships the item when the read names it, the
              // area's otherwise: an app's area can show an item another
              // package ships, and a kernel-shipped one gets no switch.
              <ActionItemLedgerSwitch packageId={layered?.packageId ?? areaHost.packageId} name={name} draft={draft} locale={locale} />
            )}
            {readOnly && !hostReadOnly && !isLocked && !canAuthor && !walledDeciding && !declarationOnly && (
              <div
                data-testid="capability-readonly-banner"
                className="text-xs text-amber-800 border border-amber-300/70 bg-amber-50/70 rounded-md px-3 py-2.5 dark:text-amber-200 dark:border-amber-700/40 dark:bg-amber-950/20 flex items-start gap-2"
              >
                <Lock className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                <span>{t('engine.edit.capabilityReadOnly', locale)}</span>
              </div>
            )}
            {packagedOwner !== null && !isLocked && canAuthor && !walledDeciding && (
              <PackagedItemReadOnlyBanner
                type={type}
                name={name}
                member={bundleMember}
                packageId={packagedOwner}
                reason={packagedReason}
                locale={locale}
              />
            )}
            {readOnly && !hostReadOnly && packagedOwner === null && !isLocked && canAuthor && !walledDeciding && !declarationOnly && (
              <div data-testid="readonly-banner" className="text-xs text-amber-800 border border-amber-300/70 bg-amber-50/70 rounded-md px-3 py-2.5 dark:text-amber-200 dark:border-amber-700/40 dark:bg-amber-950/20 flex items-start gap-3">
                <div className="flex-1">
                  {showArtifactLockedBanner ? (
                    /* Type allows runtime-create but THIS item ships from
                       a code package. Tell the user clearly and provide
                       a CTA to author their own. */
                    t('engine.edit.artifactLockedBanner', locale)
                      .split(/(\{type\})/)
                      .map((part, i) => {
                        if (part === '{type}') return <code key={i} className="font-mono">{type}</code>;
                        return <React.Fragment key={i}>{part}</React.Fragment>;
                      })
                  ) : (
                    /* The platform i18n bundle ships `engine.edit.readOnlyTypeBanner`
                       with `{flag} / {type}` placeholders so the monospace
                       tokens are inlined inside the translated sentence in any
                       locale. Splitting on the two tokens preserves the
                       sentence order across translations.
                       objectui#12141 — `{flag}` is `OS_METADATA_WRITABLE`, the
                       one spelling the server reads; the legacy
                       `OBJECTSTACK_`-prefixed name it used to print is read by
                       nothing. The banner no longer offers a registry flip:
                       the registry is a TypeScript literal in
                       `@objectstack/spec` that no deployment edits. */
                    t('engine.edit.readOnlyTypeBanner', locale)
                      .split(/(\{flag\}|\{type\})/)
                      .map((part, i) => {
                        if (part === '{flag}') return <code key={i} className="font-mono">OS_METADATA_WRITABLE</code>;
                        if (part === '{type}') return <code key={i} className="font-mono">{type}</code>;
                        return <React.Fragment key={i}>{part}</React.Fragment>;
                      })
                  )}
                </div>
                {showArtifactLockedBanner && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="shrink-0"
                    onClick={() => navigate(`../new${scopeSuffix}`, { relative: 'path' })}
                  >
                    {t('engine.list.create', locale)}
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        <div
          className={
            canvasOpen
              ? 'flex w-full flex-1 min-h-0 flex-col'
              : 'w-full'
          }
        >
          <div
            className={
              canvasOpen
                ? 'mt-2 flex-1 min-h-0 flex flex-col px-6 pb-4'
                : 'mt-4 space-y-3'
            }
          >
            {/* Read-only banner. In split mode we suppress it — the
                "可写" badge in the header plus the Edit button in the
                action bar already convey both signal and call-to-action,
                and saving every vertical pixel for the canvas matters. */}
            {!PreviewComponent && formReadOnly && !readOnly && canWrite && !createMode && (activeTab === 'details' || activeTab === 'source') && (
              <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground border rounded p-2.5 bg-muted/30">
                <span>
                  {t('engine.edit.readOnlyBanner', locale).split(/\{edit\}/).map((part, i, arr) => (
                    <React.Fragment key={i}>
                      {part}
                      {i < arr.length - 1 && <strong>{t('engine.edit.edit', locale)}</strong>}
                    </React.Fragment>
                  ))}
                </span>
                <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                  <Pencil className="h-3.5 w-3.5 me-1" />
                  {t('engine.edit.edit', locale)}
                </Button>
              </div>
            )}
            {(() => {
              // Server-computed load-time validation errors on the
              // effective payload — surfaced here so operators can see
              // a structural problem without saving first. The same
              // errors are also threaded into SchemaForm as `issues`
              // and rendered inline next to each broken field.
              // objectstack#26707 — the pending draft's verdict while one is held.
              const diag = serverDiagnostics;
              // When client-side Zod validation is available for this
              // type, drive the error portion of the banner from the
              // live `issues` state instead of the stale load-time
              // diagnostics, so it stays in sync with every keystroke.
              // Warnings remain server-sourced (Zod doesn't model them).
              const liveErrors = (hasClientValidator(type, draftMode)
                ? withServerOnlyErrors(shownIssues, diag?.errors)
                : (diag?.errors ?? [])
              ).map((i) => {
                // objectstack#44714 — another package's object is said in the
                // designer's words, with the way out under the list. Asked of
                // the served entry: the load seeds `issues` without its rule id.
                const outside = (diag?.errors ?? []).some(
                  (e) => isOutsidePackageRule(e.code) && e.path === i.path && e.message === i.message,
                );
                const said = translateSchemaIssue(i, locale);
                return {
                  path: i.path,
                  message: outside ? t('engine.studio.refusal.outsidePackage', locale) : said,
                  // What the server said, for Details: the block below may have nothing to add.
                  ...(outside ? { outside: said } : {}),
                };
              });
              const liveValid = hasClientValidator(type, draftMode)
                ? liveErrors.length === 0
                : diag?.valid !== false;
              // Gate the whole diagnostics block on a successful load with
              // a diagnostics source. A failed load shows the explicit
              // "failed to load" banner above instead; the empty-default
              // form's required-field issues here would be noise, not a
              // verdict on the item (see shouldRenderDiagnostics).
              if (createMode && !createDirty) {
                return null;
              }
              if (
                !shouldRenderDiagnostics({
                  loadFailed,
                  hasDiag: !!diag,
                  hasClientValidator: hasClientValidator(type, draftMode),
                })
              ) {
                return null;
              }
              // objectstack#27865 — an error the form already draws on its
              // field is not repeated here — any issue under a path prefix a
              // row draws, which places it on that row or deeper
              // (objectstack#35499, objectstack#35628).
              const errs = liveErrors.filter(
                (e) =>
                  !(
                    issuePathDrawnBy(inlineIssueFields, e.path) &&
                    displayIssues.some((d) => d.path === e.path)
                  ) &&
                  // The refused publish above says it already, way out included.
                  !(e.outside && publishRefused?.outside),
              );
              const outsideErrs = errs.filter((e) => e.outside);
              const outsideUse = outsidePackageUse(
                outsideErrs.map((e) => e.path),
                name,
                refusalProbeBody(draft),
                readActivePackageBinding(),
              );
              const warns = diag?.warnings ?? [];
              const hasErrs = !liveValid && errs.length > 0;
              const hasWarns = warns.length > 0;
              if (!hasErrs && !hasWarns) return null;
              const renderBlock = (
                kind: 'error' | 'warning',
                items: Array<{ path: string; message: string }>,
              ) => {
                const head = items.slice(0, 3);
                const rest = Math.max(0, items.length - head.length);
                const cls =
                  kind === 'error'
                    ? 'border-destructive/40 bg-destructive/[0.06] text-destructive'
                    : 'border-amber-500/40 bg-amber-500/[0.08] text-amber-800 dark:text-amber-200';
                const titleKey =
                  kind === 'error'
                    ? 'engine.edit.diagnostics.title'
                    : 'engine.edit.diagnostics.warnTitle';
                return (
                  <div
                    key={kind}
                    data-testid={kind === 'error' ? 'metadata-validation-banner' : undefined}
                    className={`flex items-start gap-2 text-xs border rounded p-2.5 ${cls}`}
                  >
                    <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">
                        {tFormat(titleKey, locale, { count: items.length })}
                      </div>
                      <ul className="mt-1 space-y-0.5 font-mono text-[11px]">
                        {head.map((e, i) => (
                          // Wraps: a message is the fix the author needs, so
                          // it is never cut to the banner's width.
                          <li key={i} data-testid="metadata-diagnostics-item" className="whitespace-normal break-words">
                            <span className="opacity-70">{e.path ? labelForIssuePath(e.path) : '(root)'}</span>: {e.message}
                          </li>
                        ))}
                        {rest > 0 && (
                          <li className="opacity-70">
                            {tFormat('engine.edit.diagnostics.more', locale, { count: rest })}
                          </li>
                        )}
                      </ul>
                      {kind === 'error' && outsideUse && <OutsidePackageRemedy use={outsideUse} locale={locale} />}
                      {kind === 'error' && outsideErrs.length > 0 && (
                        <details data-testid="metadata-diagnostics-detail" className="mt-1">
                          <summary className="cursor-pointer select-none opacity-80">
                            {t('engine.studio.refusal.details', locale)}
                          </summary>
                          <p className="mt-1 whitespace-pre-line break-words font-mono text-2xs">
                            {outsideErrs.map((e) => `${e.path}: ${e.outside}`).join('\n')}
                          </p>
                        </details>
                      )}
                    </div>
                  </div>
                );
              };
              return (
                <div className="space-y-2">
                  {hasErrs && renderBlock('error', errs)}
                  {hasWarns && renderBlock('warning', warns)}
                </div>
              );
            })()}
            {/* objectstack#27629 — the held line: an inspector verdict kept with
                the draft after its inspector closed names the item, and "Show me"
                reopens it (the field inspector's rule in Studio, objectstack#27485). */}
            {inspectorHeld.length > 0 && (isDirty || createMode) && (
              <div
                data-testid="inspector-held"
                role="status"
                className="flex items-start gap-2 rounded-md border bg-muted/40 px-3 py-1.5 text-[11px] text-muted-foreground"
              >
                <p data-testid="inspector-held-message" className="min-w-0 flex-1">
                  {tFormat('engine.studio.held.lineExplicit', locale, {
                    clause: tFormat('engine.studio.held.inspectorInvalid', locale, {
                      item: heldSelectionLabel(draft, inspectorHeld[0], name || type),
                    }),
                  })}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    // The held selection is the canvas's: open it there.
                    if (PreviewComponent && !createMode) itemTab.select('preview');
                    setInspectorTab('properties');
                    setSelection(inspectorHeld[0].selection);
                  }}
                  className="shrink-0 rounded border px-1.5 py-0.5 font-medium text-foreground hover:bg-muted"
                >
                  {t('engine.studio.refusal.show', locale)}
                </button>
              </div>
            )}
            {canvasOpen ? (
              <div
                className={
                  isFullscreen
                    ? 'fixed inset-0 z-50 bg-background flex flex-col p-3'
                    : phone
                      ? // Stacked, two parts share the height: the page scrolls rather than starve them.
                        'relative flex-1 min-h-144 flex'
                      : 'relative flex-1 min-h-0 flex'
                }
              >
                <ResizablePanelGroup
                  orientation={phone ? 'vertical' : 'horizontal'}
                  className="flex-1 min-h-0 rounded-md border bg-background overflow-hidden"
                  id={`metadata-edit-${type}`}
                >
                  {/* Sizes are `%` strings: v4 reads a bare number as PIXELS
                      (see the resize() note above), so the floors were 30 px /
                      22 px. The canvas takes what the inspector leaves, so a
                      stored inspector size opens at that percent (62 / 38 by
                      default) instead of being scaled against a fixed 62. */}
                  <ResizablePanel defaultSize={`${100 - lastInspectorSizeRef.current}%`} minSize="30%">
                    <div className="relative h-full flex flex-col">
                      {/* Canvas toolbar — owns the design/preview toggle
                          and fullscreen affordance so designers can drive
                          the canvas without round-tripping to the page
                          header. In fullscreen we also surface Save /
                          Cancel / Inspector controls here since the
                          PageShell header is hidden. */}
                      <div className="flex items-center justify-between gap-2 border-b bg-background/95 backdrop-blur px-3 py-2 sticky top-0 z-10">
                        <div className="flex items-center gap-1">
                          {canWrite && (
                            <div
                              role="tablist"
                              aria-label={t('engine.edit.designer', locale)}
                              className="inline-flex items-center rounded-md border bg-muted/40 p-0.5"
                            >
                              <button
                                type="button"
                                role="tab"
                                aria-selected={!previewOnly}
                                onClick={() => setPreviewOnly(false)}
                                className={
                                  'inline-flex items-center gap-1 rounded px-2 py-1 text-xs transition-colors ' +
                                  (!previewOnly
                                    ? 'bg-background shadow-sm text-foreground'
                                    : 'text-muted-foreground hover:text-foreground')
                                }
                                title={t('engine.edit.designMode', locale)}
                              >
                                <MousePointer2 className="h-3.5 w-3.5" />
                                {t('engine.edit.designMode', locale)}
                              </button>
                              <button
                                type="button"
                                role="tab"
                                aria-selected={previewOnly}
                                onClick={() => setPreviewOnly(true)}
                                className={
                                  'inline-flex items-center gap-1 rounded px-2 py-1 text-xs transition-colors ' +
                                  (previewOnly
                                    ? 'bg-background shadow-sm text-foreground'
                                    : 'text-muted-foreground hover:text-foreground')
                                }
                                title={t('engine.edit.previewMode', locale)}
                              >
                                <Eye className="h-3.5 w-3.5" />
                                {t('engine.edit.previewMode', locale)}
                              </button>
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          {/* The page's actions are the detail header's;
                              fullscreen covers that header, so they move
                              here while it is on (never in both places). */}
                          {isFullscreen && (
                            <>
                              {actionsNode}
                              <span className="mx-1 h-5 w-px bg-border" aria-hidden />
                            </>
                          )}
                          {PreviewComponent && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={toggleInspector}
                              className="h-7 w-7 p-0"
                              title={
                                (inspectorCollapsed
                                  ? t('engine.edit.showInspector', locale)
                                  : t('engine.edit.hideInspector', locale)) + ' (⌘\\)'
                              }
                            >
                              {inspectorCollapsed ? (
                                <PanelRightOpen className="h-3.5 w-3.5" />
                              ) : (
                                <PanelRightClose className="h-3.5 w-3.5" />
                              )}
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setIsFullscreen((v) => !v)}
                            className="h-7 w-7 p-0"
                            title={
                              isFullscreen
                                ? t('engine.edit.exitFullscreen', locale)
                                : t('engine.edit.fullscreen', locale)
                            }
                          >
                            {isFullscreen ? (
                              <Minimize2 className="h-3.5 w-3.5" />
                            ) : (
                              <Maximize2 className="h-3.5 w-3.5" />
                            )}
                          </Button>
                        </div>
                      </div>
                      <div className="flex-1 min-h-0 overflow-auto p-4 bg-[radial-gradient(circle_at_1px_1px,theme(colors.border)_1px,transparent_0)] [background-size:16px_16px] bg-muted/30">
                        {/* eslint-disable-next-line react-hooks/static-components -- useRegisteredMetadataPreview returns a registered component (stable), not one created during render */}
                        <PreviewComponent
                          type={type}
                          name={name}
                          packageId={createMode ? undefined : packageLabel}
                          draft={shownDraft}
                          baseline={
                            !createMode
                              ? ((layered?.effective as Record<string, unknown> | undefined) ?? undefined)
                              : undefined
                          }
                          hasDraft={!createMode && hasDraft}
                          editing={editing && !previewOnly}
                          selection={previewOnly ? null : selection}
                          onSelectionChange={setSelection}
                          locale={locale}
                          diagnostics={previewDiagnostics}
                          // objectstack#26888 — an item this page cannot write (a
                          // locked package item, a caller without the capability)
                          // gets no `onPatch`: per the preview contract the canvas
                          // is then read-only, as Studio does for a read-only
                          // package (objectui#11136). A live canvas here took
                          // edits the page offers no Save for, and dropped them.
                          onPatch={
                            readOnly
                              ? undefined
                              : (patch) =>
                                  handleShownDraftChange((d) => ({ ...(d as Record<string, unknown>), ...patch }))
                          }
                        />
                      </div>
                    </div>
                  </ResizablePanel>
                  <ResizableHandle
                    withHandle
                    className={
                      inspectorCollapsed
                        ? 'hidden'
                        : 'w-1.5 bg-border/40 hover:bg-primary/40 active:bg-primary/60 transition-colors' +
                          // Stacked: as thick as the side-by-side one, its grip above the inspector's sticky header.
                          (phone ? ' aria-[orientation=horizontal]:h-1.5 z-20' : '')
                    }
                  />
                  <ResizablePanel
                    panelRef={inspectorPanelRef}
                    defaultSize={`${lastInspectorSizeRef.current}%`}
                    minSize="22%"
                    collapsible
                    collapsedSize="0%"
                    onResize={(size) => {
                      const pct = size.asPercentage;
                      const collapsed = pct <= 0.5;
                      if (!collapsed) {
                        lastInspectorSizeRef.current = pct;
                        if (typeof window !== 'undefined') {
                          window.localStorage.setItem(
                            inspectorSizeStorageKey,
                            String(Math.round(pct)),
                          );
                        }
                      }
                      setInspectorCollapsed((prev) => {
                        if (prev === collapsed) return prev;
                        if (typeof window !== 'undefined') {
                          window.localStorage.setItem(
                            inspectorStorageKey,
                            collapsed ? '1' : '0',
                          );
                        }
                        return collapsed;
                      });
                    }}
                  >
                    <div className="h-full overflow-auto">
                      {/* Inspector header — anchors the user to "this is
                          where the metadata for the selected item lives".
                          The collapse affordance lives in the canvas
                          toolbar (left of Fullscreen) so it stays
                          reachable when the panel is closed; we
                          deliberately do not duplicate it here. */}
                      <div className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background/95 backdrop-blur px-3 py-2">
                        <div
                          role="tablist"
                          className="inline-flex items-center rounded-md border bg-muted/40 p-0.5"
                        >
                          <button
                            type="button"
                            role="tab"
                            aria-selected={inspectorTab === 'properties'}
                            onClick={() => setInspectorTab('properties')}
                            className={
                              'inline-flex items-center gap-1 rounded px-2 py-1 text-xs transition-colors ' +
                              (inspectorTab === 'properties'
                                ? 'bg-background shadow-sm text-foreground'
                                : 'text-muted-foreground hover:text-foreground')
                            }
                            title={t('engine.edit.inspector.properties', locale)}
                          >
                            <SlidersHorizontal className="h-3.5 w-3.5" />
                            {t('engine.edit.inspector.properties', locale)}
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={inspectorTab === 'source'}
                            onClick={() => setInspectorTab('source')}
                            className={
                              'inline-flex items-center gap-1 rounded px-2 py-1 text-xs transition-colors ' +
                              (inspectorTab === 'source'
                                ? 'bg-background shadow-sm text-foreground'
                                : 'text-muted-foreground hover:text-foreground')
                            }
                            title={t('engine.edit.inspector.source', locale)}
                          >
                            <FileCode2 className="h-3.5 w-3.5" />
                            {t('engine.edit.inspector.source', locale)}
                          </button>
                        </div>
                        {isDirty && (
                          <Badge variant="outline" className="text-[10px] border-amber-400/60 text-amber-600 dark:text-amber-300">
                            <span className="me-1 inline-block h-1.5 w-1.5 rounded-full bg-amber-400" />
                            {t('engine.edit.unsaved', locale)}
                          </Badge>
                        )}
                      </div>
                      <div className="p-4">
                        {inspectorTab !== 'source' && textNoteLine}
                        {inspectorTab === 'source' ? (
                          <JsonSourceEditor
                            value={draft}
                            onChange={handleCreateAwareChange}
                            readOnly={formReadOnly}
                            issues={displayIssues.map((i) => ({
                              path: i.path ?? '',
                              message: i.message,
                            }))}
                          />
                        ) : selection && InspectorComponent ? (
                          // eslint-disable-next-line react-hooks/static-components -- useRegisteredMetadataInspector returns a registered component (stable), not one created during render
                          <InspectorComponent
                            type={type}
                            name={name}
                            draft={shownDraft}
                            shipped={shippedLayerOf(layered)}
                            savedItem={() => draftSnapshotRef.current}
                            selection={selection}
                            onPatch={(patch) =>
                              handleShownDraftChange((d) => ({
                                ...(d as Record<string, unknown>),
                                ...patch,
                              }))
                            }
                            onClearSelection={() => setSelection(null)}
                            onSelectionChange={setSelection}
                            onBlockingIssuesChange={(count) =>
                              setBlockingReport({ key: selectionKey, count })
                            }
                            readOnly={formReadOnly}
                            readOnlyReason={inspectorReadOnlyReason}
                            locale={locale}
                          />
                        ) : !selection && DefaultInspectorComponent ? (
                          withReadOnlyReason(
                            // eslint-disable-next-line react-hooks/static-components -- useRegisteredMetadataDefaultInspector returns a registered component (stable), not one created during render
                            <DefaultInspectorComponent
                              type={type}
                              name={name}
                              draft={shownDraft}
                              onPatch={(patch) =>
                                handleShownChange((d) => ({
                                  ...(d as Record<string, unknown>),
                                  ...patch,
                                }))
                              }
                              onSelectionChange={setSelection}
                              onBlockingIssuesChange={(count) =>
                                setBlockingReport({ key: selectionKey, count })
                              }
                              readOnly={formReadOnly}
                              locale={locale}
                              serverSchema={entry?.schema as Record<string, unknown> | undefined}
                              serverForm={entry?.form}
                              issues={displayIssues}
                              revealIssues={revealIssues}
                              onInlineIssueFieldsChange={setInlineIssueFields}
                            />
                          )
                        ) : (
                          withReadOnlyReason(
                            <ResourceDetailsForm
                              body={config.detailsBody}
                              schema={schema}
                              idPath={formIdPath}
                              form={createMode && config.createSchema ? undefined : entry?.form}
                              value={shownDraft}
                              onChange={handleShownChange}
                              issues={displayIssues}
                              hiddenFields={effectiveHiddenFields}
                              fieldOrder={effectiveFieldOrder}
                              readOnly={formReadOnly}
                              createMode={createMode}
                              widgetContext={widgetContext}
                              revealIssues={revealIssues}
                              onInlineIssueFieldsChange={setInlineIssueFields}
                              onRequiredRowFieldsChange={setRequiredRowFields}
                              fieldNotes={typeTabs.fieldNotes ? { ...createFieldNotes, ...typeTabs.fieldNotes } : createFieldNotes}
                            />
                          )
                        )}
                      </div>
                    </div>
                  </ResizablePanel>
                </ResizablePanelGroup>
                {/* The floating reopen pill that used to live here was
                    removed: the canvas toolbar already hosts a permanent
                    VSCode-style inspector toggle next to the fullscreen
                    button, so this duplicate affordance was just noise. */}
              </div>
            ) : toolTabBody ? (
              toolTabBody
            ) : (
              <>
                {/* objectstack#41899 — what a type puts above its form (an agent's on/off switch). */}
                {typeTabs.detailsTop && activeTab === 'details' && (
                  <div data-testid="item-details-top" className="mb-4">
                    {typeTabs.detailsTop}
                  </div>
                )}
              {textNoteLine}
              {withReadOnlyReason(
                <ResourceDetailsForm
                  body={config.detailsBody}
                  schema={schema}
                  idPath={formIdPath}
                  form={createMode && config.createSchema ? undefined : entry?.form}
                  value={shownDraft}
                  onChange={handleShownChange}
                  issues={displayIssues}
                  hiddenFields={effectiveHiddenFields}
                  fieldOrder={effectiveFieldOrder}
                  readOnly={formReadOnly}
                  createMode={createMode}
                  widgetContext={widgetContext}
                  revealIssues={revealIssues}
                  onInlineIssueFieldsChange={setInlineIssueFields}
                  onRequiredRowFieldsChange={setRequiredRowFields}
                  fieldNotes={typeTabs.fieldNotes ? { ...createFieldNotes, ...typeTabs.fieldNotes } : createFieldNotes}
                />,
              )}
              </>
            )}
            {/* objectui#7611 — under the designer, too: `position` renders
                through its preview, so the section takes a bounded strip
                below the canvas instead of squeezing it. */}
            {environmentSections && (canvasOpen || activeTab === 'details') && (
              <div className={canvasOpen ? 'shrink-0 max-h-[35vh] overflow-y-auto' : undefined}>
                {environmentSections.map((EnvironmentSection, i) => (
                  <EnvironmentSection key={i} name={name} draft={draft} />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ADR-0033 Phase B — generic draft↔published review/diff. Available for
          ANY type whenever a pending draft exists; opened by the chat's
          "Review N change(s)" affordance (?review=1) or the header's chip. */}
      <DraftReviewSheet
        open={reviewOpen}
        onOpenChange={setReviewOpen}
        type={type}
        name={name}
        published={layered?.effective ?? null}
        draft={draft}
        locale={locale}
      />

      <MetadataDetailDrawer
        target={relatedTarget}
        onClose={() => setRelatedTarget(null)}
        parentContext={{ type, name }}
        parentReadOnly={readOnly}
        parentReadOnlyReason={writeReadOnlyReason}
      />

      {/* Destructive-change confirmation dialog */}
      <Dialog
        open={destructiveIssues != null}
        onOpenChange={(open) => {
          if (!open) {
            setDestructiveIssues(null);
            setPendingItem(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-600" />
              {t(canForce ? 'engine.edit.destructiveTitle' : 'engine.edit.uniqueDuplicatesTitle', locale)}
            </DialogTitle>
            <DialogDescription>
              {t(canForce ? 'engine.edit.destructiveDesc' : 'engine.edit.uniqueDuplicatesDesc', locale)}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[300px] overflow-auto space-y-2 my-2">
            {destructiveIssues?.map((i, idx) => (
              <div
                key={idx}
                className="rounded border bg-amber-50 border-amber-200 p-2 text-xs"
              >
                <div className="font-mono text-amber-900">{i.kind ?? 'change'}</div>
                {i.path && (
                  <div className="text-amber-800 font-mono mt-0.5">{i.path}</div>
                )}
                <div className="text-amber-900 mt-1">{i.message}</div>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDestructiveIssues(null)}>
              {t('engine.cancel', locale)}
            </Button>
            {canForce && (
              <Button variant="destructive" onClick={() => doSave(true)} disabled={saving}>
                {saving ? t('engine.edit.forcing', locale) : t('engine.edit.forceSave', locale)}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* objectui#11773 — the draft-version conflict, apart from the
          destructive-change confirmation above: two different 409s. */}
      {draftConflictDialog}
      {packageAskDialog}
      {discardQuestion.dialog}
      {/* objectui#13333 — reset / delete / discard-draft / discard the AI's draft, asked in-app. */}
      <AlertDialog
        open={pendingConfirm !== null}
        onOpenChange={(open) => {
          if (!open) setPendingConfirm(null);
        }}
      >
        <AlertDialogContent data-testid="resource-edit-confirm-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{pendingConfirm?.title}</AlertDialogTitle>
            <AlertDialogDescription data-testid="resource-edit-confirm-body">
              {pendingConfirm?.description}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="resource-edit-confirm-cancel">
              {t('engine.cancel', locale)}
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="resource-edit-confirm-action"
              onClick={() => {
                const pending = pendingConfirm;
                setPendingConfirm(null);
                if (!pending) return;
                if (pending.kind === 'discard') void runDiscardDraft(pending.item);
                else if (pending.kind === 'discardAi') void runDiscardAiDraft();
                else void runReset(pending.kind === 'reset');
              }}
            >
              {pendingConfirm?.actionLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>,
    {
      // A canvas type's actions sat in its canvas toolbar under the old
      // `PageShell`; the detail header holds them for every type now.
      actions:
        embedded || !isFullscreen ? (
          <>
            {reviewChip}
            {typeTabs.headerAction}
            {actionsNode}
          </>
        ) : undefined,
      tabs: tabStrip,
    },
  );
  // objectstack#26858 — the verdict on the body on screen, for an expression
  // field to read at its own path (`useServerErrorsAt`).
  return <DraftVerdictContext.Provider value={serverDiagnostics}>{page}</DraftVerdictContext.Provider>;
}

/**
 * SaveStatusIndicator — small inline label next to the Save button. Four
 * states, each stamped on `data-state` (objectstack#36902: no auto-save, so
 * an unsaved edit waits for Save):
 *   - saving        → "Saving…" with spinner
 *   - dirty + held  → "Not saved" (destructive): a save door is shut — the
 *                     server refused this draft or the inspector holds a
 *                     fault — so the button will not save it; the reason
 *                     rides on the chip's title
 *   - dirty         → "Unsaved" (amber)
 *   - clean + ts    → "Saved 14:32" (muted): the item is live
 *   - createMode    → hidden until first save
 */
function SaveStatusIndicator({
  saving,
  isDirty,
  held,
  heldReason,
  lastSavedAt,
  createMode,
  locale,
}: {
  saving: boolean;
  isDirty: boolean;
  /** A save door is shut on this draft (server refusal or inspector fault). */
  held: boolean;
  /** Why it is shut — the Save button's own explanation. */
  heldReason: string;
  lastSavedAt: Date | null;
  createMode: boolean;
  locale: 'en-US' | 'zh-CN' | string;
}) {
  // Re-render every 30s so "Saved 14:32" stays accurate without
  // requiring the caller to manage a ticker.
  const [, force] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    if (!lastSavedAt) return;
    const id = window.setInterval(force, 30_000);
    return () => window.clearInterval(id);
  }, [lastSavedAt]);

  if (saving) {
    return (
      <span data-testid="save-status" data-state="saving" className="text-xs text-muted-foreground hidden md:inline-flex items-center gap-1">
        <Loader2 className="h-3 w-3 animate-spin" />
        {t('engine.edit.saving', locale)}
      </span>
    );
  }
  if (isDirty) {
    if (createMode) return null;
    if (held) {
      return (
        <span
          data-testid="save-status"
          data-state="held"
          title={heldReason}
          className="text-xs text-destructive hidden md:inline-flex items-center gap-1"
        >
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-destructive" />
          {t('engine.edit.notSavedHeld', locale)}
        </span>
      );
    }
    return (
      <span
        data-testid="save-status"
        data-state="unsaved"
        className="text-xs text-amber-600 dark:text-amber-300 hidden md:inline-flex items-center gap-1"
      >
        <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-400" />
        {t('engine.edit.unsaved', locale)}
      </span>
    );
  }
  if (lastSavedAt) {
    const hh = String(lastSavedAt.getHours()).padStart(2, '0');
    const mm = String(lastSavedAt.getMinutes()).padStart(2, '0');
    return (
      <span data-testid="save-status" data-state="saved" className="text-xs text-muted-foreground hidden md:inline-flex items-center gap-1">
        {tFormat('engine.edit.savedAt', locale, { time: `${hh}:${mm}` })}
      </span>
    );
  }
  return null;
}
