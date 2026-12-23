// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * AgentTestPanel — the "Test run" tab of a customer agent's page (card #40905,
 * ADR-0164 D4/D6). An administrator picks one record of the object the agent's
 * `writeBack` names and runs the agent on it, synchronously, through
 * `POST /api/v1/ai/agents/:agentName/run`.
 *
 * What the panel holds to, each from a recorded decision:
 *
 *   - **The write switch is never implicit.** `dryRun` is always sent, and the
 *     panel opens on "preview only"; turning it off shows what will be written
 *     before the button says "Run and write" (ADR-0164, Consequences).
 *   - **A draft run is preview only** (ruling 7636681861): picking the draft
 *     locks the switch on, and the request is the contract's draft arm
 *     (`version: 'draft'`, `dryRun: true`). The run reads the SAVED draft, never
 *     the form (reading 7643814747 F1), and the panel says so.
 *   - **The draft is offered only while one is pending** (objectstack#41985,
 *     the maintainer's "Accept the gap" decision of 2026-12-18): a person's
 *     Save publishes at once, so a pending agent draft is one the AI assistant
 *     (copilot or MCP) saved. With none pending (`draftPending` false or
 *     absent) the panel draws no version choice and runs the published
 *     version; a person's edit is tried after Save makes it live. The hint
 *     under the choice names the AI draft and never a Save-draft button.
 *   - **No write-back field, no run** (ruling 7652931504, F6): the panel asks the
 *     administrator to set one first, preview included.
 *   - **No AI service, said up front**: the runs read the host makes when the
 *     panel opens is the probe; a `not_configured` answer greys the button and
 *     explains, instead of failing on the first press (ADR-0078).
 *
 * A run that reached the model is shown from its run record (`status`,
 * `writeBack`); a request refused before the model call is shown as "Not run",
 * with the contract's named reason in words. "Not run" (and "no usage") is said
 * only for a failure body the contract describes with a refusal code; any
 * other answer (a gateway TIMEOUT, a 5xx with no envelope, a 2xx the contract
 * does not describe) is "outcome unknown", since the model may have been
 * called and the record written: check Runs before running again.
 *
 * A run refused because the caller's AI allowance for the week is spent
 * (objectstack#41765) is a refusal too: the host answers it with chat's code
 * and details, which this panel cannot list in advance, so it is recognised by
 * its details (`readAllowanceRefusal` in `agent-run-api.ts`). The panel shows
 * the host's sentence (`message` in a Chinese UI, `details.messageEn`
 * otherwise, as chat picks between the two) and when the allowance frees up by
 * itself (`details.resetsAt`). It follows chat's composer rule: only a refusal
 * with neither `topUp` nor `upgrade` (waiting is the only exit) keeps the run
 * button off until `resetsAt`; with either, a credit pack or an upgrade can free
 * the week sooner, so Run stays available (a retry against a still-spent week
 * is refused before the model, at no cost).
 *
 * Web search, said before the run (ruling A on objectstack#42089): the panel
 * reads `GET .../web-search` (`AiAgentWebSearchAvailabilitySchema`). When the
 * published definition asks for web search and this environment cannot give
 * it, a published run is not offered: the panel says which fix applies,
 * worded from `cause` (the answer's `message` is worded for a refused run), and
 * how to run without it. Only an answer the contract describes is acted on: a
 * read that fails or does not parse keeps nothing off, because the run route
 * still refuses such a run with `web_search_unavailable`. A draft run is never
 * held here: the answer is about the published definition, and the route
 * judges the draft's own setting when it runs.
 *
 * The write-back object and its fields are named by their labels
 * (`write-back-labels.ts`, objectstack#43295), and the panel is drawn once that
 * read has settled, so an API name never turns into a label on screen. The
 * requests carry the API names.
 *
 * The record picker leads with the object's own title field (objectstack#43429).
 */

import * as React from 'react';
import { AlertTriangle, Ban, CheckCircle2, ChevronsUpDown, CircleHelp, Globe, Loader2, Lock, Play, ServerOff, XCircle } from 'lucide-react';
import { Button, Input, Switch, cn } from '@object-ui/components';
import { formatDateTimeStamp, leadWithNameField } from '@object-ui/core';
import { RecordPickerDialog, deriveLookupColumns, getCellRenderer } from '@object-ui/fields';
import { useAdapter } from '@object-ui/react';
import { useDisplayLocale, useObjectLabel } from '@object-ui/i18n';
import {
  AiAgentRunRefusalReasonSchema,
  type AiAgentRunAllowanceError,
  type AiAgentRunError,
  type AiAgentRunRequest,
  type AiAgentRunResponse,
  type AiAgentRun,
  type AiAgentWebSearchUnavailableCause,
} from '@objectstack/spec/api';
import { t as tr, tFormat } from '../i18n.js';
import { isZhLocale } from '../schema-field-label.js';
import {
  formatRunSeconds,
  isAllowanceRefusal,
  runAgent,
  useAgentWebSearch,
  useReloadOnReturn,
  webSearchUnavailableCause,
  type AgentRunCallResult,
  type AgentRunRefusal,
  type AgentRunsState,
} from './agent-run-api.js';
import { writeBackFieldNames, type AgentWriteBack } from './agent-write-back-fields.js';
import { useWriteBackLabels, writeBackNames, type WriteBackLabels } from './write-back-labels.js';

export type { AgentWriteBack } from './agent-write-back-fields.js';

export interface AgentTestPanelProps {
  agentName: string;
  /**
   * The package holding the agent (the served definition's `_packageId`),
   * sent as the run door's `?package=`; absent for an agent no package holds.
   */
  packageId?: string;
  /** The agent's `writeBack`, as the form holds it; absent ⇒ the F6 prompt. */
  writeBack?: AgentWriteBack;
  /** The runs read: its `not_configured` answer is the panel's probe. */
  runsState: AgentRunsState;
  /** Called after every request that reached the server, so the run lists refresh. */
  onRunEnded?: () => void;
  /** Switches the page to its Runs tab (offered when a run's outcome is unknown). */
  onShowRuns?: () => void;
  /**
   * Whether the agent has a saved, unpublished draft (the edit page's own
   * draft read). Only then is the draft offered; absent ⇒ none is pending.
   */
  draftPending?: boolean;
  /**
   * What this page's own agent switch reads (the activation ledger, for the
   * whole environment); absent while it is read or could not be. A refusal
   * never says which switch is off, so its hint is chosen by this.
   */
  agentSwitch?: 'on' | 'off';
  /**
   * What each definition's own `active` says, for the same hint: `agent_disabled`
   * is also the refusal of an agent whose definition says `active: false`. A
   * version is absent while the page does not know what a run of it reads.
   */
  definitionActive?: Partial<Record<Version, 'on' | 'off'>>;
  locale?: string;
}

type Version = 'published' | 'draft';

/** The definition one run executed, and what its own `active` said; `active` absent: not known. */
interface RunDefinition {
  version: Version;
  active?: 'on' | 'off';
}

/** The longest delay `setTimeout` holds (2^31 - 1 ms). */
const MAX_TIMEOUT_MS = 2_147_483_647;

/** Build the request body: the draft arm takes `dryRun: true` and nothing else. */
export function buildRunRequest(version: Version, recordId: string, previewOnly: boolean): AiAgentRunRequest {
  return version === 'draft'
    ? { recordId, dryRun: true, version: 'draft' }
    : { recordId, dryRun: previewOnly, version: 'published' };
}

export function AgentTestPanel({
  agentName,
  packageId,
  writeBack,
  runsState,
  onRunEnded,
  onShowRuns,
  draftPending = false,
  agentSwitch,
  definitionActive,
  locale,
}: AgentTestPanelProps) {
  const adapter = useAdapter() as unknown;
  const labels = useWriteBackLabels(writeBack);
  const [picked, setPicked] = React.useState<Version>('published');
  // With no draft pending there is nothing to choose: the published version runs (also after the draft is published or discarded).
  const version: Version = draftPending ? picked : 'published';
  const [recordId, setRecordId] = React.useState('');
  const [previewSwitch, setPreviewSwitch] = React.useState(true);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [running, setRunning] = React.useState(false);
  const [outcome, setOutcome] = React.useState<{
    result: AgentRunCallResult<AiAgentRunResponse, AgentRunRefusal>;
    recordId: string;
    /** The definition the run executed, as the page knew it when Run was pressed. */
    definition: RunDefinition;
  } | null>(null);
  // While the week's AI allowance is spent and waiting is the only exit, no new run is offered: until `resetsAt` (epoch ms).
  const [spentUntil, setSpentUntil] = React.useState<number | null>(null);
  const [spentRearm, setSpentRearm] = React.useState(0);

  React.useEffect(() => {
    if (spentUntil == null) return;
    const wait = spentUntil - Date.now();
    // setTimeout holds at most 2^31 - 1 ms (24.8 days); a longer wait re-arms when it fires.
    const timer = wait > MAX_TIMEOUT_MS
      ? setTimeout(() => setSpentRearm((n) => n + 1), MAX_TIMEOUT_MS)
      : setTimeout(() => setSpentUntil(null), Math.max(wait, 0));
    return () => clearTimeout(timer);
  }, [spentUntil, spentRearm]);

  const isDraft = version === 'draft';
  const previewOnly = isDraft || previewSwitch;
  const notConfigured = runsState.status === 'not_configured';
  // Bumped to re-read web-search availability: after a run, on "Check again", and on coming back to the page.
  const [webSearchReload, setWebSearchReload] = React.useState(0);
  const webSearchState = useAgentWebSearch(agentName, !!writeBack && !notConfigured, webSearchReload);
  const webSearchCause = isDraft ? null : webSearchUnavailableCause(webSearchState);
  const recheckWebSearch = React.useCallback(() => setWebSearchReload((n) => n + 1), []);
  // The fixes are made elsewhere (Setup, the form), so a held run re-reads when the person comes back.
  useReloadOnReturn(webSearchCause != null, recheckWebSearch);
  const canRun =
    !!writeBack && !notConfigured && !running && spentUntil == null && webSearchCause == null && recordId.trim().length > 0;

  const onRun = async () => {
    if (!canRun) return;
    const id = recordId.trim();
    const definition: RunDefinition = { version, active: definitionActive?.[version] };
    setRunning(true);
    setOutcome(null);
    const result = await runAgent(agentName, buildRunRequest(version, id, previewOnly), undefined, packageId);
    setRunning(false);
    setOutcome({ result, recordId: id, definition });
    setSpentUntil(result.kind === 'refused' ? allowanceSpentUntil(result.error) : null);
    if (result.kind !== 'offline') {
      onRunEnded?.();
      recheckWebSearch();
    }
  };

  if (!writeBack) {
    return (
      <PanelCard>
        <Notice
          testId="agent-test-no-write-back"
          icon={AlertTriangle}
          tone="amber"
          title={tr('engine.agentRun.noWriteBack.title', locale)}
          body={tr('engine.agentRun.noWriteBack.body', locale)}
        />
      </PanelCard>
    );
  }

  if (labels.loading) {
    return (
      <PanelCard>
        <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground" data-testid="agent-test-loading">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> {tr('engine.studio.loading', locale)}
        </div>
      </PanelCard>
    );
  }

  const names = writeBackNames(labels, locale);

  return (
    <PanelCard>
      {/* Which definition runs: a choice only while a draft is pending */}
      {draftPending && (
        <div className="space-y-2" data-testid="agent-test-version">
          <div className="text-[13px] font-semibold" id="agent-test-version">
            {tr('engine.agentRun.version.label', locale)}
          </div>
          <div role="group" aria-labelledby="agent-test-version" className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            {/* Phone width carries the short label (frame 6), so two buttons share one row. */}
            <PickButton pressed={!isDraft} onClick={() => setPicked('published')}>
              <span className="sm:hidden">{tr('engine.agentRun.runs.version.published', locale)}</span>
              <span className="hidden sm:inline">{tr('engine.agentRun.version.published', locale)}</span>
            </PickButton>
            <PickButton pressed={isDraft} onClick={() => setPicked('draft')}>
              <span className="sm:hidden">{tr('engine.agentRun.runs.version.draft', locale)}</span>
              <span className="hidden sm:inline">{tr('engine.agentRun.version.draft', locale)}</span>
            </PickButton>
          </div>
          {isDraft && (
            <p className="text-xs text-muted-foreground" data-testid="agent-test-draft-hint">
              {tr('engine.agentRun.version.draftHint', locale)}
            </p>
          )}
        </div>
      )}

      {/* The record */}
      <div className="space-y-2">
        <label htmlFor="agent-test-record" className="block text-[13px] font-semibold">
          {tFormat('engine.agentRun.record.label', locale, { object: labels.object })}
        </label>
        <div className="flex items-center gap-2">
          <Input
            id="agent-test-record"
            value={recordId}
            onChange={(e) => setRecordId(e.target.value)}
            placeholder={tr('engine.agentRun.record.placeholder', locale)}
            className="h-10 min-w-0 flex-1 font-mono text-sm"
          />
          {adapter != null && (
            <Button type="button" variant="outline" className="h-10 shrink-0 gap-1" onClick={() => setPickerOpen(true)}>
              <ChevronsUpDown className="h-3.5 w-3.5" />
              {tr('engine.agentRun.record.pick', locale)}
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">{tr('engine.agentRun.record.hint', locale)}</p>
      </div>

      {/* Preview-only switch */}
      <div
        className={cn(
          'rounded-lg p-3.5',
          previewOnly
            ? 'border bg-muted/40'
            : 'border-2 border-orange-400 bg-orange-50 dark:border-orange-500 dark:bg-orange-950/30',
        )}
        data-testid="agent-test-preview-box"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-semibold">
              <label htmlFor="agent-test-preview">{tr('engine.agentRun.preview.label', locale)}</label>
              {isDraft && <Lock aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {tr(
                isDraft
                  ? 'engine.agentRun.preview.hintDraft'
                  : previewOnly
                    ? 'engine.agentRun.preview.hintOn'
                    : 'engine.agentRun.preview.hintOff',
                locale,
              )}
            </p>
          </div>
          <Switch
            id="agent-test-preview"
            checked={previewOnly}
            disabled={isDraft}
            onCheckedChange={(v) => setPreviewSwitch(!!v)}
          />
        </div>
        {!previewOnly && (
          <p
            className="mt-2.5 flex items-start gap-2 text-[13px] text-orange-800 dark:text-orange-300"
            data-testid="agent-test-write-warning"
          >
            <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {names.several
                ? tFormat('engine.agentRun.preview.writeWarningFields', locale, { fields: names.fields })
                : tFormat('engine.agentRun.preview.writeWarning', locale, { field: labels.fieldLabel(writeBack.object, writeBack.field) })}
            </span>
          </p>
        )}
      </div>

      {webSearchCause && !notConfigured && (
        <WebSearchUnavailableNotice cause={webSearchCause} onRecheck={recheckWebSearch} locale={locale} />
      )}

      {/* Run */}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
        <Button type="button" className="h-11 gap-2 sm:h-10" disabled={!canRun} onClick={onRun} data-testid="agent-test-run">
          {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
          {running
            ? tr('engine.agentRun.run.running', locale)
            : tr(previewOnly ? 'engine.agentRun.run.preview' : 'engine.agentRun.run.write', locale)}
        </Button>
        <span className="text-xs text-muted-foreground">{tr('engine.agentRun.run.costNote', locale)}</span>
      </div>

      {notConfigured ? (
        <NotConfiguredNotice locale={locale} />
      ) : (
        outcome && (
          <RunOutcome
            result={outcome.result}
            recordId={outcome.recordId}
            writeBack={writeBack}
            labels={labels}
            onShowRuns={onShowRuns}
            agentSwitch={agentSwitch}
            definition={outcome.definition}
            locale={locale}
          />
        )
      )}

      {adapter != null && pickerOpen && (
        <AgentRecordPicker
          dataSource={adapter as RecordPickerProps['dataSource']}
          writeBack={writeBack}
          onClose={() => setPickerOpen(false)}
          onPick={setRecordId}
          locale={locale}
        />
      )}
    </PanelCard>
  );
}

type RecordPickerProps = React.ComponentProps<typeof RecordPickerDialog>;
type PickedObjectSchema = Record<string, unknown> & NonNullable<Parameters<typeof deriveLookupColumns>[0]>;

/**
 * What the record picker is told about the object, by the rules the lookup
 * pickers and the synthesized lists share: the title field is
 * `leadWithNameField`'s, the columns are `deriveLookupColumns`'.
 *
 *   - Titled by `name`: nothing, the picker's own default is that column.
 *   - Titled by no field the reader can be shown: the record ID leads.
 *   - Titled by a field the agent writes: the ID beside it, since that title is
 *     blank on every record no run has written yet.
 *   - The definition could not be read (`null`): the title is read off each
 *     record, with the ID beside it, since a record may answer to none.
 */
function recordPickerFace(
  schema: PickedObjectSchema | null,
  written: readonly string[],
  labelOf: (field: string, defined?: string) => string,
  idLabel: string,
): Partial<RecordPickerProps> {
  const idColumn = { field: 'id', label: idLabel };
  if (!schema?.fields) return { objectSchema: {}, columns: ['name', idColumn] };
  const [title] = leadWithNameField(schema, []);
  if (title === 'name') return {};
  const displayField = title ?? 'id';
  const columns = deriveLookupColumns(schema, { displayField })
    .filter((column) => column.field !== 'id')
    .map((column) => ({ ...column, label: labelOf(column.field, column.label) }));
  if (displayField === 'id') columns.unshift(idColumn);
  else if (written.includes(displayField)) columns.splice(1, 0, idColumn);
  return { displayField, objectSchema: schema, fieldsMeta: schema.fields, cellRenderer: getCellRenderer, columns };
}

/** The record picker of the write-back object; mounted while it is open. */
function AgentRecordPicker({
  dataSource,
  writeBack,
  onClose,
  onPick,
  locale,
}: {
  dataSource: RecordPickerProps['dataSource'];
  writeBack: AgentWriteBack;
  onClose: () => void;
  onPick: (recordId: string) => void;
  locale?: string;
}) {
  const objectName = writeBack.object;
  const { fieldLabel } = useObjectLabel();
  // The published definition, the one the picked records are served by. `undefined` while it is read.
  const [schema, setSchema] = React.useState<PickedObjectSchema | null | undefined>(undefined);
  React.useEffect(() => {
    let alive = true;
    void (async () => dataSource.getObjectSchema(objectName))().then(
      (served) => alive && setSchema((served as PickedObjectSchema | null) ?? null),
      () => alive && setSchema(null),
    );
    return () => {
      alive = false;
    };
  }, [dataSource, objectName]);

  // Until the definition answers, the rows wait: which column names them is not known yet.
  const face: Partial<RecordPickerProps> =
    schema === undefined
      ? {
          renderGrid: () => (
            <div className="flex items-center gap-2 py-3 text-sm text-muted-foreground" data-testid="agent-test-picker-loading">
              <Loader2 className="h-4 w-4 animate-spin" /> {tr('engine.studio.loading', locale)}
            </div>
          ),
        }
      : recordPickerFace(
          schema,
          writeBackFieldNames(writeBack),
          // '' has the picker word the field name itself, as it does for a column with no label.
          (field, defined) => fieldLabel(objectName, field, defined ?? ''),
          tr('engine.agentRun.record.placeholder', locale),
        );

  return (
    <RecordPickerDialog
      open
      onOpenChange={(o: boolean) => !o && onClose()}
      dataSource={dataSource}
      objectName={objectName}
      title={tr('engine.agentRun.record.pickTitle', locale)}
      onSelect={() => {}}
      onSelectRecords={([picked]: Array<{ id?: unknown }>) => {
        if (picked?.id != null) onPick(String(picked.id));
        onClose();
      }}
      {...face}
    />
  );
}

function PanelCard({ children }: { children: React.ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-4 sm:p-5">{children}</div>;
}

function PickButton({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'h-11 rounded-lg border px-3 text-[13px] transition-colors sm:h-9',
        pressed
          ? 'border-foreground bg-foreground text-background'
          : 'border-input bg-background text-foreground hover:bg-muted/60',
      )}
    >
      {children}
    </button>
  );
}

const NOTICE_TONE = {
  gray: 'border bg-muted/40',
  amber: 'border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30',
} as const;

function Notice({
  icon: Icon,
  title,
  body,
  tone = 'gray',
  testId,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  body?: string;
  tone?: keyof typeof NOTICE_TONE;
  testId?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={cn('flex gap-3 rounded-lg p-4', NOTICE_TONE[tone])} data-testid={testId} role="status">
      <Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 space-y-1.5">
        <div className="text-sm font-semibold">{title}</div>
        {body && <p className="text-[13px] leading-relaxed text-muted-foreground">{body}</p>}
        {children}
      </div>
    </div>
  );
}

export function NotConfiguredNotice({ locale }: { locale?: string }) {
  return (
    <Notice
      testId="agent-run-not-configured"
      icon={ServerOff}
      title={tr('engine.agentRun.notConfigured.title', locale)}
      body={tr('engine.agentRun.notConfigured.body', locale)}
    />
  );
}

const WEB_SEARCH_CAUSE_KEY: Record<AiAgentWebSearchUnavailableCause, string> = {
  setting_off: 'engine.agentRun.webSearch.cause.settingOff',
  setting_unreadable: 'engine.agentRun.webSearch.cause.settingUnreadable',
  provider_unsupported: 'engine.agentRun.webSearch.cause.providerUnsupported',
};

/** The panel's own words for why web search is not available, from `cause` (never the host's refusal `message`). */
export function webSearchCauseText(cause: AiAgentWebSearchUnavailableCause, locale?: string): string {
  return tr(WEB_SEARCH_CAUSE_KEY[cause], locale);
}

/** Before a run: the published definition asks for web search and this environment cannot give it. */
function WebSearchUnavailableNotice({
  cause,
  onRecheck,
  locale,
}: {
  cause: AiAgentWebSearchUnavailableCause;
  onRecheck: () => void;
  locale?: string;
}) {
  return (
    <Notice
      testId="agent-test-web-search-unavailable"
      icon={Globe}
      tone="amber"
      title={tr('engine.agentRun.webSearch.unavailableTitle', locale)}
      body={webSearchCauseText(cause, locale)}
    >
      <p className="text-sm leading-relaxed text-muted-foreground">{tr('engine.agentRun.webSearch.runWithout', locale)}</p>
      <Button type="button" variant="outline" size="sm" className="mt-1 h-9" onClick={onRecheck}>
        {tr('engine.agentRun.webSearch.recheck', locale)}
      </Button>
    </Notice>
  );
}

function versionLabel(run: AiAgentRun, locale?: string): string {
  if (run.version === 'draft') return tr('engine.agentRun.runs.version.draft', locale);
  return run.definitionVersion
    ? tFormat('engine.agentRun.runs.version.publishedN', locale, { version: run.definitionVersion })
    : tr('engine.agentRun.runs.version.published', locale);
}

function runMeta(run: AiAgentRun, locale?: string): string {
  const seconds = formatRunSeconds(run.durationMs);
  const version = versionLabel(run, locale);
  return seconds
    ? tFormat('engine.agentRun.result.meta', locale, { version, seconds, id: run.id })
    : tFormat('engine.agentRun.result.metaNoTime', locale, { version, id: run.id });
}

function RunOutcome({
  result,
  recordId,
  writeBack,
  labels,
  onShowRuns,
  agentSwitch,
  definition,
  locale,
}: {
  result: AgentRunCallResult<AiAgentRunResponse, AgentRunRefusal>;
  recordId: string;
  writeBack: AgentWriteBack;
  labels: WriteBackLabels;
  onShowRuns?: () => void;
  agentSwitch?: 'on' | 'off';
  definition: RunDefinition;
  locale?: string;
}) {
  if (result.kind === 'not_configured') return <NotConfiguredNotice locale={locale} />;
  if (result.kind === 'offline') {
    return <Notice testId="agent-run-offline" icon={XCircle} title={tr('engine.agentRun.offline', locale)} />;
  }
  if (result.kind === 'refused') {
    const { error } = result;
    if (isAllowanceRefusal(error)) return <AllowanceRefusedNotice error={error} locale={locale} />;
    return (
      <RefusedNotice
        status={result.status}
        error={error}
        objectName={writeBackNames(labels, locale).object}
        agentSwitch={agentSwitch}
        definition={definition}
        locale={locale}
      />
    );
  }
  if (result.kind === 'unknown') {
    return <OutcomeUnknownNotice status={result.status} message={result.message} onShowRuns={onShowRuns} locale={locale} />;
  }

  const { run, reply, values } = result.data;
  // The run's own fields (#41535), else the definition's as the form holds it.
  const runFields: readonly string[] = run.fields && run.fields.length > 0 ? run.fields : writeBackFieldNames({ field: run.field, fields: writeBack.fields });
  const fieldLabel = (name: string) => labels.fieldLabel(run.object, name);
  const field = fieldLabel(run.field);
  const { several, fields: fieldList } = writeBackNames({ object: labels.object, fields: runFields.map(fieldLabel) }, locale);

  if (run.status === 'failed') {
    const refused = run.writeBack === 'refused';
    return (
      <div
        className="space-y-2 rounded-lg border border-rose-200 bg-rose-50 p-3.5 dark:border-rose-900 dark:bg-rose-950/30"
        data-testid="agent-run-failed"
        role="status"
      >
        <div className="flex items-center gap-1.5 text-[13px] font-semibold text-rose-800 dark:text-rose-300">
          <XCircle aria-hidden className="h-4 w-4" />
          {tr(refused ? 'engine.agentRun.result.writeRefused' : 'engine.agentRun.result.failed', locale)}
        </div>
        {refused && (
          <p className="text-[13px] leading-relaxed text-foreground/80">
            {several
              ? tFormat('engine.agentRun.result.writeRefusedBodyFields', locale, { fields: fieldList })
              : tFormat('engine.agentRun.result.writeRefusedBody', locale, { field })}
          </p>
        )}
        {run.error?.message && (
          <p className="text-[13px] leading-relaxed text-foreground/80" data-testid="agent-run-error-message">
            {run.error.message}
          </p>
        )}
        <p className="text-xs text-muted-foreground">{tFormat('engine.agentRun.result.calledModel', locale, { id: run.id })}</p>
      </div>
    );
  }

  const written = run.writeBack === 'written';
  const draft = run.version === 'draft';
  return (
    <div
      className={cn(
        'space-y-2.5 rounded-lg border p-3.5',
        written
          ? 'border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/30'
          : draft
            ? 'border-violet-200 bg-violet-50 dark:border-violet-900 dark:bg-violet-950/30'
            : 'bg-muted/40',
      )}
      data-testid={written ? 'agent-run-written' : 'agent-run-preview'}
      role="status"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
        <span
          className={cn(
            'inline-flex items-center gap-1.5 font-semibold',
            draft && !written ? 'text-violet-800 dark:text-violet-300' : 'text-emerald-800 dark:text-emerald-300',
          )}
        >
          <CheckCircle2 aria-hidden className="h-4 w-4" />
          {tr(written ? 'engine.agentRun.result.done' : 'engine.agentRun.result.previewDone', locale)}
        </span>
        <span className={cn(draft && !written ? 'text-violet-800 dark:text-violet-300' : 'text-emerald-800 dark:text-emerald-300')}>
          {written
            ? several
              ? tFormat('engine.agentRun.result.writtenToFields', locale, { record: run.recordId || recordId, fields: fieldList })
              : tFormat('engine.agentRun.result.writtenTo', locale, { record: run.recordId || recordId, field })
            : tr(draft ? 'engine.agentRun.result.draftNotWritten' : 'engine.agentRun.result.notWritten', locale)}
        </span>
        <span className="text-muted-foreground">{runMeta(run, locale)}</span>
      </div>
      {values && Object.keys(values).length > 0 ? (
        <RunValues values={values} order={runFields} fieldLabel={fieldLabel} written={written} locale={locale} />
      ) : (
        reply != null && reply !== '' && (
          <div
            className="whitespace-pre-line rounded-md border bg-background p-3 text-[13px] leading-relaxed"
            data-testid="agent-run-reply"
          >
            {reply}
          </div>
        )
      )}
      {draft && <p className="text-xs text-muted-foreground">{tr('engine.agentRun.result.draftNote', locale)}</p>}
    </div>
  );
}

/**
 * The value the run gave each write-back field (#41535): the run answer's
 * `values`, field by field, in the definition's order (a field the answer
 * names outside it follows). Shown in place of `reply`, which is then the
 * model's prose and not what was written.
 */
function RunValues({
  values,
  order,
  fieldLabel,
  written,
  locale,
}: {
  values: Record<string, string | number | boolean>;
  order: readonly string[];
  fieldLabel: (name: string) => string;
  written: boolean;
  locale?: string;
}) {
  const names = [...order.filter((f) => f in values), ...Object.keys(values).filter((f) => !order.includes(f))];
  const shown = (v: string | number | boolean) =>
    typeof v === 'boolean' ? tr(v ? 'engine.agentRun.result.valueTrue' : 'engine.agentRun.result.valueFalse', locale) : String(v);
  return (
    <div className="rounded-md border bg-background p-3 text-sm" data-testid="agent-run-values">
      <p className="mb-2 text-xs font-medium text-muted-foreground">
        {tr(written ? 'engine.agentRun.result.valuesWritten' : 'engine.agentRun.result.valuesPreview', locale)}
      </p>
      <dl className="grid grid-cols-[minmax(0,max-content)_minmax(0,1fr)] gap-x-4 gap-y-1.5">
        {names.map((name) => (
          <React.Fragment key={name}>
            <dt className="truncate text-xs leading-5 text-muted-foreground" title={fieldLabel(name)}>{fieldLabel(name)}</dt>
            <dd className="whitespace-pre-line leading-5" data-testid={`agent-run-value-${name}`}>{shown(values[name]!)}</dd>
          </React.Fragment>
        ))}
      </dl>
    </div>
  );
}

/**
 * The words for a refusal before the model call: the named reason first, then
 * the code. `objectName` is the write-back object as a sentence names it.
 */
export function refusalReasonText(
  status: number,
  error: AiAgentRunError | null,
  objectName: string,
  locale?: string,
): string {
  switch (error?.details?.reason) {
    case 'agent_disabled':
      return tr('engine.agentRun.reason.agentDisabled', locale);
    case 'draft_not_found':
      return tr('engine.agentRun.reason.draftNotFound', locale);
    case 'draft_skill_unresolved':
      return tr('engine.agentRun.reason.draftSkillUnresolved', locale);
    case 'draft_outside_bounds':
      return tr('engine.agentRun.reason.draftOutsideBounds', locale);
    case 'agent_has_no_write_back':
      return tr('engine.agentRun.reason.agentHasNoWriteBack', locale);
    case 'record_not_of_write_back_object':
      return tFormat('engine.agentRun.reason.recordNotOfWriteBackObject', locale, { object: objectName });
    case 'web_search_unavailable':
      return tr('engine.agentRun.reason.webSearchUnavailable', locale);
    default:
      break;
  }
  switch (error?.code) {
    case 'PERMISSION_DENIED':
      return tr('engine.agentRun.reason.permissionDenied', locale);
    case 'RECORD_NOT_FOUND':
      return tr('engine.agentRun.reason.recordNotFound', locale);
    case 'RESOURCE_NOT_FOUND':
      return tr('engine.agentRun.reason.notPublished', locale);
    default:
      return status === 403
        ? tr('engine.agentRun.reason.permissionDenied', locale)
        : tr('engine.agentRun.reason.other', locale);
  }
}

/** The refusal codes the contract names without a `details.reason`. */
const NAMED_REFUSAL_CODES: ReadonlySet<string> = new Set(['PERMISSION_DENIED', 'RECORD_NOT_FOUND', 'RESOURCE_NOT_FOUND']);

/**
 * Whether the panel has its own words for this refusal: a `details.reason` the
 * spec enum lists, or one of the codes the contract names. Any other reason (one
 * a newer producer sends before the enum names it) is not named, so the
 * producer's own sentence is shown.
 */
export function isNamedRefusal(error: AiAgentRunError | null): boolean {
  const reason = error?.details?.reason;
  if (reason != null) return AiAgentRunRefusalReasonSchema.safeParse(reason).success;
  return NAMED_REFUSAL_CODES.has(String(error?.code));
}

/**
 * An answer the panel cannot read as a run or as a contract refusal: neither
 * "Not run" nor "no usage" can be said, so the administrator is sent to Runs.
 */
function OutcomeUnknownNotice({
  status,
  message,
  onShowRuns,
  locale,
}: {
  status: number;
  message?: string;
  onShowRuns?: () => void;
  locale?: string;
}) {
  return (
    <Notice
      testId="agent-run-unknown"
      icon={CircleHelp}
      tone="amber"
      title={tr('engine.agentRun.unknown.title', locale)}
      body={tFormat('engine.agentRun.unknown.body', locale, { status: String(status) })}
    >
      {message && <p className="text-[13px] text-muted-foreground" data-testid="agent-run-unknown-message">{message}</p>}
      {onShowRuns && (
        <Button type="button" variant="outline" size="sm" className="mt-1 h-9" onClick={onShowRuns}>
          {tr('engine.agentRun.unknown.openRuns', locale)}
        </Button>
      )}
    </Notice>
  );
}

/**
 * Where to switch a disabled agent back on (objectstack#42606). Three things
 * refuse with one reason: the definition's own `active: false`, this page's
 * switch (the whole environment) and the AI employees page's (the
 * organization). The page reads the first two, never the third:
 *
 *   - the definition the run executed off: say so, with this page's switch
 *     when that is off too;
 *   - that definition on: this page's switch when it is off, else the AI
 *     employees page's; with this page's switch unread, both;
 *   - that definition not known: no cause can be claimed, so all three.
 *
 * One change may not be enough, so a hint that names a switch the page reads
 * as off also says what a second refusal means.
 */
function agentDisabledHintKey(definition: RunDefinition, agentSwitch?: 'on' | 'off'): string {
  if (definition.active === undefined) return 'engine.agentRun.reason.agentDisabledHintUnknown';
  if (definition.active === 'off') {
    const draft = definition.version === 'draft';
    return agentSwitch === 'off'
      ? `engine.agentRun.reason.agentDisabledHint${draft ? 'DraftAndSwitch' : 'PublishedAndSwitch'}`
      : `engine.agentRun.reason.agentDisabledHint${draft ? 'Draft' : 'Published'}`;
  }
  if (agentSwitch === undefined) return 'engine.agentRun.reason.agentDisabledHint';
  return agentSwitch === 'off'
    ? 'engine.agentRun.reason.agentDisabledHintThisPage'
    : 'engine.agentRun.reason.agentDisabledHintAiEmployees';
}

function RefusedNotice({
  status,
  error,
  objectName,
  agentSwitch,
  definition,
  locale,
}: {
  status: number;
  error: AiAgentRunError;
  objectName: string;
  agentSwitch?: 'on' | 'off';
  definition: RunDefinition;
  locale?: string;
}) {
  const reason = error?.details?.reason;
  const named = isNamedRefusal(error);
  const list = reason === 'draft_skill_unresolved' ? error?.details?.skills : reason === 'draft_outside_bounds' ? error?.details?.violations : undefined;
  return (
    <Notice
      testId="agent-run-refused"
      icon={Ban}
      title={tFormat('engine.agentRun.refused.title', locale, { reason: refusalReasonText(status, error, objectName, locale) })}
    >
      {reason === 'agent_disabled' && (
        <p className="text-sm leading-relaxed text-muted-foreground" data-testid="agent-run-disabled-hint">
          {tr(agentDisabledHintKey(definition, agentSwitch), locale)}
        </p>
      )}
      {reason === 'agent_has_no_write_back' && (
        <p className="text-[13px] text-muted-foreground">{tr('engine.agentRun.reason.agentHasNoWriteBackHint', locale)}</p>
      )}
      {reason === 'web_search_unavailable' && (
        <p className="text-sm text-muted-foreground">{tr('engine.agentRun.reason.webSearchUnavailableHint', locale)}</p>
      )}
      {list && list.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-[13px] text-muted-foreground" data-testid="agent-run-refused-list">
          {list.map((item) => (
            <li key={item} className={reason === 'draft_skill_unresolved' ? 'font-mono' : undefined}>
              {item}
            </li>
          ))}
        </ul>
      )}
      {/* A refusal the contract does not name: the producer's own sentence is the explanation. */}
      {!named && error?.message && <p className="text-[13px] text-muted-foreground">{error.message}</p>}
      <p className="text-xs text-muted-foreground">{tr('engine.agentRun.refused.noCost', locale)}</p>
    </Notice>
  );
}

/**
 * Until when the week's allowance keeps the run button off (epoch ms), or
 * `null`: not an allowance refusal, a refusal that names a way out now
 * (`topUp` or `upgrade`, chat's composer rule), or a `resetsAt` already past.
 */
export function allowanceSpentUntil(error: AgentRunRefusal, now = Date.now()): number | null {
  if (!isAllowanceRefusal(error)) return null;
  if (error.details.topUp || error.details.upgrade) return null;
  const at = Date.parse(error.details.resetsAt);
  return Number.isFinite(at) && at > now ? at : null;
}

/**
 * `resetsAt` in the display zone, on the face the Runs panels draw, in the
 * panel's locale, else the display locale (`useDisplayLocale()`): never the
 * machine's locale, which `undefined` would be.
 */
export function formatAllowanceResetsAt(resetsAt: string, locale: string | undefined, displayLocale: string): string {
  try {
    return formatDateTimeStamp(resetsAt, { locale: locale || displayLocale });
  } catch {
    // A malformed panel locale tag: the display locale answers instead.
    return formatDateTimeStamp(resetsAt, { locale: displayLocale });
  }
}

/**
 * A run refused because the week's AI allowance is spent: the host's own
 * sentence (the same words chat answers, which name the credit pack or the
 * upgrade when there is one), when the allowance frees up by itself, and that
 * the refusal cost nothing. The run button stays off until `resetsAt` only when
 * the refusal names neither `topUp` nor `upgrade` ({@link allowanceSpentUntil}).
 */
function AllowanceRefusedNotice({ error, locale }: { error: AiAgentRunAllowanceError; locale?: string }) {
  const sentence = isZhLocale(locale) ? error.message || error.details.messageEn : error.details.messageEn || error.message;
  const displayLocale = useDisplayLocale();
  return (
    <Notice
      testId="agent-run-allowance-refused"
      icon={Ban}
      tone="amber"
      title={tFormat('engine.agentRun.refused.title', locale, { reason: sentence })}
    >
      <p className="text-sm text-muted-foreground" data-testid="agent-run-allowance-resets">
        {tFormat('engine.agentRun.allowance.resetsAt', locale, { date: formatAllowanceResetsAt(error.details.resetsAt, locale, displayLocale) })}
      </p>
      <p className="text-xs text-muted-foreground">{tr('engine.agentRun.refused.noCost', locale)}</p>
    </Notice>
  );
}
