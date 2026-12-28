// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A position's Members tab: add several people at once (mockup `addMem`).
 * The people offered are the ones the server would accept as holders (the
 * active organization's members). A person who holds the position already may
 * be added in another department (objectstack#44073); in the department chosen
 * here they are listed as holding it and cannot be picked. Each is added
 * long-term or until an end day, that day included, with an optional
 * department anchor and note. The write is the caller's; a refusal is shown
 * here in the server's words and the dialog stays open.
 */

import * as React from 'react';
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
  RadioGroup,
  RadioGroupItem,
  cn,
} from '@object-ui/components';
import { AdministratorCapabilityNotice } from '@object-ui/fields';
import { Loader2 } from 'lucide-react';
import { useMembersCopy } from './membersCopy.js';
import { CoverageOfChoice } from '../../companies/CompanyCoverageLine.js';
import { sentenceGap } from '../positionsCopy.js';
import { dayOf, isPickableEndDay, matchesSearch } from './membersModel.js';
import type { MemberCandidates, MemberUnit } from './membersReads.js';

/** What one add writes, as the admin chose it. */
export interface AddMembersChoice {
  userIds: string[];
  /** The inclusive end day (`YYYY-MM-DD`), or `null` for long-term. */
  endDay: string | null;
  businessUnitId: string | null;
  reason: string;
  /** The picked people's names as the dialog listed them, for a refusal that names someone not yet a member. */
  labels: Record<string, string>;
}

export interface AddMembersDialogProps {
  positionLabel: string;
  /** The organization's zone and the clock, for the end-day picker. */
  zone: string;
  nowMs: number;
  loadCandidates: () => Promise<MemberCandidates>;
  /**
   * Whether a person holds the position already in a department (`null`: with no
   * department named). Left out where no holder is among the candidates.
   */
  holdsIn?: (userId: string, unitId: string | null) => boolean;
  /** Reads the departments an add may anchor at; absent where the composition has none. */
  loadUnits?: () => Promise<MemberUnit[]>;
  /**
   * A delegated administrator: every add names a department inside their own
   * (the server refuses an add with none), so 跟随本人 is not offered and a
   * department must be picked before 保存.
   */
  unitRequired?: boolean;
  /** The people offered are the active organization's members. */
  organizationMembersOnly: boolean;
  /** The position grants a set whose holder counts as an administrator: said before the add. */
  administrator?: boolean;
  /** Writes the add; answers the refusal text to show, or `null` when every person landed. */
  onAdd: (choice: AddMembersChoice) => Promise<string | null>;
  onClose: () => void;
  /** The server's sentence out of a refused read. */
  said: (err: unknown) => string;
}

const DEFAULT_END_OFFSET_DAYS = 90;

export function AddMembersDialog({
  positionLabel,
  zone,
  nowMs,
  loadCandidates,
  holdsIn,
  loadUnits,
  unitRequired = false,
  organizationMembersOnly,
  administrator = false,
  onAdd,
  onClose,
  said,
}: AddMembersDialogProps): React.ReactElement {
  const { locale, c } = useMembersCopy();
  const [candidates, setCandidates] = React.useState<MemberCandidates | null>(null);
  const [candidatesFailed, setCandidatesFailed] = React.useState<string | null>(null);
  const [units, setUnits] = React.useState<MemberUnit[] | null>(null);
  const [unitsFailed, setUnitsFailed] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState('');
  const [picked, setPicked] = React.useState<string[]>([]);
  const [validity, setValidity] = React.useState<'longTerm' | 'until'>('longTerm');
  const [endDay, setEndDay] = React.useState(() => dayOf(nowMs + DEFAULT_END_OFFSET_DAYS * 24 * 60 * 60 * 1000, zone));
  const [anchor, setAnchor] = React.useState<'follow' | 'pick'>(unitRequired ? 'pick' : 'follow');
  const [unitId, setUnitId] = React.useState('');
  const [reason, setReason] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // The loaders are read once, when the dialog opens.
  const loadCandidatesRef = React.useRef(loadCandidates);
  const loadUnitsRef = React.useRef(loadUnits);
  const saidRef = React.useRef(said);
  const unitRequiredRef = React.useRef(unitRequired);
  React.useEffect(() => {
    let cancelled = false;
    loadCandidatesRef.current().then(
      (answer) => !cancelled && setCandidates(answer),
      (err) => !cancelled && setCandidatesFailed(saidRef.current(err)),
    );
    loadUnitsRef.current?.().then(
      (answer) => {
        if (cancelled) return;
        setUnits(answer);
        // One department to pick from: it is the only answer a delegate has, so it is picked.
        if (unitRequiredRef.current && answer.length === 1) setUnitId(answer[0]!.id);
      },
      (err) => !cancelled && setUnitsFailed(saidRef.current(err)),
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const shown = (candidates?.people ?? []).filter((p) =>
    matchesSearch(query, [p.label, p.email, p.unitId ? candidates?.units.get(p.unitId) : null]),
  );
  const endDayValid = validity === 'longTerm' || isPickableEndDay(endDay, nowMs, zone);
  const anchorValid = (anchor === 'follow' && !unitRequired) || unitId !== '';
  const chosenUnit = anchor === 'pick' || unitRequired ? unitId : null;
  // A pick stays while another department is chosen, and counts again once it can be added there.
  const holds = (id: string) => holdsIn?.(id, chosenUnit) === true;
  const adding = picked.filter((id) => !holds(id));
  const canSubmit = adding.length > 0 && endDayValid && anchorValid && !busy;

  const toggle = (id: string, on: boolean) =>
    setPicked((prev) => (on ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((x) => x !== id)));

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const refusal = await onAdd({
        userIds: adding,
        endDay: validity === 'until' ? endDay : null,
        businessUnitId: chosenUnit,
        reason,
        labels: Object.fromEntries(
          (candidates?.people ?? []).filter((p) => adding.includes(p.id)).map((p) => [p.id, p.label]),
        ),
      });
      if (refusal === null) onClose();
      else setError(refusal);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg" data-testid="position-members-add-dialog">
        <DialogHeader className="px-6 sm:ps-0">
          <DialogTitle>{c('add.title', { position: positionLabel })}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="position-members-add-search">{c('add.members')}</Label>
            <Input
              id="position-members-add-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={c('search')}
              data-testid="position-members-add-search"
            />
            <div className="max-h-56 overflow-auto rounded-md border p-1" data-testid="position-members-add-list">
              {candidatesFailed !== null ? (
                <p className="p-2 text-sm text-destructive" role="alert" data-testid="position-members-add-candidates-failed">
                  {c('add.candidatesFailed', { reason: candidatesFailed })}
                </p>
              ) : candidates === null ? (
                <p className="flex items-center gap-2 p-2 text-sm text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {c('add.loading')}
                </p>
              ) : candidates.people.length === 0 ? (
                <p className="p-2 text-sm text-muted-foreground" data-testid="position-members-add-none">
                  {c('add.noCandidates')}
                </p>
              ) : shown.length === 0 ? (
                <p className="p-2 text-sm text-muted-foreground">{c('add.noMatch')}</p>
              ) : (
                shown.map((p) => {
                  const unit = p.unitId ? candidates.units.get(p.unitId) : undefined;
                  const held = holds(p.id);
                  const detail = held ? c('move.holds') : unit ?? p.email;
                  return (
                    <label
                      key={p.id}
                      className={cn(
                        'flex items-center gap-2 rounded px-2 py-1.5 text-sm',
                        held ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-muted/50',
                      )}
                      data-testid="position-members-add-option"
                      data-user={p.id}
                    >
                      <Checkbox
                        checked={!held && picked.includes(p.id)}
                        disabled={held}
                        onCheckedChange={(v) => toggle(p.id, v === true)}
                      />
                      <span className="min-w-0 truncate">{p.label}</span>
                      {detail && <span className="min-w-0 truncate text-xs text-muted-foreground">{detail}</span>}
                    </label>
                  );
                })
              )}
            </div>
            {candidates?.truncated && (
              <p className="text-xs text-muted-foreground">{c('add.truncated', { count: candidates.people.length })}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label>{c('add.validity')}</Label>
            <RadioGroup
              value={validity}
              onValueChange={(v) => setValidity(v as 'longTerm' | 'until')}
              className="flex flex-wrap items-center gap-4"
            >
              <label className="flex items-center gap-1.5 text-sm">
                <RadioGroupItem value="longTerm" data-testid="position-members-add-long-term" />
                {c('add.longTerm')}
              </label>
              <label className="flex flex-wrap items-center gap-1.5 text-sm">
                <RadioGroupItem value="until" data-testid="position-members-add-until" />
                {c('add.until')}
                <Input
                  type="date"
                  className="h-8 w-40"
                  value={endDay}
                  min={dayOf(nowMs, zone)}
                  onChange={(e) => {
                    setEndDay(e.target.value);
                    setValidity('until');
                  }}
                  aria-label={c('add.until')}
                  data-testid="position-members-add-end-day"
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

          {loadUnits && (
            <div className="space-y-1.5">
              <Label>{c('add.department')}</Label>
              <RadioGroup
                value={anchor}
                onValueChange={(v) => setAnchor(v as 'follow' | 'pick')}
                className="flex flex-wrap items-center gap-4"
              >
                {!unitRequired && (
                  <label className="flex items-center gap-1.5 text-sm">
                    <RadioGroupItem value="follow" data-testid="position-members-add-follow" />
                    {c('add.departmentFollow')}
                  </label>
                )}
                {units && units.length > 0 && (
                  <label className="flex flex-wrap items-center gap-1.5 text-sm">
                    <RadioGroupItem value="pick" data-testid="position-members-add-pick-unit" />
                    {c('add.departmentPick')}
                    <select
                      className="h-8 rounded-md border bg-background px-2 text-sm"
                      value={unitId}
                      onChange={(e) => {
                        setUnitId(e.target.value);
                        setAnchor('pick');
                      }}
                      aria-label={c('add.departmentPick')}
                      data-testid="position-members-add-unit"
                    >
                      <option value="" />
                      {units.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </RadioGroup>
              <p className="text-xs text-muted-foreground">
                {c(unitRequired ? 'add.departmentHintDelegate' : 'add.departmentHint')}
              </p>
              <CoverageOfChoice unitId={chosenUnit} />
              {unitRequired && units !== null && units.length === 0 && (
                <p className="text-xs text-destructive" role="alert" data-testid="position-members-add-no-unit">
                  {c('add.departmentNoneDelegate')}
                </p>
              )}
              {unitsFailed !== null && (
                <p className="text-xs text-destructive" role="alert">
                  {c('add.departmentsFailed', { reason: unitsFailed })}
                </p>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="position-members-add-note">{c('add.note')}</Label>
            <Input
              id="position-members-add-note"
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
              placeholder={c('add.notePlaceholder')}
              data-testid="position-members-add-note"
            />
          </div>

          {administrator && <AdministratorCapabilityNotice />}
          <p className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            {c(unitRequired ? 'add.whereDelegate' : 'add.where')}
            {organizationMembersOnly ? `${sentenceGap(locale)}${c('add.whereOrganization')}` : ''}
          </p>

          {error && (
            <p className="whitespace-pre-line text-sm text-destructive" role="alert" data-testid="position-members-add-error">
              {error}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {c('cancel')}
          </Button>
          <Button disabled={!canSubmit} onClick={() => void submit()} data-testid="position-members-add-confirm">
            {busy ? c('write.working') : c('add.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
