/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * MoveCompanyDialog: the one dialog that moves records to another company
 * (objectstack#44086), opened by the record page's header action and by a
 * list's selection bar.
 *
 * It asks which company, and shows before anything changes how many records
 * would move and what is under them. The move changes the named records only:
 * details of the same company go along when their box is ticked, and no box is
 * ticked in advance. Details of another company stay where somebody put them.
 *
 * It writes as the signed-in user through `@objectstack/client`. The server is
 * the only judge: a record the caller may not move comes back with the server's
 * own sentence, and the others go on.
 *
 * Once a company is chosen, it names the records that company cannot take
 * because it holds their number already (objectstack#44085). That is a forecast:
 * the move stays on offer, and moves the others. The other company's record is
 * never named.
 *
 * A record in a company the person does not reach stays (objectstack#46272): the
 * preview says so in the server's sentence, and it is not counted among those that move.
 *
 * Moving a record changes who reaches it wherever something goes by its company:
 * the record scope `company`, a default visibility that says own company, a sharing
 * rule that shares only within the record's company, and a condition somebody wrote
 * on the company in a sharing rule or a row rule. The dialog says so
 * ({@link CompanyAccessNote}).
 */

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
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
import { Loader2 } from 'lucide-react';
import { getRecordDisplayName } from '@object-ui/core';
import type { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { notifyDataChanged, useAdapter } from '@object-ui/react';
import { toast } from 'sonner';
import { recordIdOf } from './changeOwner.js';
import {
  COMPANY_FIELD,
  failureText,
  moveCompanyPlan,
  moveInFull,
  previewInFull,
  type MoveCompanyObjectDef,
  type MoveCompanyPreview,
  type MoveCompanyReport,
} from './moveCompany.js';

/** Whose access a change of company changes: the one place that says it. */
export function CompanyAccessNote() {
  const { t } = useObjectTranslation();
  return <p className="text-xs text-muted-foreground">{t('console.moveCompany.access')}</p>;
}

type RunState =
  | { phase: 'idle' }
  | { phase: 'running' }
  | { phase: 'refused'; message: string }
  | { phase: 'done'; report: MoveCompanyReport };

/** The preview for the chosen company; no `answer` where it could not be had. */
type Forecast = { companyId: string; answer?: MoveCompanyPreview };

export interface MoveCompanyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  objectDef: MoveCompanyObjectDef;
  /** The records to move, as their surface read them, each with its id. */
  records: ReadonlyArray<Record<string, unknown>>;
}

export function MoveCompanyDialog({ open, onOpenChange, objectDef, records }: MoveCompanyDialogProps) {
  const { t } = useObjectTranslation();
  const { objectLabel } = useObjectLabel();
  const adapter = useAdapter() as ObjectStackAdapter | null;
  const objectName = String(objectDef?.name ?? '');
  const ids = useMemo(() => records.map(recordIdOf).filter((id): id is string => id !== undefined), [records]);
  const idsKey = JSON.stringify(ids);
  const [preview, setPreview] = useState<MoveCompanyPreview | null>(null);
  const [previewFailure, setPreviewFailure] = useState<string | null>(null);
  const [companyId, setCompanyId] = useState('');
  const [asked, setAsked] = useState<Forecast | null>(null);
  const [ticks, setTicks] = useState<ReadonlySet<string>>(() => new Set());
  const [run, setRun] = useState<RunState>({ phase: 'idle' });
  const formId = useId();
  const targetId = useId();

  // Each opening asks again, and starts from nothing chosen.
  useEffect(() => {
    if (!open || !adapter) return;
    let live = true;
    setPreview(null);
    setPreviewFailure(null);
    setCompanyId('');
    setAsked(null);
    setTicks(new Set());
    setRun({ phase: 'idle' });
    const data = adapter.getClient().data;
    previewInFull((object, some) => data.previewMoveToCompany(object, some), objectName, JSON.parse(idsKey) as string[]).then(
      (answer) => { if (live) setPreview(answer); },
      (err: unknown) => { if (live) setPreviewFailure(failureText(err)); },
    );
    return () => { live = false; };
  }, [open, adapter, objectName, idsKey]);

  // Which records the chosen company cannot take. An answer for another choice is not shown.
  useEffect(() => {
    if (!open || !adapter || !companyId) return;
    let live = true;
    const data = adapter.getClient().data;
    previewInFull((object, some, options) => data.previewMoveToCompany(object, some, options), objectName, JSON.parse(idsKey) as string[], companyId).then(
      (answer) => { if (live) setAsked({ companyId, answer }); },
      () => { if (live) setAsked({ companyId }); },
    );
    return () => { live = false; };
  }, [open, adapter, objectName, idsKey, companyId]);
  const forecast = asked?.companyId === companyId ? asked : null;
  // An empty list says that none stays. No list says that nobody compared: the
  // question failed, or the server names none to this caller.
  const compared = forecast?.answer?.duplicates;

  /** A company by name: one on offer, or one the records brought along (a unit that is no company now is not on offer). */
  const companyName = (id: string | null): string => {
    if (id === null) return t('console.moveCompany.noCompany');
    const known = preview?.companies.find((company) => company.id === id)?.name;
    if (known) return known;
    for (const record of records) {
      const value = record[COMPANY_FIELD] as { id?: unknown; name?: unknown } | null | undefined;
      if (value && typeof value === 'object' && String(value.id) === id && typeof value.name === 'string' && value.name) return value.name;
    }
    return t('console.moveCompany.otherCompany');
  };
  const recordName = (id: string): string => {
    const record = records.find((candidate) => recordIdOf(candidate) === id);
    return record ? getRecordDisplayName(objectDef, record) : id;
  };

  // The one company every record is in is nowhere to move them.
  const only = preview?.records.length === 1 ? preview.records[0]!.companyId : undefined;
  const options = (preview?.companies ?? [])
    .filter((company) => company.id !== only)
    .map((company) => ({ value: company.id, label: company.name }));
  const plan = preview && companyId ? moveCompanyPlan(forecast?.answer ?? preview, companyId, ticks) : null;
  const done = run.phase === 'done';
  const running = run.phase === 'running';
  const canSubmit = !!plan && plan.total > 0 && !running && !done;

  // A record page takes the dialog down while it reads its record again, and what
  // could not move, and why, would be gone unread. So after a move that did not all
  // go, the pages are told when the dialog goes, whoever takes it down.
  const untold = useRef<(() => void) | null>(null);
  const shown = useRef(false);
  const tell = () => {
    const say = untold.current;
    untold.current = null;
    say?.();
  };
  useEffect(() => {
    shown.current = open;
    return () => { shown.current = false; tell(); };
  }, [open]);
  const sayChanged = (report: MoveCompanyReport) => {
    notifyDataChanged({ objectName, ...(ids.length === 1 ? { recordId: ids[0]! } : {}) });
    for (const outcome of report.details ?? []) notifyDataChanged({ objectName: outcome.object });
  };
  const close = () => {
    onOpenChange(false);
    tell();
  };

  const submit = async () => {
    if (!adapter || !plan || !canSubmit) return;
    const along = plan.details.filter((detail) => detail.movable > 0 && ticks.has(detail.object)).map((detail) => detail.object);
    setRun({ phase: 'running' });
    try {
      const data = adapter.getClient().data;
      const report = await moveInFull((object, some, request) => data.moveToCompany(object, some, request), objectName, ids, companyId, along);
      const incomplete = report.stopped !== undefined || report.failed > 0
        || report.details?.some((outcome) => outcome.failed > 0 || outcome.remaining > 0 || outcome.readFailure);
      if (incomplete) {
        untold.current = () => sayChanged(report);
        if (!shown.current) tell();
        setRun({ phase: 'done', report });
        return;
      }
      sayChanged(report);
      toast.success(t('console.moveCompany.changed', { company: companyName(companyId) }));
      onOpenChange(false);
    } catch (err) {
      setRun({ phase: 'refused', message: failureText(err) });
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (next) onOpenChange(next); else if (!running) close(); }}>
      <DialogContent className="sm:max-w-md" data-testid="move-company-dialog">
        <DialogHeader>
          <DialogTitle>{t('console.moveCompany.title')}</DialogTitle>
          <DialogDescription data-testid="move-company-now">
            {ids.length === 1
              ? (only === undefined
                  ? recordName(ids[0]!)
                  : t(only === null ? 'console.moveCompany.nowNone' : 'console.moveCompany.now', {
                      record: recordName(ids[0]!),
                      company: companyName(only),
                    }))
              : t('console.moveCompany.selected', { count: ids.length })}
          </DialogDescription>
        </DialogHeader>

        {done ? (
          <MoveCompanyReportView
            report={run.report}
            company={companyName(companyId)}
            recordName={recordName}
            detailLabels={new Map(preview?.details.flatMap((detail) => [detail, ...detail.below]).map((entry) => [entry.object, entry.label]))}
          />
        ) : previewFailure !== null ? (
          <p role="alert" className="text-sm text-destructive">
            {t('console.moveCompany.previewFailed', { message: previewFailure })}
          </p>
        ) : !preview ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            {t('console.moveCompany.loading')}
          </p>
        ) : (
          <form id={formId} className="grid gap-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
            <div className="grid gap-2">
              <Label htmlFor={targetId}>{t('console.moveCompany.target')}</Label>
              <Combobox
                id={targetId}
                className="w-full"
                options={options}
                value={companyId}
                onValueChange={(next) => { setCompanyId(next); setRun({ phase: 'idle' }); }}
                placeholder={t('console.moveCompany.targetPlaceholder')}
                searchPlaceholder={t('console.moveCompany.search')}
                emptyText={t('console.moveCompany.noMatch')}
                disabled={running}
                data-testid="move-company-target"
              />
            </div>
            {preview.unavailable > 0 && (
              <p className="text-sm text-muted-foreground" data-testid="move-company-unavailable">
                {t('console.moveCompany.unavailable', { count: preview.unavailable })}
              </p>
            )}
            {preview.unreached && (
              <div className="grid gap-1 text-sm" role="status" data-testid="move-company-unreached">
                <p>{preview.unreached.message}</p>
                {ids.length > 1 && (
                  <ul className="grid max-h-32 gap-1 overflow-y-auto text-xs font-medium">
                    {preview.unreached.ids.map((id) => <li key={id} className="break-words">{recordName(id)}</li>)}
                  </ul>
                )}
              </div>
            )}
            {plan && ids.length > 1 && (
              <Section title={t('console.moveCompany.changes')}>
                <ul className="grid gap-1 text-sm">
                  {preview.records.map((entry) => (
                    <li key={entry.companyId ?? ''} className="flex justify-between gap-4" data-testid="move-company-change">
                      <span className="min-w-0 break-words">
                        {entry.companyId === companyId
                          ? t('console.moveCompany.alreadyThere', { company: companyName(companyId) })
                          : t('console.moveCompany.fromTo', { from: companyName(entry.companyId), to: companyName(companyId) })}
                      </span>
                      <span className="shrink-0 tabular-nums">{t('console.moveCompany.recordCount', { count: entry.count })}</span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
            {compared && compared.length > 0 && (
              <div className="grid gap-1 text-sm" role="status" data-testid="move-company-duplicates">
                <p>{t('console.moveCompany.duplicates', { count: compared.length, company: companyName(companyId) })}</p>
                <ul className="grid max-h-32 gap-1 overflow-y-auto text-xs font-medium">
                  {compared.map((id) => <li key={id} className="break-words">{recordName(id)}</li>)}
                </ul>
              </div>
            )}
            {forecast && !compared && (
              <p className="text-sm text-muted-foreground" role="status" data-testid="move-company-duplicates-unread">
                {t('console.moveCompany.duplicatesUnread', { company: companyName(companyId) })}
              </p>
            )}
            {plan && plan.details.length > 0 && (
              <Section title={t('console.moveCompany.details')}>
                {plan.details.map((detail) => {
                  const tickId = `${formId}-${detail.object}`;
                  const ahead = forecast?.answer?.details.find((candidate) => candidate.object === detail.object);
                  const stays = ahead?.duplicates?.length ?? 0;
                  // Without a list for this object, none of its records was compared.
                  const unchecked = !compared ? 0 : ahead?.duplicates ? ahead.notCompared ?? 0 : detail.movable;
                  return (
                    <div key={detail.object} className="flex items-start gap-2 text-sm">
                      {detail.movable > 0 && (
                        <Checkbox
                          id={tickId}
                          className="mt-0.5"
                          checked={ticks.has(detail.object)}
                          disabled={running}
                          onCheckedChange={(checked) => {
                            setTicks((before) => {
                              const next = new Set(before);
                              if (checked === true) next.add(detail.object); else next.delete(detail.object);
                              return next;
                            });
                          }}
                          data-testid={`move-company-detail-${detail.object}`}
                        />
                      )}
                      <div className="grid min-w-0 gap-0.5">
                        <label htmlFor={detail.movable > 0 ? tickId : undefined} className="font-medium">
                          {objectLabel({ name: detail.object, label: detail.label })}
                        </label>
                        {detail.movable > 0 && (
                          <p className="text-xs text-muted-foreground">
                            {t('console.moveCompany.detailSame', { count: detail.movable })}
                          </p>
                        )}
                        {detail.movable > 0 && detail.below.length > 0 && (
                          <p className="text-xs text-muted-foreground">
                            {t('console.moveCompany.detailBelow', {
                              objects: detail.below
                                .map((below) => objectLabel({ name: below.object, label: below.label }))
                                .join(t('validation.formInvalidJoiner')),
                            })}
                          </p>
                        )}
                        {detail.movable > 0 && stays > 0 && (
                          <p className="text-xs" data-testid={`move-company-detail-duplicates-${detail.object}`}>
                            {t('console.moveCompany.detailDuplicates', { count: stays, company: companyName(companyId) })}
                          </p>
                        )}
                        {detail.movable > 0 && unchecked > 0 && (
                          <p className="text-xs text-muted-foreground">{t('console.moveCompany.detailUnchecked', { count: unchecked })}</p>
                        )}
                        {detail.unreached && !preview.unreached && <p className="text-xs">{detail.unreached.message}</p>}
                        {detail.other > 0 && (
                          <p className="text-xs text-muted-foreground">{t('console.moveCompany.detailOther', { count: detail.other })}</p>
                        )}
                        {detail.none > 0 && (
                          <p className="text-xs text-muted-foreground">{t('console.moveCompany.detailNone', { count: detail.none })}</p>
                        )}
                      </div>
                    </div>
                  );
                })}
                {plan.details.some((detail) => detail.movable > 0) && (
                  <p className="text-xs text-muted-foreground">{t('console.moveCompany.detailsStay')}</p>
                )}
              </Section>
            )}
            <CompanyAccessNote />
            {run.phase === 'refused' && (
              <p role="alert" className="text-sm text-destructive" data-testid="move-company-refused">
                {t('console.moveCompany.refused', { message: run.message })}
              </p>
            )}
          </form>
        )}

        <DialogFooter>
          {done ? (
            <Button type="button" onClick={close} data-testid="move-company-close">
              {t('console.moveCompany.close')}
            </Button>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={running}>
                {t('console.moveCompany.cancel')}
              </Button>
              <Button type="submit" form={formId} disabled={!canSubmit} aria-busy={running || undefined} data-testid="move-company-submit">
                {running && <Loader2 className="me-2 size-4 animate-spin" aria-hidden="true" />}
                {running
                  ? t('console.moveCompany.submitting')
                  : plan
                    ? t('console.moveCompany.submitCount', { count: plan.total })
                    : t('console.moveCompany.submit')}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-medium">{title}</legend>
      {children}
    </fieldset>
  );
}

/** What did not go as asked: how many moved, and every one that did not, by name, in the server's words. */
export function MoveCompanyReportView({ report, company, recordName, detailLabels }: {
  report: MoveCompanyReport;
  company: string;
  recordName: (id: string) => string;
  /** The labels of the detail objects, by name. */
  detailLabels: ReadonlyMap<string, string>;
}) {
  const { t } = useObjectTranslation();
  const { objectLabel } = useObjectLabel();
  const failures = (rows: MoveCompanyReport['failures'], nameOf: (id: string) => string) => (
    <ul className="grid max-h-48 gap-1 overflow-y-auto text-xs">
      {rows.map((failure) => (
        <li key={failure.id} data-testid="move-company-failure">
          <span className="font-medium">{nameOf(failure.id)}</span>
          <span className="block text-destructive">{failure.message}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="grid gap-3 text-sm" role="status" data-testid="move-company-report">
      <div className="grid gap-1">
        <p>{t('console.moveCompany.resultMoved', { count: report.updated, company })}</p>
        {report.unchanged > 0 && <p>{t('console.moveCompany.resultUnchanged', { count: report.unchanged })}</p>}
        {report.failed > 0 && <p>{t('console.moveCompany.resultFailed', { count: report.failed })}</p>}
        {report.failures.length > 0 && failures(report.failures, recordName)}
      </div>
      {report.details?.map((outcome) => (
        <div key={outcome.object} className="grid gap-1" data-testid={`move-company-outcome-${outcome.object}`}>
          <p className="font-medium">{objectLabel({ name: outcome.object, label: detailLabels.get(outcome.object) ?? outcome.object })}</p>
          <p>{t('console.moveCompany.resultMoved', { count: outcome.updated, company })}</p>
          {outcome.remaining > 0 && <p>{t('console.moveCompany.resultRemaining', { count: outcome.remaining })}</p>}
          {outcome.readFailure && (
            <p className="text-destructive">{t('console.moveCompany.resultUnread', { message: outcome.readFailure.message })}</p>
          )}
          {outcome.failed > 0 && <p>{t('console.moveCompany.resultFailed', { count: outcome.failed })}</p>}
          {outcome.failures.length > 0 && failures(outcome.failures, (id) => id)}
        </div>
      ))}
      {report.stopped !== undefined && <p className="text-destructive">{t('console.moveCompany.resultStopped', { message: report.stopped })}</p>}
    </div>
  );
}
