// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Studio → Access → one position of the open package (objectstack#41283,
 * mockup `pos:<name>:def` and `pos:<name>:what`): the header (back to the
 * list, the label, 未发布 while a draft is pending, its description and
 * system name) and two tabs at `?tab=`.
 *
 *  - 定义: the name, the description, 允许代理 (`delegatable`) and the
 *    default permission sets (`permissionSets`), picked from the package's
 *    own sets. Saving writes the position's DRAFT, pinned to the draft the
 *    page read (`studioAccessWrites.ts`); the top bar's Publish makes it take
 *    effect. No members: who holds a position is each company's data, in
 *    Setup.
 *  - 能做什么: a read-only preview from the server
 *    (`describePositionObjectAccess`, objectstack#41279), widened with what
 *    every member has (`includeEveryone`), listing the objects the
 *    position's own sets reach (`ownObjects`). ⛔ No client-side union of
 *    sets: each row is the server's merged verdict.
 *    The server reads the position in force, so a pending draft or a
 *    never-published position is said in one line, and so is a deployment's
 *    customization, which that read includes.
 *  - Read-only arms are the set page's: the same page with no write control
 *    and one line saying why.
 *  - The tools every item page has (objectstack#45242), as on the set's page
 *    (`StudioAccessItemTools.tsx`). Delete, in the ⋯ menu, removes the
 *    published position and its pending draft: it takes effect at once, and its
 *    question says so.
 *  - The assistant is told which position is open.
 */

import * as React from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenuItem,
  Input,
  Label,
  Skeleton,
  Switch,
} from '@object-ui/components';
import { useAdapter } from '@object-ui/react';
import type { DraftChange, ObjectStackAdapter } from '@object-ui/data-objectstack';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useRegisterAssistantEditor } from '../../../assistant/assistantBus.js';
import { registerUnsavedEdits } from '../../../chrome/unsavedEdits.js';
import { useMetadataType } from '../../../providers/MetadataProvider.js';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import { t as say, tFormat, translateMetadataType } from '../../metadata-admin/i18n.js';
import type { DraftPin } from '../../metadata-admin/draftVersionGuard.js';
import { sayWhatCameIn, useLiveClash } from '../../metadata-admin/LiveClashDialog.js';
import type { LiveDocument } from '../../metadata-admin/liveMerge.js';
import { definitionsDiffer, isHighPrivilege } from '../../setup/permission-sets/permissionSetsModel.js';
import { HighPrivilegeTag } from '../../setup/permission-sets/permissionSetsUi.js';
import { ConfirmWriteDialog } from '../../setup/positions/ConfirmWriteDialog.js';
import { WhatTable } from '../../setup/positions/PositionWhatTab.js';
import { failureText, httpStatusOf, type PositionObjectAccessAnswer } from '../../setup/positions/positionWhat.js';
import { isWriteConflict, refusalSentence } from '../../setup/positions/positionWrites.js';
import {
  STUDIO_ACCESS_POSITION_PARAM,
  STUDIO_ACCESS_POSITION_TABS,
  studioAccessPositionPath,
  studioAccessPositionTabOf,
  studioAccessPositionsPath,
  studioAccessSetPath,
  type StudioAccessPositionTab,
  type StudioAccessToolAddress,
} from './studioAccessAddress.js';
import { useStudioAccessCopy } from './studioAccessCopy.js';
import {
  accessDescriptionOf,
  accessLabelOf,
  isDelegatable,
  orderAccessItems,
  positionSetNames,
  withDelegatable,
  withPositionSets,
  withPositionText,
} from './studioAccessModel.js';
import { draftHeldTexts, useAccessTexts } from './studioAccessTexts.js';
import { StudioAccessTextsNote } from './StudioAccessTextsNote.js';
import { deleteAccessItem, discardSetDraft, readSetForDraft, saveSetDraft } from './studioAccessWrites.js';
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
import { DraftChip, StudioAccessReadOnlyLine, type StudioAccessReadOnly } from './StudioAccessSetsSection.js';
import { useListedKey, useReadWithList, type StudioAccessItem, type StudioAccessSetsData } from './useStudioAccessSets.js';

type Body = Record<string, unknown>;
const NO_BODY: Body = {};

type Loaded =
  | { kind: 'loading' }
  | { kind: 'read'; body: Body; pin: DraftPin | null; fromDraft: boolean; live?: LiveDocument; changes?: DraftChange[] | null; removable?: boolean }
  | { kind: 'missing' }
  | { kind: 'unreadable' }
  | { kind: 'failed'; reason: string };

export interface StudioAccessPositionPageProps {
  packageId: string;
  name: string;
  data: StudioAccessSetsData;
  readOnlyReason: StudioAccessReadOnly;
  /** This deployment customized the position (an override in the base's pair). */
  customized: boolean;
  /** Bumped by the top bar's Publish: the preview reads again. */
  publishNonce?: number;
  onDraftSaved?: () => void;
}

export function StudioAccessPositionPage({
  packageId,
  name,
  data,
  readOnlyReason,
  customized,
  publishNonce = 0,
  onDraftSaved,
}: StudioAccessPositionPageProps): React.ReactElement {
  const { c, locale } = useStudioAccessCopy();
  const client = useMetadataClient();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const tab = studioAccessPositionTabOf(searchParams);

  const [loaded, setLoaded] = React.useState<Loaded>({ kind: 'loading' });
  const [readNonce, setReadNonce] = React.useState(0);
  const [edit, setEdit] = React.useState<Body | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [dialog, setDialog] = React.useState<'pick' | 'discard' | 'delete' | null>(null);
  const clash = useLiveClash(locale);
  const tools = useAccessToolTabs();
  const review = useAccessDraftReview(client, { type: 'position', name, packageId });

  const listed = data.positions.find((p) => p.name === name) ?? null;
  const listedKey = useListedKey(listed);
  const base = loaded.kind === 'read' ? loaded.body : null;
  const current = edit ?? base;
  const canWrite = readOnlyReason === null;
  // objectstack#47973 — its name and description where a translation the package stores covers them.
  const [installs, setInstalls] = React.useState(0);
  // The next read leaves the names typed as they are: their translation was refused.
  const keepTexts = React.useRef(false);
  const texts = useAccessTexts({
    client,
    type: 'position',
    name,
    packageId: canWrite && base ? packageId : null,
    doc: current ?? NO_BODY,
    reads: installs,
  });
  const dirty = !!(edit && base && definitionsDiffer(edit, base)) || texts.pending.size > 0;
  // The page takes no edit from here on, not only once the read below has started.
  const readAgain = React.useCallback(() => {
    setLoaded({ kind: 'loading' });
    setReadNonce((n) => n + 1);
  }, []);
  const { noteRead, behind } = useReadWithList(listedKey, dirty, readAgain);
  React.useEffect(() => {
    let cancelled = false;
    noteRead();
    setLoaded({ kind: 'loading' });
    readSetForDraft(client, name, packageId, 'position').then(
      (read) => {
        if (!cancelled) setLoaded(read);
      },
      (err: unknown) => {
        if (!cancelled) setLoaded({ kind: 'failed', reason: refusalSentence(err) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [client, name, packageId, readNonce, noteRead]);

  // Before the browser takes its next event, so it drops no edit made over what was just read.
  React.useLayoutEffect(() => {
    setEdit(null);
    if (!keepTexts.current) setInstalls((n) => n + 1);
    if (loaded.kind !== 'loading') keepTexts.current = false;
  }, [loaded]);

  React.useEffect(() => {
    if (!dirty) return undefined;
    return registerUnsavedEdits(c('save.leave'), {
      // The browser's own path: the router's leaves out the prefix the Console is served under.
      keeps: (url) => url.pathname === window.location.pathname && url.searchParams.get(STUDIO_ACCESS_POSITION_PARAM) === name,
    });
  }, [dirty, c, name]);

  const openLabel = typeof texts.shown.label === 'string' ? texts.shown.label : undefined;
  useRegisterAssistantEditor(current ? { type: 'position', name, label: openLabel } : null);

  const change = React.useCallback((next: Body) => {
    setSaveError(null);
    setEdit(next);
  }, []);

  const listPath = studioAccessPositionsPath(packageId);
  if (loaded.kind === 'loading' || behind || (data.loading && !listed)) {
    return (
      <div className="space-y-3 p-4 sm:p-6" role="status" aria-label={c('loading')} data-testid="studio-access-position-loading">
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
          ? c('pos.loadFailed', { reason: loaded.reason })
          : c('pos.notFound', { name });
    return (
      <div className="space-y-3 p-4 sm:p-6" data-testid="studio-access-position-not-found">
        <p className="text-sm">{sentence}</p>
        <Button asChild variant="outline" size="sm">
          <Link to={listPath}>{c('pos.back')}</Link>
        </Button>
      </div>
    );
  }

  const item: StudioAccessItem = { name, body: texts.shown, draft: loaded.fromDraft, published: listed?.published ?? true };
  // The header reads the list's (translated) text until the edit changes it.
  const editedText = !!edit && (edit.label !== base.label || edit.description !== base.description);
  const shown = !editedText && !texts.held && listed ? listed : item;
  const label = accessLabelOf(shown);
  const description = accessDescriptionOf(shown);
  const neverPublished = listed ? !listed.published : false;

  async function save() {
    if (!dirty || !current || loaded.kind !== 'read') return;
    setSaving(true);
    setSaveError(null);
    const outcome = await saveSetDraft(client, { name, packageId, body: current, pin: loaded.pin, type: 'position', live: loaded.live, askClash: clash.ask });
    if (outcome.kind !== 'saved') setSaving(false);
    if (outcome.kind === 'undecided') return;
    if (outcome.kind === 'refused') {
      if (isWriteConflict(outcome.error)) {
        setSaveError(c('pos.conflict'));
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
      // The position's draft is in and is read below; the names typed stay, to be saved over it.
      keepTexts.current = true;
      setSaveError(c('save.failed', { reason: refusalSentence(err) }));
    }
    sayWhatCameIn('position', current, outcome.body, locale);
    onDraftSaved?.();
    await data.refresh();
    setSaving(false);
    readAgain();
  }

  async function discardDraft(): Promise<string | null> {
    const outcome = await discardSetDraft(client, name, packageId, 'position');
    if (outcome.kind === 'refused') return c('draft.discardFailed', { reason: refusalSentence(outcome.error) });
    toast.success(c('draft.discarded', { label }));
    onDraftSaved?.();
    await data.refresh();
    if (neverPublished) navigate(listPath);
    else readAgain();
    return null;
  }

  async function deletePosition(): Promise<string | null> {
    if (loaded.kind !== 'read') return null;
    const outcome = await deleteAccessItem(client, name, packageId, 'position');
    if (outcome.kind === 'refused') return c('pos.deleteFailed', { reason: refusalSentence(outcome.error) });
    toast.success(c('pos.deleted', { label }));
    // After the delete, never before: a refused delete keeps the draft. A draft that outlived its
    // position would make it again at the next publish.
    if (loaded.fromDraft) {
      const dropped = await discardSetDraft(client, name, packageId, 'position');
      if (dropped.kind === 'refused') toast.error(c('draft.discardFailed', { reason: refusalSentence(dropped.error) }));
    }
    onDraftSaved?.();
    await data.refresh();
    navigate(listPath);
    return null;
  }

  /**
   * The published position changed under the page. An unsaved edit goes, as the question said: the buffer
   * is the whole body from before the rollback, and saving it would write back what was rolled back.
   */
  async function rolledBack() {
    setEdit(null);
    texts.cancel();
    readAgain();
    onDraftSaved?.();
    await data.refresh();
  }

  const tabHref = (t: StudioAccessPositionTab | StudioAccessToolAddress) =>
    keepingAccessScope(studioAccessPositionPath(packageId, name, t), searchParams);
  const tabLabel = (t: StudioAccessPositionTab): string => (t === 'what' ? c('pos.tabWhat') : c('pos.tabDefinition'));

  return (
    <div className="flex h-full min-h-0 flex-col overflow-auto" data-testid="studio-access-position-page" data-position={name}>
      <div className="border-b px-4 pt-4 sm:px-6">
        <nav className="text-xs">
          <Link to={listPath} className="text-primary hover:underline" data-testid="studio-access-position-crumb">
            {c('pos.crumb')}
          </Link>
          <span className="text-muted-foreground"> /</span>
        </nav>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold" data-testid="studio-access-position-title">
            {label}
          </h2>
          {loaded.fromDraft && <DraftChip />}
          <div className="ms-auto flex items-center gap-1.5">
            <AccessItemPager
              names={orderAccessItems(data.positions).map((p) => p.name)}
              current={name}
              hrefOf={(to) => keepingAccessScope(studioAccessPositionPath(packageId, to), searchParams)}
            />
            {canWrite && loaded.removable && (
              <AccessItemMenu>
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onSelect={() => setDialog('delete')}
                  data-testid="studio-access-position-delete"
                >
                  <Trash2 className="me-2 h-3.5 w-3.5" />
                  {say('engine.edit.delete', locale)}
                </DropdownMenuItem>
              </AccessItemMenu>
            )}
          </div>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {description}
          {description ? ' · ' : ''}
          {c('set.systemName')} <span className="font-mono">{name}</span>
        </p>
        <nav className="mt-3 flex gap-5 overflow-x-auto text-sm" data-testid="studio-access-position-tabs">
          {STUDIO_ACCESS_POSITION_TABS.map((t) => {
            const active = tools.open === null && t === tab;
            return (
              <Link
                key={t}
                to={tabHref(t)}
                aria-current={active ? 'page' : undefined}
                data-testid={`studio-access-position-tab-${t}`}
                className={accessTabClass(active)}
              >
                {tabLabel(t)}
              </Link>
            );
          })}
          <AccessToolTabLinks tools={tools} hrefOf={tabHref} testIdPrefix="studio-access-position-tab" />
        </nav>
      </div>
      {/* No edit while a save is out: what is read after it replaces the edit it carried, and any made since. */}
      <div className="flex-1 space-y-3 p-4 sm:p-6" inert={saving} aria-busy={saving}>
        <StudioAccessReadOnlyLine reason={readOnlyReason} />
        {customized && (
          <div className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground" data-testid="studio-access-position-customized-line">
            {c('pos.customized')}
          </div>
        )}
        {loaded.fromDraft && (
          <AccessDraftLine
            text={c('pos.draftLine')}
            ai={isAiDraft(loaded.changes)}
            onReview={review.ask}
            onDiscard={canWrite ? () => setDialog('discard') : undefined}
            testId="studio-access-position-draft-line"
            discardTestId="studio-access-position-discard-draft"
          />
        )}
        {tools.open ? (
          <AccessToolPanel
            open={tools.open}
            type="position"
            name={name}
            packageId={packageId}
            body={current}
            dirty={dirty}
            onChange={canWrite ? change : undefined}
            onRolledBack={canWrite ? () => void rolledBack() : undefined}
            hrefOf={tabHref}
          />
        ) : tab === 'definition' ? (
          <DefinitionTab
            packageId={packageId}
            body={texts.shown}
            note={<StudioAccessTextsNote name={name} texts={texts} />}
            closed={texts.closed}
            data={data}
            canWrite={canWrite}
            onChange={(next) => change(texts.edit(current, next).doc)}
            onPick={() => setDialog('pick')}
          />
        ) : (
          <WhatPreview
            name={name}
            data={data}
            draft={loaded.fromDraft}
            neverPublished={neverPublished}
            customized={customized}
            reloadKey={`${publishNonce}:${listedKey}`}
          />
        )}
        {!tools.open && <StudioAccessEnvironmentTools type="position" name={name} packageId={packageId} label={label} />}
      </div>
      {canWrite && dirty && (
        <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t bg-muted px-4 py-2 text-sm sm:px-6" data-testid="studio-access-position-save-bar" role="region">
          <span className="min-w-0 flex-1">
            {c('save.dirty')}
            {saveError && (
              <span className="mt-1 block text-destructive" role="alert" data-testid="studio-access-position-save-error">
                {saveError}
              </span>
            )}
          </span>
          <Button size="sm" variant="outline" disabled={saving} onClick={() => { setEdit(null); texts.cancel(); }} data-testid="studio-access-position-discard">
            {c('save.discard')}
          </Button>
          <Button size="sm" disabled={saving} onClick={() => void save()} data-testid="studio-access-position-save">
            {saving ? c('save.saving') : c('save.save')}
          </Button>
        </div>
      )}
      {!dirty && saveError && (
        <p className="px-4 pb-3 text-sm text-destructive sm:px-6" role="alert" data-testid="studio-access-position-save-error">
          {saveError}
        </p>
      )}
      {review.sheet}
      {clash.dialog}
      {dialog === 'delete' && (
        <ConfirmWriteDialog
          title={tFormat('engine.edit.deleteConfirm', locale, {
            typeLabel: translateMetadataType('position', locale),
            item: label,
          })}
          body={c(loaded.fromDraft ? 'pos.deleteBodyDraft' : 'pos.deleteBody')}
          confirm={say('engine.edit.delete', locale)}
          onConfirm={deletePosition}
          onClose={() => setDialog(null)}
          testId="studio-access-position-delete-confirm"
        />
      )}
      {dialog === 'pick' && (
        <PickSetDialog
          label={label}
          sets={orderAccessItems(data.sets).filter((s) => !positionSetNames({ body: current }).includes(s.name))}
          declaredCapabilities={data.declaredCapabilities}
          onClose={() => setDialog(null)}
          onPick={(set) => {
            change(withPositionSets(current, [...positionSetNames({ body: current }), set]));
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
          testId="studio-access-position-discard-confirm"
        />
      )}
    </div>
  );
}

/** 定义 (mockup `pos:<name>:def`). */
function DefinitionTab({
  packageId,
  body,
  note,
  closed,
  data,
  canWrite,
  onChange,
  onPick,
}: {
  packageId: string;
  body: Body;
  note: React.ReactNode;
  /** No name can be typed: its stored translations are not read. */
  closed: boolean;
  data: StudioAccessSetsData;
  canWrite: boolean;
  onChange: (next: Body) => void;
  onPick: () => void;
}): React.ReactElement {
  const { c } = useStudioAccessCopy();
  const label = typeof body.label === 'string' ? body.label : '';
  const description = typeof body.description === 'string' ? body.description : '';
  const sets = positionSetNames({ body });
  const setsByName = new Map(data.sets.map((s) => [s.name, s]));
  return (
    <div className="max-w-2xl space-y-4" data-testid="studio-access-position-definition">
      {note}
      <div className="space-y-1">
        <Label htmlFor="studio-access-position-label">{c('pos.name')}</Label>
        <Input
          id="studio-access-position-label"
          value={label}
          disabled={!canWrite || closed}
          onChange={(e) => onChange(withPositionText(body, e.target.value, description))}
          data-testid="studio-access-position-label"
        />
        {canWrite && !label.trim() && <p className="text-xs text-destructive">{c('pos.labelRequired')}</p>}
      </div>
      <div className="space-y-1">
        <Label htmlFor="studio-access-position-description">{c('pos.description')}</Label>
        <Input
          id="studio-access-position-description"
          value={description}
          disabled={!canWrite || closed}
          onChange={(e) => onChange(withPositionText(body, label, e.target.value))}
          data-testid="studio-access-position-description"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="studio-access-position-delegatable">{c('pos.delegatable')}</Label>
        <Switch
          id="studio-access-position-delegatable"
          checked={isDelegatable(body)}
          disabled={!canWrite}
          onCheckedChange={(v) => onChange(withDelegatable(body, v === true))}
          data-testid="studio-access-position-delegatable-switch"
        />
        <span className="text-xs text-muted-foreground">{c('pos.delegatableHint')}</span>
      </div>
      <div className="space-y-2">
        <div className="text-sm font-medium">{c('pos.sets')}</div>
        {sets.length === 0 && <p className="text-sm text-muted-foreground">{c('pos.setsNone')}</p>}
        {sets.map((set) => {
          const own = setsByName.get(set);
          const setDescription = own ? accessDescriptionOf(own) : '';
          return (
            <div key={set} className="flex items-start gap-2 rounded-md border px-3 py-2" data-testid="studio-access-position-set" data-set={set}>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {own ? (
                    <Link to={studioAccessSetPath(packageId, set)} className="font-medium text-primary hover:underline">
                      {accessLabelOf(own)}
                    </Link>
                  ) : (
                    <span className="font-mono text-sm">{set}</span>
                  )}
                  {own && isHighPrivilege(own.body, data.declaredCapabilities) && <HighPrivilegeTag />}
                </div>
                {setDescription && <div className="text-xs text-muted-foreground">{setDescription}</div>}
              </div>
              {canWrite && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onChange(withPositionSets(body, sets.filter((s) => s !== set)))}
                  data-testid="studio-access-position-remove-set"
                >
                  {c('pos.remove')}
                </Button>
              )}
            </div>
          );
        })}
        {canWrite && (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={onPick} data-testid="studio-access-position-add-set">
              + {c('pos.addSet')}
            </Button>
            <span className="text-xs text-muted-foreground">{c('pos.addSetHint')}</span>
          </div>
        )}
        {canWrite && <p className="text-xs text-muted-foreground">{c('pos.afterInstall')}</p>}
      </div>
      <p className="text-xs text-muted-foreground" data-testid="studio-access-position-no-members">
        {c('pos.noMembers')}
      </p>
    </div>
  );
}

/** The pick dialog (mockup `pickModal`): one of the package's sets the position does not name yet. */
function PickSetDialog({
  label,
  sets,
  declaredCapabilities,
  onClose,
  onPick,
}: {
  label: string;
  sets: StudioAccessItem[];
  declaredCapabilities: readonly string[];
  onClose: () => void;
  onPick: (set: string) => void;
}): React.ReactElement {
  const { c } = useStudioAccessCopy();
  const [chosen, setChosen] = React.useState<string | null>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="studio-access-position-pick">
        <DialogHeader>
          <DialogTitle>{c('pos.pickTitle', { label })}</DialogTitle>
        </DialogHeader>
        {sets.length === 0 ? (
          <p className="text-sm text-muted-foreground">{c('pos.pickAll')}</p>
        ) : (
          <div className="max-h-72 space-y-1 overflow-auto" role="radiogroup">
            {sets.map((s) => {
              const d = accessDescriptionOf(s);
              return (
                <label key={s.name} className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 hover:bg-muted" data-set={s.name}>
                  <input
                    type="radio"
                    name="studio-access-pick"
                    className="mt-1"
                    checked={chosen === s.name}
                    onChange={() => setChosen(s.name)}
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                      {accessLabelOf(s)}
                      {isHighPrivilege(s.body, declaredCapabilities) && <HighPrivilegeTag />}
                    </div>
                    {d && <div className="text-xs text-muted-foreground">{d}</div>}
                  </div>
                </label>
              );
            })}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>
            {c('new.cancel')}
          </Button>
          <Button size="sm" disabled={!chosen} onClick={() => chosen && onPick(chosen)} data-testid="studio-access-position-pick-add">
            {c('pos.pickAdd')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The objects the position's own default sets grant something on, each row
 * still the server's merged answer (the member baseline widening it). An
 * object only the baseline reaches is every member's, not this position's,
 * so the preview leaves it out (mockup: 「只按本包的默认权限集计算」).
 */
export function ownObjects(answer: PositionObjectAccessAnswer): PositionObjectAccessAnswer {
  const own = new Set(answer.permissionSets.filter((s) => s.via === 'position').map((s) => s.name));
  return { ...answer, objects: answer.objects.filter((row) => row.grantedBy.some((set) => own.has(set))) };
}

type WhatRead =
  | { state: 'loading' }
  | { state: 'ready'; value: PositionObjectAccessAnswer }
  | { state: 'unserved' }
  | { state: 'failed'; message: string };

/** 能做什么 (mockup `pos:<name>:what`): the server's description of the position in force, with the member baseline. */
function WhatPreview({
  name,
  data,
  draft,
  neverPublished,
  customized,
  reloadKey,
}: {
  name: string;
  data: StudioAccessSetsData;
  draft: boolean;
  neverPublished: boolean;
  customized: boolean;
  reloadKey: string;
}): React.ReactElement {
  const { c } = useStudioAccessCopy();
  const adapter = useAdapter() as ObjectStackAdapter | null;
  const [read, setRead] = React.useState<WhatRead>({ state: 'loading' });
  const [attempt, setAttempt] = React.useState(0);
  const { items: objectItems } = useMetadataType('object');
  const objectLabels = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const o of Array.isArray(objectItems) ? objectItems : []) {
      if (o && typeof o.name === 'string') map.set(o.name, typeof o.label === 'string' && o.label ? o.label : o.name);
    }
    return map;
  }, [objectItems]);
  const { items: catalogSets } = useMetadataType('permission');
  const setLabels = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const s of Array.isArray(catalogSets) ? catalogSets : []) {
      if (s && typeof s.name === 'string') map.set(s.name, typeof s.label === 'string' && s.label ? s.label : s.name);
    }
    for (const s of data.sets) map.set(s.name, accessLabelOf(s));
    return map;
  }, [catalogSets, data.sets]);

  React.useEffect(() => {
    if (!adapter || neverPublished) return undefined;
    let live = true;
    setRead({ state: 'loading' });
    adapter
      .getClient()
      .security.describePositionObjectAccess(name, { includeEveryone: true })
      .then(
        (value) => live && setRead({ state: 'ready', value }),
        (err: unknown) => {
          if (!live) return;
          if (httpStatusOf(err) === 501) setRead({ state: 'unserved' });
          else setRead({ state: 'failed', message: failureText(err) });
        },
      );
    return () => {
      live = false;
    };
  }, [adapter, name, neverPublished, attempt, reloadKey]);

  let body: React.ReactNode;
  if (neverPublished) {
    body = (
      <p className="text-sm text-muted-foreground" data-testid="studio-access-what-never-published">
        {c('what.neverPublished')}
      </p>
    );
  } else if (!adapter || read.state === 'loading') {
    body = <Skeleton className="h-24 w-full" data-testid="studio-access-what-loading" />;
  } else if (read.state === 'unserved' || read.state === 'failed') {
    body = (
      <div className="space-y-2" data-testid="studio-access-what-failed">
        <p className="text-sm text-destructive">{c('loadFailed', { reason: read.state === 'failed' ? read.message : '501' })}</p>
        <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
          {c('retry')}
        </Button>
      </div>
    );
  } else if (ownObjects(read.value).objects.length === 0) {
    body = (
      <p className="text-sm text-muted-foreground" data-testid="studio-access-what-empty">
        {c('what.empty')}
      </p>
    );
  } else {
    body = (
      <WhatTable
        answer={ownObjects(read.value)}
        objectLabel={(o) => objectLabels.get(o) ?? o}
        setLabel={(s) => setLabels.get(s) ?? s}
      />
    );
  }
  return (
    <div className="space-y-2" data-testid="studio-access-position-what">
      <p className="text-xs text-muted-foreground">{c('what.preview')}</p>
      {draft && !neverPublished && (
        <p className="text-xs text-warning" data-testid="studio-access-what-draft">
          {c('what.previewPublished')}
        </p>
      )}
      {customized && (
        <p className="text-xs text-muted-foreground" data-testid="studio-access-what-customized">
          {c('what.previewCustomized')}
        </p>
      )}
      {body}
    </div>
  );
}
