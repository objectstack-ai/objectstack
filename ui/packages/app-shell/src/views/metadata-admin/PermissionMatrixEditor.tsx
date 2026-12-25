// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * PermissionMatrixEditor — custom editor for `type=permission` (Phase 3e).
 *
 * Renders the Salesforce-style matrix that lives behind a Permission
 * Set / Profile metadata item:
 *
 *   • Top section — object-level CRUD + VAMA (View All / Modify All)
 *     + lifecycle (Transfer).
 *   • Lower section — field-level R/W for the fields of any object
 *     selected from the table above.
 *
 * Data model (matches `PermissionSetSchema` in
 * `packages/spec/src/security/permission.zod.ts`):
 *
 *   {
 *     name: string,
 *     label?: string,
 *     isDefault?: boolean,   // install-time suggestion (ADR-0090 D5); Profile was removed (D2)
 *     objects: { [object_name]: ObjectPermission },
 *     fields?:  { [`${object_name}.${field_name}`]: FieldPermission },
 *     systemPermissions?: string[],
 *     tabPermissions?: Record<string, 'visible'|'hidden'|'default_on'|'default_off'>,
 *   }
 *
 * Wiring: registered from `builtinComponents.tsx` as
 *   registerMetadataResource({ type: 'permission', EditPage: PermissionMatrixEditPage })
 *
 * The component reads `/api/v1/meta/object` to enumerate available
 * objects, and reads each object's merged definition (`GET
 * /api/v1/meta/object/<name>`, whose `fields` reflect the published
 * object — inline + standalone) to enumerate that object's fields for
 * field-level permission editing. Saves through the
 * standard metadata save flow (overlay-aware, OCC, destructive-change
 * dialog already provided by the generic engine — we go through
 * client.save() directly).
 */

import * as React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { stripReadDecorations } from '@objectstack/spec/browser-safe';
import {
  Save,
  Loader2,
  History as HistoryIcon,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Copy,
  Lock,
  MoreHorizontal,
  Shield,
} from 'lucide-react';
import { Button } from '@object-ui/components';
import { Badge } from '@object-ui/components';
import { Input } from '@object-ui/components';
import { Label } from '@object-ui/components';
import { Switch } from '@object-ui/components';
import { Checkbox } from '@object-ui/components';
import { cn } from '@object-ui/components';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@object-ui/components';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@object-ui/components';
import { CapabilityMultiSelectField, parseCapabilityNames } from '@object-ui/fields';
import { PageShell } from './PageShell.js';
import { HistoryPanel } from '../item-tools/ResourceHistoryPage.js';
import { useMetadataClient, useMetadataTypes, type RichMetadataTypeEntry } from './useMetadata.js';
// objectui#11773 — the package door's draft save sends the version it was built on.
import { readDraftForSave, useDraftSaveGuard } from './DraftConflictDialog.js';
import { settleDraftRead } from './draftVersionGuard.js';
import { DraftReviewSheet } from './DraftReviewSheet.js';
import { useDraftReviewArrival } from './useDraftReviewArrival.js';
// objectstack#26858 — the served verdict the RLS clause editors read at their paths.
import {
  DraftVerdictBodyContext,
  DraftVerdictContext,
  draftEnvelopeDiagnostics,
  editedItemDiagnostics,
  type ServerDiagnostics,
} from './draftVerdict.js';
// objectui#11787 — the package door autosaves through the pillars' own autosave.
import { useDraftAutoSave, type DraftSend } from '../studio-design/useDraftAutoSave.js';
// objectstack#36511 — in the Studio the set is sent by the top bar's Save, which makes it live.
import { publishSavedItem, useStudioSaveEntry, type StudioSaveResult } from '../studio-design/studioSaveBar.js';
import { publishFailureOf, publishRefusal, type StudioRefusal } from '../studio-design/metadataError.js';
import { refusedSaveOf, standingRefusal, type RefusedSave } from '../studio-design/refusedPublishVerdict.js';
import { StudioRefusalStrip } from '../studio-design/StudioRefusalStrip.js';
// objectui#12456 — the Studio presentation draws the shared item header when no frame draws one.
import { StudioItemHeader, StudioTab } from '../studio-design/StudioItemHeader.js';
import type { CustomizationMarkKind } from '../studio-design/customizationMarks.js';
import { getDisplayTimeZone } from '@object-ui/core';
import { useDisplayLocale } from '@object-ui/i18n';
import {
  t as translate,
  tFormat,
  translateMetadataType,
  translateValidationMessage,
  useMetadataLocale,
} from './i18n.js';
import { isStudioCatalogueLoaded } from '@object-ui/i18n/namespaces/studio';
import { MatrixScrollPane } from './MatrixScrollPane.js';
import { PermissionLockReasonControl, PermissionLockReasonScope } from './PermissionLockReason.js';
import {
  PERM_BULK_COLUMN_WIDTH,
  PERM_FLAT_ONLY_CELL,
  PERM_FLAT_ONLY_FLEX,
  PERM_FOLDED_ONLY,
  PERM_MATRIX_FLAT_KEYS,
  PERM_MATRIX_TABLE_FLOOR,
} from './permissionMatrixFold.js';
import { PermissionAdvancedFacets, rlsClauseFindingCount } from './PermissionAdvancedFacets.js';
import { CelPredicateField } from './CelPredicateField.js';
import type { CelLintIssue } from './celAuthoring.js';
import { useRegisterUnsavedEdits } from '../../chrome/unsavedEdits.js';
import { AssignedUsersSection } from './AssignedUsersSection.js';
import { SetupAssignmentsLink } from './SetupAssignmentsLink.js';
import { useMetadataAreaHost } from './metadataAreaHost.js';
import { CatalogItemActiveSwitch } from './CatalogActiveSwitch.js';
import { holdingOfRead, holdingPackage, type PermissionSetHolding } from './permission-set-holder.js';
import { isEnvironmentScope, useWalledCatalogReadOnly } from './catalog-scope.js';
import { useCanAuthorMetadata, useCanReadAuthoringTrail } from '../../hooks/useCanAuthorMetadata.js';
import { withAdvisoriesHeldPerItem } from '../../providers/saveAdvisoryToast.js';
import { errorCodeIs } from '@object-ui/types';
import { formatMetadataError, readDraftChanges, type DraftChange, type MetadataError } from '@object-ui/data-objectstack';
import { PermissionSetCloneDialog } from './PermissionSetCloneDialog.js';
import { isStudioHiddenSystemField } from '../studio-design/studioHiddenSystemField.js';
import { permissionSetCloneNoticeText, type PermissionSetCloned } from './permission-set-clone.js';
import {
  mergePermissionSlice,
  scopePermissionSet,
  OBJECT_ACCESS_SCOPES,
  isHierarchyScope,
  applyFieldBulk,
  fieldRuleCell,
  fieldRuleSeed,
  objectRuleCell,
  objectRuleSeed,
  objectRowGrantsAny,
  OBJECT_WILDCARD_KEY,
  type FieldBulkAction,
  type ObjectAccessDefault,
  type ObjectRuleCell,
  type ObjectPerm,
  type ObjectPermFlag,
  type FieldPerm,
  type PermissionSetDraft,
  permissionObjectScopePackages,
} from './permission-slice.js';
import {
  carrySuperUserUndo,
  isSuperUserBit,
  keepAsOwnGrant,
  rememberSuperUserTick,
  undoSuperUserTick,
} from './superUserBitUndo.js';
import type { ObjectAccessScope } from '@objectstack/spec/security';

/**
 * objectui#13113 — a refused save, in the author's words where the refusal
 * names an RLS policy.
 *
 * The server's message lists its issues by schema path and zod code only
 * (`rowLevelSecurity.0.name [invalid_format]`): the prose of each issue rides
 * `MetadataError.issues`, never the message (objectstack#28664). This reads the
 * refusal's OWN issues and prints every one's message: a `rowLevelSecurity.N.name`
 * one as the policy name on row N + 1, any other `rowLevelSecurity.N` one as the
 * policy on row N + 1, and any issue elsewhere after the door's headline, at its
 * path. It is a display mapping of the door's answer, ⛔ not a second validator:
 * no rule of the spec is restated, and the problem text is the server's own.
 *
 * `null` when the refusal carries no issues: the caller keeps today's text.
 */
const RLS_NAME_ISSUE_PATH = /^rowLevelSecurity\.(\d+)\.name$/;
const RLS_POLICY_ISSUE_PATH = /^rowLevelSecurity\.(\d+)(?:\.|$)/;

function refusalText(err: unknown, locale: string): string | null {
  const issues = (err as Partial<MetadataError> | null | undefined)?.issues;
  if (!Array.isArray(issues) || issues.length === 0) return null;
  const lines: string[] = [];
  const unmapped: string[] = [];
  for (const issue of issues) {
    const path = String(issue?.path ?? '');
    const problem = translateValidationMessage(String(issue?.message ?? ''), locale);
    const named = RLS_NAME_ISSUE_PATH.exec(path);
    const policy = named ? null : RLS_POLICY_ISSUE_PATH.exec(path);
    if (named) {
      lines.push(tFormat('perm.rls.nameRefused', locale, { row: Number(named[1]) + 1, problem }));
    } else if (policy) {
      lines.push(tFormat('perm.rls.policyRefused', locale, { row: Number(policy[1]) + 1, problem }));
    } else {
      unmapped.push(path ? `${path}: ${problem}` : problem);
    }
  }
  if (unmapped.length > 0) {
    const raw = (err as { message?: unknown } | null | undefined)?.message;
    lines.push(typeof raw === 'string' ? raw : String(err), ...unmapped);
  }
  return lines.join('\n');
}

/* ────────────────────────────────────────────────────────────────── */
/* Domain shapes                                                      */
/* ────────────────────────────────────────────────────────────────── */

interface ObjectSummary {
  name: string;
  label?: string;
  /**
   * [ADR-0066 D2/④] The object's `access.default` posture. A `private`
   * object is NOT covered by a permission set's `'*'` wildcard grant —
   * access requires an explicit per-object grant (or the superuser
   * viewAllRecords/modifyAllRecords bypass). Surfaced as a row badge so
   * admins editing the matrix know a wildcard-only set does not reach it.
   * A row reads it to draw the grant the runtime resolves ({@link objectRuleCell}).
   */
  accessDefault?: ObjectAccessDefault;
  /**
   * [ADR-0090 D1] The object's authored OWD. Record-level baseline
   * context for the grants edited here: object CRUD in this matrix gates the
   * operation, the OWD decides WHICH records it reaches (own vs org-wide).
   * `owd` unset renders as the D1 fail-closed default (private).
   */
  owd?: string;
  /**
   * Served from its pending draft (`_draft`), not from the published version
   * (objectstack#26840). Only the package door reads drafts, so it is never
   * set at environment scope. Badged with the object picker's draft mark.
   */
  draft?: boolean;
}

/**
 * Read one object's merged definition for its field rows and the RLS editor.
 *
 * objectstack#26840 — under the package door the read goes through the
 * draft-overlaid door, as the object list does: a draft-only object has no
 * published definition, so the plain read answers it with no fields. The
 * server serves the pending draft when there is one and the published object
 * otherwise (`useObjectFields`, the same read). The environment door reads
 * the published definition, as before.
 */
function readObjectDefinition(
  client: ReturnType<typeof useMetadataClient>,
  packageId: string | undefined,
  objectName: string,
): Promise<unknown> {
  return (packageId ? client.withPreviewDrafts(true) : client).get<any>('object', objectName);
}

/**
 * ADR-0048 — the layered read's refusal of a name two packages hold, asked
 * naming no package: `409 RESOURCE_CONFLICT`, its message naming the holders
 * and the `?package=` remedy. A read answers that code for nothing else.
 */
function isPackagelessLayeredRefusal(err: unknown): boolean {
  return (err as { status?: unknown } | null)?.status === 409 && errorCodeIs(err, 'RESOURCE_CONFLICT');
}

/**
 * Is this item backed by a **code-package artifact**? (objectui#4518, #4526)
 *
 * The client-side mirror of the server's `isArtifactBacked`
 * (metadata-protocol `protocol.ts`), asking the question the way
 * `ResourceEditPage` asks it for its own two-tier gate (its `isArtifactItem`):
 * off the SAME source, the layered envelope this editor already fetches — its
 * `code` layer and its ADR-0010 `provenance`. A non-null `code` layer alone is
 * NOT proof of a code package, and two exclusions carve out what is not one,
 * clause for clause the sibling's:
 *
 *   1. `code._packageId === 'sys_metadata'` — the save-path sentinel for a
 *      published ORG item, which also surfaces its active version in `code`.
 *      The server excludes exactly that sentinel ("`lookupArtifactItem` only
 *      returns items whose `_packageId` marks a genuine code package (the
 *      `'sys_metadata'` rehydration sentinel is excluded)"), so an
 *      org-authored set stays editable after publish.
 *   2. `provenance === 'org'` — the axis that actually separates tenant-authored
 *      content from code-shipped artifacts. The sentinel in (1) holds only on
 *      the save path: boot-time rehydration of `sys_metadata` re-registers each
 *      row under its REAL package id, so a tenant's own set reads back with a
 *      code-looking `_packageId`. With (1) alone this function called that set
 *      an artifact, and at the environment door — where `permission`'s
 *      `allowEnvironmentOverlay: false` then decides — the tenant's own matrix
 *      rendered read-only (objectui#4526). The framework fixed the same misread
 *      by asking provenance (`isTenantAuthored`, cloud#970), and the server's
 *      artifact lookup applies both exclusions.
 *
 * `provenance` describes `code` here: the server resolves it from
 * `code ?? overlay`, and `code != null` is already required. Only `'org'` is
 * carved out. `undefined` means "no opinion" (an older server, an unstamped
 * item) and keeps the artifact reading, as the sibling does; a genuine code
 * package reports `provenance: 'package'` and stays read-only unless the type
 * allows overlay.
 *
 * `null` / a failed layered read answers `false` — "no artifact known". That
 * is the fail-OPEN direction on purpose: it is what the sibling's
 * `layered?.code != null` does, it is the pre-#4518 behaviour, and a transient
 * read failure must not invent a lock. The cost is bounded and honest — the
 * save still round-trips to the server's own gate.
 *
 * ── Accepted behaviour: the single-kernel over-lock (objectui#4526) ─────────
 * The residue described at `artifactTierApplies` — on a single-kernel host the
 * server disengages its artifact tier, so an env-scope edit of a code-declared
 * set is accepted there while this editor renders it read-only — is ACCEPTED
 * as known behaviour by the maintainer-adopted ruling on objectui#4526. It
 * fails toward an honest lock, never toward a Save that 403s, and closing it
 * needs the kernel's environment topology on the client: the probe the #4518
 * ruling forbids. It is re-graded, as a NEW card, only when the client gains a
 * legitimate read of that topology (a ruling permitting the discovery probe,
 * or a `/meta` payload that carries the environment scope). This function
 * answers "does a code package ship this item", never "is the server's
 * artifact tier engaged".
 */
function isArtifactBackedLayer(
  layered: { code?: unknown; provenance?: unknown } | null | undefined,
): boolean {
  const code = layered?.code;
  if (code == null) return false;
  return (
    (code as { _packageId?: string })._packageId !== 'sys_metadata' &&
    layered?.provenance !== 'org'
  );
}

/**
 * The editable body of a pending package draft, as `readDraftForSave` served
 * it (the `{ type, name, item }` envelope, or a bare body), or `null` for "no
 * draft". Read decorations come off here, at the unwrap, so neither the load
 * nor the save's merge base carries `_diagnostics` / `_draft` (objectui#8181).
 */
function pendingDraftBody(
  answer: { item?: PermissionSetDraft } | PermissionSetDraft | null,
): PermissionSetDraft | null {
  if (!answer) return null;
  return stripReadDecorations((answer as { item?: PermissionSetDraft }).item ?? answer) as PermissionSetDraft;
}

/** Localized short label for an OWD value; falls back to the raw value. */
function owdLabel(t: (k: string) => string, value: string): string {
  const key: Record<string, string> = {
    private: 'perm.owd.private',
    public_read: 'perm.owd.public_read',
    public_read_write: 'perm.owd.public_read_write',
    controlled_by_parent: 'perm.owd.controlled_by_parent',
  };
  return key[value] ? t(key[value]) : value;
}

interface FieldSummary {
  name: string;
  label?: string;
  /**
   * objectstack#27404 — the platform's two marks on the served definition, kept
   * so the field rows can leave out its bookkeeping columns
   * (`isStudioHiddenSystemField`, objectui#11780).
   */
  system?: boolean;
  hidden?: boolean;
}

/**
 * objectstack#26187 — the #16870 pairs, in the direction the matrix needs: a
 * super-user bit already answers `org` before the resolver reads a scope, so
 * the BASE schema (`checkScopeAgainstSuperUserBits`) refuses `readScope`
 * beside View All or Modify All, and `writeScope` beside Modify All. Applied
 * where the matrix GRANTS a bit (the per-checkbox cascade and the "All" arm),
 * so no save from the matrix carries a refused pair. Mutates `row`.
 */
function dropScopesBypassedBySuperUserBits(row: ObjectPerm): void {
  if (row.viewAllRecords === true || row.modifyAllRecords === true) delete row.readScope;
  if (row.modifyAllRecords === true) delete row.writeScope;
}

/**
 * The same pairs, read for the pickers: the catalogue row naming the bit that
 * greys this axis's picker, or `null` when the picker is open. The UI mirrors
 * the server's refusal; it does not decide it.
 */
function scopeLockKey(perm: ObjectPerm, axis: ScopeAxis): string | null {
  if (perm.modifyAllRecords === true) return 'perm.scope.lockedByModifyAll';
  if (axis === 'readScope' && perm.viewAllRecords === true) return 'perm.scope.lockedByViewAll';
  return null;
}

type ScopeAxis = 'readScope' | 'writeScope';

/** The two scope columns, in column order: the catalogue row each header reads (shared with the preview). */
const SCOPE_AXES: ReadonlyArray<{ axis: ScopeAxis; testId: string; labelKey: string; tipKey: string }> = [
  { axis: 'readScope', testId: 'read', labelKey: 'engine.permissionPreview.readScope', tipKey: 'perm.scope.readTip' },
  { axis: 'writeScope', testId: 'write', labelKey: 'engine.permissionPreview.writeScope', tipKey: 'perm.scope.writeTip' },
];

/** Item tokens that are not scope values: `SelectItem` refuses `''`, so "Not set" needs a token of its own. */
const SCOPE_UNSET = 'unset';
const SCOPE_OUTSIDE = 'outside';

/**
 * objectstack#26187 — one row's read or write scope, drawn with the shared
 * `Select` the facet pickers use (objectui#11865). Lists "Not set" and the
 * spec's five values; the three hierarchy values say they need the enterprise
 * resolver and stay selectable (the open runtime resolves them to the owner
 * alone). A stored value outside the spec's list is shown as stored, and
 * picking it writes nothing. Disabled where the row is read-only or a
 * super-user bit already decides this axis ({@link scopeLockKey}), with the
 * reason as the trigger's title.
 */
function ScopePicker({
  objectName,
  perm,
  inherited = false,
  axis,
  writable,
  t,
  onChange,
}: {
  objectName: string;
  perm: ObjectPerm;
  /** objectstack#27010 — the row draws the `'*'` entry: the trigger wears the inherited look. */
  inherited?: boolean;
  axis: (typeof SCOPE_AXES)[number];
  writable: boolean;
  t: (key: string) => string;
  onChange: (objectName: string, axis: ScopeAxis, value: ObjectAccessScope | undefined) => void;
}) {
  const value: string | undefined = perm[axis.axis];
  const known = value === undefined || (OBJECT_ACCESS_SCOPES as readonly string[]).includes(value);
  const label = (v: string | undefined) => (v === undefined ? t('perm.scope.unset') : t(`perm.scope.value.${v}`));
  const hint = t('perm.scope.hierarchyHint');
  const lock = scopeLockKey(perm, axis.axis);
  const title = lock ? t(lock) : isHierarchyScope(value) ? `${t(axis.tipKey)} (${hint})` : t(axis.tipKey);
  return (
    <PermissionLockReasonControl className="flex w-full">
      {(describedBy) => (
        <Select
          value={value === undefined ? SCOPE_UNSET : known ? value : SCOPE_OUTSIDE}
          onValueChange={(token) => {
            if (token === SCOPE_OUTSIDE) return;
            onChange(objectName, axis.axis, token === SCOPE_UNSET ? undefined : (token as ObjectAccessScope));
          }}
          disabled={!writable || lock !== null}
        >
          <SelectTrigger
            data-testid={`perm-scope-${axis.testId}-${objectName}`}
            aria-label={`${objectName} ${t(axis.labelKey)}`}
            aria-describedby={describedBy}
            title={title}
            data-object-rule={inherited ? 'inherited' : undefined}
            className={cn(
              'h-7 w-full gap-1 px-2 text-xs disabled:pointer-events-none',
              inherited && 'border-dashed border-muted-foreground/60 text-muted-foreground',
            )}
          >
            {/* The trigger shows the bare label; the hint lives on the items. */}
            <SelectValue>{known ? label(value) : value}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {!known && <SelectItem value={SCOPE_OUTSIDE}>{value}</SelectItem>}
            <SelectItem value={SCOPE_UNSET}>{label(undefined)}</SelectItem>
            {OBJECT_ACCESS_SCOPES.map((s) => (
              <SelectItem key={s} value={s} title={isHierarchyScope(s) ? hint : undefined}>
                {label(s)}
                {isHierarchyScope(s) && <span className="ms-1.5 [unicode-bidi:isolate] text-[11px] text-muted-foreground">· {hint}</span>}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </PermissionLockReasonControl>
  );
}

/**
 * The boolean columns, in column order (the position summary's order,
 * `previews/PermissionPreview`'s `CAPS`). `optIn` marks an axis no bulk
 * button touches: Export is a deliberate, high-privilege grant
 * (`@objectstack/spec` `security/high-privilege.ts`, the opt-in export axis),
 * so only its own checkbox grants or clears it — "None" excepted, which
 * empties the whole row.
 *
 * objectstack#29729 — `short` is the column header, per locale (`perm.col.*`):
 * en abbreviates (C, R, U … VA, MA: the words do not fit the column), zh
 * spells the action word, so a zh header needs no legend to be read.
 */
function getObjectActions(
  locale: string,
): Array<{ key: ObjectPermFlag; short: string; tip: string; optIn?: true }> {
  return [
    { key: 'allowCreate', short: translate('perm.col.create', locale), tip: translate('perm.action.create', locale) },
    { key: 'allowRead', short: translate('perm.col.read', locale), tip: translate('perm.action.read', locale) },
    { key: 'allowEdit', short: translate('perm.col.edit', locale), tip: translate('perm.action.edit', locale) },
    { key: 'allowDelete', short: translate('perm.col.delete', locale), tip: translate('perm.action.delete', locale) },
    {
      key: 'allowExport',
      short: translate('perm.col.export', locale),
      tip: translate('perm.action.export', locale),
      optIn: true,
    },
    { key: 'allowTransfer', short: translate('perm.col.transfer', locale), tip: translate('perm.action.transfer', locale) },
    // No `Re` (allowRestore) / `Pu` (allowPurge) columns: both keys are retired
    // (objectui#6595 — see the tombstone on `ObjectPerm` in `permission-slice`
    // for the full account and the M2 return path on objectstack#1883). They
    // gated ObjectQL operations that have never existed, so every tick was a
    // grant no runtime read. `allowTransfer` is enforced upstream and stays.
    { key: 'viewAllRecords', short: translate('perm.col.viewAll', locale), tip: translate('perm.action.viewAll', locale) },
    { key: 'modifyAllRecords', short: translate('perm.col.modifyAll', locale), tip: translate('perm.action.modifyAll', locale) },
  ];
}

/**
 * objectstack#29729 — whether the column headers are abbreviations a reader
 * needs the legend line for (en's C, R, U …), or the action words themselves
 * (zh), which the legend would only repeat.
 */
function headersAbbreviate(actions: ReturnType<typeof getObjectActions>, locale: string): boolean {
  return actions.some(
    (a) => a.short.replace(/\s+/g, '') !== translate(STUDIO_LEGEND_KEYS[a.key] ?? '', locale).replace(/\s+/g, ''),
  );
}

/**
 * objectui#12456 — the five tabs of the Studio's permission-set page (epic
 * objectui#12446, decision C; since objectstack#36905 the set's full-screen
 * page, `StudioPermissionSetPage`): each holds one of the sections the routed
 * page stacks in one column.
 */
export type PermissionStudioTab = 'objects' | 'capabilities' | 'rls' | 'tabs' | 'admin';

export const PERMISSION_STUDIO_TABS: ReadonlyArray<{ key: PermissionStudioTab; labelKey: string }> = [
  { key: 'objects', labelKey: 'engine.studio.access.tab.objects' },
  { key: 'capabilities', labelKey: 'engine.studio.access.tab.capabilities' },
  { key: 'rls', labelKey: 'engine.studio.access.tab.rls' },
  { key: 'tabs', labelKey: 'engine.studio.access.tab.tabs' },
  { key: 'admin', labelKey: 'engine.studio.access.tab.admin' },
];

/** What the Studio host (`StudioPermissionSetPage`) hands the page for its tabbed presentation. */
export interface PermissionStudioChrome {
  /** The open tab; the host holds it (default `objects`). */
  tab: PermissionStudioTab;
  onTabChange: (tab: PermissionStudioTab) => void;
  /** Before the header's icon tile. Drawn only without a {@link frame}. */
  leading?: React.ReactNode;
  /** A draft / read-only note at the right end of the tab row. Drawn only without a {@link frame}. */
  chips?: React.ReactNode;
  /** Before History in the header's actions. Drawn only without a {@link frame}. */
  actions?: React.ReactNode;
  /**
   * objectstack#32774 — told, for the set `name` this editor shows, the
   * package the clone door must name to copy it (`holdingPackage` of the
   * holding this editor read): `undefined` where the name alone addresses it
   * (one holder, the environment's own set) or no holder was read. The Studio
   * host keeps its own clone dialog ("New similar") and passes it as
   * `sourcePackage`.
   */
  onCloneSourceRead?: (name: string, sourcePackage: string | undefined) => void;
  /**
   * objectstack#36905 — the full-screen item page's frame (`StudioPermissionSetPage`):
   * the host draws the header (`StudioDetailHeader`) from the parts this page
   * hands it, and its tab row carries the item tools (References, History,
   * Source) after the five section tabs, so History is a tab there and this
   * page draws no History button. Omitted, the page draws its own
   * `StudioItemHeader`: no Studio host mounts it that way since the Access
   * pillar was deleted (objectstack#36905), and only this page's own unit
   * tests draw it; the pillar's leftovers go with objectstack#36909.
   */
  frame?: PermissionStudioFrame;
}

/** The pieces of the page's header a {@link PermissionStudioFrame} host composes. */
export interface PermissionStudioHeaderParts {
  /** The set's label, or its name before one is known. */
  title: string;
  /** The line under the title: provenance, default and lock labels. */
  note: React.ReactNode;
  /** The granted-object and field-override counts, once loaded; absent when the pending draft could not be read. */
  meta?: string;
  /** The page's own actions: the save status, the environment's Save, the artifact tier's Clone. */
  actions: React.ReactNode;
  /** The page's own ⋯ items (`DropdownMenuItem`s): the name and label editor; `null` where the set cannot be saved or its pending draft could not be read. */
  menuItems: React.ReactNode;
  /** The five section tabs (`StudioTab`s), none active while {@link PermissionStudioFrame.toolOpen}. */
  sectionTabs: React.ReactNode;
}

export interface PermissionStudioFrame {
  /** Draw the header from the page's parts. */
  renderHeader: (parts: PermissionStudioHeaderParts) => React.ReactNode;
  /**
   * An item tool's panel is open in place of the sections: they stay mounted
   * and hidden, so an edit survives the visit, and no section tab is active.
   */
  toolOpen?: boolean;
  /** The open tool's panel, drawn in the body while {@link toolOpen}. */
  toolPanel?: React.ReactNode;
  /**
   * Told, on every load, who wrote the set's pending draft: its per-key
   * provenance (`draftChanges`), `null` with no draft, none recorded or a
   * draft that could not be read. The
   * host draws the AI-draft notice from it (epic decision 1).
   */
  onDraftChangesRead?: (changes: DraftChange[] | null) => void;
}

export interface PermissionMatrixEditPageProps {
  type: string;
  name: string;
  /**
   * When set, the matrix is scoped to a single package (ADR-0086 P0): it lists
   * only the objects that package declares, and Save merges just that slice
   * back — other packages' contributed rows are left untouched. When omitted,
   * the matrix operates at environment scope (all objects, whole-record save).
   */
  packageId?: string;
  /**
   * ADR-0086 P2 (D6/D7 — the package door). When editing under a `packageId`,
   * a permission set is package **metadata**: an edit is autosaved to a
   * **draft** (not a live record), published atomically with the rest of the
   * package, the way the Data and Interfaces pillars save (objectui#11787).
   * `onDraftSaved` notifies the surface so its pending-changes counter
   * refreshes; `publishNonce` bumps on publish so the editor re-reads the
   * now-published baseline (its draft is gone). Both are no-ops at environment
   * scope, where the explicit Save stays and writes live config (D7).
   */
  onDraftSaved?: () => void;
  publishNonce?: number;
  /**
   * objectstack#36511 — in the Studio (`studio` with a `packageId`) the set is
   * not autosaved: the top bar's Save writes its draft and publishes that one
   * set, so it is live at once, and Cancel puts back what the server holds.
   * `onSaved` fires when such a Save made the set live (no draft is left);
   * a refused publish that keeps the draft reports `onDraftSaved` instead.
   */
  onSaved?: () => void;
  /**
   * objectui#2505 — when provided, the per-object OWD badge becomes a link that
   * opens the package-level Record Sharing Baseline (OWD) overview, scrolled to
   * that object. Set only by the Studio host (objectstack#36905: the overview
   * is its own route, `/studio/<package>/owd`); omitted at environment scope /
   * metadata-admin, where the badge stays a plain read-only chip.
   */
  onOpenOwd?: (objectName: string) => void;
  /**
   * Fires on every unsaved-edit transition (false → true → false). The Studio
   * host keys this page per set, so the HOST must know before a departure
   * whether a remount would discard edits. Reset to `false` on unmount so a discarded
   * editor never leaves the host thinking edits are still pending.
   */
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Host-level read-only gate — set by the Studio host when the
   * surrounding PACKAGE is read-only. Independent of the TYPE-level
   * `allowEnvironmentOverlay` writability: either gate locks the matrix (checkboxes,
   * bulk buttons, name/label, facets), hides Save, and shows the read-only
   * badge — the badge hint names the package as the reason when this gate
   * is the one that tripped.
   */
  readOnly?: boolean;
  /**
   * When true, the editor is hosted inside another surface (the Studio's
   * permission-set page) rather than the routed metadata admin. Relative
   * navigation would resolve against the HOST's route, where the
   * metadata-admin routes don't exist — so History opens as an in-place
   * sheet instead of navigating, and the PageShell breadcrumb loses its
   * `/metadata` links (same rule as MetadataResourceEditPage's `embedded`).
   */
  embedded?: boolean;
  /**
   * objectui#12456 — the Studio presentation (set with `embedded`; since
   * objectstack#36905 by `StudioPermissionSetPage`, with a {@link
   * PermissionStudioChrome.frame}). The page draws the Studio item header (the set's label, api
   * name, Package chip, granted / override counts, History and a more menu
   * holding the name / label editor) instead of the PageShell breadcrumb,
   * badge row and collapsible set header, and splits its sections into five
   * tabs, all kept mounted. With a package, it also selects the save path:
   * the grants are held until the Studio top bar's Save, which writes the
   * draft and publishes that one set (objectstack#36511), instead of the
   * routed page's autosave. Omitted (Setup's permission page): unchanged.
   */
  studio?: PermissionStudioChrome;
  /**
   * objectstack#29809 (ADR-0146 D3) — the customization mark the host's rail
   * draws for this set (`customizationMarks.ts`, the one rule): on a read-only
   * base, `'added'` for a set its `<base>.custom` pair holds (a New similar
   * copy or a set created there), `'customized'` for a served override of a
   * base set. Set only by the Studio host; omitted (Setup, the
   * metadata admin) or `null` (no mark, or the read has not answered),
   * nothing changes. Read by the provenance badge alone.
   */
  customizationMark?: CustomizationMarkKind | null;
}

/** objectstack#36511 — a set is saved after the objects it grants on. */
const PERMISSION_SET_SAVE_ORDER = 4;

/* ────────────────────────────────────────────────────────────────── */
/* Component                                                          */
/* ────────────────────────────────────────────────────────────────── */

export function PermissionMatrixEditPage({ type, name, packageId, onDraftSaved, onSaved, publishNonce, onOpenOwd, onDirtyChange, readOnly: readOnlyProp = false, embedded = false, studio, customizationMark = null }: PermissionMatrixEditPageProps) {
  // objectstack ADR-0146 D1 (#28561) — Studio's "All metadata" area mounts this
  // editor through the routed item page, which hands it no `readOnly`: a
  // read-only package's area is the host gate here, as a pillar's prop is.
  // Outside the area there is no host and nothing changes.
  const areaHost = useMetadataAreaHost();
  const readOnly = readOnlyProp || !!areaHost?.readOnly;
  const navigate = useNavigate();
  const client = useMetadataClient();
  // The editor reads no record: the capability picker lists the capability
  // registry through the console metadata store (objectui#7611,
  // `CapabilityMultiSelectField`), and "Clone to customize" calls the server's
  // clone door with a name and a label (`PermissionSetCloneDialog.tsx`,
  // `permission-set-clone.ts`).
  const { entries } = useMetadataTypes(client);
  const entry: RichMetadataTypeEntry | undefined = entries.find((t) => t.type === type);
  // Does a code package SHIP this set? Read off the layered envelope the load
  // effect below already fetches, via {@link isArtifactBackedLayer}. Starts
  // `false` ("no artifact known") and is re-derived on every load, so a slow or
  // failed read never invents a lock — see the helper's doc (objectui#4518).
  const [codeIsArtifact, setCodeIsArtifact] = React.useState(false);
  // The server's own write verdict for THIS set: `editable`, the ADR-0010
  // protection envelope of the same layered read. `undefined` until a load
  // lands, after a failed read, and from a server that sends none: "no
  // opinion". Read by the artifact tier below (objectui#12169).
  const [servedEditable, setServedEditable] = React.useState<boolean | undefined>(undefined);
  // Three independent read-only gates, and each reads the fact that actually
  // governs it (objectui#4446, #4518):
  //
  //  • TYPE gate — the metadata type must offer SOME runtime write channel.
  //    That is the DISJUNCTION `allowEnvironmentOverlay || allowRuntimeCreate`, not
  //    `allowEnvironmentOverlay` alone: those are two different doors, and this
  //    editor's Save goes through the second one. `allowEnvironmentOverlay` is
  //    permission to OVERLAY a code-shipped item per org; `allowRuntimeCreate`
  //    is permission to author an item at runtime — which is what a save under
  //    a `packageId` does (`mode: 'draft'` + `packageId`, ADR-0086 P0/P2).
  //    The server's own gate is that same disjunction: `saveMetaItem` and
  //    `promoteDraftForPublish` refuse only when BOTH are false
  //    (`!isOverlayAllowed && !isRuntimeCreateAllowed`, metadata-protocol
  //    `protocol.ts`). Gating on `allowEnvironmentOverlay` alone therefore locked a
  //    surface the server accepts: `permission` is `allowEnvironmentOverlay: false`
  //    (ADR-0005 forbids per-org overlay of a packaged permission set — silent
  //    privilege drift) but `allowRuntimeCreate: true`, and objectstack `ee58392e1`
  //    kept that second door open on purpose ("Runtime-created sets … ride
  //    `allowRuntimeCreate` (still `true`) and keep working").
  //    `useMetadata.ts` states the convention on the field itself: "UI
  //    affordances ('+ New', Save, Delete on DB-only items) should activate
  //    when either flag is true" — `DirectoryPage`'s `writableCount` and its
  //    "Writable only" filter, `EmbeddedItemEditor`'s `readOnly` and
  //    `ResourceEditPage`'s `canWriteByType` all already read it that way. Read the raw
  //    server `entry` like they do; `resolveResourceConfig` forwards
  //    `allowEnvironmentOverlay` ONLY, so a `resolved.allowRuntimeCreate` would be
  //    silently `undefined`.
  //
  //  • ARTIFACT gate — the server's SECOND tier, added by objectui#4518. See
  //    the block below the state declaration for why the type tier alone is
  //    not the whole gate.
  //
  //  • HOST gate — the package-level `readOnly` prop the Studio host
  //    passes for a read-only package. UNCHANGED and still dominant: this is
  //    the "Studio 维持包级只读" half of the objectstack#5768 ruling, and a
  //    code-defined package stays locked here exactly as before.
  //
  // Any of the three locks every authoring affordance below.
  //
  // ── The ARTIFACT tier (objectui#4518) ─────────────────────────────────────
  //
  // The server's metadata write gate is TWO tiers, and #4446 modelled only the
  // first. `saveMetaItem` refuses a second time, AFTER the type-tier
  // disjunction above has already passed (metadata-protocol `protocol.ts`):
  //
  //     if (this.environmentId !== undefined) {
  //         const artifactBacked = this.isArtifactBacked(request.type, request.name);
  //         if (artifactBacked && !overlayAllowed) { … status 403 not_overridable }
  //     }
  //
  // So for an item a code package SHIPS, `allowRuntimeCreate` is not enough —
  // overwriting it is an OVERLAY, and overlaying needs `allowEnvironmentOverlay`. The
  // method's own doc states the split: "overlaying a packaged item" (requires
  // `allowEnvironmentOverlay`) vs "authoring a DB-only item" (requires only
  // `allowRuntimeCreate`). `permission` sits exactly in the gap — `false` /
  // `true` — so without this tier the matrix offered live checkboxes and a Save
  // button that failed at the end with a 403 instead of a surface that explains
  // itself up front.
  //
  // `ResourceEditPage` has modelled both tiers all along; this is that same
  // three-way rule, with the same artifact predicate — the `sys_metadata`
  // sentinel AND ADR-0010 `provenance` (see {@link isArtifactBackedLayer},
  // objectui#4526) — read off the layered envelope this editor ALREADY
  // fetches. No new probe — the ruling on #4518 forbids one, and the entry
  // flags plus `layered.code` and `layered.provenance` are the whole input.
  //
  // ── …scoped to the environment door, which is the binding constraint ──────
  //
  // The server's artifact tier is `environmentId !== undefined`-scoped, and a
  // client cannot see that key: it is a SERVER-side row-scoping property of the
  // kernel (`ObjectStackProtocolImplementation.environmentId`), the console
  // never passes one to `useMetadataClient`, and `MetadataClient` bakes it into
  // a private base URL. The only place it is readable is `GET /discovery` — a
  // new probe, which is exactly what was ruled out.
  //
  // The condition used instead is the one the filing itself names, and it is a
  // fact this component already holds: `packageId`. Under a `packageId` the
  // write is a package-door DRAFT (ADR-0086 P0/P2) and the measured behaviour
  // is 200 — that is the #4446 headline case (a code-declared set on the
  // single-kernel showcase, `PUT …/permission/<n>?package=<pkg>` → 200), which
  // this must NOT re-lock. It also cannot: under a `packageId` a code-defined
  // package already arrives with the host `readOnly` prop set, so the artifact
  // case is covered there by a gate that dominates anyway. The one uncovered
  // surface — the metadata-admin route at environment scope — is precisely
  // where this engages.
  //
  // Known, deliberate residue (reported with the fix, not hidden): on a SINGLE
  // kernel the server disengages its artifact tier entirely, so an env-scope
  // edit of a code-declared set there would be accepted (200) while this
  // renders read-only. That is the conservative direction — an honest lock
  // rather than a Save that 403s — and closing it would need the kernel's
  // environment topology on the client, i.e. the probe the ruling forbids.
  //
  // ── …and the item's own answer, which the type flag cannot give ───────────
  //
  // objectui#12169 — `allowEnvironmentOverlay` answers for the TYPE. ADR-0131
  // D6 seals managed content: the `OS_METADATA_WRITABLE` hatch opens a type's
  // sets that no package ships and never a set a package ships, so on a
  // hatch-elevated type the flag is true and the server still refuses this
  // set's environment-scope write (403 `NOT_OVERRIDABLE`). The server says so
  // on the layered read, per set: its `editable` (objectstack
  // `servedLockState`, through the seal predicate the write door asks). So the
  // artifact arm opens only where the server's answer does not refuse it.
  // ⛔ No read of `overrideSource` here: telling the hatch from the registry
  // opt-in would be a client copy of the seal rule. `undefined` keeps the
  // flag's answer, as before.
  const artifactTierApplies = !packageId && codeIsArtifact;
  // The set's provenance, for the page badge and the Studio kind chip alike:
  // a package ships it (the package door's `packageId`, or the layered
  // envelope's code artifact), else it was authored in this environment. Spec
  // 18 retired the authored `managedBy` (objectstack#23891), and no served
  // datum names a "platform" set, so there are two answers (objectui#12753).
  // objectstack#29809 (ADR-0146 D3) — a base's `<base>.custom` pair is a
  // package too, so its door's `packageId` alone called a set the pair adds
  // "Package" beside the rail's "Added". The host's mark answers that, by the
  // rule its rail draws from: an added set is the environment's own, whatever
  // door opened it. A customized base set stays the base's ("Package").
  const shippedByPackage = customizationMark !== 'added' && (!!packageId || codeIsArtifact);
  const artifactArmOpen = !!entry?.allowEnvironmentOverlay && servedEditable !== false;
  const typeTierOpen = !!(entry?.allowEnvironmentOverlay || entry?.allowRuntimeCreate);
  const canWriteByType = artifactTierApplies ? artifactArmOpen : typeTierOpen;
  // objectui#7611 — the fourth gate, the CALLER: the metadata door refuses a
  // save without `manage_metadata` (measured on objectstack main: 403 "Saving a
  // metadata item requires the `manage_metadata` capability."), and so does the
  // clone door, which asks the same verdict (`metaWriteCapabilityVerdict`), so
  // a caller without it is offered no clone. Unknown fails open
  // (`useCanAuthorMetadata`); the door then answers 403, shown as sent. Its
  // reason is named in the body below.
  const canAuthor = useCanAuthorMetadata();
  // objectui#12475 — History reads the authoring-trail door, which
  // objectstack#23546 narrowed to `studio.access` / `manage_metadata`: a
  // `setup.access`-only caller is offered no History. Unknown fails open.
  const canReadTrail = useCanReadAuthoringTrail();
  // objectui#12183 — and under a wall the security catalog is the platform
  // operator's: the `/meta` doors and the clone door refuse a non-operator's
  // write of a permission set, `manage_metadata` or not (objectstack ADR-0131
  // D3, `catalog-scope.ts`), the package door's drafts included. The wall is
  // the gate to NAME where the host and the type would otherwise admit it.
  const walled = useWalledCatalogReadOnly(type);
  const walledReadOnly = walled && !readOnly && typeTierOpen;
  const writable = canWriteByType && !readOnly && canAuthor && !walled;
  // objectstack#39472 — the host gate's reason on a read-only package Studio
  // customizes (the area host's `pairCreate`). A base permission set has no
  // in-place customize, so the reason says the set stays as installed and
  // "Save as new" makes the editable copy, never that an edit is saved here.
  const hostPackageCustomizable = readOnly && areaHost?.pairCreate === true;
  // objectui#7611 — does the server hold this set at all? `false` only when the
  // layered read answered the not-found shape (no effective, code or overlay
  // layer): a name nobody has saved yet, which this editor's first Save creates.
  // `null` until a load lands, and after a failed read, which says nothing.
  const [existsOnServer, setExistsOnServer] = React.useState<boolean | null>(null);
  // objectstack#32537 — which holder of the name this editor shows, where more
  // than one package holds it (`holdingOfRead`): the assignment section and the
  // active switch below read and write that holder's grants and state, never
  // the union of every holder's. `null`: more than one holder serves the name
  // and this read addressed none of them, or the published list could not be
  // read, so the editor draws neither. `undefined`: one holder, by the name as
  // before.
  const [assignmentsHolding, setAssignmentsHolding] = React.useState<PermissionSetHolding | undefined | null>(undefined);
  // objectstack#32774 — the package a clone of the set shown names: the holder
  // this editor read, only where the name alone does not address it.
  const cloneSourcePackage = holdingPackage(assignmentsHolding ?? undefined);
  const onCloneSourceReadRef = React.useRef(studio?.onCloneSourceRead);
  onCloneSourceReadRef.current = studio?.onCloneSourceRead;
  const onDraftChangesReadRef = React.useRef(studio?.frame?.onDraftChangesRead);
  onDraftChangesReadRef.current = studio?.frame?.onDraftChangesRead;
  React.useEffect(() => {
    onCloneSourceReadRef.current?.(name, cloneSourcePackage);
  }, [name, cloneSourcePackage]);
  // objectui#7611 — the Setup catalog (`?scope=environment`) shows who holds the
  // set under its definition; Studio's design surface does not. Nor does a set
  // the server does not hold yet: a grant names a set that exists, so Add there
  // could only be refused (400), and there is nobody to list.
  const [searchParams] = useSearchParams();
  const showAssignments = !embedded && isEnvironmentScope(searchParams) && existsOnServer !== false;
  // ADR-0048 — the package whose stack the layered reads below read: the
  // door's `packageId`, else the owner the edit URL names (`?package=`, the
  // metadata list's row link; `all` is that list's every-package scope, not a
  // package). With neither, the read names no package, and a name two
  // packages hold is refused with the server's sentence, shown as the load's
  // error. ⛔ Never a holder picked here.
  const routePackage = searchParams.get('package');
  const layeredPackageId = packageId ?? (routePackage && routePackage !== 'all' ? routePackage : undefined);
  // Which gate to NAME when the surface is locked (host > artifact > type).
  // The artifact tier is the DECIDING one only where the type tier would have
  // said yes: with both flags false the honest reason is still "this type has
  // no runtime write channel at all", which is also the refusal the server
  // reaches first (`!overlayAllowed && !runtimeCreateAllowed`).
  // Not under a wall: its remedy, the clone, is a catalog write the clone door
  // refuses a tenant there (objectui#12183).
  const lockedByArtifactTier = artifactTierApplies && !artifactArmOpen && typeTierOpen && canAuthor && !walled;
  const locale = useMetadataLocale();
  const t = React.useCallback((k: string) => translate(k, locale), [locale]);
  // objectstack#29729 — the headers, tooltips and legend read the lazily
  // fetched `studio` catalogue. Keyed on the locale alone, this kept the `en`
  // answer of a first render that ran before the zh catalogue was resident:
  // Setup's legend line and every header tooltip read English in zh-CN.
  const catalogueResident = isStudioCatalogueLoaded(locale);
  const OBJECT_ACTIONS = React.useMemo(
    () => getObjectActions(locale),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the residency flag is the dependency: the columns read the catalogue through `translate`
    [locale, catalogueResident],
  );

  // objectstack#37269 — a review link (`?review=1`: the Packages page's
  // per-draft link, the chat's 「Review N change(s)」) opens the draft review
  // here, the generic item page's (`useDraftReviewArrival`, `DraftReviewSheet`):
  // a set's item page is this editor, on Studio's page and the routed one alike.
  // Read on its own at the arrival, the pending draft and the published set, at
  // the address the load reads (the page's package, else the route's, else the
  // name alone, as the generic page reads it). The matrix's load is not asked
  // again, so an unsaved edit it holds stays, and editing stays open under the
  // sheet.
  const [reviewRead, setReviewRead] = React.useState<{ published: unknown; draft: PermissionSetDraft } | null>(null);
  const [reviewReading, setReviewReading] = React.useState(false);
  const [reviewReadNonce, setReviewReadNonce] = React.useState(0);
  const [reviewOpen, setReviewOpen] = React.useState(false);
  React.useEffect(() => {
    if (reviewReadNonce === 0) return undefined;
    let cancelled = false;
    Promise.all([
      readDraftForSave<{ item?: PermissionSetDraft } | PermissionSetDraft>(client, type, name, layeredPackageId),
      client.layered<PermissionSetDraft>(type, name, layeredPackageId ? { packageId: layeredPackageId } : {}),
    ]).then(
      ([pending, lay]) => {
        if (cancelled) return;
        const body = pendingDraftBody(pending.answer ?? null);
        setReviewRead(body ? { published: lay?.effective ?? null, draft: body } : null);
        setReviewReading(false);
      },
      // An unread published set is no baseline: nothing to compare, no review.
      () => {
        if (cancelled) return;
        setReviewRead(null);
        setReviewReading(false);
      },
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per arrival; the item is the nonce's
  }, [reviewReadNonce]);
  useDraftReviewArrival({
    enabled: true,
    loading: reviewReading,
    hasDraft: reviewRead !== null,
    reload: () => {
      setReviewReading(true);
      setReviewReadNonce((n) => n + 1);
    },
    open: () => setReviewOpen(true),
  });

  const [draft, setDraft] = React.useState<PermissionSetDraft>({
    name,
    objects: {},
    fields: {},
  });
  // Snapshot of the last loaded/saved draft — the anchor `isDirty` compares
  // against. `null` until the first load lands (nothing to be dirty against).
  const baselineRef = React.useRef<string | null>(null);
  // objectstack#27404 — the `${object}.${field}` keys the last loaded/saved set
  // carries: a platform bookkeeping column with a stored entry keeps its row
  // while the draft clears it, so the admin still sees what the save changes.
  const [baselineFieldKeys, setBaselineFieldKeys] = React.useState<ReadonlySet<string>>(() => new Set());
  /** Set the draft AND re-anchor the dirty baseline to it (load + post-save). */
  const resetDraftBaseline = React.useCallback((next: PermissionSetDraft) => {
    try {
      baselineRef.current = JSON.stringify(next);
    } catch {
      baselineRef.current = null;
    }
    setBaselineFieldKeys(new Set(Object.keys(next.fields ?? {})));
    // objectui#9484 — a fresh identity, ALWAYS. `isDirty` below is a `useMemo`
    // keyed on `draft`, while the anchor it reads lives in a ref: hand
    // `setDraft` the object that is already the draft and React bails out on
    // `Object.is`, the memo never recomputes, and the moved anchor is never
    // read — the editor keeps reporting dirty against a baseline that already
    // says clean. Measured on the environment door's post-save re-read
    // rejection, where the re-anchor falls back to the saved body, which IS
    // `draft`; the copy is what makes re-anchoring observable at all. Shallow
    // is enough: the anchor is a JSON snapshot, so a copy is anchor-identical.
    setDraft({ ...next });
  }, []);
  // objectui#11773 — the pin of the row the package door's draft was built on
  // (the load's draft read, then each save's receipt), sent by its next draft
  // save. A conflict's "reload" re-runs the load.
  const [reloadNonce, setReloadNonce] = React.useState(0);
  const reloadSet = React.useCallback(() => setReloadNonce((n) => n + 1), []);
  const {
    save: saveVersioned,
    recordRead: recordSetRead,
    forget: forgetSetVersion,
    // objectstack#37440 — the version the set's own Save wrote, which pins its publish.
    heldDraftVersion: heldSetDraftVersion,
    dialog: draftConflictDialog,
  } = useDraftSaveGuard(client, reloadSet);
  // The header's label as the published list serves it: that read is
  // localized at the REST boundary (the server's permission-set translator),
  // while the layered read the draft is built from carries the authored text.
  // Display only — never written into `draft`, so a save keeps the authored
  // label. `authored` is the published label it stands for; once the draft's
  // label differs (an edit, a pending draft) the header shows the draft's.
  const [servedLabel, setServedLabel] = React.useState<{ authored?: string; served: string } | null>(null);
  const [objects, setObjects] = React.useState<ObjectSummary[]>([]);
  const [fieldsByObject, setFieldsByObject] = React.useState<Record<string, FieldSummary[]>>({});
  const [expanded, setExpanded] = React.useState<Set<string>>(new Set());
  const [loading, setLoading] = React.useState(true);
  // objectstack#26858 — the server's verdict on the set on screen: the pending
  // draft's while the package door holds one (what its publish will refuse),
  // else the layered read's. Taken off each read, never computed here.
  const [servedVerdict, setServedVerdict] = React.useState<ServerDiagnostics | undefined>(undefined);
  // objectstack#27482 — the body that verdict judged, set beside it from the
  // same read: an editor holds the save on a server error at its path only
  // while it still shows the text judged here.
  const [servedVerdictBody, setServedVerdictBody] = React.useState<unknown>(undefined);
  const verdictReadSeq = React.useRef(0);
  // objectstack#42818 — what the last refused Save's publish said of the set it
  // judged: its draft was taken back, so no draft read carries it. It takes the
  // served verdict's place at the clauses it names, and so holds the next Save,
  // while they read as judged.
  const [refusedSave, setRefusedSave] = React.useState<RefusedSave | null>(null);
  const [saving, setSaving] = React.useState(false);
  // objectui#11787 — when the package door's last draft save landed, for the
  // status line that replaces its Save button ("Saved 10:42"), drawn in the
  // workspace's zone (objectstack#42972).
  const [savedAt, setSavedAt] = React.useState<Date | null>(null);
  // objectstack#36511 — the Studio's Save sends this door's edit and publishes it.
  const saveByTopBar = !!packageId && !!studio;
  // Whether the set held a pending draft before this editor's Save wrote one:
  // a refused publish discards only the draft the Save itself wrote.
  const hadDraftRef = React.useRef(false);
  const displayLocale = useDisplayLocale();
  const [error, setError] = React.useState<StudioRefusal | null>(null);
  // objectstack#29148 — the server refused to read this set's pending package
  // draft (`403`: the row is there and withheld from this author). No matrix
  // is installed over it, so nothing is shown to edit and the autosave has
  // nothing to send: one seeded from the published set would be saved over
  // the draft, dropping every change it holds. Held as thrown, worded at render.
  // objectstack#41348 — `failed`: the read did not reach the row at all (a
  // network fault, a 5xx) and the layers could not stand in; worded as the
  // load's failure, never as a withheld draft.
  const [draftRefused, setDraftRefused] = React.useState<{ error: unknown; failed?: true } | null>(null);
  // objectui#9484 — the ENVIRONMENT door's post-save baseline re-read REJECTED.
  // The write itself has already landed when that read runs, so this is an
  // advisory notice about the DISPLAY being un-refreshed, and it deliberately
  // does NOT live on `error`: that strip means "your save failed", which is the
  // opposite of the truth here.
  const [postSaveRereadFailed, setPostSaveRereadFailed] = React.useState(false);
  // objectui#5987 — "Clone to customize": whether its dialog is open; the copy
  // the server reported (its name and the server's notice), shown on the copy
  // once it opens, or on this set when the host is embedded (no route to open
  // the copy on); and the env-door save the server refused as a PACKAGED set
  // (403 `NOT_OVERRIDABLE`), holding the server's message. That last one is NOT
  // `error`: the red strip renders the transport's text, which for this refusal
  // says "edit the source artifact and redeploy" — the pre-ruling remedy — so a
  // save that reached the server used to end in a generic refusal while the
  // lock's own guidance says "clone". Keyed on the refusal's CODE, never on its
  // prose.
  const [cloneOpen, setCloneOpen] = React.useState(false);
  const [cloned, setCloned] = React.useState<PermissionSetCloned | null>(null);
  const [saveRefusedAsLocked, setSaveRefusedAsLocked] = React.useState<string | null>(null);
  const [destructive, setDestructive] = React.useState<
    null | { issues: Array<{ kind?: string; path?: string; message?: string }>; pending: PermissionSetDraft }
  >(null);
  const [filter, setFilter] = React.useState('');
  const [showOnlyEnabled, setShowOnlyEnabled] = React.useState(false);
  // objectui#2600 B1 — the pillar is called "Permission Matrix", so the matrix
  // must reach the first screen. Name/label change rarely and the capability
  // picker floods the top with option chips even at zero grants, so both start
  // collapsed to a one-line summary and the user opts in to edit them.
  const [basicsOpen, setBasicsOpen] = React.useState(false);
  const [capsOpen, setCapsOpen] = React.useState(false);
  // Embedded-mode History sheet (see `embedded` prop doc).
  const [historyOpen, setHistoryOpen] = React.useState(false);
  // All permission-set api-names — the admin-scope editor's assignable
  // allowlist picks from these (ADR-0056 P3).
  const [allSetNames, setAllSetNames] = React.useState<string[]>([]);
  // objectui#11799 — the same published read, held for the load below: a set
  // it does not list has never been published. The load runs after this
  // effect, so it reads this request rather than sending one of its own.
  // objectstack#32774 — read again whenever the load re-reads the set (a
  // publish, a reload), so a holder of the name that arrived while the editor
  // was open is counted by that load, ⛔ not only after a remount.
  const publishedSetsRef = React.useRef<Promise<Array<{ name?: string; label?: unknown }>> | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    const published = client.list<{ name?: string; label?: unknown }>('permission', {});
    publishedSetsRef.current = published;
    published
      .then((rows) => {
        if (!cancelled)
          setAllSetNames(
            (rows || []).map((r) => r?.name).filter((n): n is string => !!n),
          );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [client, publishNonce, reloadNonce]);

  /* ── Load draft + object catalog ───────────────────────────── */
  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    // Re-derived from the envelope below. Cleared here so a switch to another
    // set can never carry the previous one's artifact verdict for a frame
    // (objectui#4518).
    setCodeIsArtifact(false);
    setServedEditable(undefined);
    setExistsOnServer(null);
    setAssignmentsHolding(undefined);
    // Same reason: a notice raised by the previous set's save must not survive
    // into a set that is about to be read fresh (objectui#9484).
    setPostSaveRereadFailed(false);
    // Same reason again (objectui#5987): a refusal belongs to the set that
    // raised it, and a clone notice to the copy it reports — kept only while
    // that copy is the set being opened (the routed hop to it).
    setSaveRefusedAsLocked(null);
    setCloned((c) => (c && c.name === name ? c : null));
    setServedLabel(null);
    setDraftRefused(null);
    // objectstack#32537 — the holder this read addresses, from the published
    // list the effect above holds (its rows carry each holder's `_packageId`).
    // A list that cannot be read cannot say how many holders the name has, so
    // it answers `null`: the editor draws nothing holder-scoped rather than a
    // by-name section that could be every holder's.
    const publishedForHolding = publishedSetsRef.current;
    const holdingRead: Promise<PermissionSetHolding | undefined | null> =
      type !== 'permission'
        ? Promise.resolve(undefined)
        : publishedForHolding
          ? publishedForHolding.then(
              (rows) => (Array.isArray(rows) ? holdingOfRead(rows, name, layeredPackageId) : null),
              () => null,
            )
          : Promise.resolve(null);
    (async () => {
      try {
        // ADR-0086 P2 (D6): under the package door a set is draft/published
        // metadata, so surface the PENDING draft if one exists — otherwise a
        // just-saved-not-yet-published edit would appear lost on reopen. Draft
        // reads return the `{ type, name, item }` envelope; `null` = no draft.
        // objectui#11773 — read at the package door's save address, with the
        // pin it serves for that address (the package door's draft save).
        const draftReadForSave = packageId
          ? readDraftForSave<{ item?: PermissionSetDraft } | PermissionSetDraft>(client, type, name, packageId)
          : Promise.resolve(null);
        const draftRead = draftReadForSave.then((read) => read?.answer ?? null);
        const readLayered = () =>
          client
            .layered<PermissionSetDraft>(type, name, layeredPackageId ? { packageId: layeredPackageId } : {})
            .catch((err: unknown) => {
              // A name two packages hold, read naming neither: the server's
              // refusal is this load's error, ⛔ never "no set known".
              if (isPackagelessLayeredRefusal(err)) throw err;
              return null;
            });
        // objectui#11799 — a set "+ New" created and nobody published has a
        // draft and no layer, and `GET …/layers` answers 404 for it. Under the
        // package door the layered envelope is used only without a pending
        // draft: the draft wins for display, and the artifact tier it also
        // feeds applies at environment scope only (`artifactTierApplies`). So
        // a set the published list above does not hold is not asked while its
        // draft is in hand. A listed set, a set with no draft and every
        // environment-scope read are read as before; an unreadable list says
        // nothing, and the set is read as before too. The list is the one read
        // with this editor: a set published since has no draft (a publish
        // drains it), so it is read again here.
        const publishedSets = publishedSetsRef.current;
        const neverPublished =
          packageId && type === 'permission' && publishedSets
            ? publishedSets.then((rows) => !(rows || []).some((r) => r?.name === name), () => false)
            : Promise.resolve(false);
        const [lay, objList, pendingRead] = await Promise.all([
          packageId
            ? neverPublished.then((unlisted) =>
                unlisted ? draftRead.then((d) => (d ? null : readLayered())) : readLayered(),
              )
            : readLayered(),
          // In package scope, list only the objects this package declares
          // (ADR-0086 P0) — otherwise the whole environment leaks into the panel.
          // objectstack#26840 — and read the draft-overlaid list there, so a
          // package whose objects are still drafts can be secured before its
          // first publish: each pending draft is served with a `_draft` mark
          // (the object picker's read, `useObjectCatalog`). The environment
          // door keeps the published list: only the package door authors drafts.
          // objectstack#29674 — a pair's set is scoped to its base's objects
          // too (`permissionObjectScopePackages`), each list read the same way.
          (packageId
            ? Promise.all(
                permissionObjectScopePackages(packageId).map((scopeId) =>
                  client.withPreviewDrafts(true).list<any>('object', { packageId: scopeId }),
                ),
              ).then((lists) => lists.flat())
            : client.list<any>('object', {})
          ).catch(() => []),
          draftReadForSave,
        ]);
        if (cancelled) return;
        // objectstack#29148 — a refused draft read is no absence: see `draftRefused`.
        if (pendingRead && 'refused' in pendingRead) {
          forgetSetVersion();
          onDraftChangesReadRef.current?.(null);
          setDraftRefused({ error: pendingRead.refused });
          return;
        }
        // objectstack#41348 — nor is a draft read that FAILED: it stands for
        // "no draft" only where the layers, read at the same package, say none
        // is pending (`settleDraftRead`, pinned "no draft row"). Otherwise no
        // matrix is installed, as above: the autosave would send one seeded
        // from the published set unpinned over a draft nobody read.
        const settledRead = pendingRead && settleDraftRead(pendingRead, lay, layeredPackageId === packageId);
        if (pendingRead && !settledRead) {
          forgetSetVersion();
          onDraftChangesReadRef.current?.(null);
          setDraftRefused({ error: pendingRead.failed, failed: true });
          return;
        }
        const pendingDraft = settledRead?.answer ?? null;
        hadDraftRef.current = !!pendingDraft;
        onDraftChangesReadRef.current?.(pendingDraft ? readDraftChanges(pendingDraft) : null);
        verdictReadSeq.current += 1;
        setRefusedSave(null);
        setServedVerdict(
          editedItemDiagnostics({
            hasDraft: !!pendingDraft,
            draftDiagnostics: draftEnvelopeDiagnostics(pendingDraft),
            layered: lay,
          }),
        );
        // The same choice `editedItemDiagnostics` makes, for the body judged.
        setServedVerdictBody(
          pendingDraft && draftEnvelopeDiagnostics(pendingDraft) ? pendingDraftBody(pendingDraft) : lay?.effective,
        );
        // ARTIFACT tier input (objectui#4518) — the `code` layer, and its
        // `provenance` (objectui#4526), of the SAME envelope the display
        // baseline comes from, so the writability verdict and the body on
        // screen can never be read from different round trips.
        setCodeIsArtifact(isArtifactBackedLayer(lay));
        // objectui#12169 — and the server's write verdict for the set, off the
        // same envelope (`null` from a failed read says nothing).
        setServedEditable(lay?.editable);
        // objectui#7611 — `MetadataClient.layered` answers a 404 as an envelope
        // with every layer null; a rejected read was caught to `null` above and
        // decides nothing.
        setExistsOnServer(lay ? lay.effective != null || lay.code != null || lay.overlay != null : null);
        // Read decorations do NOT seed the editor (objectui#8181). `doSave`
        // below re-bases on a fresh RAW `layered` read, which drops them — but
        // its `.catch(() => null)` arm falls back to this very body and
        // spreads it into `client.save`, so a failed layered read used to put
        // `_diagnostics` / `_draft` on the wire. Strip at the unwrap,
        // `pendingDraftBody`, the one function through which a served envelope
        // becomes an editable body — here and in `doSave`'s merge base.
        const draftBody = pendingDraftBody(pendingDraft);
        // Draft wins over the published baseline for display (D6).
        const effective: PermissionSetDraft = (draftBody ?? lay?.effective ??
          lay?.code ?? { name, objects: {} }) as PermissionSetDraft;
        const list: ObjectSummary[] = ((objList as any[]) ?? [])
          .map((row) => {
            const item = row?.item ?? row;
            return {
              name: String(item?.name ?? ''),
              label: item?.label,
              accessDefault: item?.access?.default as ObjectSummary['accessDefault'],
              owd: typeof item?.sharingModel === 'string' ? item.sharingModel : undefined,
              ...(item?._draft === true ? { draft: true } : {}),
            };
          })
          // One row per object: a name two scope packages both answer keeps
          // the first one's row (the set's own package lists first).
          .filter((o, i, rows) => !!o.name && rows.findIndex((r) => r.name === o.name) === i)
          .sort((a, b) => a.name.localeCompare(b.name));
        setObjects(list);
        const full: PermissionSetDraft = {
          ...effective,
          name: String(effective?.name ?? name),
          objects: effective?.objects ?? {},
          fields: effective?.fields ?? {},
        };
        // Package scope: only surface this package's slice for editing; rows
        // contributed by other packages stay off-screen and are re-merged on
        // Save from a fresh read (see doSave).
        if (packageId) {
          const sliced = scopePermissionSet(full, list.map((o) => o.name));
          resetDraftBaseline({ ...full, objects: sliced.objects, fields: sliced.fields });
        } else {
          resetDraftBaseline(full);
        }
        // objectui#11773 — the package door's next draft save is pinned to what
        // the draft read served. The environment door reads no draft and its
        // live write is not pinned.
        if (settledRead && packageId) recordSetRead(type, name, packageId, settledRead.pin);
        else forgetSetVersion();
        // A draft-only set has no served row and keeps its draft label.
        const holdingShown = await holdingRead;
        if (cancelled) return;
        setAssignmentsHolding(holdingShown);
        const servedRow = publishedSets
          ? (await publishedSets.catch(() => null))?.find((r) => r?.name === name)
          : undefined;
        if (cancelled) return;
        const authoredLabel = (lay?.effective ?? lay?.code)?.label;
        if (typeof servedRow?.label === 'string' && servedRow.label && servedRow.label !== authoredLabel) {
          setServedLabel({ authored: authoredLabel, served: servedRow.label });
        }
      } catch (err: any) {
        setError({ message: err?.message ?? String(err) });
        // A refused read (a name two packages hold, read naming neither) still
        // says which holder, if any, the sections below may show.
        const holdingShown = await holdingRead;
        if (!cancelled) setAssignmentsHolding(holdingShown);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, type, name, packageId, layeredPackageId, publishNonce, resetDraftBaseline, reloadNonce, recordSetRead, forgetSetVersion]);

  /* ── Lazy-load fields when an object is expanded ─────────── */
  async function ensureFields(objectName: string) {
    if (fieldsByObject[objectName]) return;
    try {
      // Read the authoritative, merged object definition (same source the
      // object settings tab uses for its nameField dropdown). The `field`
      // LIST endpoint only surfaces standalone/code-package field metadata
      // and misses fields carried inline on a published object, which left
      // this editor showing "no fields" for objects that clearly have them.
      // `fields` may come back as an array or as a `{ [name]: def }` map.
      const obj = (await readObjectDefinition(client, packageId, objectName)) as
        | { fields?: Record<string, any> | Array<any> }
        | null;
      const raw = obj?.fields;
      const list: FieldSummary[] = (
        Array.isArray(raw)
          ? raw.map((f: any) => ({
              name: String(f?.name ?? ''),
              label: f?.label,
              system: f?.system === true,
              hidden: f?.hidden === true,
            }))
          : raw && typeof raw === 'object'
            ? Object.entries(raw).map(([name, f]: [string, any]) => ({
                name: String(f?.name ?? name),
                label: f?.label,
                system: f?.system === true,
                hidden: f?.hidden === true,
              }))
            : []
      )
        .filter((f) => !!f.name)
        .sort((a, b) => a.name.localeCompare(b.name));
      setFieldsByObject((prev) => ({ ...prev, [objectName]: list }));
    } catch {
      setFieldsByObject((prev) => ({ ...prev, [objectName]: [] }));
    }
  }

  /**
   * Resolve a policy object's field NAMES for the RLS CEL editor
   * (objectui#2413) — powers field lint + autocomplete. Reads the merged object
   * definition like {@link ensureFields}; the facets cache the result per object.
   */
  const loadObjectFields = React.useCallback(
    async (objectName: string): Promise<string[]> => {
      try {
        const obj = (await readObjectDefinition(client, packageId, objectName)) as
          | { fields?: Record<string, any> | Array<any> }
          | null;
        const raw = obj?.fields;
        const names = (
          Array.isArray(raw)
            ? raw.map((f: any) => String(f?.name ?? ''))
            : raw && typeof raw === 'object'
              ? Object.entries(raw).map(([name, f]: [string, any]) => String((f as any)?.name ?? name))
              : []
        ).filter(Boolean);
        return Array.from(new Set(names)).sort((a, b) => a.localeCompare(b));
      } catch {
        return [];
      }
    },
    [client, packageId],
  );

  // objectstack#42818 — the refused Save's findings while they still describe
  // the policies on the page, else the served verdict.
  const refusalStanding = React.useMemo(
    () => standingRefusal(refusedSave, draft as unknown as Record<string, unknown>),
    [refusedSave, draft],
  );
  const shownVerdict = refusalStanding?.verdict ?? servedVerdict;
  const shownVerdictBody = refusalStanding?.judged ?? servedVerdictBody;

  // Count of blocking CEL parse errors in the RLS editor — gates Save
  // (objectui#2413): a malformed predicate silently mis-scopes rows, so we
  // don't let it persist. objectstack#27482 — it counts the served verdict's
  // errors at a clause's path too, while that clause still shows the text
  // the verdict judged (`CelPredicateField`'s `verdictPath`).
  const [celErrorCount, setCelErrorCount] = React.useState(0);
  // objectstack#25866 — blocking lint findings on the field rows' `when`
  // conditions, keyed `${object}.${field}`. Held like the RLS clauses: a
  // condition the publish gate would refuse (a parse fault, a predicate the
  // RLS rule refuses) does not persist. A key whose condition the draft no
  // longer carries is ignored, so clearing the text releases the hold.
  const [fieldWhenErrors, setFieldWhenErrors] = React.useState<Record<string, number>>({});
  const fieldWhenErrorCount = Object.entries(fieldWhenErrors).reduce(
    (n, [key, count]) => (count > 0 && (draft.fields?.[key]?.when ?? '').trim() !== '' ? n + count : n),
    0,
  );
  const celErrorTotal = celErrorCount + fieldWhenErrorCount;
  // objectui#13113 — RLS rows with no name yet ("Add policy" inserts one
  // blank). Incomplete, not wrong: like a CEL error, they hold the save, and
  // each row says beside itself what it needs (`policyNamed` in
  // `PermissionAdvancedFacets`, the same emptiness test). Read from the draft
  // itself, so the hold moves with the very edit that adds or names a row.
  // Emptiness only: ⛔ the spec's name format is not restated; a non-empty name
  // the server refuses is sent, and its refusal worded (`refusalText`).
  const rlsUnnamedCount = (Array.isArray(draft.rowLevelSecurity) ? draft.rowLevelSecurity : []).filter(
    (p) => {
      const n = (p as { name?: unknown } | null)?.name;
      return !(typeof n === 'string' && n.trim() !== '');
    },
  ).length;
  // objectstack#28664 — what the spec's policy schema refuses in a row's USING /
  // CHECK pair (a CHECK on an operation that admits none, a policy with no
  // predicate) holds the save too: the door refuses exactly that. Judged by the
  // spec itself, beside each field (`rlsClauseFindings`).
  const rlsClauseRefusedCount = rlsClauseFindingCount(draft.rowLevelSecurity);
  const saveHeld = celErrorTotal > 0 || rlsUnnamedCount > 0 || rlsClauseRefusedCount > 0;

  const headerLabel =
    servedLabel && draft.label === servedLabel.authored ? servedLabel.served : draft.label;

  // Dirty detection — cheap JSON snapshot comparison against the last
  // loaded/saved baseline (same approach as ResourceEditPage). Every mutation
  // funnels through setDraft (matrix checkboxes, header inputs, capabilities,
  // advanced facets), so comparing the draft covers them all.
  const isDirty = React.useMemo(() => {
    const snap = baselineRef.current;
    if (snap == null) return false;
    try {
      return JSON.stringify(draft) !== snap;
    } catch {
      return false;
    }
  }, [draft]);

  // Report dirty transitions to the host (see onDirtyChange). Ref-stabilized
  // so a non-memoized callback prop doesn't refire the effect; the unmount
  // cleanup reports `false` so a deliberately-discarded editor clears the
  // host's guard state.
  const onDirtyChangeRef = React.useRef(onDirtyChange);
  React.useEffect(() => {
    onDirtyChangeRef.current = onDirtyChange;
  });
  React.useEffect(() => {
    onDirtyChangeRef.current?.(isDirty);
  }, [isDirty]);
  React.useEffect(
    () => () => {
      onDirtyChangeRef.current?.(false);
    },
    [],
  );

  // Browser-native "leave site?" prompt on tab close / reload with unsaved
  // matrix edits — same guard ResourceEditPage installs.
  React.useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Required for Chrome to actually show the prompt.
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);
  // objectui#13253 — the shell's own departures (header menus, palette, inbox,
  // AI entry) navigate from buttons, which neither guard above sees. While the
  // matrix holds edits it registers them with the shell's seam, with the
  // question its hosts already ask before dropping them.
  useRegisterUnsavedEdits(isDirty, translate('engine.edit.unsavedLeaveConfirm', locale));

  function toggleExpand(objectName: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(objectName)) next.delete(objectName);
      else {
        next.add(objectName);
        ensureFields(objectName);
      }
      return next;
    });
  }

  /* ── Mutators ───────────────────────────────────────────── */
  // objectstack#27010 — every object-row and field-row edit starts from the
  // object entry the row DRAWS (`objectRuleCell`): its own entry, or the `'*'`
  // entry where the runtime applies that to the object. The object's posture
  // decides the second case, read from the catalog the rows are listed from.
  const accessDefaultByObject = React.useMemo(
    () => new Map<string, ObjectAccessDefault | undefined>(objects.map((o) => [o.name, o.accessDefault])),
    [objects],
  );
  const objectAccessDefault = React.useCallback(
    (objectName: string) => accessDefaultByObject.get(objectName),
    [accessDefaultByObject],
  );
  const drawnObjectPerm = (set: PermissionSetDraft, objectName: string): ObjectPerm =>
    objectRuleCell(set.objects, objectName, accessDefaultByObject.get(objectName)).perm;
  const objectEditSeed = (set: PermissionSetDraft, objectName: string): ObjectPerm =>
    objectRuleSeed(set.objects, objectName, accessDefaultByObject.get(objectName));

  function updateObjectPerm(objectName: string, action: ObjectPermFlag, value: boolean) {
    setDraft((prev) => {
      const cur = objectEditSeed(prev, objectName);
      let nextObj: ObjectPerm = { ...cur, [action]: value };
      // objectstack#43643 — unticking View All or Modify All puts back what its
      // tick changed; a grant the admin ticks meanwhile stays, with its Read.
      carrySuperUserUndo(prev.objects?.[objectName], nextObj);
      if (value) keepAsOwnGrant(nextObj, action);
      else if (isSuperUserBit(action)) nextObj = undoSuperUserTick(nextObj, action);
      // Cascade: viewAllRecords implies allowRead.
      if (action === 'viewAllRecords' && value) nextObj.allowRead = true;
      // An object permission that edits or deletes a record also reads it —
      // the spec refuses Edit or Delete without read on the entry. So Edit or
      // Delete on ticks Read, and unticking any bit that reads (Read, View
      // All, Modify All) clears Edit and Delete once no bit that reads is left.
      // While one still is, the entry stays valid as it is (and clearing
      // Delete beside Modify All would author the refused #25575 pair).
      if ((action === 'allowEdit' || action === 'allowDelete') && value) {
        nextObj.allowRead = true;
        keepAsOwnGrant(nextObj, 'allowRead');
      }
      const unticksARead = !value && (action === 'allowRead' || action === 'viewAllRecords' || action === 'modifyAllRecords');
      if (unticksARead && !nextObj.allowRead && !nextObj.viewAllRecords && !nextObj.modifyAllRecords) {
        if (nextObj.allowEdit) nextObj.allowEdit = false;
        if (nextObj.allowDelete) nextObj.allowDelete = false;
      }
      if (action === 'modifyAllRecords' && value) {
        nextObj.allowEdit = true;
        nextObj.allowRead = true;
      }
      // objectstack#26187 — granting a super-user bit drops the scope it
      // already overrides (the #16870 pairs), so the row never holds a pair
      // the BASE schema refuses.
      if (value && isSuperUserBit(action)) {
        dropScopesBypassedBySuperUserBits(nextObj);
        rememberSuperUserTick(nextObj, cur, action);
      }
      return {
        ...prev,
        objects: { ...prev.objects, [objectName]: nextObj },
      };
    });
  }

  /**
   * objectstack#26187 — a row's read or write scope from its picker. `undefined`
   * ("Not set") deletes the key, so the row reads exactly as one never given a
   * scope. Every other key of the row rides through, as in `updateObjectPerm`.
   */
  function updateObjectScope(
    objectName: string,
    axis: ScopeAxis,
    value: ObjectAccessScope | undefined,
  ) {
    setDraft((prev) => {
      const next: ObjectPerm = objectEditSeed(prev, objectName);
      if (value === undefined) delete next[axis];
      else next[axis] = value;
      carrySuperUserUndo(prev.objects?.[objectName], next);
      return { ...prev, objects: { ...prev.objects, [objectName]: next } };
    });
  }

  function bulkSetObject(objectName: string, action: 'all' | 'none' | 'crud' | 'read') {
    setDraft((prev) => {
      // `none` REPLACES the row with `{}` — deliberately, unlike the three
      // granting arms below (#6605). The defect those arms had was a GRANT
      // that silently dropped a narrowing: "CRUD" deleting a `readScope: 'own'`
      // widens effective read access with no diff and no error. `none` grants
      // nothing, so nothing survives for a scope to narrow; merging here would
      // instead leave `allowExport: true` (and the scopes) alive after a click
      // on the button labelled "None" — a permissive outcome that does not
      // exist today. What an admin's "None" means is a behaviour decision, not
      // a mechanical merge; pinned by
      // `PermissionMatrixEditor.bulkMergeKeys.test.tsx`. On a row that draws
      // the `'*'` entry, `{}` is an entry of its own: the resolver returns it
      // instead of `'*'`, so the object gets nothing, as the row then shows.
      if (action === 'none') {
        return { ...prev, objects: { ...prev.objects, [objectName]: {} } };
      }
      // The granting arms MERGE (#6605): start from the current row, reset the
      // boolean columns the bulk buttons author (`OBJECT_ACTIONS` less the
      // `optIn` Export column), then set the granted ones. Export keeps its
      // value on every granting arm, "All" included (objectstack#26885): it is
      // a deliberate grant, made or withdrawn only by its own checkbox. Keys
      // the matrix does not model — anything an older or newer editor wrote —
      // ride through exactly as they do on the per-checkbox path
      // (`updateObjectPerm`'s spread), and so do the scopes on "CRUD" and "R".
      // Replacing the row wholesale is what silently
      // deleted them, and both save doors persist the row as-is: the
      // environment door writes the whole record, and at package scope
      // `mergePermissionSlice` takes in-scope rows entirely from `edited`
      // (ADR-0086 P0), so `base` cannot restore what a bulk click dropped.
      // objectstack#27010 — "the current row" is the row as drawn, so on a
      // row drawing the `'*'` entry the merge starts from that entry.
      const next: ObjectPerm = objectEditSeed(prev, objectName);
      const bulkKeys = OBJECT_ACTIONS.filter((a) => !a.optIn).map((a) => a.key);
      for (const key of bulkKeys) delete next[key];
      const grants: ObjectPermFlag[] =
        action === 'all'
          ? bulkKeys
          : action === 'crud'
          ? ['allowCreate', 'allowRead', 'allowEdit', 'allowDelete']
          : ['allowRead'];
      for (const key of grants) next[key] = true;
      // objectstack#26187 — "All" grants View All and Modify All, which the
      // BASE schema refuses beside either scope (#16870): the same clearing
      // rule as the per-checkbox cascade. Effective access is unchanged — the
      // resolvers answer `org` on the super-user bits before reading a scope.
      dropScopesBypassedBySuperUserBits(next);
      return {
        ...prev,
        objects: { ...prev.objects, [objectName]: next },
      };
    });
  }

  function updateFieldPerm(objectName: string, fieldName: string, action: keyof FieldPerm, value: boolean) {
    const key = `${objectName}.${fieldName}`;
    setDraft((prev) => {
      const fields = { ...(prev.fields ?? {}) };
      // objectstack#26597 — a row without an entry starts from the bits it
      // draws (the object grant), so the click changes only the box it lands on.
      const cur = fieldRuleSeed(fields[key], drawnObjectPerm(prev, objectName));
      const next: FieldPerm = { ...cur, [action]: value };
      // Cascade: !readable implies !editable — and no row condition and no
      // roll-up acknowledgement: the spec refuses `when` (objectstack#25866)
      // and `rollupSourceUnreadableReason` beside `readable: false`, so Read
      // off clears both instead of authoring the refused shape.
      if (action === 'readable' && !value) {
        next.editable = false;
        delete next.when;
        delete next.rollupSourceUnreadableReason;
      }
      // Cascade: editable implies readable.
      if (action === 'editable' && value) next.readable = true;
      fields[key] = next;
      return { ...prev, fields };
    });
  }

  // objectstack#25866 — the row condition on a field's EDIT vote. Blank clears
  // the key (the spec refuses a blank `when`); a condition on an entry whose
  // Read is off switches Read back on, so the draft never carries the shape
  // the spec refuses (`when` beside `readable: false`).
  function updateFieldWhen(objectName: string, fieldName: string, when: string) {
    const key = `${objectName}.${fieldName}`;
    setDraft((prev) => {
      const fields = { ...(prev.fields ?? {}) };
      // objectstack#26597 — the condition alone changes no box: the entry
      // starts from the bits the row draws.
      const cur = fieldRuleSeed(fields[key], drawnObjectPerm(prev, objectName));
      const next: FieldPerm = { ...cur };
      if (when.trim() === '') delete next.when;
      else {
        next.when = when;
        if (next.readable === false) next.readable = true;
      }
      fields[key] = next;
      return { ...prev, fields };
    });
  }

  function reportFieldWhenLint(objectName: string, fieldName: string, issues: CelLintIssue[]) {
    const key = `${objectName}.${fieldName}`;
    const count = issues.filter((i) => i.severity === 'error').length;
    setFieldWhenErrors((prev) => {
      if ((prev[key] ?? 0) === count) return prev;
      const next = { ...prev };
      if (count === 0) delete next[key];
      else next[key] = count;
      return next;
    });
  }

  // objectui#2600 B4 — field-level bulk over the fields currently VISIBLE in the
  // sub-table (i.e. after the field filter), mirroring the per-object row's
  // read/all/none shortcuts. `readable` sets read-only, `writable` grants R+W,
  // `clear` drops the entries so those rows draw the object grant again.
  // objectstack#26597 — a row already drawing the target is left as it is, so
  // the shortcut writes only the rows whose boxes change (`applyFieldBulk`).
  function bulkSetFields(objectName: string, action: FieldBulkAction, fieldNames: string[]) {
    if (fieldNames.length === 0) return;
    setDraft((prev) => ({
      ...prev,
      fields: applyFieldBulk(prev.fields ?? {}, objectName, drawnObjectPerm(prev, objectName), action, fieldNames),
    }));
  }

  /**
   * Re-narrow a freshly-read full permission set to this package's slice for
   * display. No-op at environment scope (no `packageId`).
   */
  function toDisplayDraft(set: PermissionSetDraft): PermissionSetDraft {
    if (!packageId) return set;
    const sliced = scopePermissionSet(set, objects.map((o) => o.name));
    return { ...set, objects: sliced.objects, fields: sliced.fields };
  }

  /* ── Save ────────────────────────────────────────────────── */
  /**
   * `sent` is the autosave's claim on the buffer it sent (objectui#11787, the
   * package door only); the environment door's Save and the destructive
   * dialog's force-save pass none. Under the Studio's Save (`saveByTopBar`)
   * the draft is published at once (objectstack#36511); the answer is what the
   * top bar reports.
   */
  async function doSave(force: boolean, pending?: PermissionSetDraft, sent?: DraftSend): Promise<StudioSaveResult> {
    const payload = pending ?? draft;
    setSaving(true);
    setError(null);
    setPostSaveRereadFailed(false);
    setSaveRefusedAsLocked(null);
    try {
      // Package scope: merge only this package's slice back onto a fresh read
      // of the record so rows contributed by other packages survive byte-for-
      // byte (ADR-0086 P0). Environment scope keeps the whole-record save.
      let toSave = payload;
      if (packageId) {
        const scope = objects.map((o) => o.name);
        // objectui#9420 — the guarantee above is only KEEPABLE with a fresh
        // read in hand, so a REJECTED re-read refuses the save instead of
        // falling back to `payload`. The load path already narrowed `payload`
        // down to this package's objects, so `mergePermissionSlice` would have
        // no out-of-scope rows left to copy and the PUT would DELETE every
        // other package's contributed rows — 200, no error, no warning, on a
        // security surface. A save that cannot keep the promise IS the defect,
        // not a degraded form of the fix; the information needed to preserve
        // those rows is simply not in hand.
        //
        // ⚠️ Only a REJECTION refuses. A record the server does not hold
        // answers the 404 shape, which `MetadataClient.layered` resolves as
        // `{ effective: null, … }` — that arm keeps the `?? payload` base on
        // purpose: a set that exists only as a package draft (what the Studio
        // create leaves before its first publish) has no published rows for anyone to
        // lose, and refusing there would block its first save.
        //
        // objectstack#26837 — and this door's save WRITES the pending draft, so
        // when one exists it is the base, not the published body: the facets
        // the editor cannot author (`description`, `packageId`, any key another
        // door wrote) come from the draft, exactly as the load displayed it.
        // Read through the load's own door, at the address this save writes.
        // The pin the load recorded is left alone, so a draft that moved since
        // the load is still refused as a version conflict. `readDraftForSave`
        // resolves a REJECTED read as no answer AND no pin, while a read that
        // found no draft pins `If-None-Match: *` — so the pair tells a failure
        // apart from "no draft", and a failure refuses exactly like the
        // layered re-read: falling back to the published body would drop the
        // draft's values with a 200.
        let rereadFailed = false;
        const [fresh, draftRead] = await Promise.all([
          client
            .layered<PermissionSetDraft>(type, payload.name, { packageId })
            // Kept on `.catch` so the rejection can never escape as an
            // unhandled one; the refusal is raised below, inside this `try`'s
            // own body, and reaches the author on the same error channel a
            // failed `client.save` already uses.
            .catch(() => {
              rereadFailed = true;
              return null;
            }),
          readDraftForSave<{ item?: PermissionSetDraft } | PermissionSetDraft>(client, type, payload.name, packageId),
        ]);
        if (draftRead.answer === null && draftRead.pin === null) rereadFailed = true;
        if (rereadFailed) throw new Error(t('perm.save.rereadFailed'));
        const base = (pendingDraftBody(draftRead.answer) ?? fresh?.effective ?? payload) as PermissionSetDraft;
        toSave = mergePermissionSlice(base, payload, scope);
      }
      // ADR-0086 P2 (D6/D7). Package door → the set is metadata: write a DRAFT
      // (stamped with `packageId`), exactly like the Data/Interfaces pillars —
      // NOT a live record write. Under the Studio's Save the set's own publish
      // follows it at once (objectstack#36511); otherwise the package's Publish
      // promotes it.
      // Environment door (no packageId) stays live (config).
      // objectui#11773 — the guard pins the package door's DRAFT save; the
      // environment door's live write passes through it unpinned, as before.
      // objectui#12725 — the draft names its authoring surface only under the
      // Studio host (`embedded`, the set's Studio page), so a person's edit there
      // is recorded `studio`, not `api`. metadata-admin mounts this page with
      // neither `packageId` nor `embedded`, and states no surface.
      const outcome = await saveVersioned(type, payload.name, toSave, {
        force,
        ...(packageId ? { mode: 'draft' as const, packageId } : {}),
        ...(packageId && embedded ? { surface: 'studio' as const } : {}),
      });
      // The author chose the saved version; the load replaces the matrix.
      if (outcome === 'reloaded') return { kind: 'declined' };
      if (packageId && saveByTopBar) {
        // objectstack#36511 — the draft just written is published alone, so
        // the set is live; a refused publish drops the draft this Save wrote
        // (one that was pending before stays, listed under Changes).
        // objectstack#37440 — pinned to the draft this Save just wrote (its receipt).
        const live = await publishSavedItem(
          client,
          { type, name: payload.name, packageId, draftVersion: heldSetDraftVersion(type, payload.name, packageId) },
          hadDraftRef.current,
        );
        if (!live.ok) {
          hadDraftRef.current = !live.draftDiscarded;
          if (live.draftDiscarded) recordSetRead(type, payload.name, packageId, { ifNoneMatch: '*' });
          else onDraftSaved?.();
          const failure = publishFailureOf(type, payload.name, live.error);
          const judged = toSave as unknown as Record<string, unknown>;
          setRefusedSave(refusedSaveOf(failure, judged));
          const refusal = publishRefusal(failure, type, judged, locale);
          setError(refusal);
          return { kind: 'refused', reason: refusal.message };
        }
        hadDraftRef.current = false;
        recordSetRead(type, payload.name, packageId, { ifNoneMatch: '*' });
        resetDraftBaseline(toDisplayDraft(toSave));
        verdictReadSeq.current += 1;
        setRefusedSave(null);
        setServedVerdict(undefined);
        setServedVerdictBody(toSave);
        onSaved?.();
      } else if (packageId) {
        setSavedAt(new Date());
        if (sent && !sent.unmoved()) {
          // objectui#11787 (the objectui#11204 rule) — the author edited while
          // this autosave was in flight. Re-installing the staged body would
          // throw that edit away, so the matrix keeps it and only the anchor
          // moves to what this save sent: the edit stays dirty, and the
          // autosave sends it next. The fresh identity makes `isDirty` read the
          // moved anchor (objectui#9484).
          try {
            baselineRef.current = JSON.stringify(payload);
          } catch {
            baselineRef.current = null;
          }
          setDraft((current) => ({ ...current }));
        } else {
          // The draft is now the pending truth for display; the published
          // baseline hasn't moved. Show what we just staged.
          resetDraftBaseline(toDisplayDraft(toSave));
        }
        // objectstack#26858 — the draft this save stored carries its own publish
        // verdict on its next read; the one held described the body before it.
        // Read off the save's path, so a later read (or a load) wins.
        const seq = ++verdictReadSeq.current;
        void readDraftForSave<{ item?: PermissionSetDraft } | PermissionSetDraft>(
          client,
          type,
          payload.name,
          packageId,
        ).then((read) => {
          if (seq !== verdictReadSeq.current) return;
          setServedVerdict(draftEnvelopeDiagnostics(read.answer));
          setServedVerdictBody(pendingDraftBody(read.answer) ?? undefined);
        });
        // Let the surface count it.
        onDraftSaved?.();
      } else {
        // objectui#9484 — this read runs AFTER `client.save` has returned: the
        // record on the server is already correct and nothing about the write
        // depends on the answer. It only re-anchors the display baseline, so a
        // REJECTION here may only degrade the DISPLAY. Left bare, it fell into
        // this `try`'s `catch` and produced three wrong outcomes at once for a
        // write that LANDED: the red error strip rendered the transport's
        // message, `resetDraftBaseline` was skipped so `isDirty` stayed true
        // and the `beforeunload` guard kept firing on a persisted record, and
        // `setDestructive(null)` was skipped so a force-save left its dialog
        // open. All three are closed by catching here and carrying on.
        //
        // This is NOT the package door's pre-save `.catch` above and the two
        // must not be unified: there the re-read happens BEFORE the write and
        // its rejection REFUSES the write on purpose (objectui#9420). Here the
        // write is already done, and refusing anything would be a lie.
        let rereadFailed = false;
        const lay = await client
          .layered<PermissionSetDraft>(type, payload.name, layeredPackageId ? { packageId: layeredPackageId } : {})
          .catch(() => {
            rereadFailed = true;
            return null;
          });
        // `toSave` is the body the server just accepted, so it is a correct
        // anchor even when the confirming read never arrives — the same
        // fallback this line already spelled for the resolved-but-empty
        // (404-shaped) envelope.
        resetDraftBaseline(toDisplayDraft((lay?.effective ?? toSave) as PermissionSetDraft));
        verdictReadSeq.current += 1;
        setServedVerdict(editedItemDiagnostics({ hasDraft: false, draftDiagnostics: undefined, layered: lay }));
        setServedVerdictBody(lay?.effective);
        setPostSaveRereadFailed(rereadFailed);
        // The write landed, so the server holds the set now whatever the
        // confirming read said (objectui#7611: its holders can be listed). Only
        // when it was saved under the name this page lists holders for.
        if (payload.name === name) setExistsOnServer(true);
      }
      // objectui#13272 — the clone notice is the server's point-in-time answer
      // to the clone, and a saved copy is past that moment: the copy is now
      // customised and saved, so the notice goes. Only a save OF THE COPY
      // ends it — an embedded host announces the copy on its base, and saving
      // the base changes nothing about the copy. The notice is one server
      // string shown verbatim and goes whole: cutting out one sentence would
      // key the editor on the server's prose.
      setCloned((c) => (c && c.name === payload.name ? null : c));
      setDestructive(null);
      return { kind: 'saved' };
    } catch (err: any) {
      if (err?.status === 409 && errorCodeIs(err, 'DESTRUCTIVE_CHANGE')) {
        const issues = err?.body?.issues ?? [];
        setDestructive({ issues: Array.isArray(issues) ? issues : [], pending: payload });
        // The author is asked; the dialog's own button sends the set.
        return { kind: 'declined' };
      } else if (!packageId && err?.status === 403 && errorCodeIs(err, 'NOT_OVERRIDABLE')) {
        // objectui#5987 (the card's item 3) — the environment door refused the
        // write because a code package ships this set: the same condition the
        // artifact tier above locks on, reached by a save that got past it
        // (the lock is derived from a read; the server's answer is the
        // truth). Surface the lock's own guidance — clone first — beside the
        // refusal, instead of the transport's message alone. Env door only:
        // under a `packageId` the write is a package draft and this code has a
        // different meaning there (the package is not writable).
        setSaveRefusedAsLocked(err?.message ?? String(err));
      } else {
        // objectui#13113, objectstack#28664 — a refusal reads in the server's
        // own issue messages, a policy's in the author's words.
        setError({ message: refusalText(err, locale) ?? err?.message ?? String(err) });
      }
      return { kind: 'refused', reason: refusalText(err, locale) ?? err?.message ?? String(err) };
    } finally {
      setSaving(false);
    }
  }

  /* ── Autosave — the package door only (objectui#11787) ─────────── */
  // ADR-0086 D6 puts the package door under package draft/publish "exactly
  // like Data and Interfaces", and ADR-0033 §2 makes that draft the approval
  // gate, so this door saves the way those pillars do: the shared autosave,
  // 1.5s after the last edit, under the same conditions the Save button had
  // (a CEL syntax error holds the edit, objectui#2413). ⛔ The environment door
  // never autosaves: it writes live config (ADR-0086 D7), so every click would
  // change access at once. It keeps its explicit Save, and `blocked` holds the
  // timer there for good.
  //
  // The set is the open item; the host keys this page per set, so the target
  // never moves within a mount. The buffer is that set's once its load lands.
  const autosaveTarget = `${type}:${name}`;
  useDraftAutoSave({
    target: autosaveTarget,
    loadedFor: loading || draftRefused ? '' : autosaveTarget,
    dirty: isDirty,
    blocked: saveByTopBar || !packageId || !writable || saving || saveHeld || destructive !== null || draftRefused !== null,
    snapshot: draft,
    save: async (sent) => {
      await doSave(false, undefined, sent);
    },
  });

  /* ── The Studio's Save and Cancel (objectstack#36511) ──────────── */
  // The set is one buffer of the top bar's: nothing is written before Save,
  // Save writes the draft and publishes this set alone, and Cancel puts back
  // the body the editor last read or saved. Held while a finding the door
  // would refuse is on the page, in the words the status line shows.
  const heldClause =
    celErrorTotal > 0
      ? t('engine.studio.held.celInvalidSet')
      : rlsUnnamedCount > 0
      ? t('perm.rls.nameNeeded')
      : rlsClauseRefusedCount > 0
      ? t('perm.rls.clauseHeld')
      : null;
  const cancelEdits = () => {
    const snap = baselineRef.current;
    if (snap == null) return;
    try {
      setDraft(JSON.parse(snap) as PermissionSetDraft);
    } catch {
      return;
    }
    // objectstack#42818 — the refused edits are gone, so their findings are too.
    setRefusedSave(null);
    setError(null);
    setDestructive(null);
  };
  useStudioSaveEntry(
    saveByTopBar && writable && !loading && draftRefused === null
      ? {
          label: typeof headerLabel === 'string' && headerLabel ? headerLabel : name,
          order: PERMISSION_SET_SAVE_ORDER,
          dirty: isDirty,
          held: isDirty ? heldClause : null,
          save: () => doSave(false),
          cancel: cancelEdits,
        }
      : null,
  );

  /* ── Clone to customize (objectui#5987, objectui#7611) ─────────── */
  /**
   * The server accepted a clone of THIS set (`PermissionSetCloneDialog`, which
   * asks for the copy's name and label and calls the clone door). What this
   * editor adds is only where the copy OPENS: on the routed metadata admin it
   * navigates to the copy, which loads with no code layer and is therefore
   * writable, and the server's notice is shown there; an embedded host has no
   * route, so the copy is announced by name instead.
   *
   * An answer that names no copy is said so, never guessed at (#0.1): the door
   * reports the set it saved.
   */
  function onCloned(copy: PermissionSetCloned) {
    setCloneOpen(false);
    setError(null);
    if (!copy.name) {
      setCloned(null);
      setError({ message: t('perm.clone.noName') });
      return;
    }
    setCloned(copy);
    if (!embedded) {
      // Same spelling as ResourceEditPage's post-create hop: the route is
      // `metadata/:type/:name`, so `../<copy>` opens the copy under the same
      // type, keeping the query string (the Setup catalog's `?scope=`).
      navigate(
        { pathname: `../${encodeURIComponent(copy.name)}`, search: searchParams.toString() ? `?${searchParams}` : '' },
        { relative: 'path' },
      );
    }
  }

  /**
   * objectui#13272 — the clone notice ends "The copy is held by nobody yet",
   * which stops being true once the copy has a holder. The holders section
   * reports every read; one that lists anybody for the copy retires the
   * notice, whole (the server's string is never cut into sentences). Keyed on
   * the set the read was FOR, so a late read of another set cannot retire it.
   */
  function onHoldersRead(count: number, setName: string) {
    if (count > 0) setCloned((c) => (c && c.name === setName ? null : c));
  }

  /* ── Render helpers ──────────────────────────────────────── */
  const filteredObjects = React.useMemo(() => {
    const q = filter.trim().toLowerCase();
    return objects.filter((o) => {
      // objectstack#27010 — "Only granted" keeps a row by what it draws.
      if (showOnlyEnabled && !objectRowGrantsAny(objectRuleCell(draft.objects, o.name, o.accessDefault).perm)) {
        return false;
      }
      if (!q) return true;
      return (
        o.name.toLowerCase().includes(q) ||
        (o.label ?? '').toLowerCase().includes(q)
      );
    });
  }, [objects, filter, showOnlyEnabled, draft.objects]);

  // objectstack#27010 — counted by what the rows draw: every object entry that
  // grants anything, plus every listed object without one that the `'*'` entry
  // grants. The `'*'` entry itself names no object.
  const grantedObjectCount =
    Object.entries(draft.objects).filter(([key, p]) => key !== OBJECT_WILDCARD_KEY && objectRowGrantsAny(p)).length +
    objects.filter((o) => {
      const cell = objectRuleCell(draft.objects, o.name, o.accessDefault);
      return cell.inherited && objectRowGrantsAny(cell.perm);
    }).length;
  const stats = [
    {
      label: t('perm.stat.objectsGranted'),
      value: grantedObjectCount,
    },
    {
      label: t('perm.stat.fieldOverrides'),
      value: Object.keys(draft.fields ?? {}).length,
    },
  ];

  // objectstack#27010 — what a grey object box means, said once above the rows,
  // whenever a listed row draws the `'*'` entry.
  const objectInheritedLegendEl = filteredObjects.some(
    (o) => objectRuleCell(draft.objects, o.name, o.accessDefault).inherited,
  ) ? (
    <p className="shrink-0 border-b px-6 py-2 text-xs text-muted-foreground" data-testid="perm-object-inherited-legend">
      {t('perm.object.inherited.legend')}
    </p>
  ) : null;

  // objectui#5987 — one element, two seats: the header slot Save would occupy
  // when the artifact tier locks the surface, and the refused-save strip when a
  // save reached the server anyway. Same label, same hint, same dialog.
  const cloneButton = (
    <Button size="sm" onClick={() => setCloneOpen(true)} disabled={cloneOpen} title={t('perm.clone.hint')}>
      <Copy className="h-4 w-4 me-1" />
      {t('perm.clone.action')}
    </Button>
  );

  // objectui#12456 — the pieces both presentations draw: the routed page
  // (PageShell) and the Studio's tabbed one (`studio`).
  const envSaveEl = (
    <>
      {/* ADR-0086 D7 — the environment door's explicit Save: a live write. */}
      {writable && !packageId && (
        <Button
          size="sm"
          onClick={() => doSave(false)}
          disabled={saving || saveHeld}
          title={
            celErrorTotal > 0
              ? t('perm.cel.saveBlocked')
              : rlsUnnamedCount > 0
                ? t('perm.rls.nameNeeded')
                : undefined
          }
        >
          {saving ? (
            <Loader2 className="h-4 w-4 me-1 animate-spin" />
          ) : (
            <Save className="h-4 w-4 me-1" />
          )}
          {t('engine.edit.save')}
        </Button>
      )}
    </>
  );
  const autosaveStatusEl = (
    <>
      {/* objectui#11787 — the package door autosaves (see the autosave
          above), so its Save button gives way to the status line every
          Studio pillar shows: saving while in flight, the last-saved time
          once landed, and why an edit is held when a CEL error holds it.
          None of them beside a refused draft read: no edit is open there. */}
      {writable && packageId && !draftRefused && (
        saving ? (
          <span
            className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"
            data-testid="perm-autosaving"
          >
            <Loader2 className="h-3 w-3 animate-spin" />
            {t('engine.studio.autoSaving')}
          </span>
        ) : celErrorTotal > 0 && isDirty ? (
          <span className="text-[11px] text-destructive" data-testid="perm-autosave-held">
            {t('perm.cel.saveBlocked')}
          </span>
        ) : rlsUnnamedCount > 0 && isDirty ? (
          // objectui#13113 — held, not refused: a neutral line, no error tone.
          <span className="text-[11px] text-muted-foreground" data-testid="perm-autosave-held">
            {t('perm.rls.nameNeeded')}
          </span>
        ) : rlsClauseRefusedCount > 0 && isDirty ? (
          <span className="text-[11px] text-destructive" data-testid="perm-autosave-held">
            {t('perm.rls.clauseHeld')}
          </span>
        ) : savedAt && !isDirty ? (
          <span className="text-[11px] text-muted-foreground" data-testid="perm-saved-at">
            {tFormat('engine.studio.data.lastSaved', locale, {
              time: savedAt.toLocaleTimeString(displayLocale, {
                hour: '2-digit',
                minute: '2-digit',
                timeZone: getDisplayTimeZone(),
              }),
            })}
          </span>
        ) : null
      )}
    </>
  );
  // objectstack#29148 — in place of the matrix: why no set is open, the
  // server's own sentence behind Details (the Studio refusal strip's look).
  const draftRefusedEl = draftRefused && (
    <div
      data-testid="perm-draft-unreadable"
      className="m-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
    >
      <p role="alert" className="whitespace-pre-line">
        {draftRefused.failed
          ? tFormat('engine.edit.loadFailed', locale, { type, name, message: formatMetadataError(draftRefused.error) })
          : t('engine.studio.refusal.draftUnreadable')}
      </p>
      <details className="mt-1">
        <summary className="cursor-pointer select-none opacity-80">{t('engine.studio.refusal.details')}</summary>
        <pre dir="auto" className="mt-1 whitespace-pre-wrap break-words font-mono opacity-90">{formatMetadataError(draftRefused.error)}</pre>
      </details>
    </div>
  );
  const noticesEl = (
    <>
      {error && (
        <StudioRefusalStrip
          refusal={error}
          locale={locale}
          // objectstack#42818 — a refused policy is on the Record Scope Rules tab.
          onShow={studio && studio.tab !== 'rls' ? () => studio.onTabChange('rls') : undefined}
          className="m-4 shrink-0 p-3 text-sm"
        />
      )}

      {/* objectui#7611 — the caller cannot author this set at all: say so,
          once, instead of a matrix whose controls are disabled for no visible
          reason. The host and type gates keep their own badges. */}
      {/* objectui#12183 — under a wall the server rule is the reason, not a
          missing permission: the capability does not admit a tenant there. */}
      {walledReadOnly && (
        <div
          role="note"
          data-testid="perm-walled-readonly"
          className="m-4 rounded-md border bg-muted/40 p-3 text-sm flex items-start gap-2"
        >
          <Lock className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />
          <span>
            {tFormat('engine.catalog.readOnly.walled', locale, {
              type: translateMetadataType(type, locale, entry?.label ?? type),
            })}
          </span>
        </div>
      )}
      {!canAuthor && !readOnly && !walledReadOnly && (
        <div
          role="note"
          data-testid="perm-capability-readonly"
          className="m-4 rounded-md border bg-muted/40 p-3 text-sm flex items-start gap-2"
        >
          <Lock className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />
          <span>{t('engine.edit.capabilityReadOnly')}</span>
        </div>
      )}

      {/* objectui#5987 — the locked-state guidance, visible rather than
          tooltip-only, naming the ruled path first. The badge in the identity
          strip below still carries the full reasoning in its hint. */}
      {lockedByArtifactTier && (
        <div
          role="note"
          className="m-4 rounded-md border bg-muted/40 p-3 text-sm flex items-start gap-2"
        >
          <Lock className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />
          <span>{t('perm.clone.guidance')}</span>
        </div>
      )}

      {/* objectui#5987 (item 3) — a save that reached the server and was
          refused as a PACKAGED set: the same guidance as the lock, with the
          same primary action, and the server's own sentence kept underneath
          for diagnosis. `role="alert"`: this IS a failed save. */}
      {saveRefusedAsLocked !== null && (
        <div
          role="alert"
          className="m-4 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive flex flex-col gap-2"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
            <span>{t('perm.save.locked')}</span>
          </div>
          <div className="flex items-start gap-3 ps-6">
            {cloneButton}
            <span className="text-xs text-muted-foreground">{saveRefusedAsLocked}</span>
          </div>
        </div>
      )}

      {/* objectui#5987 — the copy the clone door saved: on the copy itself
          once the routed hop opens it, or, on an embedded host (no route to
          open it on), announced by name on this set. The server's notice
          (what was not copied, and that the copy is held by nobody yet) is
          shown as sent (advisory, like the re-read notice below), and only
          until the copy is saved or held (objectui#13272: `doSave`,
          `onHoldersRead`). */}
      {cloned !== null && (embedded || cloned.name === name) && (cloned.name !== name || !!cloned.notice) && (
        <div
          role="status"
          data-testid="perm-clone-notice"
          className="m-4 rounded-md border border-amber-300/60 bg-amber-50 dark:bg-amber-950/30 p-3 text-sm text-amber-800 dark:text-amber-200 flex items-start gap-2"
        >
          <Copy className="h-4 w-4 mt-0.5 shrink-0" />
          <div className="space-y-1">
            {cloned.name !== name && <p>{tFormat('perm.clone.done', locale, { name: cloned.name })}</p>}
            {/* objectstack#29727 — in the console's language by the answer's code; the wire notice otherwise. */}
            {cloned.notice && <p>{permissionSetCloneNoticeText(cloned, locale)}</p>}
          </div>
        </div>
      )}

      {/* objectui#9484 — the save LANDED and only its confirming re-read did
          not, so this is advisory (amber, `role="status"`), not the
          destructive-toned error strip above. Rendered separately rather than
          folded into `error` so the two can never be mistaken for each other
          on a permission surface. */}
      {postSaveRereadFailed && (
        <div
          role="status"
          className="m-4 rounded-md border border-amber-300/60 bg-amber-50 dark:bg-amber-950/30 p-3 text-sm text-amber-800 dark:text-amber-200 flex items-start gap-2"
        >
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>{t('perm.save.rereadStale')}</span>
        </div>
      )}
    </>
  );
  const provenanceBadgesEl = (
    <>
      {/* Provenance: Package or Custom, from `shippedByPackage`.
          objectui#7611 (F2): "Package" also reads the layered envelope
          this editor already fetches (`codeIsArtifact`, the artifact
          gate's own input). At the environment scope there is no
          `packageId`, so a set a code package ships read "Custom" beside
          its own lock. A set a base's pair adds reads "Custom" (the host's
          `customizationMark`, objectstack#29809). */}
      <Badge variant="outline" className="text-[10px] shrink-0" data-testid="perm-provenance-badge">
        {shippedByPackage ? t('perm.badge.package') : t('perm.badge.custom')}
      </Badge>
      {!!draft.isDefault && (
        <Badge variant="secondary" className="text-[10px] shrink-0">{t('perm.badge.default')}</Badge>
      )}
    </>
  );
  // The badge's hint, said by every control it locks too
  // (`PermissionLockReasonScope`, objectstack#39742): one reason, one source.
  const lockReason = writable
    ? null
    : readOnly
      ? t(hostPackageCustomizable ? 'perm.readOnly.customizableHint' : 'engine.studio.pkg.readonlyHint')
      : walledReadOnly
        ? tFormat('engine.catalog.readOnly.walled', locale, {
            type: translateMetadataType(type, locale, entry?.label ?? type),
          })
        : lockedByArtifactTier
          ? t('perm.readOnly.artifact.hint')
          : !typeTierOpen
            ? t('perm.readOnly.hint')
            : t('engine.edit.capabilityReadOnly');
  const lockBadgeEl = writable ? null : (
    // Same badge slot, five distinct reasons, and each names the gate
    // that ACTUALLY tripped (objectui#4446, #4518):
    //
    //  • host gate — a read-only PACKAGE; mirror the top-bar wording
    //    so the screen is not self-contradictory.
    //  • artifact gate — a code package SHIPS this set and the type
    //    has not opted into per-org overlay, or the server's served
    //    `editable` refuses the set (a hatch-elevated type, whose
    //    hatch never opens a set a package ships: ADR-0131 D6,
    //    objectui#12169), so an environment-scope
    //    write of it is refused (403 `not_overridable`). Naming the
    //    type here would be a lie in the other direction: the type
    //    DOES have a runtime write channel — a brand-new set authored
    //    here saves fine — it is this PARTICULAR set that is packaged.
    //  • type gate — the metadata type offers no runtime write
    //    channel at all (`allowEnvironmentOverlay` AND `allowRuntimeCreate`
    //    both false). It used to read "OS_METADATA_WRITABLE not
    //    enabled", which blamed a deployment env var for what is a
    //    per-type registry declaration. That wording had NO reachable
    //    honest case: `OS_METADATA_WRITABLE` does not sit beside
    //    `allowEnvironmentOverlay`, it FLIPS it — `getMetaTypes` emits
    //    `allowEnvironmentOverlay: base.allowEnvironmentOverlay || isEnvOverridden`
    //    — so whenever the hatch is on for this type the type gate is
    //    open and this label is never the one shown (a set a package
    //    ships is then the artifact gate's). The env var is a
    //    documented REMEDY (it appears in the server's own 403 text),
    //    never the cause, so it belongs in the hint, not the label.
    //  • caller gate — the type is open and nothing above closed, so
    //    the one gate left is `canAuthor` (`writable` is the conjunction
    //    of exactly these). The type-tier sentence was false here: the
    //    type DOES have a runtime write channel, this caller may not use
    //    it (objectui#13011). The hint is the capability banner's
    //    sentence, so badge and banner give one reason.
    <Badge
      variant="secondary"
      className={studio ? 'shrink-0' : 'ms-auto shrink-0'}
      title={lockReason ?? undefined}
    >
      {readOnly
        ? t('engine.studio.pkg.readonly')
        : walledReadOnly
          ? t('perm.readOnly.walled')
          : lockedByArtifactTier
            ? t('perm.readOnly.artifact')
            : !typeTierOpen
              ? t('perm.readOnly')
              : t('perm.readOnly.capability')}
    </Badge>
  );
  const basicsFieldsEl = (
    <div className="px-6 pb-3 flex flex-wrap items-end gap-4">
      <div className="space-y-1">
        <Label htmlFor="perm-name" className="text-xs">{t('perm.field.name')}</Label>
        <Input
          id="perm-name"
          value={draft.name}
          // objectui#11787 — on the package door the api name is the
          // set's identity in the package's drafts: the autosave writes
          // the draft under `draft.name`, so an editable name would
          // stage a new set at every pause while typing. It is set once,
          // by "+ New". The environment door keeps it editable.
          disabled={!writable || !!packageId}
          onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
          className="h-8 w-56"
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="perm-label" className="text-xs">{t('perm.field.label')}</Label>
        <Input
          id="perm-label"
          value={draft.label ?? ''}
          disabled={!writable}
          onChange={(e) => setDraft((p) => ({ ...p, label: e.target.value }))}
          className="h-8 w-72"
        />
      </div>
    </div>
  );
  const capabilitiesEl = (
    <>
      {/* System Capabilities (ADR-0056 P2) — set-level platform/org
          capabilities (e.g. studio.access, manage_users). Stored
          as PermissionSetDraft.systemPermissions (string[]); the picker
          round-trips via a JSON string, so parse back into the array the
          draft model uses. Persisted by the whole-record Save at env scope. */}
      {writable && (draft.systemPermissions ?? []).length === 0 && !capsOpen ? (
        // objectui#2600 B1 — zero-grant writable sets used to render the full
        // picker's option chips, which read as already-owned capabilities.
        // Collapse to an explicit "none granted · add" affordance instead.
        <div className="px-6 py-2.5 border-b flex items-center gap-2 text-xs">
          <Label className="text-xs text-muted-foreground">{t('perm.field.systemCapabilities')}</Label>
          <span className="text-muted-foreground">·</span>
          <span className="text-muted-foreground">{t('perm.cap.none')}</span>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            onClick={() => setCapsOpen(true)}
          >
            + {t('perm.cap.add')}
          </Button>
        </div>
      ) : (
        <div className="px-6 py-3 border-b">
          <Label className="text-xs">{t('perm.field.systemCapabilities')}</Label>
          <p className="text-xs text-muted-foreground mt-0.5 mb-2">
            {t('perm.field.systemCapabilitiesHelp')}
          </p>
          {/* objectui#3332 — the capability chip wall grows with the
              capability registry (44+ nav capabilities → 20+ rows). It is
              a non-shrinking sibling of the flex-1 matrix, so unbounded it
              squeezes the object list to ~0px with no page scrollbar. Cap it
              to a viewport share and scroll internally; the matrix keeps the
              remaining height (per #2600 B1 the picker itself stays inline). */}
          <div
            data-testid="capability-scroll"
            className="max-h-[30vh] overflow-y-auto overscroll-contain"
          >
            <CapabilityMultiSelectField
              value={JSON.stringify(draft.systemPermissions ?? [])}
              onChange={(v: unknown) =>
                setDraft((p) => ({ ...p, systemPermissions: parseCapabilityNames(v) }))
              }
              field={{ name: 'system_permissions' } as any}
              readonly={!writable}
            />
          </div>
        </div>
      )}
    </>
  );
  const dialogsEl = (
    <>
      {cloneOpen && (
        <PermissionSetCloneDialog
          source={name}
          sourcePackage={cloneSourcePackage}
          locale={locale}
          onClose={() => setCloneOpen(false)}
          onCloned={onCloned}
        />
      )}

      {/* Destructive-change dialog */}
      <Dialog open={!!destructive} onOpenChange={(open) => !open && setDestructive(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-500" /> {t('engine.edit.destructive')}
            </DialogTitle>
            <DialogDescription>
              {t('engine.edit.destructiveHint')}
            </DialogDescription>
          </DialogHeader>
          <ul className="text-sm space-y-1 max-h-64 overflow-auto">
            {destructive?.issues.map((i, idx) => (
              <li key={idx} className="border-s-2 border-amber-500 ps-2">
                {i.kind && <Badge variant="outline" className="me-2">{i.kind}</Badge>}
                {i.message ?? JSON.stringify(i)}
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDestructive(null)}>{t('engine.cancel')}</Button>
            <Button
              variant="destructive"
              onClick={() => destructive && withAdvisoriesHeldPerItem(() => doSave(true, destructive.pending))}
              disabled={saving}
            >
              {saving && <Loader2 className="h-4 w-4 me-1 animate-spin" />}
              {t('engine.edit.forceSave')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Embedded-mode History sheet — the routed history page doesn't exist
          under the host's router scope (see `embedded` prop doc). No rollback
          here: under a packageId the set is package METADATA whose truth moves
          via draft + atomic Publish (ADR-0086 D6/D7); a rollback would write a
          live overlay behind the draft flow's back. */}
      {embedded && canReadTrail && (
        <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
          <SheetContent side="right" className="w-[92vw] sm:max-w-[720px] p-0 flex flex-col gap-0">
            <SheetHeader className="px-4 py-3 border-b">
              <SheetTitle className="text-base">{t('engine.edit.history')}</SheetTitle>
              <SheetDescription className="text-xs">
                {type} / {name}
              </SheetDescription>
            </SheetHeader>
            <div className="flex-1 min-h-0 overflow-auto p-4">
              {historyOpen && <HistoryPanel type={type} name={name} client={client} />}
            </div>
          </SheetContent>
        </Sheet>
      )}
      {/* objectstack#37269 — the draft review a `?review=1` link opens. */}
      {reviewRead && (
        <DraftReviewSheet
          open={reviewOpen}
          onOpenChange={setReviewOpen}
          type={type}
          name={name}
          published={reviewRead.published}
          draft={reviewRead.draft}
          locale={locale}
        />
      )}
      {draftConflictDialog}
    </>
  );

  /* ── Studio presentation (objectui#12456) ─────────────────── */
  function renderStudio(chrome: PermissionStudioChrome) {
    const objectsGranted = stats[0].value;
    const fieldOverrides = stats[1].value;
    // A refused draft read installs no set, so there is nothing to count.
    const meta = loading || draftRefused
      ? undefined
      : `${tFormat(objectsGranted === 1 ? 'engine.studio.access.grantedOne' : 'engine.studio.access.grantedOther', locale, { count: objectsGranted })} · ${tFormat(
          fieldOverrides === 1 ? 'engine.studio.access.overridesOne' : 'engine.studio.access.overridesOther',
          locale,
          { count: fieldOverrides },
        )}`;
    const chipButton =
      'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-[12px] text-muted-foreground hover:bg-muted hover:text-foreground';
    const facetTab = chrome.tab === 'rls' || chrome.tab === 'tabs' || chrome.tab === 'admin' ? chrome.tab : null;
    // objectstack#35018 — the title is the set's label alone: the app's name
    // is the top bar's, so it is not repeated here (objectstack#34795 put it
    // in front). The title row holds nothing else, so it is not cut; the
    // set's machine name is the title's tooltip, and the provenance, default
    // and lock labels are the line under it.
    const studioTitle = headerLabel || name;
    const frame = chrome.frame;
    const titleNoteEl = (
      <span className="inline-flex items-center gap-1.5" data-testid="perm-studio-title-note">
        {/* Same test id and the same answer as the page's badge. */}
        {/* objectstack#35018 — in the builder's words: a set the app
            brings reads 「随应用提供」, not the package term 「包内置」. */}
        <span data-testid="perm-provenance-badge">
          {shippedByPackage ? t('engine.studio.access.origin.app') : t('perm.badge.custom')}
        </span>
        {!!draft.isDefault && (
          <>
            <span aria-hidden="true">·</span>
            <span>{t('perm.badge.default')}</span>
          </>
        )}
        {/* A host-locked package says so in the host's note; the
            other gates (type, artifact, wall) keep their own badge. */}
        {!readOnly && lockBadgeEl}
      </span>
    );
    const basicsItemEl = (
      <DropdownMenuItem onSelect={() => setBasicsOpen((o) => !o)}>{t('perm.basics.editHint')}</DropdownMenuItem>
    );
    const sectionTabsEl = PERMISSION_STUDIO_TABS.map((tab) => (
      <StudioTab
        key={tab.key}
        active={!frame?.toolOpen && chrome.tab === tab.key}
        data-testid={`perm-tab-${tab.key}`}
        onClick={() => chrome.onTabChange(tab.key)}
      >
        {t(tab.labelKey)}
      </StudioTab>
    ));
    return (
      <div className="flex h-full flex-col">
        {frame ? (
          frame.renderHeader({
            title: studioTitle,
            note: titleNoteEl,
            meta,
            actions: (
              <>
                {autosaveStatusEl}
                {envSaveEl}
                {lockedByArtifactTier && cloneButton}
              </>
            ),
            // objectstack-ai/objectstack#41230 — the name and label editor
            // only where they can be saved: `writable` holds the author
            // answer, so a Studio reader is offered no edit the door refuses.
            // Nor beside a refused draft read, where no such panel is drawn.
            menuItems: writable && !draftRefused ? basicsItemEl : null,
            sectionTabs: sectionTabsEl,
          })
        ) : (
        <StudioItemHeader
          testId="access-item-header"
          leading={chrome.leading}
          icon={Shield}
          title={studioTitle}
          titleProps={{ title: name, 'data-testid': 'perm-studio-title' }}
          note={titleNoteEl}
          meta={meta}
          actions={
            <>
              {autosaveStatusEl}
              {chrome.actions}
              {/* objectui#12475 — offered only to a caller the trail door admits. */}
              {canReadTrail && (
                <button
                  type="button"
                  className={chipButton}
                  data-testid="history-button"
                  onClick={() => setHistoryOpen(true)}
                >
                  <HistoryIcon className="h-3.5 w-3.5" />
                  {t('engine.edit.history')}
                </button>
              )}
              {envSaveEl}
              {lockedByArtifactTier && cloneButton}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={t('engine.studio.access.more')}
                    title={t('engine.studio.access.more')}
                    data-testid="perm-more"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">{basicsItemEl}</DropdownMenuContent>
              </DropdownMenu>
            </>
          }
          tabs={
            <>
              {sectionTabsEl}
              {/* The pillar's draft / read-only note, whole, at the tab row's
                  right: in the title row it squeezed the label and the counts
                  at the 1280 px design width. */}
              {chrome.chips && <span className="ms-auto flex items-center self-center ps-3">{chrome.chips}</span>}
            </>
          }
        />
        )}
        {frame?.toolOpen && <div className="min-h-0 flex-1 overflow-auto">{frame.toolPanel}</div>}
        {loading ? (
          !frame?.toolOpen && (
            <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> {t('perm.loading').replace('{name}', name)}
            </div>
          )
        ) : draftRefusedEl ? (
          !frame?.toolOpen && draftRefusedEl
        ) : (
          // objectstack#36905 — kept mounted under an open item tool, so an
          // edit survives the visit.
          <div
            className={cn('flex min-h-0 flex-1 flex-col overflow-hidden', frame?.toolOpen && 'hidden')}
            data-testid="perm-studio-sections"
          >
            {noticesEl}
            {basicsOpen && (
              <div className="shrink-0 border-b pt-3" data-testid="perm-basics">
                {basicsFieldsEl}
              </div>
            )}
            {/* Every tab body stays mounted and the closed ones are hidden:
                the facets' CEL lint reports to the Save gate from any tab,
                and nothing an author typed is lost by switching. */}
            <div
              hidden={chrome.tab !== 'objects'}
              data-testid="perm-tabpanel-objects"
              className="min-h-0 flex-1 flex-col overflow-hidden data-[open=true]:flex"
              data-open={chrome.tab === 'objects'}
            >
              <StudioObjectsToolbar
                shown={filteredObjects.length}
                total={objects.length}
                filter={filter}
                onFilter={setFilter}
                onlyGranted={showOnlyEnabled}
                onOnlyGranted={setShowOnlyEnabled}
                locale={locale}
                t={t}
              />
              {objectInheritedLegendEl}
              <PermissionLockReasonScope
                reason={lockReason}
                label={t('engine.studio.access.tab.objects')}
                className="flex-1"
                testId="perm-lock-reason"
              >
                <MatrixScrollPane className={MATRIX_PANE} testId="perm-matrix-pane">
                  <StudioObjectMatrix
                    objects={filteredObjects}
                    draft={draft}
                    expanded={expanded}
                    fieldsByObject={fieldsByObject}
                    baselineFieldKeys={baselineFieldKeys}
                    writable={writable}
                    objectActions={OBJECT_ACTIONS}
                    t={t}
                    onToggleExpand={toggleExpand}
                    onObjectPerm={updateObjectPerm}
                    onObjectScope={updateObjectScope}
                    onFieldPerm={updateFieldPerm}
                    onBulkSet={bulkSetObject}
                    onFieldBulk={bulkSetFields}
                    onFieldWhen={updateFieldWhen}
                    onFieldWhenLint={reportFieldWhenLint}
                    onOpenOwd={onOpenOwd}
                  />
                </MatrixScrollPane>
              </PermissionLockReasonScope>
            </div>
            <div hidden={chrome.tab !== 'capabilities'} data-testid="perm-tabpanel-capabilities" className="min-h-0 flex-1 overflow-auto">
              {capabilitiesEl}
            </div>
            <div hidden={facetTab === null} data-testid="perm-tabpanel-facets" className="min-h-0 flex-1 overflow-auto">
              <DraftVerdictContext.Provider value={shownVerdict}>
                <DraftVerdictBodyContext.Provider value={shownVerdictBody}>
                  <PermissionAdvancedFacets
                    draft={draft}
                    setDraft={setDraft}
                    writable={writable}
                    allSetNames={allSetNames}
                    loadObjectFields={loadObjectFields}
                    onCelErrorsChange={setCelErrorCount}
                    t={t}
                    only={facetTab}
                    packageBound={!!packageId}
                    objectAccessDefault={objectAccessDefault}
                  />
                </DraftVerdictBodyContext.Provider>
              </DraftVerdictContext.Provider>
            </div>
          </div>
        )}
        {dialogsEl}
      </div>
    );
  }

  if (studio) {
    return renderStudio(studio);
  }

  if (loading) {
    return (
      <PageShell entry={entry} itemName={name} embedded={embedded} readOnly={readOnly}>
        <div className="p-6 text-sm text-muted-foreground flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" /> {t('perm.loading').replace('{name}', name)}
        </div>
      </PageShell>
    );
  }

  if (draftRefusedEl) {
    return (
      <PageShell entry={entry} itemName={name} embedded={embedded} readOnly={readOnly}>
        {draftRefusedEl}
      </PageShell>
    );
  }

  return (
    <PageShell
      entry={entry ?? { type, label: type }}
      itemName={name}
      subtitle={t('perm.subtitle.set')}
      stats={stats}
      embedded={embedded}
      // The header badge must report the gate that actually governs this
      // screen: without this the hero rendered "writable" while every control
      // below it was disabled by the package gate (objectui#4036).
      //
      // Still the HOST gate only, deliberately — `WritabilityBadge` reads the
      // type flags itself, and its own read-only condition (`readOnly ||
      // (!allowEnvironmentOverlay && !allowRuntimeCreate)`) is now exactly `!writable`
      // above. Passing `!writable` here instead would collapse that to one
      // input but make a TYPE-gate lock claim the PACKAGE as its reason, since
      // this branch's tooltip is `engine.studio.pkg.readonlyHint` — trading the
      // divergence for a fresh lie (objectui#4446).
      readOnly={readOnly}
      actions={
        <>
          {canReadTrail && (
            <Button
              variant="ghost"
              size="sm"
              data-testid="history-button"
              onClick={() =>
                embedded
                  ? setHistoryOpen(true)
                  : navigate(`./history?type=${encodeURIComponent(type)}`)
              }
            >
              <HistoryIcon className="h-4 w-4 me-1" /> {t('engine.edit.history')}
            </Button>
          )}
          {envSaveEl}
          {autosaveStatusEl}
          {/* objectui#5987 — the locked editor's PRIMARY action, in the slot Save
              would occupy: a code package ships this set, so the ruled path is
              to clone it and edit the clone. Only where the artifact tier is
              the deciding gate — a host-locked package or a type with no
              runtime write channel at all has no clone to offer (the clone is
              itself a runtime-created set). */}
          {lockedByArtifactTier && cloneButton}
        </>
      }
    >
      {/* From `md` up the matrix scrolls inside the page and the chrome above
          it stays put. On a phone the chrome alone is taller than the screen
          (objectstack#26885: the grid's own box was ~120px tall at 390×844),
          so there the column takes its content's height and the page body
          (`PageShell`) scrolls it as one. */}
      <div className="flex flex-col md:h-full md:overflow-hidden">
        {noticesEl}

        {/* Identity summary — collapsible (objectui#2600 B1). Name/label change
            rarely, so the strip collapses to a one-line summary and the matrix
            reaches the first screen; the row toggles the editable inputs open. */}
        <div className="border-b bg-muted/30">
          <button
            type="button"
            onClick={() => setBasicsOpen((o) => !o)}
            aria-expanded={basicsOpen}
            className="w-full px-6 py-2.5 flex items-center gap-2 text-start hover:bg-muted/50 transition-colors"
          >
            {basicsOpen ? (
              <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" />
            )}
            {/* The api-name already sits in the PageShell breadcrumb (font-mono),
                so the summary carries the human label — no need to repeat it. */}
            <span className="font-medium truncate">{headerLabel || draft.name}</span>
            {provenanceBadgesEl}
            {writable && (
              <span className="text-xs text-muted-foreground shrink-0">{t('perm.basics.editHint')}</span>
            )}
            {!writable && (
              lockBadgeEl
            )}
          </button>
          {basicsOpen && (
            basicsFieldsEl
          )}
        </div>

        {capabilitiesEl}

        {/* Filter bar — wraps on a phone (objectstack#26885), where the
            fixed-width input pushed "Only granted" off the right edge. */}
        <div className="px-6 py-3 border-b flex flex-wrap items-center gap-3">
          <Input
            placeholder={t('perm.filter.placeholder')}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="h-8 w-full sm:w-72"
          />
          <div className="flex items-center gap-2">
            <Switch
              id="only-enabled"
              checked={showOnlyEnabled}
              onCheckedChange={(v) => setShowOnlyEnabled(!!v)}
            />
            <Label htmlFor="only-enabled" className="text-xs">{t('perm.filter.onlyGranted')}</Label>
          </div>
          <span className="text-xs text-muted-foreground ms-auto">
            {filteredObjects.length} / {objects.length} {t('perm.stat.objectsSuffix')}
          </span>
        </div>

        {/* Column legend — the matrix header cells already carry a native
            `title` tooltip per column, but a hover-only affordance on
            unfamiliar two-letter abbreviations (Tr/VA/MA) is easy to
            miss. Spell them out once, up front. */}
        {headersAbbreviate(OBJECT_ACTIONS, locale) && (
          <div
            className="px-6 py-2 border-b flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground"
            data-testid="perm-column-legend"
          >
            {OBJECT_ACTIONS.map((a) => (
              <span key={a.key as string} className="whitespace-nowrap">
                <span className="font-medium text-foreground">{a.short}</span> {a.tip}
              </span>
            ))}
          </div>
        )}
        {objectInheritedLegendEl}

        {/* Matrix */}
        <PermissionLockReasonScope
          reason={lockReason}
          label={t('engine.studio.access.tab.objects')}
          className="flex-1"
          testId="perm-lock-reason"
        >
          <MatrixScrollPane className={MATRIX_PANE} testId="perm-matrix-pane">
            <PermissionTable
              objects={filteredObjects}
              draft={draft}
              expanded={expanded}
              fieldsByObject={fieldsByObject}
              baselineFieldKeys={baselineFieldKeys}
              writable={writable}
              objectActions={OBJECT_ACTIONS}
              t={t}
              onToggleExpand={toggleExpand}
              onObjectPerm={updateObjectPerm}
              onObjectScope={updateObjectScope}
              onFieldPerm={updateFieldPerm}
              onBulkSet={bulkSetObject}
              onFieldBulk={bulkSetFields}
              onFieldWhen={updateFieldWhen}
              onFieldWhenLint={reportFieldWhenLint}
              onOpenOwd={onOpenOwd}
            />
            {/* Advanced facets (ADR-0056 P3) — RLS / tab visibility / delegated
                admin scope, structured editors instead of raw JSON. Collapsed by
                default so they don't crowd the object matrix. */}
            <DraftVerdictContext.Provider value={shownVerdict}>
              <DraftVerdictBodyContext.Provider value={shownVerdictBody}>
                <PermissionAdvancedFacets
                  draft={draft}
                  setDraft={setDraft}
                  writable={writable}
                  allSetNames={allSetNames}
                  loadObjectFields={loadObjectFields}
                  onCelErrorsChange={setCelErrorCount}
                  t={t}
                  packageBound={!!packageId}
                  objectAccessDefault={objectAccessDefault}
                />
              </DraftVerdictBodyContext.Provider>
            </DraftVerdictContext.Provider>
            {/* ADR-0056 P4 — assigning users is a Setup act, so the DESIGN surface
                (Studio, embedded) never shows it. objectui#7611 — the Setup catalog
                IS this editor in the environment scope (ADR-0131 D3), so there the
                set's holders render under its definition, by name.
                objectstack#32537 — where more than one package holds the name,
                by the holder this editor shows (`assignmentsHolding`).
                objectstack#26885 — in the matrix's own scroll, after the grid: a
                strip pinned beneath it took up to 35vh off the grid's height, so
                a laptop showed about five object rows and a phone none. */}
            {/* objectstack ADR-0146 D1/D7 (#28561) — Studio's "All metadata"
                area draws no assignment: it links Setup's Permission set
                assignment page, opened on this set. */}
            {showAssignments && areaHost && (
              <div className="mx-4">
                {/* N-28 (M-1 ruling A) — the set's active switch moved with
                    the item from Setup's catalog list into Studio. */}
                {assignmentsHolding !== null && (
                  <CatalogItemActiveSwitch type="permission" name={name} holding={assignmentsHolding} />
                )}
                <SetupAssignmentsLink
                  kind="permission"
                  name={name}
                  holderPackage={holdingPackage(assignmentsHolding ?? undefined)}
                />
              </div>
            )}
            {showAssignments && !areaHost && assignmentsHolding !== null && (
              <div className="mx-4 my-4 rounded-md border" data-testid="perm-assignments">
                <AssignedUsersSection
                  permissionSetName={name}
                  holding={assignmentsHolding}
                  onHoldersRead={onHoldersRead}
                />
              </div>
            )}
          </MatrixScrollPane>
        </PermissionLockReasonScope>
      </div>

      {dialogsEl}
    </PageShell>
  );
}

/**
 * objectstack#27866 — the matrix's Object column, header and rows alike: pinned
 * to the left edge of the scroll pane over an opaque background, so on a phone
 * a row's boxes keep their object in view. Once the pane has scrolled sideways
 * (`MatrixScrollPane`'s `data-scrolled-x`) the column draws its right edge.
 * A row tint is laid on as a background image, over the opaque colour.
 */
const STICKY_OBJECT_CELL =
  'sticky start-0 bg-background after:pointer-events-none after:absolute after:inset-y-0 after:end-0 after:hidden after:w-px after:bg-border group-data-[scrolled-x=true]/matrix:after:block';

/**
 * objectstack#34795 — the Studio matrix's bulk column, header and rows alike:
 * pinned to the right edge of the scroll pane, so a row's "全选 · 只读 · 清空"
 * stay in view when the matrix is wider than the pane. Its left edge is drawn
 * by a pseudo-element, because a collapsed border does not travel with a
 * sticky cell. A row tint is laid on as a background image, as on the Object
 * column.
 */
const STICKY_BULK_CELL =
  'sticky end-0 bg-background before:pointer-events-none before:absolute before:inset-y-0 before:start-0 before:w-px before:bg-border';

/* ────────────────────────────────────────────────────────────────── */
/* Subcomponent: PermissionTable                                      */
/* ────────────────────────────────────────────────────────────────── */

/** The page table's row bulk buttons, in their order; each calls `onBulkSet` with its action. */
const PAGE_BULK: ReadonlyArray<{ action: 'read' | 'crud' | 'all' | 'none'; key: string }> = [
  { action: 'read', key: 'perm.bulk.read' },
  { action: 'crud', key: 'perm.bulk.crud' },
  { action: 'all', key: 'perm.bulk.all' },
  { action: 'none', key: 'perm.bulk.none' },
];

interface PermissionTableProps {
  objects: ObjectSummary[];
  draft: PermissionSetDraft;
  expanded: Set<string>;
  fieldsByObject: Record<string, FieldSummary[]>;
  /** objectstack#27404 — field-entry keys of the last loaded/saved set (`FieldsSubTable`). */
  baselineFieldKeys: ReadonlySet<string>;
  writable: boolean;
  objectActions: ReturnType<typeof getObjectActions>;
  t: (key: string) => string;
  onToggleExpand: (objectName: string) => void;
  onObjectPerm: (objectName: string, action: ObjectPermFlag, value: boolean) => void;
  /** objectstack#26187 — a row's read / write scope; `undefined` clears it. */
  onObjectScope: (objectName: string, axis: ScopeAxis, value: ObjectAccessScope | undefined) => void;
  onFieldPerm: (objectName: string, fieldName: string, action: keyof FieldPerm, value: boolean) => void;
  onBulkSet: (objectName: string, action: 'all' | 'none' | 'crud' | 'read') => void;
  /** objectui#2600 B4 — field-level bulk over the filtered field set. */
  onFieldBulk: (objectName: string, action: FieldBulkAction, fieldNames: string[]) => void;
  /** objectstack#25866 — the row condition on a field's edit vote; blank clears it. */
  onFieldWhen: (objectName: string, fieldName: string, when: string) => void;
  /** objectstack#25866 — blocking lint findings on a field's `when`, so Save can hold. */
  onFieldWhenLint: (objectName: string, fieldName: string, issues: CelLintIssue[]) => void;
  /** objectui#2505 — when set, the OWD badge links to the package OWD overview. */
  onOpenOwd?: (objectName: string) => void;
}

function PermissionTable({
  objects,
  draft,
  expanded,
  fieldsByObject,
  baselineFieldKeys,
  writable,
  objectActions,
  t,
  onToggleExpand,
  onObjectPerm,
  onObjectScope,
  onFieldPerm,
  onBulkSet,
  onFieldBulk,
  onFieldWhen,
  onFieldWhenLint,
  onOpenOwd,
}: PermissionTableProps) {
  const locale = useMetadataLocale();
  return (
    // objectui#2600 B3 — the fixed columns (object + 7 CRUD + bulk) need ~960px;
    // a min-width makes the enclosing overflow-auto container scroll instead of
    // squishing the CRUD grid and clipping the Bulk column off the right edge.
    // The min-width is deliberately unchanged by the two columns objectui#6595
    // retired: it is a floor, so the grid simply has more room to breathe.
    // objectstack#26187 adds the two scope pickers (~2 × 9rem) to the floor,
    // objectstack#26885 the Export column (one more w-14).
    <table className="w-full min-w-[1304px] text-sm">
      <thead className="sticky top-0 bg-background border-b z-10">
        <tr className="h-9">
          <th className={cn(STICKY_OBJECT_CELL, 'text-start px-4 py-2 font-medium w-36 sm:w-72 z-[1]')}>{t('perm.col.object')}</th>
          {objectActions.map((a) => (
            <th
              key={a.key as string}
              className="px-2 py-2 font-medium text-center w-14"
              title={a.tip}
            >
              <span className="break-keep">{a.short}</span>
            </th>
          ))}
          {SCOPE_AXES.map((s) => (
            <th key={s.axis} className="px-2 py-2 font-medium text-start w-36" title={t(s.tipKey)}>
              {t(s.labelKey)}
            </th>
          ))}
          <th className="px-2 py-2 font-medium w-44 text-end">{t('perm.col.bulk')}</th>
        </tr>
      </thead>
      <tbody>
        {objects.length === 0 && (
          <tr>
            <td colSpan={objectActions.length + SCOPE_AXES.length + 2} className="px-4 py-8 text-center text-muted-foreground">
              {t('perm.filter.empty')}
            </td>
          </tr>
        )}
        {objects.map((o) => {
          // objectstack#27010 — the row draws the entry the runtime resolves.
          const cell = objectRuleCell(draft.objects, o.name, o.accessDefault);
          const perm = cell.perm;
          const open = expanded.has(o.name);
          return (
            <React.Fragment key={o.name}>
              <tr className="group/row border-b hover:bg-muted/30">
                <td
                  className={cn(
                    STICKY_OBJECT_CELL,
                    'px-2 py-1.5 align-middle z-[1] group-hover/row:bg-gradient-to-r group-hover/row:from-muted/30 group-hover/row:to-muted/30',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onToggleExpand(o.name)}
                    className="inline-flex items-center gap-1.5 text-start hover:text-foreground"
                  >
                    {open ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 rtl:rotate-180" />
                    )}
                    <span className="font-medium">{o.label ?? o.name}</span>
                    {/* A phone keeps the pinned column narrow: the label alone. */}
                    {o.label && (
                      <span className="hidden text-xs text-muted-foreground sm:inline">({o.name})</span>
                    )}
                  </button>
                  {o.accessDefault === 'private' && (
                    <Badge
                      variant="outline"
                      className="ms-2 border-amber-500/50 text-amber-600 dark:text-amber-400 text-[10px] px-1.5 py-0 align-middle"
                      title={t('perm.posture.private.tip')}
                    >
                      {t('perm.posture.private')}
                    </Badge>
                  )}
                  {o.draft && (
                    // objectstack#26840 — the object picker's draft mark (`ObjectPicker`).
                    <span data-draft-marker="" className="ms-2 align-middle text-[10px] text-muted-foreground">
                      {t('engine.inspector.draftSuffix')}
                    </span>
                  )}
                  <Badge
                    variant="outline"
                    className={
                      'ms-2 text-[10px] px-1.5 py-0 align-middle text-muted-foreground' +
                      (onOpenOwd
                        ? ' cursor-pointer hover:text-foreground hover:border-foreground/40 focus:outline-none focus:ring-1 focus:ring-primary'
                        : '')
                    }
                    title={onOpenOwd ? t('perm.owd.editLink') : t('perm.owd.tip')}
                    {...(onOpenOwd
                      ? {
                          role: 'button',
                          tabIndex: 0,
                          'data-testid': `owd-badge-${o.name}`,
                          onClick: () => onOpenOwd(o.name),
                          onKeyDown: (ev: React.KeyboardEvent) => {
                            if (ev.key === 'Enter' || ev.key === ' ') {
                              ev.preventDefault();
                              onOpenOwd(o.name);
                            }
                          },
                        }
                      : {})}
                  >
                    {tFormat('perm.owd.chip', locale, { value: o.owd ? owdLabel(t, o.owd) : t('perm.owd.defaultPrivate') })}
                  </Badge>
                </td>
                {objectActions.map((a) => (
                  <td key={a.key as string} className="text-center px-2 py-1.5">
                    <ObjectRuleBox
                      objectName={o.name}
                      action={a}
                      checked={!!perm[a.key]}
                      source={cell.source}
                      writable={writable}
                      t={t}
                      onObjectPerm={onObjectPerm}
                    />
                  </td>
                ))}
                {SCOPE_AXES.map((s) => (
                  <td key={s.axis} className="px-2 py-1.5">
                    <ScopePicker
                      objectName={o.name}
                      perm={perm}
                      inherited={cell.inherited}
                      axis={s}
                      writable={writable}
                      t={t}
                      onChange={onObjectScope}
                    />
                  </td>
                ))}
                <td className="px-2 py-1.5 text-end space-x-1">
                  {PAGE_BULK.map((b) => (
                    <PermissionLockReasonControl key={b.action}>
                      {(describedBy) => (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 px-1.5 text-xs"
                          disabled={!writable}
                          aria-describedby={describedBy}
                          onClick={() => onBulkSet(o.name, b.action)}
                          title={b.action === 'all' ? t('perm.bulk.allTip') : undefined}
                        >
                          {t(b.key)}
                        </Button>
                      )}
                    </PermissionLockReasonControl>
                  ))}
                </td>
              </tr>
              {open && (
                <tr className="bg-muted/10">
                  <td colSpan={objectActions.length + SCOPE_AXES.length + 2} className="px-12 py-3">
                    <FieldsSubTable
                      objectName={o.name}
                      objectPerm={perm}
                      fields={fieldsByObject[o.name]}
                      fieldsState={draft.fields ?? {}}
                      baselineFieldKeys={baselineFieldKeys}
                      writable={writable}
                      t={t}
                      onFieldPerm={onFieldPerm}
                      onFieldBulk={onFieldBulk}
                      onFieldWhen={onFieldWhen}
                      onFieldWhenLint={onFieldWhenLint}
                    />
                  </td>
                </tr>
              )}
            </React.Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

/* ────────────────────────────────────────────────────────────────── */
/* Subcomponents: the Studio Objects tab (objectui#12456)             */
/* ────────────────────────────────────────────────────────────────── */

/** The artboard's short legend labels, keyed like `getObjectActions`. */
const STUDIO_LEGEND_KEYS: Partial<Record<keyof ObjectPerm, string>> = {
  allowCreate: 'engine.studio.access.legend.create',
  allowRead: 'engine.studio.access.legend.read',
  allowEdit: 'engine.studio.access.legend.edit',
  allowDelete: 'engine.studio.access.legend.delete',
  allowExport: 'engine.studio.access.legend.export',
  allowTransfer: 'engine.studio.access.legend.transfer',
  viewAllRecords: 'engine.studio.access.legend.viewAll',
  modifyAllRecords: 'engine.studio.access.legend.modifyAll',
};

/** The sharing group (Transfer, View all, Modify all) opens behind a divider. */
const STUDIO_SHARING_GROUP_START: keyof ObjectPerm = 'allowTransfer';

/** objectstack#35061 — whether a box column stays flat in the folded matrix (`PERM_MATRIX_FLAT_KEYS`). */
function isFlatKey(key: ObjectPermFlag): boolean {
  return (PERM_MATRIX_FLAT_KEYS as readonly string[]).includes(key as string);
}

/**
 * objectstack#35061 — how many of the six folded permissions a row has on:
 * a ticked box among the four non-CRUD columns, and a record scope that is set
 * (a picker reading anything but "Not set"). Read from the drawn entry, so an
 * inherited row counts what it draws.
 */
function foldedPermissionsOn(
  perm: ObjectPerm,
  objectActions: ReadonlyArray<{ key: ObjectPermFlag }>,
): number {
  const boxes = objectActions.filter((a) => !isFlatKey(a.key) && perm[a.key] === true).length;
  const scopes = SCOPE_AXES.filter((s) => perm[s.axis] !== undefined).length;
  return boxes + scopes;
}

function StudioObjectsToolbar({
  shown,
  total,
  filter,
  onFilter,
  onlyGranted,
  onOnlyGranted,
  locale,
  t,
}: {
  shown: number;
  total: number;
  filter: string;
  onFilter: (v: string) => void;
  onlyGranted: boolean;
  onOnlyGranted: (v: boolean) => void;
  locale: string;
  t: (key: string) => string;
}) {
  const switchId = React.useId();
  const legend = getObjectActions(locale);
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-6 py-3" data-testid="perm-objects-toolbar">
      <span className="text-[13px] text-muted-foreground" data-testid="perm-object-count">
        {shown === total
          ? tFormat(total === 1 ? 'engine.studio.access.objectCountOne' : 'engine.studio.access.objectCountOther', locale, { count: total })
          : tFormat('engine.studio.access.objectCountFiltered', locale, { shown, count: total })}
      </span>
      <Input
        placeholder={t('perm.filter.placeholder')}
        aria-label={t('perm.filter.placeholder')}
        value={filter}
        onChange={(e) => onFilter(e.target.value)}
        className="h-7 w-44 text-[12px]"
      />
      <div className="flex items-center gap-2">
        <Switch id={switchId} checked={onlyGranted} onCheckedChange={(v) => onOnlyGranted(!!v)} />
        <Label htmlFor={switchId} className="text-[13px] font-normal">
          {t('perm.filter.onlyGranted')}
        </Label>
      </div>
      {headersAbbreviate(legend, locale) && (
        <div
          className="ms-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground"
          data-testid="perm-column-legend"
        >
          {legend.map((a) => (
            <span key={a.key as string} className="whitespace-nowrap" title={a.tip}>
              <span className="font-semibold text-foreground">{a.short}</span>{' '}
              {t(STUDIO_LEGEND_KEYS[a.key] ?? '') || a.tip}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** The OWD chip's tint: Private muted, the public values green, by-parent blue. */
function owdChipTone(owd: string | undefined): string {
  switch (owd) {
    case 'public_read':
    case 'public_read_write':
      return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400';
    case 'controlled_by_parent':
      return 'bg-blue-500/10 text-blue-700 dark:text-blue-400';
    default:
      return 'bg-muted text-muted-foreground';
  }
}

function StudioObjectMatrix({
  objects,
  draft,
  expanded,
  fieldsByObject,
  baselineFieldKeys,
  writable,
  objectActions,
  t,
  onToggleExpand,
  onObjectPerm,
  onObjectScope,
  onFieldPerm,
  onBulkSet,
  onFieldBulk,
  onFieldWhen,
  onFieldWhenLint,
  onOpenOwd,
}: PermissionTableProps) {
  const sharingStart = objectActions.findIndex((a) => a.key === STUDIO_SHARING_GROUP_START);
  const divider = (i: number) => (i === 0 || i === sharingStart ? 'border-s' : '');
  // objectstack#35061 — below the fold width (`permissionMatrixFold.ts`) only
  // the four CRUD columns are drawn; the other six live in each row's "More
  // permissions" row. Both forms are in the DOM; the pane's width picks one.
  return (
    <table
      className={cn('w-full border-collapse text-[13px]', PERM_MATRIX_TABLE_FLOOR)}
      data-testid="perm-studio-matrix"
    >
      <thead className="sticky top-0 z-10">
        <tr className="h-9 border-y bg-sidebar text-xs font-medium text-muted-foreground">
          <th className={cn(STICKY_OBJECT_CELL, 'ps-6 pe-3 text-start font-medium z-[1] bg-sidebar')}>{t('perm.col.object')}</th>
          <th className="w-28 px-3 text-start font-medium">{t('engine.studio.access.colOwd')}</th>
          {objectActions.map((a, i) => (
            <th
              key={a.key as string}
              title={a.tip}
              data-perm-fold={isFlatKey(a.key) ? undefined : 'flat-only'}
              className={cn('w-[52px] px-1 text-center font-medium', divider(i), !isFlatKey(a.key) && PERM_FLAT_ONLY_CELL)}
            >
              <span className="break-keep">{a.short}</span>
            </th>
          ))}
          {SCOPE_AXES.map((s, i) => (
            <th
              key={s.axis}
              title={t(s.tipKey)}
              data-perm-fold="flat-only"
              className={cn('w-36 px-2 text-start font-medium', i === 0 && 'border-s', PERM_FLAT_ONLY_CELL)}
            >
              {t(s.labelKey)}
            </th>
          ))}
          <th
            data-perm-fold="folded-only"
            data-testid="perm-more-col"
            className={cn('border-s px-3 text-start font-medium whitespace-nowrap', PERM_FOLDED_ONLY)}
          >
            {t('perm.more.col')}
          </th>
          <th className={cn(STICKY_BULK_CELL, PERM_BULK_COLUMN_WIDTH, 'px-3 font-medium z-[1] bg-sidebar')}>
            <span className="sr-only">{t('perm.col.bulk')}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {objects.length === 0 && (
          <tr>
            <td colSpan={objectActions.length + SCOPE_AXES.length + 4} className="px-6 py-8 text-center text-muted-foreground">
              {t('perm.filter.empty')}
            </td>
          </tr>
        )}
        {objects.map((o) => (
          <StudioObjectRow
            key={o.name}
            object={o}
            cell={objectRuleCell(draft.objects, o.name, o.accessDefault)}
            open={expanded.has(o.name)}
            fieldsState={draft.fields ?? {}}
            fields={fieldsByObject[o.name]}
            baselineFieldKeys={baselineFieldKeys}
            writable={writable}
            objectActions={objectActions}
            divider={divider}
            t={t}
            onToggleExpand={onToggleExpand}
            onObjectPerm={onObjectPerm}
            onObjectScope={onObjectScope}
            onFieldPerm={onFieldPerm}
            onBulkSet={onBulkSet}
            onFieldBulk={onFieldBulk}
            onFieldWhen={onFieldWhen}
            onFieldWhenLint={onFieldWhenLint}
            onOpenOwd={onOpenOwd}
          />
        ))}
      </tbody>
    </table>
  );
}

function StudioObjectRow({
  object: o,
  cell,
  open,
  fieldsState,
  fields,
  baselineFieldKeys,
  writable,
  objectActions,
  divider,
  t,
  onToggleExpand,
  onObjectPerm,
  onObjectScope,
  onFieldPerm,
  onBulkSet,
  onFieldBulk,
  onFieldWhen,
  onFieldWhenLint,
  onOpenOwd,
}: {
  object: ObjectSummary;
  /** objectstack#27010 — the entry the row draws (`objectRuleCell`). */
  cell: ObjectRuleCell;
  open: boolean;
  fieldsState: Record<string, FieldPerm>;
  fields: FieldSummary[] | undefined;
  baselineFieldKeys: ReadonlySet<string>;
  writable: boolean;
  objectActions: ReturnType<typeof getObjectActions>;
  divider: (i: number) => string;
  t: (key: string) => string;
  onToggleExpand: (objectName: string) => void;
  onObjectPerm: (objectName: string, action: ObjectPermFlag, value: boolean) => void;
  onObjectScope: (objectName: string, axis: ScopeAxis, value: ObjectAccessScope | undefined) => void;
  onFieldPerm: (objectName: string, fieldName: string, action: keyof FieldPerm, value: boolean) => void;
  onBulkSet: (objectName: string, action: 'all' | 'none' | 'crud' | 'read') => void;
  onFieldBulk: (objectName: string, action: FieldBulkAction, fieldNames: string[]) => void;
  onFieldWhen: (objectName: string, fieldName: string, when: string) => void;
  onFieldWhenLint: (objectName: string, fieldName: string, issues: CelLintIssue[]) => void;
  onOpenOwd?: (objectName: string) => void;
}) {
  // The row under the pointer, and the row that holds keyboard focus, is
  // highlighted — read from the focus events themselves. objectstack#34795:
  // the bulk strip no longer waits for either; every row draws it.
  const [hovered, setHovered] = React.useState(false);
  const [focused, setFocused] = React.useState(false);
  // objectstack#35061 — the row's "More permissions" row (folded form only).
  const [moreOpen, setMoreOpen] = React.useState(false);
  const active = hovered || focused;
  const perm = cell.perm;
  const moreOn = foldedPermissionsOn(perm, objectActions);
  const moreCount = t('perm.more.count').replace('{count}', String(moreOn));
  // objectstack#34795 — read as "All · Read only · Clear", the three the card
  // names, then the CRUD arm as the fourth. Each still calls `onBulkSet` with
  // the action it called before.
  const bulk: Array<{ action: 'read' | 'crud' | 'all' | 'none'; key: string }> = [
    { action: 'all', key: 'perm.bulk.all' },
    { action: 'read', key: 'perm.bulk.read' },
    { action: 'none', key: 'perm.bulk.none' },
    { action: 'crud', key: 'perm.bulk.crud' },
  ];
  return (
    <>
      <tr
        data-testid={`perm-row-${o.name}`}
        data-active={active || undefined}
        className={cn('h-10 border-b', active && 'bg-primary/5')}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={(e) => {
          // Focus moving between the row's own controls keeps the strip.
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
        }}
      >
        <td
          className={cn(
            STICKY_OBJECT_CELL,
            'py-1 ps-6 pe-3 align-middle z-[1]',
            active && 'bg-gradient-to-r from-primary/5 to-primary/5',
          )}
        >
          <button
            type="button"
            onClick={() => onToggleExpand(o.name)}
            aria-expanded={open}
            // objectstack#34795 — the row shows the object's label alone; its
            // machine name is the tooltip.
            title={o.label ? o.name : undefined}
            data-testid={`perm-object-name-${o.name}`}
            className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap text-start"
          >
            {/* The chevron opens the object's field-level R/W, as on the page. */}
            {open ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground rtl:rotate-180" />
            )}
            <span className="font-medium text-foreground">{o.label ?? o.name}</span>
          </button>
          {o.accessDefault === 'private' && (
            <Badge
              variant="outline"
              className="ms-2 border-amber-500/50 px-1.5 py-0 align-middle text-[10px] text-amber-600 dark:text-amber-400"
              title={t('perm.posture.private.tip')}
            >
              {t('perm.posture.private')}
            </Badge>
          )}
          {o.draft && (
            // objectstack#26840 — the object picker's draft mark (`ObjectPicker`).
            <span data-draft-marker="" className="ms-2 align-middle text-[10px] text-muted-foreground">
              {t('engine.inspector.draftSuffix')}
            </span>
          )}
        </td>
        <td className="px-3 py-1 align-middle">
          <span
            className={cn(
              'inline-flex h-[22px] items-center whitespace-nowrap rounded px-1.5 text-[11px] font-medium',
              owdChipTone(o.owd),
              onOpenOwd && 'cursor-pointer hover:ring-1 hover:ring-border focus:outline-none focus-visible:ring-1 focus-visible:ring-primary',
            )}
            title={onOpenOwd ? t('perm.owd.editLink') : t('perm.owd.tip')}
            {...(onOpenOwd
              ? {
                  role: 'button',
                  tabIndex: 0,
                  'data-testid': `owd-badge-${o.name}`,
                  onClick: () => onOpenOwd(o.name),
                  onKeyDown: (ev: React.KeyboardEvent) => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                      ev.preventDefault();
                      onOpenOwd(o.name);
                    }
                  },
                }
              : {})}
          >
            {o.owd ? owdLabel(t, o.owd) : t('perm.owd.defaultPrivate')}
          </span>
        </td>
        {objectActions.map((a, i) => (
          <td
            key={a.key as string}
            data-perm-fold={isFlatKey(a.key) ? undefined : 'flat-only'}
            className={cn('px-1 py-1 text-center align-middle', divider(i), !isFlatKey(a.key) && PERM_FLAT_ONLY_CELL)}
          >
            <ObjectRuleBox
              objectName={o.name}
              action={a}
              checked={!!perm[a.key]}
              source={cell.source}
              writable={writable}
              t={t}
              onObjectPerm={onObjectPerm}
              className="h-[18px] w-[18px] rounded border-muted-foreground/40 align-middle data-[state=checked]:border-primary"
            />
          </td>
        ))}
        {SCOPE_AXES.map((s, i) => (
          <td
            key={s.axis}
            data-perm-fold="flat-only"
            className={cn('px-2 py-1 align-middle', i === 0 && 'border-s', PERM_FLAT_ONLY_CELL)}
          >
            <ScopePicker
              objectName={o.name}
              perm={perm}
              inherited={cell.inherited}
              axis={s}
              writable={writable}
              t={t}
              onChange={onObjectScope}
            />
          </td>
        ))}
        <td data-perm-fold="folded-only" className={cn('border-s px-2 py-1 align-middle', PERM_FOLDED_ONLY)}>
          {/* Open on a read-only row too: its boxes show the grants, locked as their flat twins are. */}
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            aria-expanded={moreOpen}
            // Named like the strip's buttons, without the object: the row says which.
            aria-label={`${t('perm.more.col')} · ${moreCount}`}
            data-testid={`perm-more-toggle-${o.name}`}
            data-on={moreOn}
            className="inline-flex h-6 items-center gap-1 whitespace-nowrap rounded px-1.5 text-[12px] text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {moreOpen ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 rtl:rotate-180" />}
            <span className={cn(moreOn > 0 && 'font-medium text-foreground')}>{moreCount}</span>
          </button>
        </td>
        <td
          className={cn(
            STICKY_BULK_CELL,
            'px-3 py-1 align-middle z-[1]',
            active && 'bg-gradient-to-r from-primary/5 to-primary/5',
          )}
        >
          {/* objectstack#35061 — the folded form's one "Bulk" menu: the strip's four actions, in its order. */}
          <DropdownMenu>
            <PermissionLockReasonControl className={PERM_FOLDED_ONLY}>
              {(describedBy) => (
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    disabled={!writable}
                    aria-describedby={describedBy}
                    data-testid={`perm-bulk-menu-${o.name}`}
                    data-perm-fold="folded-only"
                    className={cn(
                      'inline-flex h-6 items-center gap-0.5 whitespace-nowrap rounded px-1 text-[12px] font-medium text-primary hover:bg-muted disabled:pointer-events-none disabled:text-muted-foreground disabled:hover:bg-transparent',
                      PERM_FOLDED_ONLY,
                    )}
                  >
                    {t('perm.col.bulk')}
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                  </button>
                </DropdownMenuTrigger>
              )}
            </PermissionLockReasonControl>
            <DropdownMenuContent align="end">
              {bulk.map((b) => (
                <DropdownMenuItem
                  key={b.action}
                  disabled={!writable}
                  onSelect={() => onBulkSet(o.name, b.action)}
                  title={b.action === 'all' ? t('perm.bulk.allTip') : undefined}
                >
                  {t(b.key)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <span
            className={cn('items-center gap-1 whitespace-nowrap', PERM_FLAT_ONLY_FLEX)}
            data-testid={`perm-bulk-${o.name}`}
            data-perm-fold="flat-only"
          >
            {bulk.map((b, i) => (
              <React.Fragment key={b.action}>
                {i > 0 && (
                  <span aria-hidden="true" className="text-muted-foreground">
                    ·
                  </span>
                )}
                <PermissionLockReasonControl>
                  {(describedBy) => (
                    <button
                      type="button"
                      disabled={!writable}
                      aria-describedby={describedBy}
                      onClick={() => onBulkSet(o.name, b.action)}
                      title={b.action === 'all' ? t('perm.bulk.allTip') : undefined}
                      className="inline-flex h-6 items-center rounded px-1 text-[12px] font-medium text-primary hover:bg-muted hover:underline disabled:pointer-events-none disabled:text-muted-foreground disabled:no-underline disabled:hover:bg-transparent"
                    >
                      {t(b.key)}
                    </button>
                  )}
                </PermissionLockReasonControl>
              </React.Fragment>
            ))}
          </span>
        </td>
      </tr>
      {moreOpen && (
        // objectstack#35061 — the six folded permissions, under their row. The
        // same boxes and pickers as the flat columns, so each is exactly as
        // editable or locked as its flat twin. Folded form only.
        <tr
          className={cn('border-b bg-muted/10', PERM_FOLDED_ONLY)}
          data-testid={`perm-more-row-${o.name}`}
          data-perm-fold="folded-only"
        >
          <td colSpan={objectActions.length + SCOPE_AXES.length + 4} className="py-2.5 ps-12 pe-6">
            <div className={cn('flex flex-wrap items-center gap-x-5 gap-y-2', FIELD_PANEL)}>
              {objectActions
                .filter((a) => !isFlatKey(a.key))
                .map((a) => (
                  <label key={a.key as string} className="inline-flex items-center gap-1.5 text-[13px]" title={a.tip}>
                    <ObjectRuleBox
                      objectName={o.name}
                      action={a}
                      checked={!!perm[a.key]}
                      source={cell.source}
                      writable={writable}
                      t={t}
                      onObjectPerm={onObjectPerm}
                      className="h-[18px] w-[18px] rounded border-muted-foreground/40 align-middle data-[state=checked]:border-primary"
                    />
                    <span className="whitespace-nowrap">{t(STUDIO_LEGEND_KEYS[a.key] ?? '') || a.tip}</span>
                  </label>
                ))}
              {SCOPE_AXES.map((s) => (
                <span key={s.axis} className="inline-flex items-center gap-1.5 text-[13px]">
                  <span className="whitespace-nowrap text-muted-foreground">{t(s.labelKey)}</span>
                  <span className="w-36">
                    <ScopePicker
                      objectName={o.name}
                      perm={perm}
                      inherited={cell.inherited}
                      axis={s}
                      writable={writable}
                      t={t}
                      onChange={onObjectScope}
                    />
                  </span>
                </span>
              ))}
            </div>
          </td>
        </tr>
      )}
      {open && (
        <tr className="border-b bg-muted/10">
          <td colSpan={objectActions.length + SCOPE_AXES.length + 4} className="py-3 ps-12 pe-6">
            <FieldsSubTable
              objectName={o.name}
              objectPerm={perm}
              fields={fields}
              fieldsState={fieldsState}
              baselineFieldKeys={baselineFieldKeys}
              writable={writable}
              t={t}
              onFieldPerm={onFieldPerm}
              onFieldBulk={onFieldBulk}
              onFieldWhen={onFieldWhen}
              onFieldWhenLint={onFieldWhenLint}
            />
          </td>
        </tr>
      )}
    </>
  );
}

/**
 * objectstack#29677 — the matrix's scroll pane is a size container, so the
 * field panel under an expanded object can be as wide as the pane shows
 * ({@link FIELD_PANEL}).
 */
const MATRIX_PANE = 'flex-1 @container';

/**
 * objectstack#29677 — the field panel under an expanded object (toolbar,
 * legend and sub-table): pinned at the expanded cell's own left inset (`pl-12`
 * on both hosts) while the matrix scrolls sideways, and no wider than the
 * pane shows less both insets. The field table needs four columns, not the
 * matrix's floor, so it never scrolls with the object columns: every Read and
 * Edit box stays in view and clickable at any scroll offset, and the field
 * name beside it stays readable.
 *
 * It replaces objectstack#26846's pinned name column. That column was the
 * table's flexible one, so it took all the width the floor left over (697 px
 * at a 1304 px matrix), and once pinned it covered both boxes from a scroll of
 * 80 px on; below 1304 px of pane the boxes could not be reached at all.
 */
const FIELD_PANEL = 'sticky start-12 max-w-[calc(100cqi-6rem)]';

/**
 * objectstack#27866 — the field sub-table's header cells: pinned to the top of
 * the scroll pane just under the matrix's header row (`h-9`), over an opaque
 * background, for as long as the sub-table is in view.
 */
const FIELD_HEAD_CELL = 'sticky top-9 z-[2] bg-background';

/**
 * The inherited look, shared by object and field boxes: grey with a dashed
 * edge, so a box that draws a grant the set inherits never reads as one the
 * set declares for that row.
 */
const INHERITED_BOX_CLASS =
  'border-dashed border-muted-foreground/60 data-[state=checked]:bg-muted-foreground/40 data-[state=checked]:text-foreground';

/**
 * objectstack#27010 — one boolean box of an object row, drawn from
 * {@link objectRuleCell}. A row without an entry of its own that draws the
 * `'*'` entry wears the inherited look (`data-object-rule="inherited"`) and says
 * so in its tooltip; a click writes an entry for the object that starts from
 * the drawn bits (`objectRuleSeed`).
 */
function ObjectRuleBox({
  objectName,
  action,
  checked,
  source,
  writable,
  t,
  onObjectPerm,
  className,
}: {
  objectName: string;
  action: { key: ObjectPermFlag; tip: string };
  checked: boolean;
  source: ObjectRuleCell['source'];
  writable: boolean;
  t: (key: string) => string;
  onObjectPerm: (objectName: string, action: ObjectPermFlag, value: boolean) => void;
  className?: string;
}) {
  const inherited = source === 'wildcard';
  return (
    <PermissionLockReasonControl>
      {(describedBy) => (
        <Checkbox
          checked={checked}
          disabled={!writable}
          onCheckedChange={(v) => onObjectPerm(objectName, action.key, !!v)}
          aria-label={`${objectName} ${action.tip}`}
          aria-describedby={describedBy}
          title={inherited ? t('perm.object.inherited.tip') : undefined}
          data-object-rule={source}
          className={cn(
            'disabled:pointer-events-none',
            className,
            // The Studio row's own class pins a checked border; the inherited one replaces it.
            inherited && [INHERITED_BOX_CLASS, 'data-[state=checked]:border-muted-foreground/60'],
          )}
        />
      )}
    </PermissionLockReasonControl>
  );
}

/**
 * objectstack#26597 — one Read or Edit box of a field row, drawn from
 * {@link fieldRuleCell}. A row without an entry draws the object grant in grey
 * with a dashed edge (`data-field-rule="inherited"`), so it never reads as a
 * rule the set declares; a rule bit the object row does not back carries an
 * amber ring and says why (`data-capped`).
 */
function FieldRuleBox({
  objectName,
  fieldName,
  bit,
  checked,
  inherited,
  capped,
  writable,
  t,
  onFieldPerm,
}: {
  objectName: string;
  fieldName: string;
  bit: 'readable' | 'editable';
  checked: boolean;
  inherited: boolean;
  capped: boolean;
  writable: boolean;
  t: (key: string) => string;
  onFieldPerm: (objectName: string, fieldName: string, action: keyof FieldPerm, value: boolean) => void;
}) {
  const title = inherited
    ? t('perm.field.inherited.tip')
    : capped
      ? t(bit === 'readable' ? 'perm.field.capped.read' : 'perm.field.capped.edit')
      : undefined;
  return (
    <PermissionLockReasonControl>
      {(describedBy) => (
        <Checkbox
          checked={checked}
          disabled={!writable}
          onCheckedChange={(v) => onFieldPerm(objectName, fieldName, bit, !!v)}
          aria-label={`${objectName}.${fieldName} ${bit}`}
          aria-describedby={describedBy}
          title={title}
          data-field-rule={inherited ? 'inherited' : 'rule'}
          data-capped={capped || undefined}
          className={cn(
            'disabled:pointer-events-none',
            inherited && INHERITED_BOX_CLASS,
            capped && 'ring-1 ring-amber-500/70 ring-offset-1',
          )}
        />
      )}
    </PermissionLockReasonControl>
  );
}

function FieldsSubTable({
  objectName,
  objectPerm,
  fields,
  fieldsState,
  baselineFieldKeys,
  writable,
  t,
  onFieldPerm,
  onFieldBulk,
  onFieldWhen,
  onFieldWhenLint,
}: {
  objectName: string;
  /** The object row this sub-table sits under: a field without an entry draws its grant. */
  objectPerm: ObjectPerm;
  fields: FieldSummary[] | undefined;
  fieldsState: Record<string, FieldPerm>;
  /** Field-entry keys of the last loaded/saved set: such a row stays while the draft clears it. */
  baselineFieldKeys: ReadonlySet<string>;
  writable: boolean;
  t: (key: string) => string;
  onFieldPerm: (objectName: string, fieldName: string, action: keyof FieldPerm, value: boolean) => void;
  onFieldBulk: (objectName: string, action: FieldBulkAction, fieldNames: string[]) => void;
  onFieldWhen: (objectName: string, fieldName: string, when: string) => void;
  onFieldWhenLint: (objectName: string, fieldName: string, issues: CelLintIssue[]) => void;
}) {
  // objectui#2600 B4 — filter fields and bulk-apply over the visible set, so
  // wide objects (dozens of fields) aren't two-checkboxes-at-a-time tedious.
  const [fieldFilter, setFieldFilter] = React.useState('');
  // objectstack#25866 — which rows have their row-condition editor open. A row
  // whose entry carries a `when` shows it as a chip either way; the editor
  // (the same CEL field as the RLS clauses, linted the same way) opens on
  // demand, so a wide object does not mount one per field.
  const [openWhen, setOpenWhen] = React.useState<Set<string>>(() => new Set());
  const toggleWhen = (key: string) =>
    setOpenWhen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  if (!fields) {
    return (
      <div className="text-xs text-muted-foreground flex items-center gap-2">
        <Loader2 className="h-3 w-3 animate-spin" /> {t('perm.field.loading')}
      </div>
    );
  }
  // objectstack#27404 — the rows OFFER the object's own fields. A column the
  // platform injects and hides (the `__search` companion,
  // `owning_business_unit_id`, `organization_id`) is left out, judged by the
  // Data rail's own predicate (`isStudioHiddenSystemField`, objectui#11780).
  // One the set already carries an entry for, in the draft or in the last
  // loaded/saved set, still draws as written (the objectui#13152 CONTROL), so
  // the bulk shortcuts never reach a bookkeeping column the admin cannot see.
  const offered = fields.filter(
    (f) =>
      !isStudioHiddenSystemField({ system: f.system, hidden: f.hidden }) ||
      fieldsState[`${objectName}.${f.name}`] !== undefined ||
      baselineFieldKeys.has(`${objectName}.${f.name}`),
  );
  if (offered.length === 0) {
    return <div className="text-xs text-muted-foreground">{t('perm.field.empty')}</div>;
  }
  const q = fieldFilter.trim().toLowerCase();
  const visible = q
    ? offered.filter((f) => f.name.toLowerCase().includes(q) || (f.label ?? '').toLowerCase().includes(q))
    : offered;
  const visibleNames = visible.map((f) => f.name);
  // objectstack#27866 — two offered fields may share a label (an authored
  // `owner` beside the platform's `owner_id`, both "Owner"); such a row draws
  // its API name as the distinguishing text rather than as a muted aside.
  const labelCounts = new Map<string, number>();
  for (const f of offered) {
    const l = (f.label ?? f.name).trim().toLowerCase();
    labelCounts.set(l, (labelCounts.get(l) ?? 0) + 1);
  }
  const sharesLabel = (f: FieldSummary) => (labelCounts.get((f.label ?? f.name).trim().toLowerCase()) ?? 0) > 1;
  return (
    <div className={cn('space-y-2', FIELD_PANEL)} data-testid={`perm-field-panel-${objectName}`}>
      {/* Field toolbar (B4): filter + bulk over the visible field set. The
          filter only appears once one-by-one would actually hurt. */}
      {/* objectstack#26846 — the count sits beside the filter it counts. At
          the far end of the row it sat past the visible edge whenever the
          matrix scrolled sideways (its floor is wider than the Studio
          content column at 1440 px). */}
      <div className="flex flex-wrap items-center gap-2">
        {offered.length > 6 && (
          <Input
            value={fieldFilter}
            onChange={(e) => setFieldFilter(e.target.value)}
            placeholder={t('perm.field.filter')}
            aria-label={t('perm.field.filter')}
            className="h-7 w-44 text-xs"
          />
        )}
        <span
          data-testid={`perm-field-count-${objectName}`}
          className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-muted-foreground"
        >
          {visible.length} / {offered.length}
        </span>
        {writable && (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-1.5 text-xs"
              disabled={visibleNames.length === 0}
              onClick={() => onFieldBulk(objectName, 'readable', visibleNames)}
            >
              {t('perm.field.bulk.readable')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-1.5 text-xs"
              disabled={visibleNames.length === 0}
              onClick={() => onFieldBulk(objectName, 'writable', visibleNames)}
            >
              {t('perm.field.bulk.writable')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-1.5 text-xs"
              disabled={visibleNames.length === 0}
              onClick={() => onFieldBulk(objectName, 'clear', visibleNames)}
            >
              {t('perm.field.bulk.clear')}
            </Button>
          </div>
        )}
      </div>
      {/* objectstack#26597 — what a grey box means, said once per sub-table. */}
      {visible.some((f) => fieldsState[`${objectName}.${f.name}`] === undefined) && (
        <p className="text-[11px] text-muted-foreground" data-testid={`perm-field-inherited-legend-${objectName}`}>
          {t('perm.field.inherited.legend')}
        </p>
      )}
      {visible.length === 0 ? (
        <div className="text-xs text-muted-foreground">{t('perm.field.filterEmpty')}</div>
      ) : (
        <table className="w-full text-xs">
          <thead data-testid={`perm-field-head-${objectName}`}>
            <tr className="text-muted-foreground">
              {/* objectstack#29677 — the whole panel stays in view while the
                  matrix scrolls sideways (FIELD_PANEL), so the name column
                  needs no pin of its own.
                  objectstack#27866 — the header pins under the matrix's own
                  (FIELD_HEAD_CELL), so a long field list scrolled into view is
                  labelled by its own columns, not by the object columns above. */}
              <th className={cn('text-start py-1 pe-2 font-medium', FIELD_HEAD_CELL)}>{t('perm.field.col.name')}</th>
              <th className={cn('px-2 py-1 font-medium w-16 text-center', FIELD_HEAD_CELL)} title={t('perm.field.read')}>{t('perm.field.read')}</th>
              <th className={cn('px-2 py-1 font-medium w-16 text-center', FIELD_HEAD_CELL)} title={t('perm.field.edit')}>{t('perm.field.edit')}</th>
              <th className={cn('px-2 py-1 font-medium text-start', FIELD_HEAD_CELL)} title={t('perm.field.when.tip')}>{t('perm.field.when')}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((f) => {
              const key = `${objectName}.${f.name}`;
              const entry: FieldPerm | undefined = fieldsState[key];
              const cell = fieldRuleCell(entry, objectPerm);
              const whenText = entry?.when ?? '';
              // An entry drawn with Read off (read as the runtime reads it,
              // `fieldRuleCell`) offers no condition: the spec refuses `when`
              // beside `readable: false`.
              const readOff = !cell.inherited && !cell.readable;
              const whenOpen = openWhen.has(key) && !readOff;
              return (
                <React.Fragment key={f.name}>
                  <tr className="border-t border-muted">
                    <td
                      className="py-1 pe-2"
                      data-testid={`perm-field-name-${objectName}-${f.name}`}
                      data-shared-label={sharesLabel(f) || undefined}
                    >
                      {f.label ?? f.name}
                      {f.label && (
                        <span
                          className={cn(
                            'ms-1 [unicode-bidi:isolate]',
                            sharesLabel(f) ? 'font-mono font-medium text-foreground' : 'text-muted-foreground',
                          )}
                        >
                          ({f.name})
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1 text-center">
                      <FieldRuleBox
                        objectName={objectName}
                        fieldName={f.name}
                        bit="readable"
                        checked={cell.readable}
                        inherited={cell.inherited}
                        capped={cell.readCapped}
                        writable={writable}
                        t={t}
                        onFieldPerm={onFieldPerm}
                      />
                    </td>
                    <td className="px-2 py-1 text-center">
                      <FieldRuleBox
                        objectName={objectName}
                        fieldName={f.name}
                        bit="editable"
                        checked={cell.editable}
                        inherited={cell.inherited}
                        capped={cell.editCapped}
                        writable={writable}
                        t={t}
                        onFieldPerm={onFieldPerm}
                      />
                    </td>
                    {/* objectstack#25866 — the row condition on the edit vote.
                        Read off shows no affordance: the spec refuses `when`
                        beside `readable: false`, and the cascade has cleared it. */}
                    <td className="px-2 py-1 text-start">
                      {readOff ? (
                        <span className="text-muted-foreground" title={t('perm.field.when.readOff')}>
                          —
                        </span>
                      ) : (
                        // A row with a condition keeps its chip live on a locked
                        // matrix, to read it: only the empty "add" is locked.
                        <PermissionLockReasonControl locked={whenText === ''} className="max-w-full">
                          {(describedBy) => (
                            <button
                              type="button"
                              disabled={!writable && whenText === ''}
                              aria-label={`${objectName}.${f.name} when`}
                              aria-describedby={describedBy}
                              aria-expanded={whenOpen}
                              title={whenText === '' ? t('perm.field.when.add') : t('perm.field.when.edit')}
                              onClick={() => toggleWhen(key)}
                              className={cn(
                                'inline-flex max-w-full items-center rounded px-1.5 py-0.5 text-start hover:bg-muted disabled:pointer-events-none disabled:opacity-50',
                                whenText === '' ? 'text-muted-foreground' : 'font-mono text-foreground',
                              )}
                            >
                              <span className="truncate">{whenText === '' ? t('perm.field.when.add') : whenText}</span>
                            </button>
                          )}
                        </PermissionLockReasonControl>
                      )}
                    </td>
                  </tr>
                  {whenOpen && (
                    <tr className="border-t border-muted bg-muted/10">
                      <td colSpan={4} className="px-2 py-2">
                        <CelPredicateField
                          id={`perm-when-${objectName}-${f.name}`}
                          label={t('perm.field.when.label')}
                          value={whenText}
                          disabled={!writable}
                          placeholder="status == 'draft'"
                          objectName={objectName}
                          // Every field, the left-out ones too: a condition may
                          // still name one, and lint must not call it unknown.
                          fieldNames={fields.map((x) => x.name)}
                          clause="check"
                          onLintChange={(issues) => onFieldWhenLint(objectName, f.name, issues)}
                          onChange={(v) => onFieldWhen(objectName, f.name, v)}
                          t={t}
                        />
                        <p className="mt-1 text-[11px] text-muted-foreground">{t('perm.field.when.tip')}</p>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
