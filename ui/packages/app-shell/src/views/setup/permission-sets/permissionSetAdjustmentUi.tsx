// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → permission sets, phase 2 (objectstack#41801): what an app set's
 * 「调整」 mode draws beside the tabs — a cell's mark and 「恢复」, the words a
 * cell is named and valued by, the comparison, 全部恢复, the save dialog and
 * the change log. All drawn from what the server serves (the usage list's
 * cells, the door's dry run, the row's history and the server's comparison of
 * its versions); no write is made here.
 */

import * as React from 'react';
import { Button, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DIALOG_VIEWPORT_GUTTER, Label, cn } from '@object-ui/components';
import { toDisplayWallClock } from '@object-ui/core';
import { ADMINISTRATOR_CAPABILITY, AdministratorCapabilityNotice, useCapabilityLabel } from '@object-ui/fields';
import { RotateCcw } from 'lucide-react';
import { useMetadataType } from '../../../providers/MetadataProvider.js';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import { useHistoryActorNames } from '../../item-tools/historyActors.js';
import { ConfirmWriteDialog, type PersonImpact } from '../positions/ConfirmWriteDialog.js';
import type { AccessImpactChange, AccessImpactNoticeCode, ImpactLabels } from '../accessOverview/AccessImpactPanel.js';
import { isAccessWordKey } from '../accessVocabularyWords.js';
import { joinSentences } from '../positions/PositionPage.js';
import { joinNames } from '../positions/setupAccessWords.js';
import { usePermissionSetsCopy, type PermissionSetsC, type PermissionSetsCopyKey } from './permissionSetsCopy.js';
import {
  adjustedCellsOf,
  cellKey,
  loggedCellChanges,
  rowsOfDiff,
  type AdjustmentCell,
  type AdjustmentCellKind,
  type CellMarks,
  type LoggedCellChange,
  type LoggedRowChange,
  type SetAdjustment,
} from './permissionSetAdjustment.js';
import type { AdjustmentChange, AdjustmentHolders } from './permissionSetAdjustmentWrites.js';
import { useOneOrganization } from './organizationScope.js';
import type { SetDefinition } from './permissionSetsModel.js';
import { PermissionSetsContext, positionLabel, useObjectLabels, usePermissionSetsContext } from './permissionSetsUi.js';

/** The type a set's adjustment is stored as (ADR-0168 D3.3). */
export const PERMISSION_EXTENSION_TYPE = 'permission_extension';

// ─── What an editor tab needs to draw an adjustment ───────────────────────

/**
 * What the tabs draw in an app set's page: the app's own set (the value a
 * 「恢复」 puts back), the marked cells, whether the restore buttons show (the
 * page is in 「调整」 mode), and a refusal the server tied to one cell.
 */
export interface AdjustView {
  app: SetDefinition;
  marks: CellMarks;
  editing: boolean;
  refused: { key: string; message: string } | null;
}

// ─── Words ─────────────────────────────────────────────────────────────────

/** The object cells the tabs name (the copy's `obj.<cell>`); any other is named by its key. */
const NAMED_OBJECT_CELLS = new Set(['allowRead', 'allowCreate', 'allowEdit', 'allowDelete', 'allowDeleteOwn', 'allowRestoreOwnDeleted', 'allowExport', 'allowTransfer', 'viewAllRecords', 'modifyAllRecords', 'readScope', 'writeScope']);

/** The two cells a sentence names in full: their column headings are too short to stand alone. */
const FULL_CELL_WORDS: Readonly<Record<string, PermissionSetsCopyKey>> = {
  allowDeleteOwn: 'obj.deleteOwnRecords',
  allowRestoreOwnDeleted: 'obj.restoreOwnDeletedRecords',
};

const SCOPE_CELLS = new Set(['readScope', 'writeScope']);

/** The value a cell reads as when nothing names it (a permission set's defaults). */
export function defaultCellValue(kind: AdjustmentCellKind, cell?: string): unknown {
  if (kind === 'tab') return undefined;
  if (kind === 'field') return cell === 'readable';
  if (cell && SCOPE_CELLS.has(cell)) return undefined;
  return false;
}

/** The served word a stored value is named by, else the value as stored. */
function servedWord(c: PermissionSetsC, key: string, value: string): string {
  return isAccessWordKey(key) ? c(key) : value;
}

/** A cell's value in words. */
export function cellValueWords(c: PermissionSetsC, kind: AdjustmentCellKind, cell: string | undefined, value: unknown): string {
  if (kind === 'tab') {
    return typeof value === 'string' ? servedWord(c, `apps.${value}`, value) : c('apps.unset');
  }
  if (cell && SCOPE_CELLS.has(cell)) {
    return typeof value === 'string' ? servedWord(c, `scope.${value}`, value) : c('adj.value.default');
  }
  return value === true ? c('adj.value.on') : c('adj.value.off');
}

/** A field's label from the object registry's items, else its name. */
function fieldLabelOf(objectItems: unknown, object: string, field: string): string {
  const item = (Array.isArray(objectItems) ? objectItems : []).find((o: any) => o && o.name === object);
  const raw = item?.fields;
  const def = Array.isArray(raw) ? raw.find((f: any) => f?.name === field) : raw && typeof raw === 'object' ? raw[field] : undefined;
  return typeof def?.label === 'string' && def.label ? def.label : field;
}

/** The words a cell is named by: 「客户 × 导出」, 「项目 · 预算 × 可读」, a system function, 「应用 × 可见」. */
export function useCellWords(): {
  what: (kind: AdjustmentCellKind, target: string, cell?: string) => string;
  value: (kind: AdjustmentCellKind, cell: string | undefined, value: unknown) => string;
  /** A field, named by its `object.field` key, without a cell. */
  field: (key: string) => string;
} {
  const { c } = usePermissionSetsCopy();
  // Read, not required: Studio's set page draws the same tabs with no Setup page above them.
  const capabilities = React.useContext(PermissionSetsContext)?.data.capabilities;
  const { label: objectLabel } = useObjectLabels();
  const { items: objectItems } = useMetadataType('object');
  const { items: appItems } = useMetadataType('app');
  const capabilityLabel = useCapabilityLabel();
  return React.useMemo(() => {
    const fieldLabel = (object: string, field: string): string => fieldLabelOf(objectItems, object, field);
    const appLabel = (name: string): string => {
      const app = (Array.isArray(appItems) ? appItems : []).find((a) => a && a.name === name);
      return typeof app?.label === 'string' && app.label ? app.label : name;
    };
    const fieldParts = (key: string): { obj: string; field: string } => {
      const dot = key.indexOf('.');
      const object = dot > 0 ? key.slice(0, dot) : key;
      return { obj: objectLabel(object), field: fieldLabel(object, dot > 0 ? key.slice(dot + 1) : '') };
    };
    const capLabel = (name: string): string => {
      const cap = (capabilities ?? []).find((x) => x.name === name);
      return capabilityLabel(name, typeof cap?.label === 'string' && cap.label ? cap.label : name);
    };
    return {
      what: (kind, target, cell) => {
        if (kind === 'systemPermission') return capLabel(target);
        if (kind === 'tab') return c('adj.cell.tab', { app: appLabel(target) });
        if (kind === 'field') {
          return c('adj.cell.field', {
            ...fieldParts(target),
            cell: c(cell === 'editable' ? 'obj.fieldEditable' : 'obj.fieldReadable'),
          });
        }
        return c('adj.cell.object', { obj: objectLabel(target), cell: cell && NAMED_OBJECT_CELLS.has(cell) ? c(FULL_CELL_WORDS[cell] ?? (`obj.${cell}` as PermissionSetsCopyKey)) : cell ?? '' });
      },
      value: (kind, cell, v) => cellValueWords(c, kind, cell, v),
      field: (key) => c('adj.cell.wholeField', fieldParts(key)),
    };
  }, [c, capabilities, objectLabel, objectItems, appItems, capabilityLabel]);
}

// ─── A cell's mark ─────────────────────────────────────────────────────────

/**
 * One cell drawn with its mark: a purple frame and, on hover, the app's
 * value (「应用默认：允许」) for a cell the organization changed, or
 * 「本组织添加」 for one it added; in 「调整」 mode a 「恢复」 beside it; and a
 * refusal the server tied to this cell, under it.
 */
export function MarkedCell({
  adjust,
  kind,
  target,
  cell,
  onRestore,
  children,
  className,
}: {
  adjust?: AdjustView;
  kind: AdjustmentCellKind;
  target: string;
  cell?: string;
  onRestore?: () => void;
  children: React.ReactNode;
  className?: string;
}): React.ReactElement {
  const { c } = usePermissionSetsCopy();
  const words = useCellWords();
  const key = cellKey(kind, target, cell);
  const mark = adjust?.marks.get(key);
  const refused = adjust?.refused?.key === key ? adjust.refused.message : null;
  // The frame stays mounted whether or not the cell is marked, so a control keeps its focus as its mark comes and goes.
  if (!adjust) return <>{children}</>;
  const appValue = mark?.source === 'adjusted' ? mark.appValue : defaultCellValue(kind, cell);
  const appWords = words.value(kind, cell, appValue);
  const title = mark ? (mark.source === 'adjusted' ? c('adj.mark.adjusted', { value: appWords }) : c('adj.mark.added')) : undefined;
  return (
    <span className={cn('inline-flex flex-col items-center gap-0.5', className)}>
      <span
        className={cn(
          'inline-flex items-center gap-0.5 rounded px-0.5',
          mark && 'ring-2 ring-violet-400 dark:ring-violet-500',
          refused && 'ring-2 ring-destructive',
        )}
        title={title}
        data-adjusted={mark?.source}
        data-testid={mark ? 'permission-set-marked-cell' : 'permission-set-cell'}
        data-cell={key}
      >
        {children}
        {mark && adjust.editing && onRestore && (
          <button
            type="button"
            className="rounded p-0.5 text-violet-700 hover:bg-violet-50 dark:text-violet-300 dark:hover:bg-violet-950"
            aria-label={
              mark.source === 'adjusted'
                ? c('adj.restoreCell', { what: words.what(kind, target, cell), value: appWords })
                : c('adj.removeCell', { what: words.what(kind, target, cell) })
            }
            title={mark.source === 'adjusted' ? `${title} · ${c('adj.restore')}` : `${title} · ${c('adj.row.remove')}`}
            onClick={onRestore}
            data-testid="permission-set-cell-restore"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        )}
      </span>
      {refused && (
        <span className="max-w-[16rem] text-start text-2xs text-destructive" role="alert" data-testid="permission-set-cell-refused">
          {c('adj.save.refusedAt', { reason: refused })}
        </span>
      )}
    </span>
  );
}

/** The line under a marked object or field row: 「已调整 · 恢复」, or 「本组织添加 · 移除」. */
export function RowMarkLine({
  mark,
  editing,
  onRestore,
}: {
  mark: 'adjusted' | 'added' | null;
  editing: boolean;
  onRestore: () => void;
}): React.ReactElement | null {
  const { c } = usePermissionSetsCopy();
  if (!mark) return null;
  return (
    <div className="text-2xs font-normal text-violet-700 dark:text-violet-300" data-testid="permission-set-row-mark" data-mark={mark}>
      {c(mark === 'adjusted' ? 'adj.row.adjusted' : 'adj.row.added')}
      {editing && (
        <>
          {' · '}
          <button type="button" className="underline-offset-2 hover:underline" onClick={onRestore} data-testid="permission-set-row-restore">
            {c(mark === 'adjusted' ? 'adj.restore' : 'adj.row.remove')}
          </button>
        </>
      )}
    </div>
  );
}

// ─── 对照应用默认 ──────────────────────────────────────────────────────────

/** The app value an adjusted cell's comparison shows: the served app value, or the default for an added cell. */
function appSideOf(cell: AdjustmentCell): unknown {
  return cell.source === 'adjusted' && 'appValue' in cell ? cell.appValue : defaultCellValue(cell.kind, cell.cell);
}

export function CompareWithAppDialog({
  label,
  app,
  adjustment,
  onClose,
}: {
  label: string;
  app: string;
  adjustment: SetAdjustment | null;
  onClose: () => void;
}): React.ReactElement {
  const { c } = usePermissionSetsCopy();
  const words = useCellWords();
  const cells = adjustedCellsOf(adjustment);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={`sm:max-w-2xl ${DIALOG_VIEWPORT_GUTTER}`} data-testid="permission-set-compare">
        <DialogHeader className="px-6 sm:ps-0">
          <DialogTitle>{c('adj.compare.title', { label })}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{c('adj.compare.intro', { app })}</p>
        {cells.length === 0 ? (
          <p className="py-2 text-sm">{c('adj.compare.none')}</p>
        ) : (
          <div className="max-h-[50vh] overflow-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-1.5 text-start font-normal">{c('adj.compare.cell')}</th>
                  <th className="px-3 py-1.5 text-start font-normal">{c('adj.compare.now')}</th>
                  <th className="px-3 py-1.5 text-start font-normal">{c('adj.compare.app')}</th>
                </tr>
              </thead>
              <tbody>
                {cells.map((cell) => (
                  <tr key={cellKey(cell.kind, cell.target, cell.cell)} className="border-t" data-testid="permission-set-compare-row">
                    <td className="px-3 py-1.5">{words.what(cell.kind, cell.target, cell.cell)}</td>
                    <td className="px-3 py-1.5 font-medium text-violet-700 dark:text-violet-300">{words.value(cell.kind, cell.cell, cell.value)}</td>
                    <td className="px-3 py-1.5 text-muted-foreground">{words.value(cell.kind, cell.cell, appSideOf(cell))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{c('adj.close')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── The impact list's words (objectstack#41802) ──────────────────────────

/** The words the impact list names objects, fields, sets and positions by on these pages: served labels, else the name. */
function useImpactLabels(): Partial<ImpactLabels> {
  const { data } = usePermissionSetsContext();
  const { label: objectLabel } = useObjectLabels();
  const { items: objectItems } = useMetadataType('object');
  return React.useMemo(
    () => ({
      object: objectLabel,
      // `object.field` → the field's label (「预算」).
      field: (key: string) => fieldLabelOf(objectItems, key.slice(0, key.indexOf('.')), key.slice(key.indexOf('.') + 1)),
      set: (name: string) => {
        const set = data.sets.find((s) => s.name === name);
        return typeof set?.label === 'string' && set.label ? set.label : name;
      },
      position: (name: string) => positionLabel(data.positionsByName, name),
    }),
    [data.sets, data.positionsByName, objectLabel, objectItems],
  );
}

// ─── 全部恢复 ──────────────────────────────────────────────────────────────

export function RestoreAllDialog({
  label,
  adjustment,
  people,
  impactChange,
  administrator = false,
  onConfirm,
  onClose,
}: {
  label: string;
  adjustment: SetAdjustment | null;
  people: number | null;
  /** [objectstack#41802] The app's own set as the save would send it: the dialog lists who it really reaches. */
  impactChange?: AccessImpactChange;
  /** The app's own set carries the capability whose holder counts as an administrator, and the set in force does not. */
  administrator?: boolean;
  onConfirm: () => Promise<string | null>;
  onClose: () => void;
}): React.ReactElement {
  const { c, locale } = usePermissionSetsCopy();
  // The people counted are the active organization's (objectstack#43764).
  const oneOrganization = useOneOrganization();
  const words = useCellWords();
  const impactLabels = useImpactLabels();
  const cells = adjustedCellsOf(adjustment);
  const listed = joinNames(cells.map((cell) => c('adj.quoted', { what: words.what(cell.kind, cell.target, cell.cell) })), c('adj.listSep'));
  return (
    <ConfirmWriteDialog
      testId="permission-set-restore-all"
      title={c('adj.restoreAll.title', { label })}
      body={joinSentences(locale, [
        c('adj.restoreAll.body', { count: cells.length, cells: listed }),
        people === null ? c('adj.restoreAll.peopleNoCount') : c(oneOrganization ? 'adj.restoreAll.people' : 'adj.restoreAll.peopleHere', { count: people }),
      ])}
      confirm={c('adj.restoreAll.confirm')}
      impactChange={impactChange}
      impactLabels={impactLabels}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      {administrator && <AdministratorCapabilityNotice />}
    </ConfirmWriteDialog>
  );
}

// ─── The save dialog ───────────────────────────────────────────────────────

/** What the door's dry run said about a save: the cells it widens, and who holds the set. */
export interface SaveCheck {
  widened: AdjustmentChange[];
  holders: AdjustmentHolders | null;
}

function isWidenedChange(change: LoggedCellChange, widened: readonly AdjustmentChange[]): boolean {
  return widened.some((w) => w.kind === change.kind && w.target === change.target && (w.cell ?? undefined) === (change.cell ?? undefined));
}

/**
 * The read the door asks about on a field's first entry (`from` absent): the
 * set in force already lets its holders read the field, and the stored entry
 * says so. It takes effect only for a holder whose other set hides the field,
 * so it is said as that, not listed as a widening. A field the set in force
 * leaves unreadable carries `from: false` and is one.
 */
function recordsRead(w: AdjustmentChange): boolean {
  return w.kind === 'field' && w.cell === 'readable' && w.from === undefined && w.to === true;
}

/** One line of the save dialog's lists: a cell, what it was and what it becomes. */
function ChangeLine({ change, after, widened }: { change: AdjustmentChange; after?: AdjustmentChange; widened: boolean }): React.ReactElement {
  const { c } = usePermissionSetsCopy();
  const words = useCellWords();
  // The restore the own-record delete brings: said on its line, right under the line it came with.
  const withDeleteOwn = change.cell === 'allowRestoreOwnDeleted' && change.to === true
    && after?.cell === 'allowDeleteOwn' && after.target === change.target && after.to === true;
  return (
    <li
      className={cn(widened && 'font-semibold')}
      data-testid="permission-set-adjust-change"
      data-widened={widened ? 'true' : undefined}
    >
      {c('adj.save.change', {
        what: `${words.what(change.kind, change.target, change.cell)}${withDeleteOwn ? c('adj.save.withDeleteOwn') : ''}`,
        from: words.value(change.kind, change.cell, change.from),
        to: words.value(change.kind, change.cell, change.to),
      })}
      {widened && <span className="ms-1.5 [unicode-bidi:isolate] whitespace-nowrap text-destructive">{c('adj.save.widened')}</span>}
    </li>
  );
}

/**
 * The save dialog: the cells the server says widen, in bold with 「放宽」,
 * then the other cells this save changes, each list under its own heading
 * (objectstack#44584), who it reaches (S15), the external-member sentence
 * (S39, risk R11: drawn prominently whenever external members hold the set),
 * the delegated-admin sentence (S37), the two-step tip, an optional note, and
 * the per-person impact slot objectstack#41802 fills. A save the server asks
 * to confirm is confirmed here: the button says whether it widens or
 * restricts, and the request carries the flag either way.
 */
export function SaveAdjustmentDialog({
  label,
  changes,
  check,
  usedBy,
  people,
  impact,
  impactChange,
  onSave,
  onClose,
}: {
  label: string;
  /** The cells this save changes against the set in force (print only). */
  changes: readonly LoggedCellChange[];
  check: SaveCheck;
  usedBy: readonly string[];
  people: number | null;
  /** [objectstack#41802] Who gains or loses what; absent until a read serves it. */
  impact?: readonly PersonImpact[];
  /** [objectstack#41802] The set as edited, as the access-impact door takes it: the dialog lists who it really reaches. */
  impactChange?: AccessImpactChange;
  /** Runs the save; answers the refusal to show, or `null` when it landed. */
  onSave: (note: string, confirmWidening: boolean) => Promise<string | null>;
  onClose: () => void;
}): React.ReactElement {
  const { c } = usePermissionSetsCopy();
  const { data } = usePermissionSetsContext();
  // The people counted, external members too, are the active organization's (objectstack#43764).
  const oneOrganization = useOneOrganization();
  const words = useCellWords();
  const [note, setNote] = React.useState('');
  const asks = check.widened.length > 0;
  const reads = check.widened.filter(recordsRead);
  // A field's restriction taken out (`to` absent) where this set gives no more
  // without it, so the edit shows no change: like `reads`, it counts only for a
  // holder of another set, and is said as that.
  const lifts = check.widened.filter((w) => w.kind === 'field' && w.to === undefined && !changes.some((change) => isWidenedChange(change, [w])));
  // The dialog's own line where the edit shows the cell; the door's where it does not.
  const widened = check.widened
    .filter((w) => !reads.includes(w) && !lifts.includes(w))
    .map((w) => changes.find((change) => isWidenedChange(change, [w])) ?? w);
  const others = changes.filter((change) => !isWidenedChange(change, check.widened));
  const widens = widened.length > 0;
  const restricts = asks && !widens && lifts.length === 0;
  const names = joinNames(usedBy.map((p) => positionLabel(data.positionsByName, p)), c('adj.nameSep'));
  const positions = c('page.countPositions', { count: usedBy.length });
  const reach =
    usedBy.length === 0
      ? c('adj.save.unused')
      : people === null
        ? c('adj.save.usedNoCount', { positions, names })
        : c(oneOrganization ? 'adj.save.used' : 'adj.save.usedHere', { positions, names, people: c('page.countPeople', { count: people }) });
  const external = check.holders?.externalMembers?.held ? check.holders.externalMembers.positions : null;
  const delegated = check.holders?.delegatedAdmins.assignable === true;
  // This save turns on the capability whose holder counts as an administrator.
  const administrator = changes.some(
    (change) => change.kind === 'systemPermission' && change.target === ADMINISTRATOR_CAPABILITY && change.to === true,
  );
  const impactLabels = useImpactLabels();
  // A linkage this dialog already says from the dry run is not said twice; one it does not say, the panel says (R11).
  const omitNotices: AccessImpactNoticeCode[] = [
    ...(external ? (['external_member_holders'] as const) : []),
    ...(delegated ? (['delegated_admin_assignable'] as const) : []),
  ];
  return (
    <ConfirmWriteDialog
      testId="permission-set-adjust-save"
      tone="default"
      title={c('adj.save.title', { label })}
      body={reach}
      confirm={c(restricts ? 'adj.save.confirmRestrict' : asks ? 'adj.save.confirmWiden' : 'save.save')}
      impact={impact}
      impactChange={impactChange}
      impactLabels={impactLabels}
      impactOmitNotices={omitNotices}
      onConfirm={() => onSave(note, asks)}
      onClose={onClose}
    >
      {widens && (
        <section className="space-y-1 text-sm" data-testid="permission-set-adjust-widened">
          <h3 className="text-xs font-medium text-muted-foreground">{c('adj.save.widenIntro')}</h3>
          <ul className="space-y-0.5 rounded-md border bg-muted/40 px-3 py-2">
            {widened.map((change, i) => <ChangeLine key={cellKey(change.kind, change.target, change.cell)} change={change} after={widened[i - 1]} widened />)}
          </ul>
        </section>
      )}
      {others.length > 0 && (
        <section className="space-y-1 text-sm" data-testid="permission-set-adjust-changes">
          <h3 className="text-xs font-medium text-muted-foreground">
            {c(widens ? 'adj.save.alsoChanges' : restricts ? 'adj.save.restrictIntro' : 'adj.save.changes')}
          </h3>
          <ul className="space-y-0.5 rounded-md border bg-muted/40 px-3 py-2">
            {others.map((change, i) => <ChangeLine key={cellKey(change.kind, change.target, change.cell)} change={change} after={others[i - 1]} widened={false} />)}
          </ul>
        </section>
      )}
      {reads.length > 0 && (
        <p className="text-sm" data-testid="permission-set-adjust-records-read">
          {c('adj.save.recordsRead', { fields: joinNames(reads.map((w) => words.field(w.target)), c('adj.nameSep')) })}
        </p>
      )}
      {lifts.length > 0 && (
        <p className="text-sm" data-testid="permission-set-adjust-lifts">
          {c('adj.save.lifts', { cells: joinNames(lifts.map((w) => words.what(w.kind, w.target, w.cell)), c('adj.nameSep')) })}
        </p>
      )}
      {administrator && <AdministratorCapabilityNotice />}
      {external && (
        <p
          className="rounded-md border border-warning/30 bg-warning-subtle px-3 py-2 text-sm font-medium text-warning-subtle-foreground"
          data-testid="permission-set-adjust-external"
        >
          {c('adj.save.external', {
            positions: joinNames(
              external.map((p) =>
                c(oneOrganization ? 'adj.save.externalPosition' : 'adj.save.externalPositionHere', {
                  position: positionLabel(data.positionsByName, p.position),
                  count: p.people,
                }),
              ),
              c('adj.listSep'),
            ),
          })}
        </p>
      )}
      {check.holders?.anchors.includes('everyone') && (
        <p className="text-sm" data-testid="permission-set-adjust-everyone">{c('adj.save.everyone')}</p>
      )}
      {delegated && (
        <p className="text-sm" data-testid="permission-set-adjust-delegated">{c('adj.save.delegated')}</p>
      )}
      <p className="text-xs text-muted-foreground" data-testid="permission-set-adjust-split">{c('adj.save.split')}</p>
      <div className="space-y-1">
        <Label htmlFor="permission-set-adjust-note" className="text-xs">{c('adj.save.note')}</Label>
        <textarea
          id="permission-set-adjust-note"
          className="min-h-[3rem] w-full rounded-md border border-input bg-background px-2 py-1 text-sm"
          value={note}
          placeholder={c('adj.save.notePlaceholder')}
          onChange={(e) => setNote(e.target.value)}
          data-testid="permission-set-adjust-note"
        />
      </div>
    </ConfirmWriteDialog>
  );
}

// ─── 调整记录 ──────────────────────────────────────────────────────────────

interface LogEvent {
  seq: number;
  op: string;
  version?: number;
  actor?: string | null;
  message?: string;
  ts?: string;
  /** The stored body's version token (`null` for a deletion). */
  hash?: string | null;
}

interface AdjustmentLogEntry {
  event: LogEvent;
  changes: LoggedRowChange[] | null;
  restoredAll: boolean;
}

/** `2026-12-20 11:12`, on the clock every other time on the page is shown on: the display zone's. */
export function logTime(ts: string | undefined): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  // The reading counts the wall clock as if it were UTC, so its ISO text is that clock.
  return new Date(toDisplayWallClock(d)).toISOString().slice(0, 16).replace('T', ' ');
}

/**
 * The events a save or a restore leaves. The door saves the row active in one
 * write, so a save is its `create` / `update`; a version restored from the log
 * is a `revert` / `rollback`; a deletion is a 「全部恢复」. Rows the door wrote
 * before it saved in one write are a draft (`create` / `update`) followed by
 * the `publish` that promoted it: the publish is the save, and its draft is
 * not listed ({@link isPromotedDraft}).
 */
const LOGGED_OPS = new Set(['create', 'update', 'publish', 'revert', 'rollback', 'delete']);
/** The logged events that are the door's own save; a restored version is not worked out against the app's set. */
const SAVE_OPS = new Set(['create', 'update', 'publish']);

/**
 * A draft's save that the next event of the log published: a `create` /
 * `update` followed at once by a `publish` of the same body (the same version
 * token, when both carry one).
 */
function isPromotedDraft(event: LogEvent, next: LogEvent | undefined): boolean {
  if (event.op !== 'create' && event.op !== 'update') return false;
  if (next?.op !== 'publish') return false;
  return typeof event.hash !== 'string' || typeof next.hash !== 'string' || event.hash === next.hash;
}

/**
 * The log shows only a person's own note: the sentences the door writes when
 * the caller gave none (a save's 「adjusted: …」, a deletion's 「restored to
 * the app's own.」) are left out.
 */
function personsNote(message: string | undefined, setName: string): string | null {
  const text = typeof message === 'string' ? message.trim() : '';
  if (!text) return null;
  if (text.startsWith(`Permission set '${setName}' adjusted:`)) return null;
  if (text === `Permission set '${setName}' restored to the app's own.`) return null;
  return text;
}

/**
 * The set's change log: each saved version of its `permission_extension`
 * row, newest first, with who saved it, when, the note, and
 * cell by cell what changed (the server's comparison of the version with the
 * one before, read by {@link loggedCellChanges} from the stored rows alone, so
 * an app upgrade never rewrites an entry); a deletion is a 「全部恢复」. A change that gives more is in
 * bold with 「放宽」.
 */
export function AdjustmentLogTab({
  setName,
  pair,
  refreshKey,
}: {
  setName: string;
  /** The paired `.custom` package the row lives in. */
  pair: string | null;
  refreshKey?: unknown;
}): React.ReactElement {
  const { c } = usePermissionSetsCopy();
  const words = useCellWords();
  const client = useMetadataClient();
  const [entries, setEntries] = React.useState<AdjustmentLogEntry[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const actorNames = useHistoryActorNames(
    React.useMemo(
      () => (entries ?? []).map((e) => e.event.actor).filter((a): a is string => typeof a === 'string' && a !== ''),
      [entries],
    ),
  );

  React.useEffect(() => {
    let cancelled = false;
    setError(null);
    if (!pair) {
      setEntries([]);
      return undefined;
    }
    (async () => {
      try {
        // `?package=` only for a type stored per package: the doors refuse it on any other, whose log is the name's alone.
        const result = await client.history<any>(PERMISSION_EXTENSION_TYPE, setName, { limit: 100 });
        const all: LogEvent[] = (Array.isArray(result) ? result : Array.isArray(result?.events) ? result.events : []).filter(
          (e: unknown): e is LogEvent => !!e && typeof e === 'object' && typeof (e as LogEvent).op === 'string',
        );
        const chronological = [...all].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
        const list = chronological.filter((e, i) => LOGGED_OPS.has(e.op) && !isPromotedDraft(e, chronological[i + 1]));
        const sorted = [...list].reverse();
        const out: AdjustmentLogEntry[] = [];
        for (const event of sorted) {
          if (event.op === 'delete') {
            out.push({ event, changes: null, restoredAll: true });
            continue;
          }
          if (typeof event.version !== 'number') {
            out.push({ event, changes: null, restoredAll: false });
            continue;
          }
          // The server compares the version with the latest earlier one that differs (the draft before it does not).
          const diff = await client.diff<unknown>(PERMISSION_EXTENSION_TYPE, setName, undefined, event.version);
          const { before, after } = rowsOfDiff(diff);
          out.push({ event, changes: loggedCellChanges(before, after, { savedByDoor: SAVE_OPS.has(event.op) }), restoredAll: false });
        }
        if (!cancelled) setEntries(out);
      } catch (err) {
        // A row never written has no history: the log is empty, not failed.
        const status = (err as { status?: number; httpStatus?: number } | null)?.status ?? (err as { httpStatus?: number } | null)?.httpStatus;
        if (cancelled) return;
        if (status === 404) setEntries([]);
        else setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, setName, pair, refreshKey]);

  const who = (actor: string | null | undefined): string => {
    if (!actor) return c('adj.history.someone');
    const name = actorNames.get(actor);
    return name?.kind === 'resolved' ? name.name : actor;
  };

  if (error) {
    return (
      <p className="text-sm text-destructive" role="alert" data-testid="permission-set-log-error">{c('adj.history.loadFailed', { reason: error })}</p>
    );
  }
  if (entries === null) return <p className="text-sm text-muted-foreground">{c('list.loading')}</p>;
  if (entries.length === 0) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="permission-set-log-empty">{c('adj.history.empty')}</p>
    );
  }
  return (
    <ol className="space-y-2" data-testid="permission-set-log">
      {entries.map(({ event, changes, restoredAll }) => {
        const note = personsNote(event.message, setName);
        return (
          <li key={event.seq} className="rounded-md border px-3 py-2 text-sm" data-testid="permission-set-log-entry" data-op={event.op}>
            <span className="me-2 [unicode-bidi:isolate] tabular-nums text-muted-foreground">{logTime(event.ts)}</span>
            {restoredAll ? (
              c('adj.history.restoredAll', { who: who(event.actor) })
            ) : !changes || changes.length === 0 ? (
              c('adj.history.noCells', { who: who(event.actor) })
            ) : (
              <>
                <bdi>{who(event.actor)}</bdi>
                {c('adj.history.whoSep')}
                {changes.map((change, i) => (
                  <React.Fragment key={cellKey(change.kind, change.target, change.cell)}>
                    {i > 0 && c('adj.listSep')}
                    <span className={cn('[unicode-bidi:isolate]', change.widened && 'font-semibold')} data-widened={change.widened ? 'true' : undefined}>
                      {c(change.toApp ? 'adj.history.toApp' : change.fromUnknown ? 'adj.history.set' : 'adj.history.change', {
                        what: words.what(change.kind, change.target, change.cell),
                        from: words.value(change.kind, change.cell, change.from),
                        to: words.value(change.kind, change.cell, change.to),
                      })}
                      {change.widened && <b className="ms-1 [unicode-bidi:isolate] text-destructive">{c('adj.history.widened')}</b>}
                    </span>
                  </React.Fragment>
                ))}
                {c('adj.history.end')}
              </>
            )}
            {note && <span className="ms-1 [unicode-bidi:isolate] text-muted-foreground">{c('adj.history.note', { note })}</span>}
          </li>
        );
      })}
    </ol>
  );
}
