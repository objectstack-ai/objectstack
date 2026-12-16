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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
} from '@object-ui/components';
import { ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import { registerUnsavedEdits } from '../../../chrome/unsavedEdits.js';
import { useShellSidebarExpandSlot } from '../../../layout/shellPageActionsSlot.js';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import { definitionOf, holderCountOf, isEditableSource } from '../positions/positionsModel.js';
import { PersonalExceptionsSection } from './exceptions/PersonalExceptionsSection.js';
import { SourceBadge } from '../positions/positionsUi.js';
import { ConfirmWriteDialog } from '../positions/ConfirmWriteDialog.js';
import { isWriteConflict, refusalSentence } from '../positions/positionWrites.js';
import { usePermissionSetsCopy, type PermissionSetsC } from './permissionSetsCopy.js';
import {
  anchorGuardOf,
  anchorsOf,
  definitionsDiffer,
  directHolderCountOf,
  highPrivilegeBitOfSet,
  isHighPrivilege,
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
import { deleteSet, readSetForWrite, writeSetLive } from './permissionSetWrites.js';

type TabId = 'objects' | 'system' | 'rules' | 'apps' | 'usage';
const TABS: TabId[] = ['objects', 'system', 'rules', 'apps', 'usage'];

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

function usageLine(set: ServedPermissionSetUsage, c: PermissionSetsC): string {
  const positions = (usedByPositionsOf(set) ?? []).length;
  const people = setHolderCountOf(set);
  const direct = directHolderCountOf(set);
  const guest = anchorsOf(set).includes('guest');
  let line =
    people === null || guest
      ? c('page.usagePositionsOnly', { positions })
      : c('page.usage', { positions, people });
  if (direct !== null && direct > 0) line += c('page.usageDirect', { n: direct });
  return line;
}

function UsageTab({ set }: { set: ServedPermissionSetUsage }): React.ReactElement {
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
  const { data, canWrite } = usePermissionSetsContext();
  const { c } = usePermissionSetsCopy();
  const navigate = useNavigate();
  const client = useMetadataClient();
  const sourceOf = useSourceOf();
  const { label: objectLabel } = useObjectLabels();
  const set = data.sets.find((s) => s.name === name);

  const base = React.useMemo<SetDefinition | null>(() => (set ? (definitionOf(set) as SetDefinition) : null), [set]);
  const [draft, setDraft] = React.useState<SetDefinition | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [dialog, setDialog] = React.useState<'edit' | 'similar' | 'template' | 'delete' | null>(null);
  // objectstack#41585 — the sidebar's expand button leads the crumb row while
  // the sidebar is collapsed; placing it keeps the shell's corner fallback
  // from covering the crumbs.
  const renderSidebarExpand = useShellSidebarExpandSlot();

  // A different set, or a re-read after a save, starts clean.
  React.useEffect(() => {
    setDraft(null);
    setSaveError(null);
  }, [base]);

  const current = draft ?? base;
  const dirty = !!(draft && base && definitionsDiffer(facetsOf(draft), facetsOf(base)));

  // Leaving the set drops the draft; its own tabs keep it.
  React.useEffect(() => {
    if (!dirty) return undefined;
    return registerUnsavedEdits(c('save.leave'), {
      keeps: (url) => url.pathname === paths.set || url.pathname.startsWith(`${paths.set}/`),
    });
  }, [dirty, c, paths.set]);

  if (data.loading) {
    return (
      <div className="space-y-3 p-4 sm:p-6" role="status" aria-label={c('list.loading')} data-testid="permission-set-page-loading">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-96 max-w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (!set || !current || !base) {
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
  const packageId = typeof set._packageId === 'string' && set._packageId ? set._packageId : null;
  const declared = data.declaredCapabilities;
  const onChange = editable ? (next: SetDefinition) => setDraft(next) : undefined;
  const used = usedByPositionsOf(set) ?? [];
  const people = setHolderCountOf(set);
  const direct = directHolderCountOf(set);

  const guard = dirty ? anchorGuardOf(current, anchorsOf(set), declared) : null;
  const becameHighBit = dirty && !isHighPrivilege(base, declared) ? highPrivilegeBitOfSet(current, declared) : null;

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
    }
  };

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
        } else {
          setSaveError(c('save.failed', { reason: refusalSentence(outcome.error) }));
        }
        return;
      }
      toast.success(c('save.saved'));
      await data.refresh();
    } catch (err) {
      setSaveError(c('save.failed', { reason: refusalSentence(err) }));
    } finally {
      setSaving(false);
    }
  }

  const readOnlyLine =
    source.kind === 'app'
      ? c(canWrite ? 'page.readOnlyApp' : 'page.readOnlyAppViewer', { app: source.app })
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
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <h1 className="text-lg font-semibold" data-testid="permission-set-page-title">
            {label}
          </h1>
          <SourceBadge source={source} testId="permission-set-source" />
          {isHighPrivilege(base, declared) && <HighPrivilegeTag />}
          <div className="ml-auto flex items-center gap-1.5">
            {canWrite && source.kind === 'app' && (
              <Button size="sm" variant="outline" onClick={() => setDialog('similar')} data-testid="permission-set-new-similar">
                {c('page.newSimilar')}
              </Button>
            )}
            {editable && (
              <>
                <Button size="sm" variant="outline" onClick={() => setDialog('edit')} data-testid="permission-set-edit">
                  {c('page.edit')}
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline" data-testid="permission-set-more">
                      {c('page.more')}
                      <ChevronDown className="ml-1 h-3.5 w-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setDialog('template')} data-testid="permission-set-template">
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
          {[typeof set.description === 'string' ? set.description.trim().replace(/[。.]+$/u, '') : '', usageLine(set, c)]
            .filter(Boolean)
            .join(' · ')}
        </p>
        <nav className="mt-3 flex gap-5 overflow-x-auto text-sm" data-testid="permission-set-tabs">
          {TABS.map((tab) => (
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
        {readOnlyLine && !rest.startsWith('usage') && (
          <div className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground" data-testid="permission-set-read-only-line">
            {readOnlyLine}
          </div>
        )}
        <Routes>
          <Route index element={<Navigate to={`${paths.set}/objects`} replace />} />
          <Route path="objects" element={<ObjectPermissionsTab definition={current} onChange={onChange} />} />
          <Route
            path="system"
            element={<SystemFunctionsTab definition={current} onChange={onChange} capabilities={capabilities} />}
          />
          <Route path="rules" element={<RecordRulesTab definition={current} onChange={onChange} />} />
          <Route path="apps" element={<AppVisibilityTab definition={current} onChange={onChange} />} />
          <Route path="usage" element={<UsageTab set={set} />} />
          <Route path="*" element={<Navigate to={`${paths.set}/objects`} replace />} />
        </Routes>
      </div>
      {editable && dirty && (
        <div
          className={cn(
            'sticky bottom-0 flex flex-wrap items-center gap-2 border-t px-4 py-2 text-sm sm:px-6',
            guard ? 'bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-200' : 'bg-muted',
          )}
          data-testid="permission-set-save-bar"
          role="region"
        >
          <span className="min-w-0 flex-1">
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
                {people === null ? c('save.dirtyNoCount') : c('save.dirty', { n: people })}
                {becameHighBit && (
                  <b className="ml-1 text-red-700 dark:text-red-300" data-testid="permission-set-became-high">
                    {c('save.becameHigh', { what: bitWords(becameHighBit, c, objectLabel) })}
                  </b>
                )}
              </>
            )}
            {saveError && (
              <span className="mt-1 block text-destructive" role="alert" data-testid="permission-set-save-error">
                {saveError}
              </span>
            )}
          </span>
          <Button size="sm" variant="outline" disabled={saving} onClick={() => setDraft(null)} data-testid="permission-set-discard">
            {c('save.discard')}
          </Button>
          {!guard && (
            <Button size="sm" disabled={saving} onClick={() => void save()} data-testid="permission-set-save">
              {saving ? c('save.saving') : c('save.save')}
            </Button>
          )}
        </div>
      )}
      {dialog === 'edit' && <EditSetDialog set={set} onClose={() => setDialog(null)} />}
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
        <ConfirmWriteDialog
          testId="permission-set-delete-confirm"
          title={c('delete.title', { label })}
          body={[
            used.length > 0
              ? c(people === null ? 'delete.usedNoCount' : 'delete.used', {
                  positions: used.map((p) => positionLabel(data.positionsByName, p)).join(c('delete.listSep')),
                  n: people ?? 0,
                })
              : c('delete.unused'),
            c('delete.final'),
          ].join('')}
          confirm={c('delete.confirm')}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const outcome = await deleteSet(client, set.name, packageId);
            if (outcome.kind === 'refused') return c('write.failed', { reason: refusalSentence(outcome.error) });
            toast.success(c('delete.done', { label }));
            await data.refresh();
            navigate(paths.list);
            return null;
          }}
        />
      )}
    </div>
  );
}
