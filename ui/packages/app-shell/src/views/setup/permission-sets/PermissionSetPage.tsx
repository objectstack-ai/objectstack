// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → permission sets: one set's page (objectstack#41280, mockup
 * `set:NAME:TAB`): the header — back to the list, the label, its source, the
 * 高权限 tag, a line of what uses it — the five tabs, each at its own address
 * below the set, and the save bar.
 *
 *  - An app's set (and the platform's) is read-only, with one line saying who
 *    maintains it; an app's set offers 新建相似, the server's clone door.
 *  - An own set, for a caller who may author, is edited in place: every tab
 *    edits one draft, kept across tabs; the save bar appears once it differs
 *    from what was read and says how many people a save reaches at once.
 *    Leaving the set with unsaved edits asks first (`chrome/unsavedEdits.ts`);
 *    moving between its tabs does not.
 *  - The high-privilege guard: a set 全体成员 or 访客 holds may not carry what
 *    that anchor's tier forbids. The verdict is the spec predicate's
 *    (`anchorGuardOf`); the bar then says why and offers no save. The server
 *    has no refusal of its own for this (a bound set's forbidden bits are
 *    dropped at resolve time, with a warning), so this guard is what keeps an
 *    administrator from saving a set that silently does less than it says.
 *  - A save reads the stored definition and its published pin first; if the
 *    definition moved since the page read it, nothing is written and the
 *    page re-reads (a concurrent edit), as the server's version pin also does.
 *
 * Nothing on this page opens Studio (epic ruling of 2026-12-14).
 *
 * objectstack#43413 — a set belongs to the environment, the people counted here
 * are the active organization's. Unless the environment is known to have one
 * organization, each count says so and the delete confirmation says that a holder
 * in another organization keeps the set from being deleted (`organizationScope.ts`).
 *
 * objectstack#41801 — an installed app's set offers a metadata author 「调整」:
 * the tabs edit the set in force, and a save sends it WHOLE to the server's
 * adjustment door (a dry run first, so the dialog says what widens and who
 * holds the set), which stores the difference. ⛔ No `permission_extension`
 * row is written through the generic item doors from here.
 */

import * as React from 'react';
import { Link, NavLink, Navigate, Route, Routes, useHref, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
} from '@object-ui/components';
import { ChevronDown } from 'lucide-react';
import { customizationPackageId } from '@objectstack/spec/browser-safe';
import { toast } from 'sonner';
import { confirmUnsavedLeave, registerUnsavedEdits } from '../../../chrome/unsavedEdits.js';
import { useShellSidebarExpandSlot } from '../../../layout/shellPageActionsSlot.js';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import { definitionOf, holderCountOf, isEditableSource } from '../positions/positionsModel.js';
import { AdministratorCapabilityNotice, carriesAdministratorCapability } from '@object-ui/fields';
import { PersonalExceptionsSection } from './exceptions/PersonalExceptionsSection.js';
import { HeaderAssistantGroup } from '../HeaderAssistantGroup.js';
import { SourceBadge } from '../positions/positionsUi.js';
import { HeldDeleteDialog } from '../positions/HeldDeleteDialog.js';
import { MEMBER_PAGE_SIZE, truncatedAnswer } from '../positions/members/membersModel.js';
import { GRANT_OBJECT, GRANT_SET_FIELD, exceptionRowsOf } from './exceptions/exceptionsModel.js';
import { joinSentences } from '../positions/PositionPage.js';
import { joinNames } from '../positions/setupAccessWords.js';
import { isWriteConflict, refusalSentence } from '../positions/positionWrites.js';
import { refusedForHierarchyScope, usePermissionSetsCopy, type PermissionSetsC } from './permissionSetsCopy.js';
import { useOneOrganization } from './organizationScope.js';
import { deleteReach } from './permissionSetDeleteCopy.js';
import {
  anchorGuardOf,
  anchorsOf,
  definitionsDiffer,
  directHolderCountOf,
  highPrivilegeBitOfSet,
  isHighPrivilege,
  mayBeHandedOut,
  permissionSetLabelOf,
  setHolderCountOf,
  usedByPositionsOf,
  type ServedPermissionSetUsage,
  type SetDefinition,
} from './permissionSetsModel.js';
import {
  HighPrivilegeTag,
  bitWords,
  positionLabel,
  useObjectLabels,
  usePermissionSetsContext,
  useSourceOf,
} from './permissionSetsUi.js';
import {
  AppVisibilityTab,
  ObjectPermissionsTab,
  RecordRulesTab,
  SystemFunctionsTab,
  type CapabilityRow,
} from './PermissionSetEditorTabs.js';
import { EditSetDialog, NewSetDialog } from './SetFormDialogs.js';
import { UpgradeNoticeBanner } from '../upgradeNotices/UpgradeNoticeBanner.js';
import { deleteSet, readSetForWrite, writeSetLive } from './permissionSetWrites.js';
import {
  adjustBaseOf,
  inForceDefinitionOf,
  adjustableContentOf,
  adjustedCountOf,
  adjustmentOf,
  appDefinitionOf,
  cellKey,
  changedCellsBetween,
  marksFromEdit,
  marksFromServed,
  setCarriesAdministratorCapability,
} from './permissionSetAdjustment.js';
import { refusedCellOf, submitAdjustment, type AdjustmentOutcome } from './permissionSetAdjustmentWrites.js';
import { useAdjustmentAdvisories } from '../useAdjustmentAdvisories.js';
import {
  AdjustmentLogTab,
  CompareWithAppDialog,
  RestoreAllDialog,
  SaveAdjustmentDialog,
  type AdjustView,
  type SaveCheck,
} from './permissionSetAdjustmentUi.js';

type TabId = 'objects' | 'system' | 'rules' | 'apps' | 'usage' | 'history';
const TABS: TabId[] = ['objects', 'system', 'rules', 'apps', 'usage'];
/** An app's set adds 「调整记录」 (objectstack#41801). */
const APP_SET_TABS: TabId[] = [...TABS, 'history'];

/** The facets the editor changes; label and description are the edit dialog's. */
const EDITED_KEYS = ['objects', 'fields', 'systemPermissions', 'tabPermissions', 'rowLevelSecurity'] as const;

function facetsOf(def: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of EDITED_KEYS) if (def[key] !== undefined) out[key] = def[key];
  return out;
}

/** The page's own addresses, absolute, read off the location (relative links resolve against the splat). */
export function setPaths(pathname: string, rest: string): { set: string; list: string } {
  const trimmed = pathname.replace(/\/+$/, '');
  const set = rest ? trimmed.slice(0, trimmed.length - rest.replace(/\/+$/, '').length).replace(/\/+$/, '') : trimmed;
  return { set, list: set.slice(0, set.lastIndexOf('/')) };
}

function usageLine(set: ServedPermissionSetUsage, c: PermissionSetsC, oneOrganization: boolean): string {
  const positions = c('page.countPositions', { count: (usedByPositionsOf(set) ?? []).length });
  const people = setHolderCountOf(set);
  const direct = directHolderCountOf(set);
  const guest = anchorsOf(set).includes('guest');
  let line =
    people === null || guest
      ? c('page.usagePositionsOnly', { positions })
      : c('page.usage', { positions, people: c('page.countPeople', { count: people }) });
  if (direct !== null && direct > 0) line += c('page.usageDirect', { n: direct });
  // The scope of the people the line just counted; a line with no such count has none to state.
  if (!oneOrganization && ((people !== null && !guest) || (direct !== null && direct > 0))) line += ` · ${c('page.usageHere')}`;
  return line;
}

function UsageTab({ set, oneOrganization }: { set: ServedPermissionSetUsage; oneOrganization: boolean }): React.ReactElement {
  const { data } = usePermissionSetsContext();
  const { c } = usePermissionSetsCopy();
  const { label: objectLabel } = useObjectLabels();
  const highBit = highPrivilegeBitOfSet(definitionOf(set), data.declaredCapabilities);
  const sourceOf = useSourceOf();
  const { pathname } = useLocation();
  const used = usedByPositionsOf(set) ?? [];
  // The positions pages sit beside this one in the access directory: `…/permission/NAME/usage` → `…/position/P`.
  const positionsBase = pathname.replace(/\/permission\/.*$/, '/position');
  return (
    <div className="space-y-2" data-testid="permission-set-usage">
      {!oneOrganization && (
        <p className="pb-2 text-sm text-muted-foreground" data-testid="permission-set-usage-scope">
          {c('usage.here')}
        </p>
      )}
      <h3 className="text-sm font-medium">{c('usage.positions', { n: used.length })}</h3>
      {used.length === 0 ? (
        <p className="text-sm text-muted-foreground">{c('usage.none')}</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table className="text-sm">
            <TableHeader>
              <TableRow>
                <TableHead>{c('usage.position')}</TableHead>
                <TableHead>{c('usage.source')}</TableHead>
                <TableHead>{c('usage.people')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {used.map((name) => {
                const position = data.positionsByName.get(name);
                const count = position ? holderCountOf(position) : null;
                return (
                  <TableRow key={name} data-position={name}>
                    <TableCell>
                      <Link to={`${positionsBase}/${encodeURIComponent(name)}`} className="text-primary hover:underline">
                        {positionLabel(data.positionsByName, name)}
                      </Link>
                    </TableCell>
                    <TableCell>{position ? <SourceBadge source={sourceOf.position(position)} /> : null}</TableCell>
                    <TableCell className="tabular-nums">{count === null ? '—' : count}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {/* objectstack#41281: the people the set is given to directly, not through a position. */}
      <div className="pt-4">
        <PersonalExceptionsSection
          setName={set.name}
          setLabel={permissionSetLabelOf(set)}
          packageId={typeof set._packageId === 'string' && set._packageId ? set._packageId : null}
          highPrivilege={highBit ? bitWords(highBit, c, objectLabel) : null}
          administrator={setCarriesAdministratorCapability(set)}
          onChanged={data.refresh}
        />
      </div>
    </div>
  );
}

export function PermissionSetPage(): React.ReactElement {
  const { name = '', '*': rest = '' } = useParams();
  const { pathname } = useLocation();
  const paths = setPaths(pathname, rest);
  // The set's address as a link carries it: `paths` leaves out the prefix the Console is served under.
  const setHref = useHref(paths.set);
  const { data, canWrite } = usePermissionSetsContext();
  const { c, locale } = usePermissionSetsCopy();
  const navigate = useNavigate();
  const client = useMetadataClient();
  const announceAdvisories = useAdjustmentAdvisories();
  const sourceOf = useSourceOf();
  const { label: objectLabel } = useObjectLabels();
  const set = data.sets.find((s) => s.name === name);
  const oneOrganization = useOneOrganization();
  const isAppSet = !!set && sourceOf.set(set).kind === 'app';
  const adjustment = React.useMemo(() => (set ? adjustmentOf(set) : null), [set]);

  // objectstack#41801 — 「调整」 mode.
  const [adjusting, setAdjusting] = React.useState(false);

  // An app's set is drawn as it is in force: the server's composition with the organization's
  // adjustment, or nothing where that adjustment cannot be applied (the set then grants nothing).
  const inForce = React.useMemo<SetDefinition | null>(
    () => (set ? (isAppSet ? inForceDefinitionOf(set, adjustment) : (definitionOf(set) as SetDefinition)) : null),
    [set, isAppSet, adjustment],
  );
  // 「调整」 edits the same definition, except where the adjustment cannot be applied: the edit
  // then starts from the app's set, so a save of it repairs the set.
  const base = React.useMemo<SetDefinition | null>(
    () => (set && isAppSet && adjusting && adjustment?.status === 'unreadable' ? adjustBaseOf(set, adjustment) : inForce),
    [set, isAppSet, adjusting, adjustment, inForce],
  );
  const appDefinition = React.useMemo(() => (set && isAppSet ? appDefinitionOf(set) : null), [set, isAppSet]);
  const [draft, setDraft] = React.useState<SetDefinition | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [dialog, setDialog] = React.useState<
    'edit' | 'similar' | 'template' | 'delete' | 'compare' | 'restoreAll' | 'adjustSave' | null
  >(null);
  // objectstack#41801 — the door's dry-run answer, and a refusal tied to one cell.
  const [saveCheck, setSaveCheck] = React.useState<SaveCheck | null>(null);
  const [refused, setRefused] = React.useState<AdjustView['refused']>(null);
  const [logKey, setLogKey] = React.useState(0);
  // objectstack#41585 — the sidebar's expand button leads the crumb row while
  // the sidebar is collapsed; placing it keeps the shell's corner fallback
  // from covering the crumbs.
  const renderSidebarExpand = useShellSidebarExpandSlot();

  // A different set, or a re-read after a save, starts clean.
  React.useEffect(() => {
    setDraft(null);
    setSaveError(null);
    setRefused(null);
  }, [base]);
  // Another set leaves 「调整」 mode.
  React.useEffect(() => setAdjusting(false), [name]);

  const current = draft ?? base;
  const dirty = !!(
    draft &&
    base &&
    (adjusting
      ? definitionsDiffer(adjustableContentOf(draft), adjustableContentOf(base))
      : definitionsDiffer(facetsOf(draft), facetsOf(base)))
  );

  // Leaving the set drops the draft; its own tabs keep it.
  React.useEffect(() => {
    if (!dirty) return undefined;
    return registerUnsavedEdits(c('save.leave'), {
      keeps: (url) => url.pathname === setHref || url.pathname.startsWith(`${setHref}/`),
    });
  }, [dirty, c, setHref]);

  if (data.loading) {
    return (
      <div className="space-y-3 p-4 sm:p-6" role="status" aria-label={c('list.loading')} data-testid="permission-set-page-loading">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-96 max-w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (!set || !current || !base || !inForce) {
    return (
      <div className="space-y-3 p-4 sm:p-6" data-testid="permission-set-page-not-found">
        <p className="text-sm">{data.error ?? c('page.notFound', { name })}</p>
        <Button asChild variant="outline" size="sm">
          <Link to={paths.list}>{c('page.back')}</Link>
        </Button>
      </div>
    );
  }

  const source = sourceOf.set(set);
  const editable = canWrite && isEditableSource(source);
  const label = permissionSetLabelOf(set);
  // The administrator's own words, in the direction they are written in.
  const description = typeof set.description === 'string' ? set.description.trim().replace(/[。.]+$/u, '') : '';
  const packageId = typeof set._packageId === 'string' && set._packageId ? set._packageId : null;
  const declared = data.declaredCapabilities;
  const canAdjust = canWrite && source.kind === 'app';
  const onChange = editable || (canAdjust && adjusting) ? (next: SetDefinition) => setDraft(next) : undefined;
  const adjustedCount = adjustedCountOf(adjustment);
  // The paired `.custom` package the set's adjustment row lives in: the served one, or the app's pair.
  const derivedPair = packageId ? customizationPackageId(packageId) : null;
  const pair = adjustment?.packageId ?? (derivedPair?.ok ? derivedPair.value : null);
  const adjustView: AdjustView | undefined =
    appDefinition && source.kind === 'app'
      ? {
          app: appDefinition,
          marks: adjusting ? marksFromEdit(appDefinition, current) : marksFromServed(adjustment),
          editing: adjusting && canAdjust,
          refused,
        }
      : undefined;
  const used = usedByPositionsOf(set) ?? [];
  const people = setHolderCountOf(set);
  const direct = directHolderCountOf(set);

  // The audience floor guards 「调整」 too (objectstack#42594): `current` is the composed set an
  // adjustment would store, the set the door's `audience_floor` judges. The door still decides,
  // and its refusal is worded in the UI's language below (a guest door's request the page cannot see).
  const guard = dirty ? anchorGuardOf(current, anchorsOf(set), declared) : null;
  const becameHighBit = dirty && !isHighPrivilege(inForce, declared) ? highPrivilegeBitOfSet(current, declared) : null;

  // This edit turns on the capability whose holder counts as an administrator: said before the save, never a block.
  const becameAdministrator =
    dirty && carriesAdministratorCapability(current.systemPermissions) && !carriesAdministratorCapability(inForce.systemPermissions);

  const capabilities: CapabilityRow[] = data.capabilities.map((cap) => ({
    name: cap.name,
    label: typeof cap.label === 'string' && cap.label ? cap.label : cap.name,
    description: typeof cap.description === 'string' ? cap.description : '',
    source: sourceOf.capability(cap),
  }));

  const tabLabel = (tab: TabId): string => {
    switch (tab) {
      case 'objects':
        return c('tab.objects');
      case 'system':
        return c('tab.system');
      case 'rules':
        return c('tab.rules');
      case 'apps':
        return c('tab.apps');
      case 'usage':
        // No count is a fact for this reader (the served exception count is null): name the tab, print no number.
        return direct === null ? c('tab.usageBare') : c('tab.usage', { n: used.length + direct });
      case 'history':
        return c('tab.history');
    }
  };
  const tabs = source.kind === 'app' ? APP_SET_TABS : TABS;

  const adjustTarget = { name: set.name, packageId };
  // [objectstack#41802] The set as a save would send it, unsaved, for the impact panel (S24, S26, R11).
  const impactSetOf = (edited: SetDefinition) => ({
    name: set.name,
    ...(packageId ? { package: packageId } : {}),
    content: adjustableContentOf(edited),
  });
  const doorFallback = (status: number) => c('write.failed', { reason: `HTTP ${status}` });

  /**
   * Each of these forms ends in a re-read of the catalog, and that re-read drops the draft. So the
   * question is asked here, while staying still means nothing was made or written
   * (objectstack#46994, objectstack#47734).
   */
  function openForm(as: 'edit' | 'similar' | 'template') {
    confirmUnsavedLeave(() => setDialog(as));
  }

  /** A refusal: the sentence in the save bar and, when it names a cell, beside that cell. */
  function showRefusal(outcome: Extract<AdjustmentOutcome, { kind: 'refused' }>) {
    const cell = refusedCellOf(outcome.path);
    const message = outcome.reason === 'audience_floor' ? audienceFloorSentence() : outcome.message;
    setRefused(cell ? { key: cellKey(cell.kind, cell.target, cell.cell), message } : null);
    setSaveError(c('write.failed', { reason: message }));
  }

  /** objectstack#42594 — the door's `audience_floor` refusal, in the UI's language, by the audience the set is bound to. */
  function audienceFloorSentence(): string {
    const anchors = set ? anchorsOf(set) : [];
    return c(anchors.includes('everyone') ? 'adj.audienceFloor.everyone' : anchors.includes('guest') ? 'adj.audienceFloor.guest' : 'adj.audienceFloor.publicPage');
  }

  /** 保存 in 「调整」 mode: ask the door what the save would do, then open the save dialog with its answer. */
  async function checkAdjustment() {
    if (!draft) return;
    setSaving(true);
    setSaveError(null);
    setRefused(null);
    try {
      const outcome = await submitAdjustment(adjustTarget, draft, { dryRun: true }, doorFallback);
      if (outcome.kind === 'refused') {
        showRefusal(outcome);
        return;
      }
      if (outcome.kind === 'saved' && outcome.outcome === 'unchanged') {
        setSaveError(c('adj.save.unchanged'));
        return;
      }
      setSaveCheck({ widened: outcome.widened, holders: outcome.holders });
      setDialog('adjustSave');
    } catch (err) {
      setSaveError(c('write.failed', { reason: refusalSentence(err) }));
    } finally {
      setSaving(false);
    }
  }

  /** The save itself; a widening the dry run did not see comes back as a confirm step in the same dialog. */
  async function saveAdjustment(note: string, confirmWidening: boolean): Promise<string | null> {
    if (!draft) return null;
    const outcome = await submitAdjustment(adjustTarget, draft, { note, confirmWidening }, doorFallback);
    if (outcome.kind === 'confirm') {
      setSaveCheck({ widened: outcome.widened, holders: outcome.holders });
      return outcome.message;
    }
    if (outcome.kind === 'refused') {
      showRefusal(outcome);
      return outcome.reason === 'audience_floor' ? audienceFloorSentence() : outcome.message;
    }
    // A toast of findings says the save landed, so it stands alone.
    if (outcome.outcome === 'deleted') toast.success(c('adj.restoreAll.done'));
    else if (!outcome.advisories) toast.success(c('adj.save.saved'));
    announceAdvisories('permission_extension', adjustTarget.name, outcome.advisories);
    setAdjusting(false);
    setLogKey((k) => k + 1);
    await data.refresh();
    return null;
  }

  /** 全部恢复: the app's own set, sent whole — the server deletes the row. The dialog is the confirmation. */
  async function restoreAll(): Promise<string | null> {
    if (!appDefinition) return null;
    const outcome = await submitAdjustment(adjustTarget, appDefinition, { confirmWidening: true }, doorFallback);
    if (outcome.kind !== 'saved') return outcome.message;
    toast.success(c('adj.restoreAll.done'));
    announceAdvisories('permission_extension', adjustTarget.name, outcome.advisories);
    setAdjusting(false);
    setDraft(null);
    setLogKey((k) => k + 1);
    await data.refresh();
    return null;
  }

  async function save() {
    if (!set || !base || !draft || guard) return;
    setSaving(true);
    setSaveError(null);
    try {
      const read = await readSetForWrite(client, set.name, packageId);
      if (!read) {
        setSaveError(c('page.notFound', { name: set.name }));
        return;
      }
      if (read.pendingDraft) {
        setSaveError(c('save.pendingDraft'));
        return;
      }
      // The definition moved since this page read it: someone else saved. Write nothing.
      if (definitionsDiffer(facetsOf(read.body), facetsOf(base))) {
        await data.refresh();
        setSaveError(c('save.conflict'));
        return;
      }
      const body: Record<string, unknown> = { ...read.body };
      for (const key of EDITED_KEYS) {
        if (draft[key] === undefined) delete body[key];
        else body[key] = draft[key];
      }
      const outcome = await writeSetLive(client, { name: set.name, packageId, body, pin: read.pin });
      if (outcome.kind === 'refused') {
        if (isWriteConflict(outcome.error)) {
          await data.refresh();
          setSaveError(c('save.conflict'));
        } else if (refusedForHierarchyScope(outcome.error)) {
          setSaveError(c('save.scopeNotEnforced'));
        } else {
          setSaveError(c('write.failed', { reason: refusalSentence(outcome.error) }));
        }
        return;
      }
      toast.success(c('save.saved'));
      await data.refresh();
    } catch (err) {
      setSaveError(c('write.failed', { reason: refusalSentence(err) }));
    } finally {
      setSaving(false);
    }
  }

  const readOnlyLine =
    source.kind === 'app'
      ? adjusting
        ? null
        : c(canWrite ? 'page.readOnlyApp' : 'page.readOnlyAppViewer', { app: source.app })
      : source.kind === 'platform'
        ? c('page.readOnlyPlatform')
        : null;

  return (
    <div className="flex h-full flex-col overflow-auto" data-testid="permission-set-page" data-set={set.name}>
      <div className="border-b px-4 pt-4 sm:px-6">
        <div className="flex items-center gap-2" data-testid="permission-set-page-crumb-row">
          {renderSidebarExpand?.()}
          <nav className="text-xs">
            <Link to={paths.list} className="text-primary hover:underline" data-testid="permission-set-page-crumb">
              {c('page.crumb')}
            </Link>
            <span className="text-muted-foreground"> /</span>
          </nav>
          <HeaderAssistantGroup className="ms-auto shrink-0" />
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <h1 className="text-lg font-semibold" data-testid="permission-set-page-title">
            {label}
          </h1>
          <SourceBadge source={source} testId="permission-set-source" />
          {adjustedCount > 0 && (
            <Badge
              variant="outline"
              className="border-transparent bg-violet-100 text-2xs font-normal text-violet-800 dark:bg-violet-950 dark:text-violet-200"
              data-testid="permission-set-adjusted-badge"
            >
              {c('list.adjusted', { n: adjustedCount })}
            </Badge>
          )}
          {isHighPrivilege(inForce, declared) && <HighPrivilegeTag />}
          <div className="ms-auto flex items-center gap-1.5">
            {canAdjust && !adjusting && (
              <Button size="sm" onClick={() => setAdjusting(true)} data-testid="permission-set-adjust">
                {c('adj.adjust')}
              </Button>
            )}
            {canAdjust && adjusting && !dirty && (
              <Button size="sm" variant="outline" onClick={() => setAdjusting(false)} data-testid="permission-set-adjust-done">
                {c('adj.done')}
              </Button>
            )}
            {canWrite && source.kind === 'app' && (
              <Button size="sm" variant="outline" onClick={() => openForm('similar')} data-testid="permission-set-new-similar">
                {c('page.newSimilar')}
              </Button>
            )}
            {editable && (
              <>
                <Button size="sm" variant="outline" onClick={() => openForm('edit')} data-testid="permission-set-edit">
                  {c('page.edit')}
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline" data-testid="permission-set-more">
                      {c('page.more')}
                      <ChevronDown className="ms-1 h-3.5 w-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => openForm('template')} data-testid="permission-set-template">
                      {c('page.template')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onSelect={() => setDialog('delete')}
                      data-testid="permission-set-delete"
                    >
                      {c('page.delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
          </div>
        </div>
        <p className="mt-1 text-sm text-muted-foreground" data-testid="permission-set-page-intro">
          {description && (
            <>
              <span dir="auto">{description}</span>
              {' · '}
            </>
          )}
          {source.kind === 'app' && adjustedCount > 0 && `${c('adj.intro', { app: source.app, n: adjustedCount })} · `}
          {usageLine(set, c, oneOrganization)}
        </p>
        {source.kind === 'app' && (adjustedCount > 0 || adjustment?.status === 'unreadable') && (
          <p className="mt-1 flex flex-wrap items-center gap-1 text-sm" data-testid="permission-set-adjusted-header">
            {adjustedCount > 0 && (
              <>
                <span className="text-violet-800 dark:text-violet-200">{c('adj.header', { count: adjustedCount })}</span>
                <span className="text-muted-foreground">·</span>
                <button
                  type="button"
                  className="text-primary hover:underline"
                  onClick={() => setDialog('compare')}
                  data-testid="permission-set-compare-open"
                >
                  {c('adj.compare.open')}
                </button>
              </>
            )}
            {canAdjust && (
              <>
                {adjustedCount > 0 && <span className="text-muted-foreground">·</span>}
                <button
                  type="button"
                  className="text-primary hover:underline"
                  onClick={() => setDialog('restoreAll')}
                  data-testid="permission-set-restore-all-open"
                >
                  {c('adj.restoreAll.open')}
                </button>
              </>
            )}
          </p>
        )}
        <nav className="mt-3 flex gap-5 overflow-x-auto text-sm" data-testid="permission-set-tabs">
          {tabs.map((tab) => (
            <NavLink
              key={tab}
              to={`${paths.set}/${tab}`}
              data-testid={`permission-set-tab-link-${tab}`}
              className={({ isActive }) =>
                cn(
                  'whitespace-nowrap border-b-2 pb-2',
                  isActive ? 'border-foreground font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
                )
              }
            >
              {tabLabel(tab)}
            </NavLink>
          ))}
        </nav>
      </div>
      <div className="flex-1 space-y-3 p-4 sm:p-6">
        {/* objectstack#41804 — the app's upgrade touched this set's adjustment. */}
        <UpgradeNoticeBanner type="permission_extension" name={set.name} enabled={canWrite && source.kind === 'app'} />
        {adjustment?.status === 'unreadable' && (
          <div className="rounded-md bg-danger-subtle px-3 py-2 text-sm text-danger-subtle-foreground" role="alert" data-testid="permission-set-adjustment-unreadable">
            {c('adj.unreadable', { reason: adjustment.reason ?? '' })}
          </div>
        )}
        {adjusting && source.kind === 'app' && !rest.startsWith('usage') && !rest.startsWith('history') && (
          <div
            className="rounded-md bg-success-subtle px-3 py-2 text-sm text-success-subtle-foreground"
            data-testid="permission-set-adjust-banner"
          >
            {c('adj.banner', { app: source.app })}
          </div>
        )}
        {readOnlyLine && !rest.startsWith('usage') && !rest.startsWith('history') && (
          <div className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground" data-testid="permission-set-read-only-line">
            {readOnlyLine}
          </div>
        )}
        <Routes>
          <Route index element={<Navigate to={`${paths.set}/objects`} replace />} />
          <Route path="objects" element={<ObjectPermissionsTab definition={current} onChange={onChange} adjust={adjustView} enforcedScopesOnly />} />
          <Route
            path="system"
            element={<SystemFunctionsTab definition={current} onChange={onChange} capabilities={capabilities} adjust={adjustView} />}
          />
          {/* Record access rules are never edited in an adjustment: the tab stays read-only. */}
          <Route path="rules" element={<RecordRulesTab definition={current} onChange={adjusting ? undefined : onChange} adjust={adjustView} />} />
          <Route path="apps" element={<AppVisibilityTab definition={current} onChange={onChange} adjust={adjustView} />} />
          <Route path="usage" element={<UsageTab set={set} oneOrganization={oneOrganization} />} />
          {source.kind === 'app' && appDefinition && (
            <Route path="history" element={<AdjustmentLogTab setName={set.name} pair={pair} refreshKey={logKey} />} />
          )}
          <Route path="*" element={<Navigate to={`${paths.set}/objects`} replace />} />
        </Routes>
      </div>
      {(editable || (canAdjust && adjusting)) && dirty && (
        <div
          className={cn(
            'sticky bottom-0 flex flex-wrap items-center gap-2 border-t px-4 py-2 text-sm sm:px-6',
            guard ? 'bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-200' : 'bg-muted',
          )}
          data-testid="permission-set-save-bar"
          role="region"
        >
          <span className="min-w-0 flex-1 basis-full sm:basis-0">
            {guard ? (
              <span data-testid="permission-set-save-blocked">
                {c(guard.anchor === 'everyone' ? 'save.blocked' : 'save.blockedGuest', {
                  reason: c(guard.anchor === 'everyone' ? 'guard.everyone' : 'guard.guest', {
                    what: bitWords(guard.bit, c, objectLabel),
                  }),
                })}
              </span>
            ) : (
              <>
                {people === null ? c('save.dirtyNoCount') : c(oneOrganization ? 'save.dirty' : 'save.dirtyHere', { count: people })}
                {becameHighBit && (
                  <b className="ms-1 [unicode-bidi:isolate] text-red-700 dark:text-red-300" data-testid="permission-set-became-high">
                    {c('save.becameHigh', { what: bitWords(becameHighBit, c, objectLabel) })}
                  </b>
                )}
                {becameAdministrator && <AdministratorCapabilityNotice className="mt-1.5" />}
              </>
            )}
            {saveError && (
              <span className="mt-1 block text-destructive" role="alert" data-testid="permission-set-save-error">
                {saveError}
              </span>
            )}
          </span>
          <Button
            size="sm"
            variant="outline"
            className="ms-auto"
            disabled={saving}
            onClick={() => {
              setDraft(null);
              setRefused(null);
              setSaveError(null);
            }}
            data-testid="permission-set-discard"
          >
            {c('save.discard')}
          </Button>
          {!guard && (
            <Button size="sm" disabled={saving} onClick={() => void (adjusting ? checkAdjustment() : save())} data-testid="permission-set-save">
              {saving ? c('write.working') : c('save.save')}
            </Button>
          )}
        </div>
      )}
      {dialog === 'edit' && <EditSetDialog set={set} onClose={() => setDialog(null)} />}
      {dialog === 'compare' && source.kind === 'app' && (
        <CompareWithAppDialog label={label} app={source.app} adjustment={adjustment} onClose={() => setDialog(null)} />
      )}
      {dialog === 'restoreAll' && (
        <RestoreAllDialog
          label={label}
          adjustment={adjustment}
          people={people}
          impactChange={appDefinition ? { permissionSet: impactSetOf(appDefinition) } : undefined}
          administrator={carriesAdministratorCapability(appDefinition?.systemPermissions) && !setCarriesAdministratorCapability(set)}
          onConfirm={restoreAll}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'adjustSave' && saveCheck && draft && (
        <SaveAdjustmentDialog
          label={label}
          changes={changedCellsBetween(base, draft)}
          check={saveCheck}
          usedBy={used}
          people={people}
          impactChange={{ permissionSet: impactSetOf(draft) }}
          onSave={saveAdjustment}
          onClose={() => setDialog(null)}
        />
      )}
      {(dialog === 'similar' || dialog === 'template') && (
        <NewSetDialog
          from={set.name}
          onClose={() => setDialog(null)}
          onCreated={(created) => {
            setDialog(null);
            navigate(`${paths.list}/${encodeURIComponent(created)}`);
          }}
        />
      )}
      {dialog === 'delete' && (
        <HeldDeleteDialog
          testId="permission-set-delete-confirm"
          title={c('delete.title', { label })}
          body={joinSentences(locale, [
            ...deleteReach(c, set, {
              positions: joinNames(used.map((p) => positionLabel(data.positionsByName, p)), c('delete.listSep')),
              oneOrganization,
            }),
            c('delete.final'),
          ])}
          confirm={c('delete.confirm')}
          object={GRANT_OBJECT}
          readRows={async (source, where) => {
            const res = await source.find(GRANT_OBJECT, { $filter: { [GRANT_SET_FIELD]: set.name, ...where }, $top: MEMBER_PAGE_SIZE });
            const all = exceptionRowsOf(res);
            // A grant naming no package is this set's only while no other set
            // carries the name: another set's grants are never removed here.
            const only = data.sets.filter((s) => s.name === set.name).length <= 1;
            const rows = all.filter((r) => r.permissionSetPackage === packageId || (r.permissionSetPackage === null && only));
            return { rows, truncated: truncatedAnswer(res, all.length) };
          }}
          heldOtherwise={async () => mayBeHandedOut(set, data.positions)}
          onClose={() => setDialog(null)}
          runDelete={async () => {
            const outcome = await deleteSet(client, set.name, packageId);
            return outcome.kind === 'refused' ? outcome : { kind: 'done' };
          }}
          onDone={async () => {
            toast.success(c('delete.done', { label }));
            await data.refresh();
            navigate(paths.list);
          }}
        />
      )}
    </div>
  );
}
