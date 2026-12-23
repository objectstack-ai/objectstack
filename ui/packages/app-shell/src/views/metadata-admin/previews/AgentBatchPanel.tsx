// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * AgentBatchPanel — "Run on existing records", at the foot of a customer
 * agent's Background tab (objectstack#42990): an administrator picks up to 500
 * records that already exist and the agent runs once on each, in the
 * background, as its AI service account.
 *
 *   - **Pick** in the platform's own record picker: search, filters, sort and a
 *     select-all for each page.
 *   - **Confirm** from the host's preview, which starts nothing: how many
 *     records, how many cannot be read, the fields written, how many values
 *     are replaced, how long it may take and, when the host has measured it,
 *     the credits a past run used on average.
 *   - **Progress** of the newest batch, read again while it runs, each failed
 *     or skipped record with its reason, and Stop. Older batches are listed
 *     below it.
 *
 * Who may do this is the host's answer: a caller the list refuses with
 * PERMISSION_DENIED, and a deployment that serves no batches, get no section.
 * A start whose answer never arrived may have started, so the list is read
 * again and the same start is not offered a second time.
 */

import * as React from 'react';
import { ListChecks, Loader2, Square } from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  cn,
} from '@object-ui/components';
import { referencedRecordTitle, resolveNameField } from '@object-ui/core';
import {
  RecordPickerDialog,
  deriveFilterColumns,
  deriveLookupColumns,
  getCellRenderer,
} from '@object-ui/fields';
import { useDisplayLocale, useObjectLabel } from '@object-ui/i18n';
import { useAdapter } from '@object-ui/react';
import {
  AiAgentBatchProblemReasonSchema,
  AiAgentRunFailureReasonSchema,
  type AiAgentBatch,
  type AiAgentBatchPreview,
  type AiAgentBatchProblem,
  type AiAgentBatchProblemReason,
  type AiAgentBatchRefusalReason,
  type AiAgentRunFailureReason,
} from '@objectstack/spec/api';
import { formatCredits } from '../../../layout/aiUsageReading.js';
import { t as tr, tFormat } from '../i18n.js';
import { holdersOfName } from '../permission-set-holder.js';
import { isZhLocale } from '../schema-field-label.js';
import { useMetadataClient } from '../useMetadata.js';
import {
  AGENT_BATCH_MAX_RECORDS,
  AGENT_BATCH_POLL_MS,
  batchNotStarted,
  isBatchLive,
  previewAgentBatch,
  startAgentBatch,
  stopAgentBatch,
  useAgentBatches,
  type AgentBatchCallResult,
  type AgentBatchSummary,
} from './agent-batch-api.js';
import type { AgentBackgroundState } from './agent-run-state.js';
import { batchSkipReasonText, failureReasonText, formatRunStart, skipReasonText } from './AgentRunsPanel.js';
import { quotedFieldList, writeBackFieldNames, type AgentWriteBack } from './agent-write-back-fields.js';

type PickerDataSource = React.ComponentProps<typeof RecordPickerDialog>['dataSource'];

/** Rows a page of the picker shows: its select-all then takes a hundred at a time. */
const PICKER_PAGE_SIZE = 100;

/** Fields the picker offers as filters, more than it draws as columns. */
const PICKER_FILTER_FIELDS = 12;

const CREATED_AT = 'created_at';

const REFUSAL_KEY: Partial<Record<AiAgentBatchRefusalReason, string>> = {
  not_published: 'engine.agentBatch.refusal.notPublished',
  no_write_back: 'engine.agentBatch.refusal.noWriteBack',
  object_mismatch: 'engine.agentBatch.refusal.objectMismatch',
  batch_running: 'engine.agentBatch.refusal.batchRunning',
};

/** Why the agent cannot run a batch now, in words that end a sentence. */
export function batchRefusalText(reason: AiAgentBatchRefusalReason, locale?: string): string {
  const key = REFUSAL_KEY[reason];
  // What is left is the background's own words, and each is also a skip word.
  return key ? tr(key, locale) : skipReasonText(reason as Parameters<typeof skipReasonText>[0], locale);
}

const isFailureReason = (reason: string): reason is AiAgentRunFailureReason =>
  AiAgentRunFailureReasonSchema.safeParse(reason).success;

/** Why a record of a batch failed or was skipped, in words. */
export function batchProblemText(reason: AiAgentBatchProblemReason, locale?: string): string {
  return isFailureReason(reason) ? failureReasonText(reason, locale) : batchSkipReasonText(reason, locale);
}

/** A length of time in whole minutes, in hours for an hour and from ninety minutes on. */
export function batchDurationText(seconds: number, locale?: string): string {
  if (seconds < 60) return tr('engine.agentBatch.lessThanAMinute', locale);
  const minutes = Math.round(seconds / 60);
  if (minutes === 60) return tr('engine.agentBatch.unit.hour', locale);
  if (minutes < 90) {
    return minutes === 1
      ? tr('engine.agentBatch.unit.minute', locale)
      : tFormat('engine.agentBatch.unit.minutes', locale, { count: minutes });
  }
  return tFormat('engine.agentBatch.unit.hours', locale, { count: Math.round(minutes / 6) / 10 });
}

function timeEstimateText({ minSeconds, maxSeconds }: AiAgentBatchPreview['timeEstimate'], locale?: string): string {
  const min = batchDurationText(minSeconds, locale);
  const max = batchDurationText(maxSeconds, locale);
  return min === max
    ? tFormat('engine.agentBatch.confirm.timeAbout', locale, { time: max })
    : tFormat('engine.agentBatch.confirm.timeRange', locale, { min, max });
}

/** What a preview or a start that gave no answer says; the start's lost answers are the caller's. */
function refusalText(result: Exclude<AgentBatchCallResult<unknown>, { kind: 'ok' }>, locale?: string): string {
  if (result.kind === 'not_configured') {
    return tFormat('engine.agentBatch.refused', locale, { reason: batchRefusalText('not_configured', locale) });
  }
  if (result.kind !== 'refused') return tr('engine.agentBatch.previewUnread', locale);
  const reason = result.error.details?.reason;
  if (reason) return tFormat('engine.agentBatch.refused', locale, { reason: batchRefusalText(reason, locale) });
  return result.error.code === 'PERMISSION_DENIED'
    ? tr('engine.agentBatch.refusedPermission', locale)
    : tFormat('engine.agentBatch.refusedOther', locale, { message: result.error.message });
}

/** What stands between two sentences: Chinese full stops carry their own space. */
const sentenceGap = (locale?: string) => (isZhLocale(locale) ? '' : ' ');

type BatchObjectDef = Record<string, unknown> & {
  label?: string;
  fields?: Record<string, { label?: string; type?: string }>;
};

/** The object's definition, for its labels and the picker's columns; `null` once it could not be read. */
function useObjectSchema(adapter: PickerDataSource | null, object: string): BatchObjectDef | null | undefined {
  const [read, setRead] = React.useState<{ object: string; schema: BatchObjectDef | null }>();
  React.useEffect(() => {
    if (!adapter || !object) return;
    let alive = true;
    void (async () => {
      let schema: BatchObjectDef | null = null;
      try {
        schema = ((await adapter.getObjectSchema(object)) as BatchObjectDef | null | undefined) ?? null;
      } catch {
        // The API names stand in for the labels, and the picker draws its default column.
      }
      if (alive) setRead({ object, schema });
    })();
    return () => {
      alive = false;
    };
  }, [adapter, object]);
  return read?.object === object ? read.schema : undefined;
}

/** The most record names one request asks for: 500 ids in one URL are past what many proxies allow. */
const NAMES_PER_READ = 50;

/** How many reads in a row may fail before the ids stay on screen for good. */
const NAME_READ_FAILURES = 3;

/**
 * The names of the records a batch reports, each asked for once and in chunks.
 * The ids of a chunk that could not be read are asked for again a little
 * later; a record that cannot be read keeps its id.
 */
function useRecordNames(
  adapter: PickerDataSource | null,
  object: string,
  ids: readonly string[],
  schema: BatchObjectDef | null | undefined,
): ReadonlyMap<string, string> {
  const [names, setNames] = React.useState<ReadonlyMap<string, string>>(() => new Map());
  const asked = React.useRef(new Set<string>());
  const failures = React.useRef(0);
  const retry = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  const [retryKey, setRetryKey] = React.useState(0);
  React.useEffect(() => () => clearTimeout(retry.current), []);
  React.useEffect(() => {
    if (!adapter || !object || schema === undefined) return;
    const missing = ids.filter((id) => !asked.current.has(id));
    if (missing.length === 0) return;
    for (const id of missing) asked.current.add(id);
    const unread: string[] = [];
    const read = async (chunk: string[]) => {
      try {
        const { data } = await adapter.find(object, { $filter: { id: { $in: chunk } }, $top: chunk.length });
        setNames((prev) => {
          const next = new Map(prev);
          for (const record of data as Array<{ id?: unknown }>) {
            const title = referencedRecordTitle(schema, record);
            if (record.id != null && title) next.set(String(record.id), title);
          }
          return next;
        });
      } catch {
        unread.push(...chunk);
      }
    };
    const chunks: string[][] = [];
    for (let i = 0; i < missing.length; i += NAMES_PER_READ) chunks.push(missing.slice(i, i + NAMES_PER_READ));
    void Promise.all(chunks.map(read)).then(() => {
      if (unread.length === 0) {
        failures.current = 0;
        return;
      }
      failures.current += 1;
      if (failures.current >= NAME_READ_FAILURES) return;
      for (const id of unread) asked.current.delete(id);
      clearTimeout(retry.current);
      retry.current = setTimeout(() => setRetryKey((k) => k + 1), AGENT_BATCH_POLL_MS);
    });
  }, [adapter, object, ids, schema, retryKey]);
  return names;
}

/**
 * Whether more than one package holds an agent of this name. The batch routes
 * take the name alone and run the holder the host serves, which need not be the
 * one this page shows, so nothing is started then. `undefined` until read; a
 * list that cannot be read holds nothing back. A row no package holds is a
 * customization of the package's agent, not a second one.
 */
function useNameShared(agentName: string): boolean | undefined {
  const client = useMetadataClient();
  // The read follows the name, never the client's identity.
  const clientRef = React.useRef(client);
  React.useEffect(() => {
    clientRef.current = client;
  });
  const [read, setRead] = React.useState<{ name: string; shared: boolean }>();
  React.useEffect(() => {
    let alive = true;
    const done = (shared: boolean) => {
      if (alive) setRead({ name: agentName, shared });
    };
    clientRef.current.list<unknown>('agent').then(
      (agents) => done(holdersOfName(agents, agentName).filter((holder) => holder !== null).length > 1),
      () => done(false),
    );
    return () => {
      alive = false;
    };
  }, [agentName]);
  return read?.name === agentName ? read.shared : undefined;
}

type Confirm =
  | { step: 'checking' }
  | { step: 'ready' | 'starting'; preview: AiAgentBatchPreview }
  | { step: 'refused'; message: string; retry: boolean };

export interface AgentBatchPanelProps {
  agentName: string;
  /** The PUBLISHED definition's write-back target: the only definition a batch runs. */
  writeBack?: AgentWriteBack;
  /** Whether the agent has a published definition. */
  published: boolean;
  /** The Background tab's own read: the account the runs use, and why the agent may not run. */
  background: AgentBackgroundState;
  /** Called when a batch ended, so the runs list is read again. */
  onEnded?: () => void;
  locale?: string;
}

export function AgentBatchPanel({ agentName, writeBack, published, background, onEnded, locale }: AgentBatchPanelProps) {
  const adapter = useAdapter() as unknown as PickerDataSource | null;
  const { objectLabel, fieldLabel } = useObjectLabel();
  const { state, reload, install } = useAgentBatches(agentName, onEnded);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [picked, setPicked] = React.useState<string[]>([]);
  const [confirm, setConfirm] = React.useState<Confirm | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [stopping, setStopping] = React.useState(false);
  const preview = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => preview.current?.abort(), []);

  const current = state.status === 'ready' ? state.current : null;
  const object = writeBack?.object ?? '';
  const schema = useObjectSchema(adapter, object);
  const nameShared = useNameShared(agentName);
  const objectName = object ? objectLabel({ name: object, label: schema?.label || object }) : '';
  const fieldNames = (fields: readonly string[]) =>
    quotedFieldList(fields.map((f) => fieldLabel(object, f, schema?.fields?.[f]?.label || f)), locale);

  const picker = React.useMemo(() => {
    const displayField = resolveNameField(schema) ?? 'name';
    const columns = deriveLookupColumns(schema, { displayField });
    const created = schema?.fields?.[CREATED_AT];
    if (created && !columns.some((c) => c.field === CREATED_AT)) {
      columns.push({ field: CREATED_AT, label: created.label, type: 'datetime' });
    }
    // A date input asks for one exact moment of a datetime field, which matches nothing.
    const filterable = deriveLookupColumns(schema, { displayField, max: PICKER_FILTER_FIELDS });
    return { columns, filterColumns: deriveFilterColumns(filterable.filter((c) => c.type !== 'datetime')) };
  }, [schema]);

  // Until the list answers, nobody knows whether this caller may see the section.
  if (state.status === 'hidden' || state.status === 'loading') return null;

  const account = background.status === 'ready' ? background.data.account : null;
  const idleReason =
    background.status === 'not_configured'
      ? 'not_configured'
      : background.status === 'ready'
        ? background.data.notRunningReason
        : undefined;
  // A batch needs no trigger, so an agent without one is not held here.
  const blocked: AiAgentBatchRefusalReason | undefined = !published
    ? 'not_published'
    : !writeBack
      ? 'no_write_back'
      : idleReason && idleReason !== 'no_trigger'
        ? idleReason
        : undefined;
  const blockedText = nameShared
    ? tFormat('engine.agentBatch.nameShared', locale, { name: agentName })
    : blocked && batchRefusalText(blocked, locale);
  const running = current?.status === 'running';

  const check = async (ids: string[]) => {
    preview.current?.abort();
    const controller = new AbortController();
    preview.current = controller;
    setConfirm({ step: 'checking' });
    const result = await previewAgentBatch(agentName, { object, recordIds: ids }, controller.signal);
    if (controller.signal.aborted) return;
    setConfirm(
      result.kind === 'ok'
        ? { step: 'ready', preview: result.data }
        : {
            step: 'refused',
            message: refusalText(result, locale),
            retry: result.kind === 'offline' || result.kind === 'unknown',
          },
    );
  };

  const onPicked = (value: unknown) => {
    const ids = Array.isArray(value) ? value.map(String) : [];
    setPicked(ids);
    if (ids.length === 0) return;
    if (ids.length > AGENT_BATCH_MAX_RECORDS) {
      setNotice(tFormat('engine.agentBatch.tooMany', locale, { count: ids.length, max: AGENT_BATCH_MAX_RECORDS }));
      return;
    }
    setNotice(null);
    void check(ids);
  };

  const closeConfirm = () => {
    preview.current?.abort();
    setConfirm(null);
  };

  const start = async (shown: AiAgentBatchPreview) => {
    setConfirm({ step: 'starting', preview: shown });
    const result = await startAgentBatch(agentName, { object, recordIds: picked });
    if (result.kind === 'ok') {
      setPicked([]);
      setConfirm(null);
      install(result.data);
      return;
    }
    if (result.kind === 'offline' || result.kind === 'unknown') {
      setConfirm(null);
      setNotice(tr('engine.agentBatch.startUnknown', locale));
      reload();
      return;
    }
    setConfirm({ step: 'refused', message: refusalText(result, locale), retry: false });
    if (result.kind === 'refused' && result.error.details?.reason === 'batch_running') reload();
  };

  const stop = async (batch: AiAgentBatch) => {
    setStopping(true);
    setNotice(null);
    const result = await stopAgentBatch(agentName, batch.id);
    setStopping(false);
    if (result.kind === 'ok') {
      install(result.data);
      if (!isBatchLive(result.data)) onEnded?.();
      return;
    }
    setNotice(
      result.kind === 'refused'
        ? tFormat('engine.agentBatch.stopFailedMessage', locale, { message: result.error.message })
        : tr('engine.agentBatch.stopFailed', locale),
    );
  };

  const description = writeBack
    ? tFormat(account ? 'engine.agentBatch.descriptionAs' : 'engine.agentBatch.description', locale, {
        object: objectName,
        fields: fieldNames(writeBackFieldNames(writeBack)),
        account: account?.name ?? '',
        max: AGENT_BATCH_MAX_RECORDS,
      })
    : tFormat('engine.agentBatch.descriptionNoTarget', locale, { max: AGENT_BATCH_MAX_RECORDS });

  return (
    <section
      aria-labelledby="agent-batch-title"
      className="mt-4 overflow-hidden rounded-xl border bg-card"
      data-testid="agent-batch-panel"
    >
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
        <div className="min-w-0">
          <h3 id="agent-batch-title" className="flex items-center gap-1.5 text-sm font-semibold">
            <ListChecks aria-hidden className="h-4 w-4 text-muted-foreground" />
            {tr('engine.agentBatch.title', locale)}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>
          {blockedText && !running && (
            <p className="mt-1.5 text-xs text-warning-subtle-foreground" data-testid="agent-batch-blocked">
              {tFormat('engine.agentBatch.blocked', locale, { reason: blockedText })}
            </p>
          )}
        </div>
        {running ? (
          <Button
            type="button"
            variant="outline"
            className="h-11 shrink-0 gap-1.5 sm:h-9"
            disabled={stopping}
            onClick={() => void stop(current)}
            data-testid="agent-batch-stop"
          >
            {stopping ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Square className="h-3 w-3 fill-current" />}
            {tr(stopping ? 'engine.agentBatch.stopping' : 'engine.agentBatch.stop', locale)}
          </Button>
        ) : (
          <Button
            type="button"
            className="h-11 shrink-0 sm:h-9"
            disabled={!!blockedText || nameShared === undefined || !adapter || state.status !== 'ready'}
            onClick={() => setPickerOpen(true)}
            data-testid="agent-batch-pick"
          >
            {tr('engine.agentBatch.pick', locale)}
          </Button>
        )}
      </div>

      {notice && (
        <p
          role="alert"
          className="border-t bg-warning-subtle px-4 py-2.5 text-xs text-warning-subtle-foreground sm:px-5"
          data-testid="agent-batch-notice"
        >
          {notice}
        </p>
      )}

      {state.status === 'unreadable' && (
        <div
          className="flex flex-wrap items-center gap-2 border-t px-4 py-3 text-xs text-muted-foreground sm:px-5"
          data-testid="agent-batch-unreadable"
        >
          {tFormat('engine.agentBatch.unreadable', locale, { message: state.message ?? '' }).trim()}
          <Button type="button" variant="outline" size="sm" onClick={reload}>
            {tr('engine.agentBatch.retry', locale)}
          </Button>
        </div>
      )}
      {current && <CurrentBatch batch={current} adapter={adapter} schema={current.object === object ? schema : null} locale={locale} />}
      {state.status === 'ready' && current && (
        <EarlierBatches batches={state.batches.filter((b) => b.id !== current.id)} locale={locale} />
      )}

      {adapter && writeBack && (
        <RecordPickerDialog
          open={pickerOpen && schema !== undefined}
          onOpenChange={setPickerOpen}
          title={tFormat('engine.agentBatch.pickTitle', locale, { object: objectName })}
          multiple
          dataSource={adapter}
          objectName={object}
          columns={picker.columns}
          displayField={resolveNameField(schema)}
          objectSchema={schema}
          fieldsMeta={schema?.fields}
          filterColumns={picker.filterColumns}
          cellRenderer={getCellRenderer}
          pageSize={PICKER_PAGE_SIZE}
          value={picked}
          onSelect={onPicked}
        />
      )}
      <ConfirmDialog
        confirm={confirm}
        count={picked.length}
        objectName={objectName}
        accountName={account?.name}
        fieldNames={fieldNames}
        onClose={closeConfirm}
        onRetry={() => void check(picked)}
        onStart={(shown) => void start(shown)}
        locale={locale}
      />
    </section>
  );
}

/**
 * The measured average, rounded as every credit amount in the console is: one
 * decimal under 10, whole from 10 up. An average too small for that is shown as
 * 0.1, so a run that costs something never reads as free.
 */
function averageCreditsText(average: number, displayLocale: string, locale?: string): string {
  const credits = formatCredits(average > 0 ? Math.max(average, 0.1) : 0, displayLocale);
  return credits === '1'
    ? tr('engine.agentBatch.confirm.creditsAverageOne', locale)
    : tFormat('engine.agentBatch.confirm.creditsAverage', locale, { credits });
}

function ConfirmDialog({
  confirm,
  count,
  objectName,
  accountName,
  fieldNames,
  onClose,
  onRetry,
  onStart,
  locale,
}: {
  confirm: Confirm | null;
  count: number;
  objectName: string;
  accountName?: string;
  fieldNames: (fields: readonly string[]) => string;
  onClose: () => void;
  onRetry: () => void;
  onStart: (preview: AiAgentBatchPreview) => void;
  locale?: string;
}) {
  const shown = confirm && 'preview' in confirm ? confirm.preview : null;
  const starting = confirm?.step === 'starting';
  const displayLocale = useDisplayLocale();
  // The host's count, once there is one: it is what would run.
  const total = shown?.total ?? count;
  const rows: Array<{ label: string; value: React.ReactNode; note?: string; testId: string }> = shown
    ? [
        { label: tr('engine.agentBatch.confirm.records', locale), value: tFormat('engine.agentBatch.confirm.recordsValue', locale, { count: shown.total }), testId: 'agent-batch-confirm-records' },
        ...(shown.notReadable > 0
          ? [
              {
                label: tr('engine.agentBatch.confirm.notReadable', locale),
                value: tFormat(
                  accountName ? 'engine.agentBatch.confirm.notReadableValueAs' : 'engine.agentBatch.confirm.notReadableValue',
                  locale,
                  { count: shown.notReadable, account: accountName ?? '' },
                ),
                testId: 'agent-batch-confirm-not-readable',
              },
            ]
          : []),
        { label: tr('engine.agentBatch.confirm.writes', locale), value: fieldNames(shown.fields), testId: 'agent-batch-confirm-writes' },
        {
          label: tr('engine.agentBatch.confirm.overwrites', locale),
          value:
            shown.overwrites > 0 ? (
              <span className="font-medium text-warning-subtle-foreground">
                {tFormat('engine.agentBatch.confirm.overwritesValue', locale, { count: shown.overwrites })}
              </span>
            ) : (
              tr('engine.agentBatch.confirm.overwritesNone', locale)
            ),
          testId: 'agent-batch-confirm-overwrites',
        },
        {
          label: tr('engine.agentBatch.confirm.time', locale),
          value: timeEstimateText(shown.timeEstimate, locale),
          note: [
            ...(shown.timeEstimate.sampledRuns === 0 ? [tr('engine.agentBatch.confirm.timeUnmeasured', locale)] : []),
            tr('engine.agentBatch.confirm.timeOneByOne', locale),
          ].join(sentenceGap(locale)),
          testId: 'agent-batch-confirm-time',
        },
        // Only a measured average: a host that has none says nothing about cost, which is not "free".
        ...(shown.averageCreditsPerRun !== undefined
          ? [
              {
                label: tr('engine.agentBatch.confirm.credits', locale),
                value: averageCreditsText(shown.averageCreditsPerRun, displayLocale, locale),
                testId: 'agent-batch-confirm-credits',
              },
            ]
          : []),
      ]
    : [];

  return (
    <Dialog open={!!confirm} onOpenChange={(open) => !open && !starting && onClose()}>
      <DialogContent className="sm:max-w-lg" data-testid="agent-batch-confirm">
        <DialogHeader>
          <DialogTitle>
            {tFormat(total === 1 ? 'engine.agentBatch.confirm.titleOne' : 'engine.agentBatch.confirm.title', locale, {
              count: total,
              object: objectName,
            })}
          </DialogTitle>
          <DialogDescription>{tr('engine.agentBatch.confirm.description', locale)}</DialogDescription>
        </DialogHeader>
        {confirm?.step === 'checking' && (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground" data-testid="agent-batch-checking">
            <Loader2 className="h-4 w-4 animate-spin" /> {tr('engine.agentBatch.confirm.loading', locale)}
          </div>
        )}
        {confirm?.step === 'refused' && (
          <p role="alert" className="rounded-lg border border-warning/40 bg-warning-subtle p-3 text-sm text-warning-subtle-foreground">
            {confirm.message}
          </p>
        )}
        {shown && (
          <>
            <dl className="divide-y rounded-lg border text-sm">
              {rows.map(({ label, value, note, testId }) => (
                <div key={testId} className="grid grid-cols-[6.5rem_1fr] gap-3 px-3.5 py-2.5">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="min-w-0 break-words" data-testid={testId}>
                    {value}
                    {note && <span className="mt-0.5 block text-xs text-muted-foreground">{note}</span>}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="text-xs leading-relaxed text-muted-foreground" data-testid="agent-batch-confirm-limits">
              {tFormat('engine.agentBatch.confirm.limits', locale, { time: batchDurationText(shown.expiresAfterSeconds, locale) })}
            </p>
          </>
        )}
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" className="h-11 sm:h-9" disabled={starting} onClick={onClose}>
            {tr(confirm?.step === 'refused' ? 'engine.agentBatch.confirm.close' : 'engine.agentBatch.confirm.cancel', locale)}
          </Button>
          {confirm?.step === 'refused' && confirm.retry && (
            <Button type="button" className="h-11 sm:h-9" onClick={onRetry}>
              {tr('engine.agentBatch.retry', locale)}
            </Button>
          )}
          {shown && (
            <Button
              type="button"
              className="h-11 gap-1.5 sm:h-9"
              disabled={starting}
              onClick={() => onStart(shown)}
              data-testid="agent-batch-start"
            >
              {starting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {starting
                ? tr('engine.agentBatch.confirm.starting', locale)
                : total === 1
                  ? tr('engine.agentBatch.confirm.startOne', locale)
                  : tFormat('engine.agentBatch.confirm.start', locale, { count: total })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const STATUS_KEY: Record<AgentBatchSummary['status'], string> = {
  running: 'engine.agentBatch.status.running',
  completed: 'engine.agentBatch.status.completed',
  stopped: 'engine.agentBatch.status.stopped',
};

const STATUS_TONE: Record<AgentBatchSummary['status'], string> = {
  running: 'bg-info-subtle text-info-subtle-foreground',
  completed: 'bg-success-subtle text-success-subtle-foreground',
  stopped: 'bg-warning-subtle text-warning-subtle-foreground',
};

const PROBLEM_KEY = {
  failed: 'engine.agentBatch.result.failed',
  skipped: 'engine.agentBatch.result.skipped',
} as const;

const PROBLEM_TONE = {
  failed: 'bg-danger-subtle text-danger-subtle-foreground',
  skipped: 'bg-warning-subtle text-warning-subtle-foreground',
} as const;

function Pill({ tone, children }: { tone: string; children: React.ReactNode }) {
  return <span className={cn('inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium', tone)}>{children}</span>;
}

const personText = (person?: { id: string; name?: string }) => (person ? person.name || person.id : null);

const NO_PROBLEMS: readonly AiAgentBatchProblem[] = [];

function CurrentBatch({
  batch,
  adapter,
  schema,
  locale,
}: {
  batch: AiAgentBatch;
  adapter: PickerDataSource | null;
  schema: BatchObjectDef | null | undefined;
  locale?: string;
}) {
  const displayLocale = useDisplayLocale();
  const running = batch.status === 'running';
  const ended = batch.done + batch.failed + batch.skipped;
  const who = personText(batch.startedBy);
  const start = formatRunStart(batch.startedAt, displayLocale);
  const when = batch.endedAt
    ? tFormat(who ? 'engine.agentBatch.startedByRange' : 'engine.agentBatch.range', locale, {
        who: who ?? '',
        start,
        end: formatRunStart(batch.endedAt, displayLocale),
      })
    : tFormat(who ? 'engine.agentBatch.startedByAt' : 'engine.agentBatch.startedAt', locale, { who: who ?? '', when: start });
  const counts = [
    { key: 'engine.agentBatch.count.done', value: batch.done, shown: true },
    { key: 'engine.agentBatch.count.failed', value: batch.failed, shown: true },
    { key: 'engine.agentBatch.count.skipped', value: batch.skipped, shown: true },
    { key: 'engine.agentBatch.count.running', value: batch.running, shown: isBatchLive(batch) },
    {
      key: running ? 'engine.agentBatch.count.remaining' : 'engine.agentBatch.count.neverRun',
      value: batchNotStarted(batch),
      shown: running || batchNotStarted(batch) > 0,
    },
  ].filter((c) => c.shown);
  const share = (n: number) => ({ width: `${batch.total > 0 ? (n / batch.total) * 100 : 0}%` });
  const problems = batch.problems ?? NO_PROBLEMS;
  // Keyed on the ids, so a poll that adds no problem asks for no name.
  const idsKey = JSON.stringify(problems.map((p) => p.recordId));
  const ids = React.useMemo(() => JSON.parse(idsKey) as string[], [idsKey]);
  const names = useRecordNames(adapter, batch.object, ids, schema);
  const stopper = personText(batch.stoppedBy);
  const endWord = AiAgentBatchProblemReasonSchema.safeParse(batch.endReason);

  return (
    <div className="border-t" data-testid="agent-batch-current">
      <div className="space-y-3 p-4 sm:px-5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <span className="font-semibold">{tr(running ? STATUS_KEY.running : 'engine.agentBatch.latest', locale)}</span>
          <Pill tone={STATUS_TONE[batch.status]}>{running ? `${ended} / ${batch.total}` : tr(STATUS_KEY[batch.status], locale)}</Pill>
          <span className="text-xs text-muted-foreground">{when}</span>
        </div>
        <div
          role="progressbar"
          aria-label={tr('engine.agentBatch.title', locale)}
          aria-valuemin={0}
          aria-valuemax={batch.total}
          aria-valuenow={ended}
          aria-valuetext={tFormat('engine.agentBatch.progress', locale, { ended, total: batch.total })}
          className="flex h-2 overflow-hidden rounded-full bg-muted"
        >
          <span className="bg-success transition-all" style={share(batch.done)} />
          <span className="bg-destructive transition-all" style={share(batch.failed)} />
          <span className="bg-warning transition-all" style={share(batch.skipped)} />
        </div>
        <dl className="flex flex-wrap gap-x-7 gap-y-2" data-testid="agent-batch-counts">
          {counts.map(({ key, value }) => (
            <div key={key} className="flex flex-col-reverse">
              <dt className="text-xs text-muted-foreground">{tr(key, locale)}</dt>
              <dd className="text-base font-semibold tabular-nums">{value.toLocaleString(displayLocale)}</dd>
            </div>
          ))}
        </dl>
        {running && <p className="text-xs leading-relaxed text-muted-foreground">{tr('engine.agentBatch.runningNote', locale)}</p>}
        {!running && (stopper || endWord.success || batch.running > 0) && (
          <p className="text-xs leading-relaxed text-muted-foreground" data-testid="agent-batch-ended">
            {[
              stopper && tFormat('engine.agentBatch.stoppedBy', locale, { who: stopper }),
              endWord.success && tFormat('engine.agentBatch.endedBecause', locale, { reason: batchProblemText(endWord.data, locale) }),
              batch.running > 0 && tr('engine.agentBatch.stopInFlight', locale),
            ]
              .filter(Boolean)
              .join(sentenceGap(locale))}
          </p>
        )}
      </div>
      {problems.length > 0 && (
        <div className="max-h-96 overflow-y-auto border-t">
          <table className="w-full text-sm" aria-label={tr('engine.agentBatch.problems', locale)} data-testid="agent-batch-problems">
            <thead className="bg-muted/40">
              <tr>
                <th scope="col" className={TH}>{tr('engine.agentBatch.col.record', locale)}</th>
                <th scope="col" className={TH}>{tr('engine.agentBatch.col.result', locale)}</th>
                <th scope="col" className={TH}>{tr('engine.agentBatch.col.reason', locale)}</th>
              </tr>
            </thead>
            <tbody>
              {problems.map((p) => (
                <tr key={p.runId} className="border-t">
                  <td className={cn(TD, 'break-words')} title={p.recordId}>
                    {names.get(p.recordId) ?? <span className="break-all font-mono text-xs">{p.recordId}</span>}
                  </td>
                  <td className={TD}>
                    <Pill tone={PROBLEM_TONE[p.status]}>{tr(PROBLEM_KEY[p.status], locale)}</Pill>
                  </td>
                  {/* The reasons are written to follow "Why:", so they start in lower case. */}
                  <td className={cn(TD, 'text-muted-foreground first-letter:uppercase')}>
                    {p.reason ? batchProblemText(p.reason, locale) : tr('engine.agentBatch.reasonUnknown', locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const TH = 'px-4 py-2 sm:px-5 text-left text-xs font-medium text-muted-foreground';
const TD = 'px-4 py-2.5 align-top sm:px-5';

function EarlierBatches({ batches, locale }: { batches: readonly AgentBatchSummary[]; locale?: string }) {
  const displayLocale = useDisplayLocale();
  if (batches.length === 0) return null;
  // On a phone, who started a batch sits under its time and the total is left to the outcome.
  const wide = 'hidden sm:table-cell';
  return (
    <div className="border-t" data-testid="agent-batch-earlier">
      <h4 className="px-4 pb-2 pt-3 sm:px-5 text-xs font-semibold">{tr('engine.agentBatch.earlier', locale)}</h4>
      <table className="w-full text-sm">
        <thead className="bg-muted/40">
          <tr>
            <th scope="col" className={TH}>{tr('engine.agentBatch.col.startedAt', locale)}</th>
            <th scope="col" className={cn(TH, wide)}>{tr('engine.agentBatch.col.startedBy', locale)}</th>
            <th scope="col" className={TH}>{tr('engine.agentBatch.col.status', locale)}</th>
            <th scope="col" className={cn(TH, wide, 'text-right')}>{tr('engine.agentBatch.col.records', locale)}</th>
            <th scope="col" className={TH}>{tr('engine.agentBatch.col.outcome', locale)}</th>
          </tr>
        </thead>
        <tbody>
          {batches.map((b) => (
            <tr key={b.id} className="border-t">
              <td className={TD}>
                {formatRunStart(b.startedAt, displayLocale)}
                <span className="block text-xs text-muted-foreground sm:hidden">{personText(b.startedBy)}</span>
              </td>
              <td className={cn(TD, wide)}>{personText(b.startedBy) ?? '—'}</td>
              <td className={TD}>
                <Pill tone={STATUS_TONE[b.status]}>{tr(STATUS_KEY[b.status], locale)}</Pill>
              </td>
              <td className={cn(TD, wide, 'text-right tabular-nums')}>{b.total.toLocaleString(displayLocale)}</td>
              <td className={cn(TD, 'text-muted-foreground')}>
                {tFormat(batchNotStarted(b) > 0 ? 'engine.agentBatch.outcomeNeverRun' : 'engine.agentBatch.outcome', locale, {
                  done: b.done,
                  failed: b.failed,
                  skipped: b.skipped,
                  remaining: batchNotStarted(b),
                })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
