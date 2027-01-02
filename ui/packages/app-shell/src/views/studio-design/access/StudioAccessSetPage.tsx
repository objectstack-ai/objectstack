// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Studio → Access → one permission set of the open package (objectstack#41283,
 * mockup `set:<name>:<tab>`): the header (back to the list, the label, the
 * 高权限 tag, 未发布 while a draft is pending, its description and system
 * name), six tabs at `?tab=`, and the save bar.
 *
 *  - The four editor tabs are Setup's (objectstack#41280, U4): one editor, not
 *    a second implementation. Studio narrows only what it offers: 「添加对象」
 *    lists the package's closure (the publish gate's own rule, through
 *    `usePackageObjectClosure`) grouped as this package, its dependencies,
 *    then the platform and other objects, and 应用可见 lists the package's
 *    own apps.
 *  - 「建议给全体成员」 sits above the object permissions: the set's `isDefault`
 *    (ADR-0090 D5), an install-time suggestion an administrator accepts in
 *    Setup. It cannot be turned on while the set holds a bit the `everyone`
 *    anchor forbids, and an edit that gives a suggested set such a bit turns
 *    it off and says so — the runtime's verdict (`studioAccessModel.ts`).
 *  - 委派管理 is the set's `adminScope`, defined here only.
 *  - 使用情况 lists the package's own positions that name the set.
 *  - Saving writes the set's DRAFT, pinned to the draft the page read
 *    (`studioAccessWrites.ts`); the top bar's Publish makes it take effect.
 *    While a draft is pending the page shows it, says so, and offers
 *    「放弃草稿」 (asked first). Leaving the set with unsaved edits asks first; moving
 *    between its tabs does not.
 *  - A save refused because another author wrote first says so, drops the edit
 *    and reads the set again. The page stays on screen through that re-read
 *    (only a set's first read shows the skeleton), so the sentence is shown once
 *    and stays until the author edits or saves again.
 *  - Read-only (installed, declared in code, or a caller who may not author):
 *    the same page with no write control and one line saying why.
 *  - The tools every item page has (objectstack#45242): References, History and
 *    Source after the six tabs, ‹ › through the list, the draft review
 *    (`StudioAccessItemTools.tsx`), and a set's own: Explain access, "New
 *    similar", the suggested audiences, the rules as expressions and the
 *    fields' row conditions
 *    (`StudioAccessSetTools.tsx`). The assistant is told which set is open.
 *    Every one that edits edits the page's one
 *    buffer, so its save is a draft too; an unfinished record rule holds the
 *    save and says why.
 */

import * as React from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Skeleton,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@object-ui/components';
import { toast } from 'sonner';
import { useRegisterAssistantEditor } from '../../../assistant/assistantBus.js';
import { registerUnsavedEdits } from '../../../chrome/unsavedEdits.js';
import { useMetadataType } from '../../../providers/MetadataProvider.js';
import { t } from '../../metadata-admin/i18n.js';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import type { DraftPin } from '../../metadata-admin/draftVersionGuard.js';
import { sayWhatCameIn, useLiveClash } from '../../metadata-admin/LiveClashDialog.js';
import type { LiveDocument } from '../../metadata-admin/liveMerge.js';
import type { ServerDiagnostics } from '../../metadata-admin/draftVerdict.js';
import type { DraftChange } from '@object-ui/data-objectstack';
import { permissionObjectScopePackages } from '../../metadata-admin/permission-slice.js';
import { usePackageObjectClosure } from '../../metadata-admin/inspectors/objectPickerClosure.js';
import { hasPlatformObjectPrefix } from '@objectstack/spec/browser-safe';
import type { PackageObjectClosure } from '../../metadata-admin/inspectors/objectPickerClosure.js';
import {
  AppVisibilityTab,
  ObjectPermissionsTab,
  RecordRulesTab,
  SystemFunctionsTab,
  type CapabilityRow,
  type ObjectPickGroup,
} from '../../setup/permission-sets/PermissionSetEditorTabs.js';
import { usePermissionSetsCopy } from '../../setup/permission-sets/permissionSetsCopy.js';
import { definitionsDiffer, isHighPrivilege, type SetDefinition } from '../../setup/permission-sets/permissionSetsModel.js';
import {
  HighPrivilegeTag,
  ObjectDraftsContext,
  bitWords,
  useObjectLabels,
  useObjectRows,
} from '../../setup/permission-sets/permissionSetsUi.js';
import { ConfirmWriteDialog } from '../../setup/positions/ConfirmWriteDialog.js';
import { isWriteConflict, refusalSentence } from '../../setup/positions/positionWrites.js';
import type { PositionSource } from '../../setup/positions/positionsModel.js';
import {
  STUDIO_ACCESS_SET_PARAM,
  STUDIO_ACCESS_SET_TABS,
  studioAccessSetPath,
  studioAccessSetTabOf,
  studioAccessSetsPath,
  type StudioAccessSetTab,
  type StudioAccessToolAddress,
} from './studioAccessAddress.js';
import { sharingModelOf, type StudioOverviewSharingModel } from './studioAccessOverviewModel.js';
import { useStudioAccessCopy, type StudioAccessC } from './studioAccessCopy.js';
import {
  accessDescriptionOf,
  accessLabelOf,
  adminScopeOf,
  afterEdit,
  isSuggested,
  orderAccessItems,
  packagePositionsUsing,
  suggestionBlockOf,
  withAdminScope,
  withSuggestion,
  type AdminScopeDraft,
} from './studioAccessModel.js';
import { draftHeldTexts, useAccessTexts } from './studioAccessTexts.js';
import { StudioAccessTextsNote } from './StudioAccessTextsNote.js';
import { discardSetDraft, readSetForDraft, saveSetDraft } from './studioAccessWrites.js';
import {
  AccessDraftLine,
  AccessItemMenu,
  AccessItemPager,
  AccessToolPanel,
  AccessToolTabLinks,
  accessTabClass,
  isAiDraft,
  useAccessDraftReview,
  useAccessToolTabs,
} from './StudioAccessItemTools.js';
import { StudioAccessEnvironmentTools, keepingAccessScope } from './StudioAccessEnvironmentTools.js';
import { ObjectSharingNote, STUDIO_OBJECT_TOOLS } from './StudioAccessObjectTools.js';
import {
  AccessFieldCondition,
  AccessRuleExpressions,
  useSaveHold,
  AccessSuggestions,
  useAccessSetMenu,
} from './StudioAccessSetTools.js';
import { DraftChip, StudioAccessReadOnlyLine, type StudioAccessReadOnly } from './StudioAccessSetsSection.js';
import { useListedKey, useReadWithList, type StudioAccessItem, type StudioAccessSetsData } from './useStudioAccessSets.js';

/**
 * What the page holds of the set: the body it edits, the pin its next save carries, whether that body is a
 * draft, or the published set at its version (`live`), and which set it read (`of`) — a re-read of that same
 * set keeps the page on screen.
 */
type Loaded =
  | { kind: 'loading' }
  | {
      kind: 'read';
      of: string;
      body: SetDefinition;
      pin: DraftPin | null;
      fromDraft: boolean;
      live?: LiveDocument;
      changes: DraftChange[] | null;
      verdict?: ServerDiagnostics;
    }
  | { kind: 'missing' }
  | { kind: 'unreadable' }
  | { kind: 'failed'; reason: string };

const NO_BODY: Record<string, unknown> = {};

/** An object row as the closure reads it: its name, `isSystem` and `_packageId` as served. */
type ServedObject = { name: string; isSystem: boolean; packageId?: string; sharingModel: StudioOverviewSharingModel };

function servedObjectsOf(items: unknown): ServedObject[] {
  const out: ServedObject[] = [];
  for (const o of Array.isArray(items) ? items : []) {
    if (!o || typeof o.name !== 'string') continue;
    out.push({
      name: o.name,
      isSystem: o.isSystem === true,
      sharingModel: sharingModelOf(o),
      ...(typeof o._packageId === 'string' && o._packageId ? { packageId: o._packageId } : {}),
    });
  }
  return out;
}

/**
 * The groups 「添加对象」 lists the closure in (objectstack#42691), in this
 * order: the package's own objects, its dependencies' (transitively), then the
 * platform's and every other object the closure admits (system objects and
 * objects no package owns), which stay pickable. Whether an owner is a
 * dependency is asked of the closure itself, as a plain object of that owner,
 * so the dependency walk is not restated here. An owner spelled with a
 * platform prefix is no package (the registry's overlay rows carry one).
 */
function objectGroupsOf(
  packageId: string,
  objects: readonly ServedObject[],
  closure: PackageObjectClosure,
  c: StudioAccessC,
): (name: string) => ObjectPickGroup {
  const own: ObjectPickGroup = { rank: 0, label: c('obj.groupPackage') };
  const dependency: ObjectPickGroup = { rank: 1, label: c('obj.groupDependencies') };
  const platform: ObjectPickGroup = { rank: 2, label: c('obj.groupPlatform') };
  const owners = new Map<string, string>();
  const system = new Set<string>();
  for (const o of objects) {
    if (o.isSystem || hasPlatformObjectPrefix(o.name)) system.add(o.name);
    if (o.packageId) owners.set(o.name, o.packageId);
  }
  const dependsOn = new Map<string, boolean>();
  const isDependency = (owner: string): boolean => {
    if (owner === packageId || hasPlatformObjectPrefix(owner)) return false;
    let known = dependsOn.get(owner);
    if (known === undefined) {
      known = closure.admittedNames([{ name: owner, isSystem: false, packageId: owner }]).has(owner);
      dependsOn.set(owner, known);
    }
    return known;
  };
  return (name) => {
    const owner = owners.get(name);
    if (owner === packageId) return own;
    if (system.has(name) || !owner) return platform;
    return isDependency(owner) ? dependency : platform;
  };
}

export interface StudioAccessSetPageProps {
  packageId: string;
  name: string;
  data: StudioAccessSetsData;
  readOnlyReason: StudioAccessReadOnly;
  /** This deployment customized the set (an override in the base's pair). */
  customized: boolean;
  onDraftSaved?: () => void;
  /** Changes when the package is published. */
  publishNonce?: number;
}

/**
 * The pending object drafts a set of `packageId` may grant, the page's own reads laid over the object
 * registry: a new package is secured before its first publish, and a field added in a draft is listed.
 * Read again on a publish and when the registry's objects change. A read that fails lays nothing over.
 */
function usePackageObjectDrafts(packageId: string, publishNonce: number): readonly Record<string, any>[] {
  const client = useMetadataClient();
  const { items } = useMetadataType('object');
  const served = (Array.isArray(items) ? items : []).map((o) => o?.name).join();
  const [drafts, setDrafts] = React.useState<readonly Record<string, any>[]>([]);
  React.useEffect(() => {
    let cancelled = false;
    const read = async () => {
      const lists = await Promise.all(
        permissionObjectScopePackages(packageId).map((scope) =>
          client.withPreviewDrafts(true).list<Record<string, any>>('object', { packageId: scope }),
        ),
      );
      return lists.flat().filter((o) => o?._draft === true && typeof o.name === 'string');
    };
    read().then(
      (rows) => !cancelled && setDrafts(rows),
      () => !cancelled && setDrafts([]),
    );
    return () => {
      cancelled = true;
    };
  }, [client, packageId, served, publishNonce]);
  return drafts;
}

export function StudioAccessSetPage(props: StudioAccessSetPageProps): React.ReactElement {
  return (
    <ObjectDraftsContext.Provider value={usePackageObjectDrafts(props.packageId, props.publishNonce ?? 0)}>
      <AccessSetPage {...props} />
    </ObjectDraftsContext.Provider>
  );
}

function AccessSetPage({
  packageId,
  name,
  data,
  readOnlyReason,
  customized,
  onDraftSaved,
}: StudioAccessSetPageProps): React.ReactElement {
  const { c, locale } = useStudioAccessCopy();
  const { c: pc } = usePermissionSetsCopy();
  const client = useMetadataClient();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const tab = studioAccessSetTabOf(searchParams);
  const { label: objectLabel } = useObjectLabels();
  const { items: appItems } = useMetadataType('app');
  // The object rows: `useObjectLabels` keeps no owning package, and the closure reads
  // `_packageId` / `isSystem` (objectstack#42691: read off the labels, every object was unpackaged).
  const { rows: objectRows } = useObjectRows();
  const closure = usePackageObjectClosure(packageId);

  const [loaded, setLoaded] = React.useState<Loaded>({ kind: 'loading' });
  const [readNonce, setReadNonce] = React.useState(0);
  const [readOut, setReadOut] = React.useState(false);
  const [edit, setEdit] = React.useState<SetDefinition | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [dialog, setDialog] = React.useState<'edit' | 'admin' | 'discard' | null>(null);
  const clash = useLiveClash(locale);
  const tools = useAccessToolTabs();
  const review = useAccessDraftReview(client, { type: 'permission', name, packageId });
  const menu = useAccessSetMenu({
    packageId,
    name,
    offerNewSimilar: readOnlyReason === 'installed' || readOnlyReason === 'code',
  });

  // The set as its author stored it, and the pin of its next draft save; read
  // again after every write and every publish (the list's refresh key), but
  // never under an unsaved edit.
  const listed = data.sets.find((s) => s.name === name) ?? null;
  const listedKey = useListedKey(listed);
  const readOf = `${packageId}/${name}`;
  const base = loaded.kind === 'read' ? loaded.body : null;
  const current = edit ?? base;
  const canWrite = readOnlyReason === null;
  // objectstack#47973 — its name and description where a translation the package stores covers them.
  const [installs, setInstalls] = React.useState(0);
  // The next read leaves the names typed as they are: their translation was refused.
  const keepTexts = React.useRef(false);
  const texts = useAccessTexts({
    client,
    type: 'permission',
    name,
    packageId: canWrite && base ? packageId : null,
    doc: current ?? NO_BODY,
    reads: installs,
  });
  const dirty = !!(edit && base && definitionsDiffer(edit, base)) || texts.pending.size > 0;
  const { hold, judging } = useSaveHold(dirty ? current : null, loaded.kind === 'read' ? loaded.verdict : undefined, base);
  // The page takes no edit from here on, not only once the read below has started.
  const readAgain = React.useCallback(() => {
    setReadOut(true);
    setReadNonce((n) => n + 1);
  }, []);
  const { noteRead, behind } = useReadWithList(listedKey, dirty, readAgain);
  // Nor while a save is out: what is read after it replaces the edit it carried, and any made since.
  const reading = readOut || behind || saving;
  React.useEffect(() => {
    let cancelled = false;
    noteRead();
    // The first read of a set shows the skeleton. A re-read of the same set keeps the page, and any
    // sentence on it, on screen until the new read lands; nothing on it can be saved or edited meanwhile.
    setLoaded((prev) => (prev.kind === 'read' && prev.of === readOf ? prev : { kind: 'loading' }));
    setReadOut(true);
    readSetForDraft(client, name, packageId).then(
      (read) => {
        if (cancelled) return;
        setReadOut(false);
        if (read.kind === 'read') {
          setLoaded({
            kind: 'read',
            of: readOf,
            body: read.body as SetDefinition,
            pin: read.pin,
            fromDraft: read.fromDraft,
            live: read.live,
            changes: read.changes ?? null,
            verdict: read.verdict,
          });
        } else setLoaded(read);
      },
      (err: unknown) => {
        if (cancelled) return;
        setReadOut(false);
        setLoaded({ kind: 'failed', reason: refusalSentence(err) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [client, name, packageId, readOf, readNonce, noteRead]);

  // A re-read starts from what it read; a conflict's sentence stays until the next edit or save.
  // Before the browser takes its next event: a passive effect runs after the read is on screen, and
  // would drop an edit the author has already made over it (objectstack#45925).
  React.useLayoutEffect(() => {
    setEdit(null);
    if (!keepTexts.current) setInstalls((n) => n + 1);
    if (loaded.kind !== 'loading') keepTexts.current = false;
  }, [loaded]);

  const openLabel = typeof texts.shown.label === 'string' ? texts.shown.label : undefined;
  useRegisterAssistantEditor(current ? { type: 'permission', name, label: openLabel } : null);

  // Leaving the set drops the edit; its own tabs keep it.
  React.useEffect(() => {
    if (!dirty) return undefined;
    return registerUnsavedEdits(c('save.leave'), {
      // The browser's own path: the router's leaves out the prefix the Console is served under.
      keeps: (url) => url.pathname === window.location.pathname && url.searchParams.get(STUDIO_ACCESS_SET_PARAM) === name,
    });
  }, [dirty, c, name]);

  const declared = data.declaredCapabilities;
  const change = React.useCallback(
    (next: SetDefinition) => {
      const { definition, turnedOff } = afterEdit(next, declared);
      if (turnedOff) toast.message(c('suggest.turnedOff', { what: bitWords(turnedOff, pc, objectLabel) }));
      setSaveError(null);
      setEdit(definition);
    },
    [declared, c, pc, objectLabel],
  );
  const onChange = canWrite ? change : undefined;

  const listPath = studioAccessSetsPath(packageId);
  if (loaded.kind === 'loading' || (data.loading && !listed)) {
    return (
      <div className="space-y-3 p-4 sm:p-6" role="status" aria-label={c('loading')} data-testid="studio-access-set-loading">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-96 max-w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (loaded.kind !== 'read' || !current || !base) {
    const sentence =
      loaded.kind === 'unreadable'
        ? c('save.unreadable')
        : loaded.kind === 'failed'
          ? c('loadFailed', { reason: loaded.reason })
          : c('set.notFound', { name });
    return (
      <div className="space-y-3 p-4 sm:p-6" data-testid="studio-access-set-not-found">
        <p className="text-sm">{sentence}</p>
        <Button asChild variant="outline" size="sm">
          <Link to={listPath}>{c('set.back')}</Link>
        </Button>
      </div>
    );
  }

  const item: StudioAccessItem = { name, body: texts.shown, draft: loaded.fromDraft, published: listed?.published ?? true };
  // The header reads the list's (translated) label and description until the edit changes them;
  // the editor's buffer is the untranslated authored body, which is what a save writes.
  const editedText = !!edit && (edit.label !== base.label || edit.description !== base.description);
  const shown = !editedText && !texts.held && listed ? listed : item;
  const label = accessLabelOf(shown);
  const description = accessDescriptionOf(shown);
  const used = packagePositionsUsing(name, data.positions);
  const suggestionBlock = suggestionBlockOf(current, declared);
  const suggested = isSuggested(current);

  const appsOfPackage = new Set(
    (Array.isArray(appItems) ? appItems : [])
      .filter((a) => a && typeof a.name === 'string' && a._packageId === packageId)
      .map((a) => a.name as string),
  );
  const servedObjects = servedObjectsOf(objectRows);
  const admitted = closure ? closure.admittedNames(servedObjects) : null;
  const groupObject = closure ? objectGroupsOf(packageId, servedObjects, closure, c) : undefined;

  const capabilities: CapabilityRow[] = data.capabilities.map((cap) => {
    const owner = typeof cap._packageId === 'string' && cap._packageId ? cap._packageId : null;
    const source: PositionSource = owner ? { kind: 'app', app: owner } : { kind: 'platform' };
    return {
      name: cap.name,
      label: typeof cap.label === 'string' && cap.label ? cap.label : cap.name,
      description: typeof cap.description === 'string' ? cap.description : '',
      source,
    };
  });

  const tabLabel = (t: StudioAccessSetTab): string =>
    t === 'usage' ? c('tab.usage', { n: used.length }) : c(`tab.${t}` as const);

  async function save() {
    if (!dirty || !current || loaded.kind !== 'read' || reading) return;
    setSaving(true);
    setSaveError(null);
    const outcome = await saveSetDraft(client, { name, packageId, body: current, pin: loaded.pin, live: loaded.live, askClash: clash.ask });
    if (outcome.kind !== 'saved') setSaving(false);
    if (outcome.kind === 'undecided') return;
    if (outcome.kind === 'refused') {
      if (isWriteConflict(outcome.error)) {
        // The edit is dropped now, not when the re-read lands, so the sentence is shown once, in the
        // one place it stays until the author edits or saves again.
        setSaveError(c('save.conflict'));
        setEdit(null);
        texts.cancel();
        readAgain();
        await data.refresh();
      } else {
        setSaveError(c('save.failed', { reason: refusalSentence(outcome.error) }));
      }
      return;
    }
    try {
      await texts.saveBy((held, pending) => draftHeldTexts(client, held, pending), outcome.body);
      toast.success(c('save.saved'));
    } catch (err) {
      // The set's draft is in and is read below; the names typed stay, to be saved over it.
      keepTexts.current = true;
      setSaveError(c('save.failed', { reason: refusalSentence(err) }));
    }
    sayWhatCameIn('permission', current, outcome.body, locale);
    onDraftSaved?.();
    await data.refresh();
    setSaving(false);
    readAgain();
  }

  const neverPublished = listed ? !listed.published : false;
  async function discardDraft(): Promise<string | null> {
    const outcome = await discardSetDraft(client, name, packageId);
    if (outcome.kind === 'refused') return c('draft.discardFailed', { reason: refusalSentence(outcome.error) });
    toast.success(c('draft.discarded', { label }));
    onDraftSaved?.();
    await data.refresh();
    if (neverPublished) navigate(listPath);
    else readAgain();
    return null;
  }

  /**
   * The published set changed under the page. An unsaved edit goes, as the question said: the buffer
   * is the whole body from before the rollback, and saving it would write back what was rolled back.
   */
  async function rolledBack() {
    setEdit(null);
    texts.cancel();
    readAgain();
    onDraftSaved?.();
    await data.refresh();
  }

  const tabHref = (t: StudioAccessSetTab | StudioAccessToolAddress) =>
    keepingAccessScope(studioAccessSetPath(packageId, name, t), searchParams);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-auto" data-testid="studio-access-set-page" data-set={name}>
      <div className="border-b px-4 pt-4 sm:px-6">
        <nav className="text-xs">
          <Link to={listPath} className="text-primary hover:underline" data-testid="studio-access-set-crumb">
            {c('set.crumb')}
          </Link>
          <span className="text-muted-foreground"> /</span>
        </nav>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <h1 className="text-lg font-semibold" data-testid="studio-access-set-title">
            {label}
          </h1>
          {isHighPrivilege(current, declared) && <HighPrivilegeTag />}
          {loaded.fromDraft && <DraftChip />}
          <div className="ms-auto flex items-center gap-1.5">
            <AccessItemPager
              names={orderAccessItems(data.sets).map((s) => s.name)}
              current={name}
              hrefOf={(to) => keepingAccessScope(studioAccessSetPath(packageId, to), searchParams)}
            />
            {canWrite && (
              <Button size="sm" variant="outline" disabled={reading} onClick={() => setDialog('edit')} data-testid="studio-access-set-edit">
                {c('set.edit')}
              </Button>
            )}
            <AccessItemMenu>{menu.items}</AccessItemMenu>
          </div>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {description}
          {description ? ' · ' : ''}
          {c('set.systemName')} <span className="font-mono">{name}</span>
        </p>
        <nav className="mt-3 flex gap-5 overflow-x-auto text-sm" data-testid="studio-access-set-tabs">
          {STUDIO_ACCESS_SET_TABS.map((t) => {
            const active = tools.open === null && t === tab;
            return (
              <Link
                key={t}
                to={tabHref(t)}
                aria-current={active ? 'page' : undefined}
                data-testid={`studio-access-set-tab-${t}`}
                className={accessTabClass(active)}
              >
                {tabLabel(t)}
              </Link>
            );
          })}
          <AccessToolTabLinks tools={tools} hrefOf={tabHref} testIdPrefix="studio-access-set-tab" />
        </nav>
      </div>
      <div className="flex-1 space-y-3 p-4 sm:p-6" inert={reading} aria-busy={reading} data-testid="studio-access-set-body">
        <StudioAccessReadOnlyLine reason={readOnlyReason} />
        {customized && (
          <div className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground" data-testid="studio-access-set-customized-line">
            {c('set.customized')}
          </div>
        )}
        {loaded.fromDraft && (
          <AccessDraftLine
            text={c('draft.line')}
            ai={isAiDraft(loaded.changes)}
            onReview={review.ask}
            onDiscard={canWrite ? () => setDialog('discard') : undefined}
            testId="studio-access-set-draft-line"
            discardTestId="studio-access-set-discard-draft"
          />
        )}
        {menu.strip}
        {tools.open && (
          <AccessToolPanel
            open={tools.open}
            type="permission"
            name={name}
            packageId={packageId}
            body={current}
            dirty={dirty}
            onChange={onChange as ((next: Record<string, unknown>) => void) | undefined}
            onRolledBack={canWrite ? () => void rolledBack() : undefined}
            hrefOf={tabHref}
          />
        )}
        {!tools.open && tab === 'objects' && (
          <>
            <AccessSuggestions packageId={packageId} sets={data.sets} />
            <SuggestionRow
              on={suggested}
              block={suggestionBlock ? bitWords(suggestionBlock, pc, objectLabel) : null}
              onToggle={onChange && !suggestionBlock ? (on) => onChange(withSuggestion(current, on)) : undefined}
            />
            <ObjectPermissionsTab
              definition={current}
              onChange={onChange}
              offerObject={admitted ? (o) => admitted.has(o) : undefined}
              groupObject={groupObject}
              addObjectHint={closure ? c('obj.addHint') : undefined}
              unpublishedHint={c('draft')}
              tools={{
                ...STUDIO_OBJECT_TOOLS,
                rowNote: (object) => (
                  <ObjectSharingNote packageId={packageId} object={object} served={servedObjects.find((o) => o.name === object)} />
                ),
                conditionEditor: (target) => (
                  <AccessFieldCondition
                    key={`${target.object}.${target.field}`}
                    {...target}
                    definition={current}
                    onChange={onChange}
                  />
                ),
              }}
            />
          </>
        )}
        {!tools.open && tab === 'system' && <SystemFunctionsTab definition={current} onChange={onChange} capabilities={capabilities} />}
        {!tools.open && tab === 'rules' && (
          <div className="space-y-3">
            <RecordRulesTab definition={current} onChange={onChange} handWrittenHint={c('rules.handWritten')} />
            <AccessRuleExpressions
              definition={current}
              verdict={loaded.verdict}
              verdictBody={base}
              onChange={onChange}
            />
          </div>
        )}
        {!tools.open && tab === 'apps' && (
          <AppVisibilityTab definition={current} onChange={onChange} offerApp={(app) => appsOfPackage.has(app)} />
        )}
        {!tools.open && tab === 'admin' && (
          <DelegatedAdminTab
            scope={adminScopeOf(current)}
            setLabel={(set) => accessLabelOf(data.sets.find((s) => s.name === set) ?? { name: set, body: {} })}
            canWrite={canWrite}
            onEdit={() => setDialog('admin')}
            onRemove={() => onChange?.(withAdminScope(current, null))}
          />
        )}
        {!tools.open && tab === 'usage' && <UsageTab packageId={packageId} used={used} />}
        {!tools.open && <StudioAccessEnvironmentTools type="permission" name={name} packageId={packageId} label={label} />}
      </div>
      {canWrite && dirty && (
        <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t bg-muted px-4 py-2 text-sm sm:px-6" data-testid="studio-access-set-save-bar" role="region">
          <span className="min-w-0 flex-1">
            {c('save.dirty')}
            {saveError && (
              <span className="mt-1 block text-destructive" role="alert" data-testid="studio-access-set-save-error">
                {saveError}
              </span>
            )}
            {hold && (
              <span className="mt-1 block text-destructive" role="status" data-testid="studio-access-set-save-held">
                {hold}
              </span>
            )}
          </span>
          <Button size="sm" variant="outline" disabled={saving} onClick={() => { setEdit(null); texts.cancel(); }} data-testid="studio-access-set-discard">
            {c('save.discard')}
          </Button>
          <Button size="sm" disabled={reading || judging || hold !== null} onClick={() => void save()} data-testid="studio-access-set-save">
            {saving ? c('save.saving') : c('save.save')}
          </Button>
        </div>
      )}
      {!dirty && saveError && (
        <p className="px-4 pb-3 text-sm text-destructive sm:px-6" role="alert" data-testid="studio-access-set-save-error">
          {saveError}
        </p>
      )}
      {review.sheet}
      {clash.dialog}
      {menu.dialogs}
      {dialog === 'edit' && (
        <EditSetDialog
          // Opened before the texts are read, it starts over with them.
          key={texts.reading ? 'reading' : 'read'}
          closed={texts.closed}
          label={accessLabelOf(item)}
          description={accessDescriptionOf(item)}
          note={<StudioAccessTextsNote name={name} texts={texts} />}
          onClose={() => setDialog(null)}
          onDone={(nextLabel, nextDescription) => {
            const next: SetDefinition = { ...(texts.shown as SetDefinition), label: nextLabel };
            if (nextDescription) next.description = nextDescription;
            else delete next.description;
            change(texts.edit(current, next).doc as SetDefinition);
            setDialog(null);
          }}
        />
      )}
      {dialog === 'discard' && (
        <ConfirmWriteDialog
          title={c('draft.discard')}
          body={c(neverPublished ? 'draft.discardConfirmNew' : 'draft.discardConfirm', { label })}
          confirm={c('draft.discard')}
          onConfirm={discardDraft}
          onClose={() => setDialog(null)}
          testId="studio-access-discard-confirm"
        />
      )}
      {dialog === 'admin' && (
        <AdminScopeDialog
          scope={adminScopeOf(current)}
          sets={orderAccessItems(data.sets)}
          onClose={() => setDialog(null)}
          onDone={(scope) => {
            change(withAdminScope(current, scope));
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}

/** 「建议给全体成员」 (mockup pin 11): the switch, what it means, and why it is off-limits when it is. */
function SuggestionRow({
  on,
  block,
  onToggle,
}: {
  on: boolean;
  /** The words for the bit that blocks it, or `null`. */
  block: string | null;
  onToggle?: (on: boolean) => void;
}): React.ReactElement {
  const { c } = useStudioAccessCopy();
  return (
    <div className="flex items-start gap-3 rounded-md border px-3 py-2" data-testid="studio-access-suggest">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">{c('suggest.title')}</div>
        <div className="text-xs text-muted-foreground">{c('suggest.body')}</div>
        {block && (
          <div className="text-xs text-red-700 dark:text-red-300" data-testid="studio-access-suggest-blocked">
            {c('suggest.blocked', { what: block })}
          </div>
        )}
      </div>
      <Switch
        checked={on}
        disabled={!onToggle}
        onCheckedChange={(v) => onToggle?.(v === true)}
        aria-label={c('suggest.title')}
        data-testid="studio-access-suggest-switch"
      />
    </div>
  );
}

/** 委派管理 (mockup pin 14): the set's delegated-admin scope as stored, and the way to change it. */
function DelegatedAdminTab({
  scope,
  setLabel,
  canWrite,
  onEdit,
  onRemove,
}: {
  scope: AdminScopeDraft | null;
  setLabel: (name: string) => string;
  canWrite: boolean;
  onEdit: () => void;
  onRemove: () => void;
}): React.ReactElement {
  const { c, locale } = useStudioAccessCopy();
  if (!scope) {
    return (
      <div className="space-y-2" data-testid="studio-access-admin">
        <p className="text-sm text-muted-foreground" data-testid="studio-access-admin-none">
          {c('admin.none')}
        </p>
        {canWrite && (
          <Button size="sm" variant="outline" onClick={onEdit} data-testid="studio-access-admin-set">
            {c('admin.set')}
          </Button>
        )}
      </div>
    );
  }
  const unit = c(scope.includeSubtree ? 'admin.unitSubtree' : 'admin.unitOnly', { unit: scope.businessUnit });
  return (
    <div className="space-y-1.5 text-sm" data-testid="studio-access-admin">
      <p data-testid="studio-access-admin-line">{c('admin.line', { unit })}</p>
      {!scope.manageAssignments && <p className="text-muted-foreground">{c('admin.noAssignments')}</p>}
      <p className="text-muted-foreground">
        {scope.assignablePermissionSets.length === 0
          ? c('admin.assignNone')
          : c('admin.assign', { sets: scope.assignablePermissionSets.map(setLabel).join('、') })}
      </p>
      <p className="text-xs text-muted-foreground">{c('admin.hint')}</p>
      <div className="max-w-2xl rounded-md border p-3" data-testid="studio-access-admin-also-needs">
        <p className="text-xs font-medium">{t('perm.admin.companions.title', locale)}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t('perm.admin.companions.help', locale)}</p>
      </div>
      {canWrite && (
        <div className="flex gap-2 pt-1">
          <Button size="sm" variant="outline" onClick={onEdit} data-testid="studio-access-admin-change">
            {c('admin.change')}
          </Button>
          <Button size="sm" variant="ghost" onClick={onRemove} data-testid="studio-access-admin-remove">
            {c('admin.remove')}
          </Button>
        </div>
      )}
    </div>
  );
}

/** 使用情况 (mockup pin 15): the package's own positions that name the set; who holds it is Setup's. */
function UsageTab({ packageId, used }: { packageId: string; used: StudioAccessItem[] }): React.ReactElement {
  const { c } = useStudioAccessCopy();
  return (
    <div className="space-y-2" data-testid="studio-access-set-usage">
      <h3 className="text-sm font-medium">{c('usage.positions', { n: used.length })}</h3>
      {used.length === 0 ? (
        <p className="text-sm text-muted-foreground">{c('usage.none')}</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table className="text-sm">
            <TableHeader>
              <TableRow>
                <TableHead>{c('usage.position')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {used.map((p) => (
                <TableRow key={p.name} data-position={p.name} data-package={packageId}>
                  <TableCell>{accessLabelOf(p)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{c('usage.hint')}</p>
    </div>
  );
}

/** 编辑权限集 (mockup `editSet`): name and description, kept in the page's edit until it is saved. */
function EditSetDialog({
  closed,
  label,
  description,
  note,
  onClose,
  onDone,
}: {
  /** No name can be typed: its stored translations are not read. */
  closed: boolean;
  label: string;
  description: string;
  note: React.ReactNode;
  onClose: () => void;
  onDone: (label: string, description: string) => void;
}): React.ReactElement {
  const { c } = useStudioAccessCopy();
  const [nextLabel, setNextLabel] = React.useState(label);
  const [nextDescription, setNextDescription] = React.useState(description);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="studio-access-set-edit-dialog">
        <DialogHeader>
          <DialogTitle>{c('edit.title')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          {note}
          <div className="space-y-1">
            <Label htmlFor="studio-access-edit-label">{c('new.name')}</Label>
            <Input id="studio-access-edit-label" value={nextLabel} disabled={closed} onChange={(e) => setNextLabel(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="studio-access-edit-description">{c('new.description')}</Label>
            <Input id="studio-access-edit-description" value={nextDescription} disabled={closed} onChange={(e) => setNextDescription(e.target.value)} />
          </div>
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>
            {c('new.cancel')}
          </Button>
          <Button
            size="sm"
            disabled={closed}
            data-testid="studio-access-set-edit-done"
            onClick={() => {
              if (!nextLabel.trim()) {
                setError(c('new.nameRequired'));
                return;
              }
              onDone(nextLabel.trim(), nextDescription.trim());
            }}
          >
            {c('admin.done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The delegated-admin scope's editor: the spec's current keys, the package's own sets offered for hand-out. */
function AdminScopeDialog({
  scope,
  sets,
  onClose,
  onDone,
}: {
  scope: AdminScopeDraft | null;
  sets: StudioAccessItem[];
  onClose: () => void;
  onDone: (scope: AdminScopeDraft) => void;
}): React.ReactElement {
  const { c } = useStudioAccessCopy();
  const [draft, setDraft] = React.useState<AdminScopeDraft>(
    scope ?? { businessUnit: '', includeSubtree: true, manageAssignments: true, assignablePermissionSets: [] },
  );
  const [error, setError] = React.useState<string | null>(null);
  const toggleSet = (name: string, on: boolean) =>
    setDraft((d) => ({
      ...d,
      assignablePermissionSets: on ? [...d.assignablePermissionSets, name] : d.assignablePermissionSets.filter((s) => s !== name),
    }));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="studio-access-admin-dialog">
        <DialogHeader>
          <DialogTitle>{c('admin.dialogTitle')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="space-y-1">
            <Label htmlFor="studio-access-admin-unit">{c('admin.unit')}</Label>
            <Input
              id="studio-access-admin-unit"
              className="font-mono"
              value={draft.businessUnit}
              onChange={(e) => setDraft((d) => ({ ...d, businessUnit: e.target.value }))}
              data-testid="studio-access-admin-unit"
            />
            <p className="text-xs text-muted-foreground">{c('admin.unitHint')}</p>
          </div>
          <label className="flex items-center gap-2">
            <Checkbox checked={draft.includeSubtree} onCheckedChange={(v) => setDraft((d) => ({ ...d, includeSubtree: v === true }))} />
            {c('admin.subtree')}
          </label>
          <label className="flex items-center gap-2">
            <Checkbox
              checked={draft.manageAssignments}
              onCheckedChange={(v) => setDraft((d) => ({ ...d, manageAssignments: v === true }))}
              data-testid="studio-access-admin-manage"
            />
            {c('admin.manage')}
          </label>
          <div className="space-y-1">
            <div className="font-medium">{c('admin.sets')}</div>
            <p className="text-xs text-muted-foreground">{c('admin.setsHint')}</p>
            <div className="max-h-48 space-y-1 overflow-auto rounded-md border p-2">
              {sets.map((s) => (
                <label key={s.name} className="flex items-center gap-2" data-set={s.name}>
                  <Checkbox
                    checked={draft.assignablePermissionSets.includes(s.name)}
                    onCheckedChange={(v) => toggleSet(s.name, v === true)}
                  />
                  {accessLabelOf(s)}
                </label>
              ))}
            </div>
          </div>
          {error && (
            <p className="text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>
            {c('admin.cancel')}
          </Button>
          <Button
            size="sm"
            data-testid="studio-access-admin-done"
            onClick={() => {
              if (!draft.businessUnit.trim()) {
                setError(c('admin.unitRequired'));
                return;
              }
              onDone({ ...draft, businessUnit: draft.businessUnit.trim() });
            }}
          >
            {c('admin.done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

