/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Asks before a business unit is saved with another kind or another parent
 * (objectstack#44086): whose company changes, which records are left in the old
 * one, and whether to move them. Cancel saves nothing.
 *
 * `UnitCompanyChangeHost` loads this with the first unit saved and guards the
 * data source with it (`ObjectStackAdapter.guardWrites`), so every place that
 * changes a unit asks: the forms, an inline edit, a list cell, a bulk edit.
 * Creating a unit asks nothing, whatever its kind. A save that moves nobody and
 * leaves no record behind asks nothing, and neither does one in an organization
 * with fewer than two companies: the server answers no groups for both.
 *
 * The records are moved after the unit is stored, a page at a time. The save does
 * not wait for them; this dialog stays until they are done.
 */

import { useId, useState, type ReactNode } from 'react';
import {
  Button,
  Checkbox,
  Combobox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
} from '@object-ui/components';
import { WriteCancelledError, type ObjectStackAdapter, type WriteGuard } from '@object-ui/data-objectstack';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { notifyDataChanged } from '@object-ui/react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { failureText } from './moveCompany.js';
import { CompanyAccessNote, MoveCompanyReportView } from './MoveCompanyDialog.js';
import {
  moveGroup,
  movedInFull,
  recordCount,
  unitChangesOf,
  type UnitCompanyGroup,
  type UnitCompanyPreview,
  type UnitMoveOutcome,
} from './unitCompanyChange.js';

/** Where the records of one group go: nowhere (`null`), or to the company with this key. */
type Choice = string | null;

interface Question {
  /** Of its own per question, so that no choice of one stands in the next. */
  id: number;
  preview: UnitCompanyPreview | null;
  /** The preview could not be read. */
  failure: string | null;
  /** The units this save gives another kind than company. */
  otherKind: ReadonlySet<string>;
  answer: (choices: Choice[] | null) => void;
}

type Phase =
  | { is: 'asking'; question: Question }
  | { is: 'saving'; question: Question }
  | { is: 'moving'; done: number; total: number }
  | { is: 'done'; outcomes: UnitMoveOutcome[]; failure: string | null };

/** The questions about the units of one data source: its guard, and the end of both. */
export interface UnitCompanyQuestions {
  guard: WriteGuard;
  stop: () => void;
}

/** `draw` takes the dialog as it stands, or `null` while nothing is asked. */
export function unitCompanyQuestions(
  adapter: Pick<ObjectStackAdapter, 'getClient' | 'getObjectSchema'>,
  tRef: { readonly current: ReturnType<typeof useObjectTranslation>['t'] },
  draw: (dialog: ReactNode) => void,
): UnitCompanyQuestions {
  let live = true;
  /** Settles when the dialog is free again: one question at a time. */
  let free: Promise<void> = Promise.resolve();
  let pending: ((choices: null) => void) | null = null;
  let asked = 0;
  const show = (phase: Phase | null): void => {
    draw(phase && <UnitCompanyDialog phase={phase} onClose={() => show(null)} />);
  };

  const guard: WriteGuard = async ({ records }) => {
    const { changes, at } = unitChangesOf(records);
    if (changes.length === 0) return;
    const { data } = adapter.getClient();
    const [preview, failure] = await data.previewUnitCompanyChange(changes).then(
      (answer) => [answer, null] as const,
      (err: unknown) => [null, failureText(err)] as const,
    );
    if (!live || preview?.groups.length === 0) return;

    const before = free;
    let release!: () => void;
    free = new Promise((resolve) => { release = resolve; });
    await before;
    if (!live) {
      release();
      throw new WriteCancelledError(tRef.current('console.unitCompany.cancelled'));
    }
    const otherKind = new Set(changes.flatMap(({ unitId, kind }) => (kind !== undefined && kind !== 'company' ? [unitId] : [])));
    let question!: Question;
    const choices = await new Promise<Choice[] | null>((resolve) => {
      const answer = (given: Choice[] | null): void => { pending = null; resolve(given); };
      pending = answer;
      question = { id: ++asked, preview, failure, otherKind, answer };
      show({ is: 'asking', question });
    });
    const close = (): void => { show(null); release(); };
    if (!choices) {
      close();
      throw new WriteCancelledError(tRef.current('console.unitCompany.cancelled'));
    }
    const moves = (preview?.groups ?? []).flatMap((group, index) => (choices[index] ? [{ group, key: choices[index] }] : []));
    if (moves.length === 0) { close(); return; }
    show({ is: 'saving', question });

    return (stored) => {
      // Nothing moves for a save that was refused, whose refusal its own caller
      // shows, and nothing where one of the units was: the question was about all.
      const refused = at.filter((record) => !stored[record]).length;
      if (refused === at.length) { close(); return; }
      if (refused > 0) {
        show({ is: 'done', outcomes: [], failure: tRef.current('console.unitCompany.partly') });
        release();
        return;
      }
      void (async () => {
        const total = moves.reduce((sum, { group }) => sum + recordCount(group), 0);
        let done = 0;
        const outcomes: UnitMoveOutcome[] = [];
        show({ is: 'moving', done, total });
        for (const { group, key } of moves) {
          const company = preview!.companies.find(({ id }) => id === key);
          if (!company) continue;
          outcomes.push(...await moveGroup(adapter, group, company, (some) => {
            done += some;
            show({ is: 'moving', done: Math.min(done, total), total });
          }));
          if (outcomes.some(({ report }) => report.stopped !== undefined)) break;
        }
        for (const { object, report } of outcomes) {
          notifyDataChanged({ objectName: object });
          for (const detail of report.details ?? []) notifyDataChanged({ objectName: detail.object });
        }
        if (outcomes.every(movedInFull)) {
          const moved = outcomes.reduce((sum, { report }) => sum + report.updated, 0);
          toast.success(tRef.current('console.unitCompany.moved', { count: moved }));
          close();
        } else {
          show({ is: 'done', outcomes, failure: null });
          // The next question may replace a report nobody closed.
          release();
        }
      })();
    };
  };

  return {
    guard,
    stop: () => {
      live = false;
      pending?.(null);
    },
  };
}

function UnitCompanyDialog({ phase, onClose }: { phase: Phase; onClose: () => void }) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        if (phase.is === 'asking') phase.question.answer(null);
        else if (phase.is === 'done') onClose();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"
        data-testid="unit-company-dialog"
        {...(phase.is === 'done' && phase.failure !== null ? { 'aria-describedby': undefined } : {})}
      >
        {phase.is === 'asking' || phase.is === 'saving'
          ? <UnitCompanyQuestion key={phase.question.id} question={phase.question} saving={phase.is === 'saving'} />
          : <UnitCompanyMove phase={phase} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

/** A `unit` group whose unit keeps its kind: it got a first company below it. */
const standsForGroup = (group: UnitCompanyGroup, { otherKind }: Question): boolean =>
  group.reason === 'unit' && !!group.from && !otherKind.has(group.from.id);

/**
 * The records of a unit that stops being a company are ticked where a company
 * above it takes them. Where there is none, nobody said whose they are, so the
 * person ticks them and picks one.
 */
function firstChoices({ preview }: Question): Array<{ ticked: boolean; key: string }> {
  return (preview?.groups ?? []).map((group) => (
    { ticked: group.reason === 'unit' && group.to !== null && recordCount(group) > 0, key: group.to?.id ?? '' }
  ));
}

function UnitCompanyQuestion({ question, saving }: { question: Question; saving: boolean }) {
  const { t } = useObjectTranslation();
  const groups = question.preview?.groups ?? [];
  const [choices, setChoices] = useState(() => firstChoices(question));
  const total = groups.reduce((sum, group, index) => (choices[index].ticked && choices[index].key ? sum + recordCount(group) : sum), 0);
  // A tick without a company to go to is no choice yet.
  const open = choices.some((choice) => choice.ticked && !choice.key);

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('console.unitCompany.title')}</DialogTitle>
        <DialogDescription>{t('console.unitCompany.description')}</DialogDescription>
      </DialogHeader>
      {question.failure !== null ? (
        <p role="alert" className="text-sm text-destructive">{t('console.moveCompany.previewFailed', { message: question.failure })}</p>
      ) : (
        <div className="grid gap-5">
          {groups.map((group, index) => (
            <UnitCompanyGroupView
              key={`${group.reason}:${group.from?.id ?? ''}:${group.to?.id ?? ''}`}
              group={group}
              companies={question.preview!.companies}
              top={standsForGroup(group, question)}
              choice={choices[index]}
              disabled={saving}
              onChoice={(choice) => setChoices((before) => before.map((known, i) => (i === index ? choice : known)))}
            />
          ))}
          {groups.some((group) => group.objects.length > 0) && <CompanyAccessNote />}
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={saving} onClick={() => question.answer(null)} data-testid="unit-company-cancel">
          {t('console.moveCompany.cancel')}
        </Button>
        <Button
          type="button"
          disabled={saving || open}
          aria-busy={saving || undefined}
          onClick={() => question.answer(choices.map((choice) => (choice.ticked ? choice.key : null)))}
          data-testid="unit-company-save"
        >
          {saving && <Loader2 className="me-2 size-4 animate-spin" aria-hidden="true" />}
          {question.failure !== null
            ? t('console.unitCompany.saveAnyway')
            : total > 0 ? t('console.unitCompany.saveAndMove', { count: total }) : t('console.unitCompany.save')}
        </Button>
      </DialogFooter>
    </>
  );
}

function UnitCompanyGroupView({ group, companies, top, choice, disabled, onChoice }: {
  group: UnitCompanyGroup;
  companies: UnitCompanyPreview['companies'];
  /** See {@link standsForGroup}. */
  top: boolean;
  choice: { ticked: boolean; key: string };
  disabled: boolean;
  onChoice: (choice: { ticked: boolean; key: string }) => void;
}) {
  const { t } = useObjectTranslation();
  const { objectLabel } = useObjectLabel();
  const tickId = useId();
  const targetId = useId();
  const from = group.from?.name ?? '';
  const to = group.to?.name ?? '';
  const count = recordCount(group);
  const lost = group.reason === 'unit';
  const along = [...new Map(group.objects.flatMap((entry) => entry.along).map((detail) => [detail.object, detail])).values()];
  const label = (entry: { object: string; label: string }): string => objectLabel({ name: entry.object, label: entry.label });

  return (
    <section className="grid gap-2 text-sm" data-testid="unit-company-group">
      <h3 className="font-medium">
        {lost
          ? t(top ? 'console.unitCompany.group' : 'console.unitCompany.lost', { unit: from })
          : !group.to ? t('console.unitCompany.leave', { count: group.people, from })
            : group.from ? t('console.unitCompany.change', { count: group.people, from, to })
              : t('console.unitCompany.join', { count: group.people, to })}
      </h3>
      {(lost ? group.people > 0 : true) && (
        <p className="text-muted-foreground">
          {lost
            ? (group.to
                ? t('console.unitCompany.join', { count: group.people, to })
                : t('console.unitCompany.lostPeople', { count: group.people }))
            : group.to ? t('console.unitCompany.createThere', { to }) : t('console.unitCompany.chooseThemselves')}
        </p>
      )}
      {group.objects.length > 0 && (
        <>
          <p className="mt-1">
            {lost ? t('console.unitCompany.recordsOf', { unit: from })
              : group.from ? t('console.unitCompany.recordsOwnedIn', { from })
                : t('console.unitCompany.recordsOwnedNone')}
          </p>
          <ul className="grid gap-1 rounded-md border px-3 py-2">
            {group.objects.map((entry) => (
              <li key={entry.object} className="flex justify-between gap-4" data-testid={`unit-company-object-${entry.object}`}>
                <span className="min-w-0 break-words">{label(entry)}</span>
                <span className="shrink-0 tabular-nums">{entry.count}</span>
              </li>
            ))}
          </ul>
          <div className="flex items-start gap-2">
            <Checkbox
              id={tickId}
              className="mt-0.5"
              checked={choice.ticked}
              disabled={disabled}
              onCheckedChange={(checked) => onChoice({ ...choice, ticked: checked === true })}
              data-testid="unit-company-tick"
            />
            <div className="grid min-w-0 flex-1 gap-1.5">
              <label htmlFor={tickId} className="font-medium">
                {lost ? t('console.unitCompany.move', { count }) : t('console.unitCompany.moveTo', { count, company: to })}
              </label>
              {lost && (
                <>
                  <Label htmlFor={targetId} className="sr-only">{t('console.moveCompany.target')}</Label>
                  <Combobox
                    id={targetId}
                    className="w-full"
                    options={companies.map((company) => ({ value: company.id, label: company.name }))}
                    value={choice.key}
                    onValueChange={(key) => onChoice({ ...choice, key })}
                    placeholder={t('console.moveCompany.targetPlaceholder')}
                    searchPlaceholder={t('console.moveCompany.search')}
                    emptyText={t('console.moveCompany.noMatch')}
                    disabled={disabled || !choice.ticked}
                    data-testid="unit-company-target"
                  />
                </>
              )}
              {along.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  {t('console.moveCompany.detailBelow', { objects: along.map(label).join(t('validation.formInvalidJoiner')) })}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {lost ? t(top ? 'console.unitCompany.elseGroup' : 'console.unitCompany.elseLost', { unit: from })
                  : group.from ? t('console.unitCompany.elseStay', { from }) : t('console.unitCompany.elseNone')}
              </p>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function UnitCompanyMove({ phase, onClose }: { phase: Extract<Phase, { is: 'moving' | 'done' }>; onClose: () => void }) {
  const { t } = useObjectTranslation();
  const { objectLabel } = useObjectLabel();
  // Not every unit was saved then, and nothing moved: that sentence is all there is to say.
  const failure = phase.is === 'done' ? phase.failure : null;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{failure ?? t('console.unitCompany.moveTitle')}</DialogTitle>
        {failure === null && <DialogDescription>{t('console.unitCompany.saved')}</DialogDescription>}
      </DialogHeader>
      {phase.is === 'moving' ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status" data-testid="unit-company-progress">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          {t('console.unitCompany.progress', { done: phase.done, total: phase.total })}
        </p>
      ) : (
        <>
          <div className="grid gap-4">
            {phase.outcomes.map((outcome) => (
              <section key={`${outcome.object}:${outcome.company}`} className="grid gap-1">
                <h3 className="text-sm font-medium">{objectLabel({ name: outcome.object, label: outcome.label })}</h3>
                <MoveCompanyReportView
                  report={outcome.report}
                  company={outcome.company}
                  recordName={(id) => outcome.names.get(id) ?? id}
                  detailLabels={new Map()}
                />
              </section>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" onClick={onClose} data-testid="unit-company-close">{t('console.moveCompany.close')}</Button>
          </DialogFooter>
        </>
      )}
    </>
  );
}
