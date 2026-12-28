// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A position's Members tab, phase 2 (objectstack#41805): the dialogs of a
 * member row's writes — Edit and Add again (mockup v8 `editMem`: department,
 * validity, note) and Move to another position (the scenario's design text;
 * the mockup does not draw it). They collect the admin's choice and hand it
 * to the tab, which plans the write (`planEdit`, `planReAdd`, `planMove`) and
 * answers the refusal to show; the dialog stays open while it runs and shows
 * that refusal in its own words.
 */

import * as React from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  cn,
} from '@object-ui/components';
import { AdministratorCapabilityNotice } from '@object-ui/fields';
import { Loader2 } from 'lucide-react';
import { CoverageOfChoice } from '../../companies/CompanyCoverageLine.js';
import { useMembersCopy } from './membersCopy.js';
import {
  dayOf,
  endDayOf,
  holdsInUnit,
  isPickableEndDay,
  matchesSearch,
  statusOf,
  type MemberRow,
  type MemberSettingsChoice,
} from './membersModel.js';
import type { MemberPerson, MemberUnit } from './membersReads.js';

/** The row a dialog is about, and the person it names. */
export interface MemberRef {
  row: MemberRow;
  person: MemberPerson | undefined;
  personLabel: string;
}

const DEFAULT_END_OFFSET_DAYS = 90;

/** The settings fields' state: validity, department anchor and note. */
interface SettingsState {
  validity: 'longTerm' | 'until';
  endDay: string;
  anchor: 'follow' | 'pick';
  unitId: string;
  reason: string;
}

/** A row's settings as the fields open on them; an end day already past opens on a default one. */
function settingsOf(row: MemberRow, zone: string, nowMs: number): SettingsState {
  const shown = row.validUntil !== null && !Number.isNaN(row.validUntil) ? endDayOf(row.validUntil, zone) : null;
  const fallback = dayOf(nowMs + DEFAULT_END_OFFSET_DAYS * 24 * 60 * 60 * 1000, zone);
  return {
    validity: row.validUntil === null ? 'longTerm' : 'until',
    endDay: shown && isPickableEndDay(shown, nowMs, zone) ? shown : fallback,
    anchor: row.businessUnitId ? 'pick' : 'follow',
    unitId: row.businessUnitId ?? '',
    reason: row.reason,
  };
}

const choiceOf = (s: SettingsState): MemberSettingsChoice => ({
  endDay: s.validity === 'until' ? s.endDay : null,
  businessUnitId: s.anchor === 'pick' ? s.unitId : null,
  reason: s.reason,
});

/** The departments an anchor may be picked from, read once; the row's own anchor is always offered. */
function useAnchorUnits(
  loadUnits: (() => Promise<MemberUnit[]>) | undefined,
  said: (err: unknown) => string,
): { units: MemberUnit[] | null; failed: string | null } {
  const [units, setUnits] = React.useState<MemberUnit[] | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const loadRef = React.useRef(loadUnits);
  const saidRef = React.useRef(said);
  React.useEffect(() => {
    let cancelled = false;
    loadRef.current?.().then(
      (answer) => !cancelled && setUnits(answer),
      (err) => !cancelled && setFailed(saidRef.current(err)),
    );
    return () => {
      cancelled = true;
    };
  }, []);
  return { units, failed };
}

/** Department, validity and note — the mockup's `editMem` fields, shared by Edit, Add again and Move. */
function SettingsFields({
  state,
  set,
  view,
  zone,
  nowMs,
  units,
  unitNames,
  unitsFailed,
  showUnits,
  unitRequired,
}: {
  state: SettingsState;
  set: (next: Partial<SettingsState>) => void;
  view: MemberRef;
  zone: string;
  nowMs: number;
  units: MemberUnit[] | null;
  unitNames: Map<string, string>;
  unitsFailed: string | null;
  showUnits: boolean;
  /** A delegated administrator: the row must name a department inside their own; 跟随本人 is not offered. */
  unitRequired: boolean;
}): React.ReactElement {
  const { c } = useMembersCopy();
  const own = view.person?.unitId ? unitNames.get(view.person.unitId) ?? null : null;
  const anchorId = view.row.businessUnitId;
  const options =
    anchorId && !(units ?? []).some((u) => u.id === anchorId)
      ? [{ id: anchorId, name: unitNames.get(anchorId) ?? anchorId }, ...(units ?? [])]
      : units ?? [];
  const endDayValid = state.validity === 'longTerm' || isPickableEndDay(state.endDay, nowMs, zone);
  return (
    <>
      {showUnits && (
        <div className="space-y-1.5">
          <Label>{c('add.department')}</Label>
          <RadioGroup value={state.anchor} onValueChange={(v) => set({ anchor: v as 'follow' | 'pick' })} className="space-y-1">
            {!unitRequired && (
              <label className="flex items-center gap-1.5 text-sm">
                <RadioGroupItem value="follow" data-testid="position-members-settings-follow" />
                {own ? c('department.follow', { unit: own }) : c('department.followUnknown')}
              </label>
            )}
            {options.length > 0 && (
              <label className="flex flex-wrap items-center gap-1.5 text-sm">
                <RadioGroupItem value="pick" data-testid="position-members-settings-pick-unit" />
                {c('add.departmentPick')}
                <select
                  className="h-8 rounded-md border bg-background px-2 text-sm"
                  value={state.unitId}
                  onChange={(e) => set({ unitId: e.target.value, anchor: 'pick' })}
                  aria-label={c('add.departmentPick')}
                  data-testid="position-members-settings-unit"
                >
                  <option value="" />
                  {options.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </RadioGroup>
          <p className="text-xs text-muted-foreground">{c(unitRequired ? 'add.departmentHintDelegate' : 'add.departmentHint')}</p>
          <CoverageOfChoice unitId={choiceOf(state).businessUnitId} userId={view.row.userId} />
          {unitsFailed !== null && (
            <p className="text-xs text-destructive" role="alert">
              {c('add.departmentsFailed', { reason: unitsFailed })}
            </p>
          )}
        </div>
      )}
      <div className="space-y-1.5">
        <Label>{c('add.validity')}</Label>
        <RadioGroup
          value={state.validity}
          onValueChange={(v) => set({ validity: v as 'longTerm' | 'until' })}
          className="flex flex-wrap items-center gap-4"
        >
          <label className="flex items-center gap-1.5 text-sm">
            <RadioGroupItem value="longTerm" data-testid="position-members-settings-long-term" />
            {c('add.longTerm')}
          </label>
          <label className="flex flex-wrap items-center gap-1.5 text-sm">
            <RadioGroupItem value="until" data-testid="position-members-settings-until" />
            {c('add.until')}
            <Input
              type="date"
              className="h-8 w-40"
              value={state.endDay}
              min={dayOf(nowMs, zone)}
              onChange={(e) => set({ endDay: e.target.value, validity: 'until' })}
              aria-label={c('add.until')}
              data-testid="position-members-settings-end-day"
            />
            {c('add.untilSuffix')}
          </label>
        </RadioGroup>
        {!endDayValid && (
          <p className="text-xs text-destructive" role="alert">
            {c('add.pickDay')}
          </p>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="position-members-settings-note">{c('col.note')}</Label>
        <Input
          id="position-members-settings-note"
          value={state.reason}
          maxLength={500}
          onChange={(e) => set({ reason: e.target.value })}
          placeholder={c('add.notePlaceholder')}
          data-testid="position-members-settings-note"
        />
      </div>
    </>
  );
}

const settingsValid = (s: SettingsState, nowMs: number, zone: string) =>
  (s.validity === 'longTerm' || isPickableEndDay(s.endDay, nowMs, zone)) && (s.anchor === 'follow' || s.unitId !== '');

/** The busy flag and the refusal line every write dialog keeps; the write runs while the dialog stays open. */
function useDialogWrite(onClose: () => void) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const run = async (write: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    try {
      const refusal = await write();
      if (refusal === null) onClose();
      else setError(refusal);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

interface SettingsDialogBase {
  view: MemberRef;
  positionLabel: string;
  zone: string;
  nowMs: number;
  /** Department names the tab already read, for the person's own and the row's anchor. */
  units: Map<string, string>;
  loadUnits?: () => Promise<MemberUnit[]>;
  /** A delegated administrator: the row must name a department inside their own (no 跟随本人). */
  unitRequired?: boolean;
  said: (err: unknown) => string;
  onClose: () => void;
}

/** Edit a current row in place, or add a person whose row has ended again (mockup `editMem`). */
export function MemberSettingsDialog({
  view,
  positionLabel,
  zone,
  nowMs,
  units,
  loadUnits,
  unitRequired,
  said,
  onSave,
  onClose,
}: SettingsDialogBase & { onSave: (choice: MemberSettingsChoice) => Promise<string | null> }): React.ReactElement {
  const { c } = useMembersCopy();
  const reAdd = statusOf(view.row, nowMs) === 'ended';
  const [state, setState] = React.useState(() => settingsOf(view.row, zone, nowMs));
  const anchor = useAnchorUnits(loadUnits, said);
  const { busy, error, run } = useDialogWrite(onClose);
  const set = (next: Partial<SettingsState>) => setState((prev) => ({ ...prev, ...next }));
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg" data-testid="position-members-edit-dialog">
        <DialogHeader className="px-6 sm:ps-0">
          <DialogTitle>
            {c(reAdd ? 'edit.titleReAdd' : 'edit.title', { name: view.personLabel, position: positionLabel })}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <SettingsFields
            state={state}
            set={set}
            view={view}
            zone={zone}
            nowMs={nowMs}
            units={anchor.units}
            unitNames={units}
            unitsFailed={anchor.failed}
            showUnits={!!loadUnits}
            unitRequired={unitRequired === true}
          />
          {reAdd && <p className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">{c('edit.reAddWhere')}</p>}
          {error && (
            <p className="whitespace-pre-line text-sm text-destructive" role="alert" data-testid="position-members-edit-error">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {c('cancel')}
          </Button>
          <Button
            disabled={busy || !settingsValid(state, nowMs, zone)}
            onClick={() => void run(() => onSave(choiceOf(state)))}
            data-testid="position-members-edit-confirm"
          >
            {busy ? c('write.working') : reAdd ? c('action.reAdd') : c('edit.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** An assignment of the position a person keeps when another one of theirs goes. */
export interface KeptAssignment {
  id: string;
  department: string;
  validity: React.ReactNode;
}

/** The kept assignments, one line each: the department and how long it is valid. Nothing where none is kept. */
export function KeptAssignments({ keeps }: { keeps: KeptAssignment[] }): React.ReactElement | null {
  if (keeps.length === 0) return null;
  return (
    <ul className="list-disc space-y-0.5 ps-5 text-muted-foreground" data-testid="position-members-keeps">
      {keeps.map((k) => (
        <li key={k.id}>
          <span className="font-medium text-foreground">{k.department}</span> ({k.validity})
        </li>
      ))}
    </ul>
  );
}

export interface MoveTarget {
  name: string;
  label: string;
  outsideScope: boolean;
  /** The position grants a set whose holder counts as an administrator: said before the move. */
  administrator?: boolean;
}

/** Move a person to another position in one request: pick the position, keep or change the row's settings. */
export function MoveMemberDialog({
  view,
  positionLabel,
  targets,
  zone,
  nowMs,
  units,
  loadUnits,
  unitRequired,
  loadPersonRows,
  said,
  onMove,
  onClose,
}: SettingsDialogBase & {
  targets: MoveTarget[];
  /** The person's assignments of every position, and of these the other ones of this position, which the move leaves in force. */
  loadPersonRows: () => Promise<{ rows: MemberRow[]; keeps: KeptAssignment[] }>;
  onMove: (target: MoveTarget, rowsOfPerson: MemberRow[], choice: MemberSettingsChoice) => Promise<string | null>;
}): React.ReactElement {
  const { c } = useMembersCopy();
  const [state, setState] = React.useState(() => settingsOf(view.row, zone, nowMs));
  const [personRows, setPersonRows] = React.useState<MemberRow[] | null>(null);
  const [keeps, setKeeps] = React.useState<KeptAssignment[]>([]);
  const [rowsFailed, setRowsFailed] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState('');
  const [picked, setPicked] = React.useState('');
  const anchor = useAnchorUnits(loadUnits, said);
  const { busy, error, run } = useDialogWrite(onClose);
  const set = (next: Partial<SettingsState>) => setState((prev) => ({ ...prev, ...next }));
  const loadRef = React.useRef(loadPersonRows);
  const saidRef = React.useRef(said);
  React.useEffect(() => {
    let cancelled = false;
    loadRef.current().then(
      (answer) => {
        if (cancelled) return;
        setPersonRows(answer.rows);
        setKeeps(answer.keeps);
      },
      (err) => !cancelled && setRowsFailed(saidRef.current(err)),
    );
    return () => {
      cancelled = true;
    };
  }, []);
  const choice = choiceOf(state);
  // Held in the department chosen below: a position held in another one can still be moved to.
  const holds = (position: string) =>
    holdsInUnit(
      (personRows ?? []).filter((r) => r.position === position),
      view.row.userId,
      choice.businessUnitId,
      view.row.organizationId,
      nowMs,
    );
  const shown = targets.filter((t) => matchesSearch(query, [t.label, t.name]));
  const target = targets.find((t) => t.name === picked) ?? null;
  const canSubmit = !!target && !holds(target.name) && personRows !== null && !busy && settingsValid(state, nowMs, zone);
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[95vh] overflow-y-auto sm:max-w-lg" data-testid="position-members-move-dialog">
        <DialogHeader className="px-6 sm:ps-0">
          <DialogTitle>{c('move.title', { name: view.personLabel })}</DialogTitle>
        </DialogHeader>
        <div className="min-w-0 space-y-4">
          <p className="text-sm text-muted-foreground">{c('move.from', { position: positionLabel })}</p>
          <div className="space-y-1.5">
            <Label htmlFor="position-members-move-search">{c('move.to')}</Label>
            <Input
              id="position-members-move-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={c('move.search')}
              data-testid="position-members-move-search"
            />
            <div className="max-h-48 overflow-auto rounded-md border p-1" data-testid="position-members-move-list">
              {rowsFailed !== null ? (
                <p className="p-2 text-sm text-destructive" role="alert">
                  {c('move.loadFailed', { reason: rowsFailed })}
                </p>
              ) : personRows === null ? (
                <p className="flex items-center gap-2 p-2 text-sm text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {c('move.loading')}
                </p>
              ) : shown.length === 0 ? (
                <p className="p-2 text-sm text-muted-foreground">{targets.length === 0 ? c('move.none') : c('add.noMatch')}</p>
              ) : (
                <RadioGroup value={picked} onValueChange={setPicked} className="gap-0">
                  {shown.map((t) => {
                    const why = holds(t.name) ? c('move.holds') : t.outsideScope ? c('move.outsideScope') : null;
                    return (
                      <label
                        key={t.name}
                        className={cn(
                          'flex min-w-0 items-center gap-2 rounded px-2 py-1.5 text-sm',
                          why ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-muted/50',
                        )}
                        data-testid="position-members-move-option"
                        data-position={t.name}
                      >
                        <RadioGroupItem value={t.name} disabled={why !== null} />
                        <span className="max-w-full shrink-0 truncate">{t.label}</span>
                        <span className="min-w-0 truncate text-xs text-muted-foreground">{why ?? t.name}</span>
                      </label>
                    );
                  })}
                </RadioGroup>
              )}
            </div>
          </div>
          <SettingsFields
            state={state}
            set={set}
            view={view}
            zone={zone}
            nowMs={nowMs}
            units={anchor.units}
            unitNames={units}
            unitsFailed={anchor.failed}
            showUnits={!!loadUnits}
            unitRequired={unitRequired === true}
          />
          {target?.administrator && <AdministratorCapabilityNotice />}
          {personRows !== null && (
            <div className="space-y-1 rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground" data-testid="position-members-move-where">
              <p>{c(keeps.length > 0 ? 'move.whereKeeps' : 'move.where', { name: view.personLabel, position: positionLabel })}</p>
              <KeptAssignments keeps={keeps} />
            </div>
          )}
          {error && (
            <p className="whitespace-pre-line text-sm text-destructive" role="alert" data-testid="position-members-move-error">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {c('cancel')}
          </Button>
          <Button
            disabled={!canSubmit}
            onClick={() => target && personRows && void run(() => onMove(target, personRows.filter((r) => r.position === target.name), choice))}
            data-testid="position-members-move-confirm"
          >
            {busy ? c('write.working') : c('move.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
