// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * AgentBackgroundPanel — the 「后台运行」 tab of a customer agent's page (card
 * #40917, ADR-0165 D3, D4 and D6), read from and written through
 * `GET` / `PUT /api/v1/ai/agents/:agentName/background`.
 *
 * Four blocks, top to bottom:
 *
 *   - **The status strip**: one conclusion, the host's `notRunningReason` in
 *     words (or "running", with the latest run and the last day's count), and
 *     at most one next step. The latest refusal by the chain's cap or the rate
 *     sits under a running strip; a refusal by bound 1 never does (D6). With
 *     no reason and a host that says the bound account cannot do the
 *     write-back (`writeBackAccess`), the strip is amber and says the runs
 *     will fail; the warning under the account says why.
 *   - **Whose identity it runs as**: the bound AI service account, its state,
 *     its owner and its permission sets, with Change and a link to assign
 *     permissions; or, unbound, an empty state that points at the strip's Bind
 *     button when the strip draws it, rather than repeating it.
 *   - **The background switch** (D3, "Two switches"): it stops background runs
 *     only; the test panel runs either way.
 *   - **When it runs**: the PUBLISHED trigger, the only one a background run
 *     uses (D2), with a mark when the draft has changed it, and a link to the
 *     form's trigger field except under `free_plan`.
 *
 * Who may change what is the host's answer, `canChange` (ADR-0165 D4: an
 * administrator of the agent's organization). With `false` the panel draws
 * the read-only face: a notice, and no write button anywhere. It derives no
 * administrator predicate of its own.
 *
 * The host keeps ONE account and ONE switch for the agent's NAME, so when two
 * packages hold it, whatever is changed here changes both agents
 * (objectstack#43422). The panel then says so above everything it is about,
 * the strip's Bind and Resume included, and the bind dialog, which covers that
 * notice, repeats it (objectstack#43845). The rest of the answer is one agent's:
 * the read and the write name the package holding this one (objectstack#44632).
 *
 * An edition that runs no agent in the background (`not_configured`: the
 * route answered 501 or 404 ROUTE_NOT_FOUND, or the host said so) shows the
 * strip and the trigger only: there is no account to bind and nothing to
 * switch.
 *
 * The write-back object and fields are named by their labels in the reader's
 * language (`write-back-labels.ts`); only the trigger's CEL condition keeps the
 * API names, as written.
 */

import * as React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bot,
  CheckCircle2,
  ExternalLink,
  Info,
  Loader2,
  Lock,
  PauseCircle,
  Pencil,
  Play,
  Power,
  ShieldCheck,
  UserPlus,
  UserX,
  Zap,
} from 'lucide-react';
import { Link, useInRouterContext } from 'react-router-dom';
import { Button, Switch, cn } from '@object-ui/components';
import { useDisplayLocale } from '@object-ui/i18n';
import type {
  AiAgentBackground,
  AiAgentBackgroundError,
  AiAgentBackgroundNotRunningReason,
  AiAgentBackgroundUpdateRequest,
} from '@objectstack/spec/api';
import { AGENT_CHAIN_MAX_RUNS } from '@objectstack/spec/contracts';
import { t as tr, tFormat } from '../i18n.js';
import { updateAgentBackground, type AgentBackgroundState, type AgentRunsSelection } from './agent-run-api.js';
import { formatRunStart } from './AgentRunsPanel.js';
import type { AgentWriteBack } from './agent-write-back-fields.js';
import { useAgentNameShared } from './useAgentNameShared.js';
import { useWriteBackLabels, writeBackNames, type WriteBackNames } from './write-back-labels.js';
import {
  AgentBackgroundBindDialog,
  AgentNameSharedNotice,
  setupUserRecordPath,
  type ListAgentAccounts,
} from './AgentBackgroundBindDialog.js';

/** An agent's `trigger` (ADR-0165 D1), as the definition holds it. */
export interface AgentTriggerDef {
  on: 'create' | 'update' | 'write';
  /** The CEL source, read from either spelling of the evaluated slot. */
  condition?: string;
}

/** The definition's `trigger`, when it names a known `on`. */
export function readAgentTrigger(value: unknown): AgentTriggerDef | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { on, condition } = value as { on?: unknown; condition?: unknown };
  if (on !== 'create' && on !== 'update' && on !== 'write') return undefined;
  const source =
    typeof condition === 'string'
      ? condition
      : condition && typeof condition === 'object' && typeof (condition as { source?: unknown }).source === 'string'
        ? (condition as { source: string }).source
        : undefined;
  return source && source.trim() ? { on, condition: source } : { on };
}

/** What the draft changed in the trigger, against the published one; null when nothing. */
export type TriggerDraftChange = 'added' | 'removed' | 'on' | 'condition' | 'both' | null;

export function triggerDraftChange(published?: AgentTriggerDef, draft?: AgentTriggerDef): TriggerDraftChange {
  if (!published && !draft) return null;
  if (!published) return 'added';
  if (!draft) return 'removed';
  const on = published.on !== draft.on;
  const condition = (published.condition ?? '') !== (draft.condition ?? '');
  return on && condition ? 'both' : on ? 'on' : condition ? 'condition' : null;
}

/**
 * Scroll the agent form beside the panel to one of its fields and focus it.
 * The form's field wrappers carry `data-field` (the form renderer's own
 * anchor). Answers whether the field was found.
 */
export function revealFormField(name: string): boolean {
  if (typeof document === 'undefined') return false;
  const el =
    document.querySelector<HTMLElement>(`[data-field="${name}"]`) ??
    document.querySelector<HTMLElement>(`[data-field^="${name}."]`);
  if (!el) return false;
  el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  el.querySelector<HTMLElement>('input:not([type="hidden"]), select, textarea, button, [tabindex]:not([tabindex="-1"])')
    ?.focus?.({ preventScroll: true });
  return true;
}

export interface AgentBackgroundPanelProps {
  agentName: string;
  /** The package holding the agent, sent on the write; absent for an agent no package holds. */
  packageId?: string;
  agentLabel: string;
  /** The published definition's write-back target (the draft's while nothing is published). */
  writeBack?: AgentWriteBack;
  /** The published definition's trigger: the only one a background run uses. */
  publishedTrigger?: AgentTriggerDef;
  /** The draft's trigger, compared against the published one. */
  draftTrigger?: AgentTriggerDef;
  state: AgentBackgroundState;
  /**
   * What this page's own agent switch reads (the activation ledger, for the
   * whole environment); absent while it is read or could not be. The host's
   * `agent_disabled` never says which switch is off, so the strip's words are
   * chosen by this.
   */
  agentSwitch?: 'on' | 'off';
  /** Install the state a write answered. */
  onChanged: (data: AiAgentBackground) => void;
  /** Open the runs list on a selection. */
  onShowRuns?: (selection: AgentRunsSelection) => void;
  /** Overrides the console data source read of the bind dialog (tests, harnesses). */
  listAccounts?: ListAgentAccounts;
  locale?: string;
}

type Tone = 'green' | 'amber' | 'red' | 'gray';

const STRIP_TONE: Record<Tone, string> = {
  green: 'border-success/30 bg-success-subtle',
  amber: 'border-warning/40 bg-warning-subtle',
  red: 'border-destructive/30 bg-danger-subtle',
  gray: 'bg-muted/40',
};

const ICON_TONE: Record<Tone, string> = {
  green: 'text-success-subtle-foreground',
  amber: 'text-warning-subtle-foreground',
  red: 'text-danger-subtle-foreground',
  gray: 'text-muted-foreground',
};

const REASON_TONE: Record<AiAgentBackgroundNotRunningReason, Tone> = {
  not_configured: 'gray',
  free_plan: 'gray',
  agent_disabled: 'gray',
  agent_inactive: 'gray',
  no_trigger: 'gray',
  no_account: 'amber',
  account_suspended: 'red',
  account_retired: 'red',
  no_seat: 'amber',
  paused: 'gray',
};

const REASON_ICON: Record<AiAgentBackgroundNotRunningReason, React.ComponentType<{ className?: string }>> = {
  not_configured: Info,
  free_plan: Info,
  agent_disabled: Info,
  agent_inactive: Info,
  no_trigger: Info,
  no_account: AlertTriangle,
  account_suspended: AlertCircle,
  account_retired: AlertCircle,
  no_seat: AlertTriangle,
  paused: PauseCircle,
};

/** i18n key segment per reason. */
const REASON_KEY: Record<AiAgentBackgroundNotRunningReason, string> = {
  not_configured: 'notConfigured',
  free_plan: 'freePlan',
  agent_disabled: 'agentDisabled',
  agent_inactive: 'agentInactive',
  no_trigger: 'noTrigger',
  no_account: 'noAccount',
  account_suspended: 'accountSuspended',
  account_retired: 'accountRetired',
  no_seat: 'noSeat',
  paused: 'paused',
};

/**
 * Where to switch a disabled agent back on (objectstack#42606): this page's
 * switch (the whole environment) or the AI employees page's (the
 * organization). With this page's off, the other may be off too, so the words
 * say what to do if one is not enough; with it unread, they name both.
 */
const AGENT_DISABLED_BODY = {
  off: 'engine.agentBackground.reason.agentDisabled.bodyThisPage',
  on: 'engine.agentBackground.reason.agentDisabled.bodyAiEmployees',
  unread: 'engine.agentBackground.reason.agentDisabled.body',
} as const;

const ACCOUNT_STATE_TONE = {
  ok: 'border-success/30 bg-success-subtle text-success-subtle-foreground',
  suspended: 'border-destructive/30 bg-danger-subtle text-danger-subtle-foreground',
  retired: 'border-destructive/30 bg-danger-subtle text-danger-subtle-foreground',
  no_seat: 'border-warning/40 bg-warning-subtle text-warning-subtle-foreground',
} as const;

/**
 * The host's reading of the bound account's grants against the write-back
 * (`writeBackAccess`): a warning under the account for each value that would
 * fail a run. `ok`, and an answer with no reading, draw nothing. With several
 * write-back fields, `cannot_edit_field` says that some of them are missing the
 * grant, not which, so its sentence says so too.
 */
const WRITE_BACK_ACCESS_KEY: Record<
  string,
  { canChange: string; readOnly: string; several?: { canChange: string; readOnly: string } }
> = {
  cannot_read_object: {
    canChange: 'engine.agentBackground.account.writeBackAccess.cannotReadObject',
    readOnly: 'engine.agentBackground.account.writeBackAccess.cannotReadObjectReadOnly',
  },
  cannot_edit_field: {
    canChange: 'engine.agentBackground.account.writeBackAccess.cannotEditField',
    readOnly: 'engine.agentBackground.account.writeBackAccess.cannotEditFieldReadOnly',
    several: {
      canChange: 'engine.agentBackground.account.writeBackAccess.cannotEditFields',
      readOnly: 'engine.agentBackground.account.writeBackAccess.cannotEditFieldsReadOnly',
    },
  },
};

const ACCOUNT_STATE_KEY = {
  ok: 'engine.agentBackground.account.state.ok',
  suspended: 'engine.agentBackground.account.state.suspended',
  retired: 'engine.agentBackground.account.state.retired',
  no_seat: 'engine.agentBackground.account.state.noSeat',
} as const;

const ON_KEY = {
  create: 'engine.agentBackground.trigger.on.create',
  update: 'engine.agentBackground.trigger.on.update',
  write: 'engine.agentBackground.trigger.on.write',
} as const;

/** The words for a refused write: the named reason first, then the code. */
function writeRefusalText(status: number, error: AiAgentBackgroundError, locale?: string): string {
  switch (error.details?.reason) {
    case 'account_not_found':
      return tr('engine.agentBackground.refused.accountNotFound', locale);
    case 'account_not_agent':
      return tr('engine.agentBackground.refused.accountNotAgent', locale);
    case 'account_suspended':
      return tr('engine.agentBackground.refused.accountSuspended', locale);
    case 'account_retired':
      return tr('engine.agentBackground.refused.accountRetired', locale);
    case 'account_bound_elsewhere': {
      const other = error.details?.boundAgent;
      return other
        ? tFormat('engine.agentBackground.refused.accountBoundElsewhere', locale, { agent: other.label || other.name })
        : tr('engine.agentBackground.refused.accountBoundElsewhereUnnamed', locale);
    }
    case 'free_plan':
      return tr('engine.agentBackground.refused.freePlan', locale);
    default:
      break;
  }
  return error.code === 'PERMISSION_DENIED' || status === 403
    ? tr('engine.agentBackground.refused.permissionDenied', locale)
    : error.message || tr('engine.agentBackground.refused.other', locale);
}

export function AgentBackgroundPanel({
  agentName,
  packageId,
  agentLabel,
  writeBack,
  publishedTrigger,
  draftTrigger,
  state,
  agentSwitch,
  onChanged,
  onShowRuns,
  listAccounts,
  locale,
}: AgentBackgroundPanelProps) {
  const displayLocale = useDisplayLocale();
  const inRouter = useInRouterContext();
  const labels = useWriteBackLabels(writeBack);
  const nameShared = useAgentNameShared(agentName);
  const [bindOpen, setBindOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [writeError, setWriteError] = React.useState<string | null>(null);

  const write = async (body: AiAgentBackgroundUpdateRequest): Promise<boolean> => {
    setSaving(true);
    setWriteError(null);
    const result = await updateAgentBackground(agentName, body, packageId);
    setSaving(false);
    if (result.kind === 'ok') {
      onChanged(result.data);
      return true;
    }
    setWriteError(
      result.kind === 'refused'
        ? writeRefusalText(result.status, result.error, locale)
        : result.kind === 'offline'
          ? tr('engine.agentRun.offline', locale)
          : result.kind === 'not_configured'
            ? tr('engine.agentBackground.reason.notConfigured.title', locale)
            : tFormat('engine.agentBackground.refused.unknown', locale, { status: String(result.status) }),
    );
    return false;
  };

  // The labels are part of the loading: the page never shows an API name and then swaps it for a label.
  // A page with no status to show does not wait for them.
  const unreadable = state.status === 'offline' || state.status === 'refused';
  if (state.status === 'loading' || (labels.loading && !unreadable)) {
    return (
      <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground" data-testid="agent-background-loading">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> {tr('engine.agentBackground.loading', locale)}
      </div>
    );
  }
  if (state.status === 'offline' || state.status === 'refused') {
    return (
      <p className="text-xs text-muted-foreground" data-testid="agent-background-unreadable">
        {state.status === 'offline'
          ? tr('engine.agentBackground.offline', locale)
          : tFormat('engine.agentBackground.unreadable', locale, { message: state.message || String(state.httpStatus) })}
      </p>
    );
  }

  const data = state.status === 'ready' ? state.data : null;
  const reason: AiAgentBackgroundNotRunningReason | undefined =
    state.status === 'not_configured' ? 'not_configured' : data?.notRunningReason;
  const canChange = !!data?.canChange;
  const account = data?.account ?? null;
  const names = writeBackNames(labels, locale);
  // `ok`, no reading, or a reading this console does not know: nothing to warn about.
  const reading = data?.writeBackAccess;
  const accessKeys =
    account && reading && Object.prototype.hasOwnProperty.call(WRITE_BACK_ACCESS_KEY, reading) ? WRITE_BACK_ACCESS_KEY[reading] : undefined;
  const writeBackWarning = accessKeys && names.several && accessKeys.several ? accessKeys.several : accessKeys;
  // Nothing stops the runs, and each one will fail: a third state of the strip (#43142).
  const willFail = !reason && !!writeBackWarning;

  const editTrigger = () => revealFormField('trigger');
  // A host that answers `free_plan` may refuse saving the agent too (the cloud free plan does), so the
  // trigger card offers no edit there; every other reason keeps the link (#41839).
  const canEditTrigger = reason !== 'free_plan';
  // The unbound empty state points at the strip's Bind button only when the strip draws it (#41839).
  const bindDrawn = reason === 'no_account' && canChange;
  const unboundHint = bindDrawn
    ? 'engine.agentBackground.account.noneHint'
    : canChange && reason === 'free_plan'
      ? 'engine.agentBackground.account.noneHintFreePlan'
      : 'engine.agentBackground.account.noneHintReadOnly';
  const openBind = () => {
    setWriteError(null);
    setBindOpen(true);
  };

  // ── The strip's one next step ──────────────────────────────────────────
  const action = (() => {
    switch (reason) {
      case 'no_account':
        return canChange ? (
          <Button type="button" size="sm" onClick={openBind} className="gap-1.5" data-testid="agent-background-bind">
            <UserPlus aria-hidden className="h-4 w-4" /> {tr('engine.agentBackground.action.bind', locale)}
          </Button>
        ) : null;
      case 'paused':
        return canChange ? (
          <Button
            type="button"
            size="sm"
            onClick={() => void write({ enabled: true })}
            disabled={saving}
            className="gap-1.5"
            data-testid="agent-background-resume"
          >
            <Play aria-hidden className="h-4 w-4" /> {tr('engine.agentBackground.action.resume', locale)}
          </Button>
        ) : null;
      case 'account_suspended':
      case 'account_retired':
        return canChange ? (
          <Button type="button" size="sm" variant="outline" onClick={openBind} data-testid="agent-background-rebind">
            {tr('engine.agentBackground.action.rebind', locale)}
          </Button>
        ) : null;
      case 'no_seat':
        return data?.links?.seats ? (
          <Button asChild size="sm" variant="outline" className="gap-1.5">
            <a href={data.links.seats} target="_blank" rel="noreferrer" data-testid="agent-background-seats">
              <ExternalLink aria-hidden className="h-4 w-4" /> {tr('engine.agentBackground.action.seats', locale)}
            </a>
          </Button>
        ) : null;
      case 'free_plan':
        return data?.links?.plan ? (
          <Button asChild size="sm" variant="outline" className="gap-1.5">
            <a href={data.links.plan} target="_blank" rel="noreferrer" data-testid="agent-background-plan">
              <ExternalLink aria-hidden className="h-4 w-4" /> {tr('engine.agentBackground.action.plan', locale)}
            </a>
          </Button>
        ) : null;
      case 'no_trigger':
      case 'agent_inactive':
        return (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => revealFormField(reason === 'no_trigger' ? 'trigger' : 'active')}
            className="gap-1.5"
            data-testid="agent-background-edit-form"
          >
            <Pencil aria-hidden className="h-4 w-4" /> {tr('engine.agentBackground.action.editForm', locale)}
          </Button>
        );
      default:
        return willFail && canChange && account && inRouter ? (
          <Button asChild size="sm" variant="outline" className="gap-1.5">
            <Link to={setupUserRecordPath(account.id)} target="_blank" rel="noreferrer" data-testid="agent-background-assign-next">
              <ExternalLink aria-hidden className="h-4 w-4" /> {tr('engine.agentBackground.account.assign', locale)}
            </Link>
          </Button>
        ) : null;
    }
  })();

  const vars = {
    account: account?.name ?? '',
    who: data?.switch.changedBy?.name || data?.switch.changedBy?.id || tr('engine.agentBackground.someone', locale),
    when: data?.switch.changedAt ? formatRunStart(data.switch.changedAt, displayLocale) : '',
  };

  const strip = reason ? (
    <StatusStrip
      tone={REASON_TONE[reason]}
      icon={REASON_ICON[reason]}
      title={tFormat(`engine.agentBackground.reason.${REASON_KEY[reason]}.title`, locale, vars)}
      body={
        reason === 'paused' && !data?.switch.changedAt
          ? tr('engine.agentBackground.reason.paused.bodyNever', locale)
          : reason === 'agent_disabled'
            ? tr(AGENT_DISABLED_BODY[agentSwitch ?? 'unread'], locale)
            : tFormat(`engine.agentBackground.reason.${REASON_KEY[reason]}.body`, locale, vars)
      }
      action={action}
      testId={`agent-background-reason-${reason}`}
    />
  ) : (
    <StatusStrip
      tone={willFail ? 'amber' : 'green'}
      icon={willFail ? AlertTriangle : CheckCircle2}
      title={tr(willFail ? 'engine.agentBackground.running.willFailTitle' : 'engine.agentBackground.running.title', locale)}
      body={
        willFail
          ? tFormat('engine.agentBackground.running.willFailBody', locale, vars)
          : tFormat(
              publishedTrigger?.condition ? 'engine.agentBackground.running.bodyCondition' : 'engine.agentBackground.running.body',
              locale,
              { ...vars, object: names.object, fields: names.fields, on: tr(ON_KEY[publishedTrigger?.on ?? 'write'], locale) },
            )
      }
      action={action}
      testId={willFail ? 'agent-background-will-fail' : 'agent-background-running'}
    >
      {data && (data.lastRun || data.runsLast24Hours != null) && (
        <p className="text-xs text-muted-foreground" data-testid="agent-background-running-meta">
          {[
            data.lastRun
              ? tFormat('engine.agentBackground.running.lastRun', locale, {
                  when: formatRunStart(data.lastRun.startedAt, displayLocale),
                  status: tr(`engine.agentRun.runs.status.${data.lastRun.status}`, locale),
                })
              : null,
            data.runsLast24Hours != null
              ? tFormat('engine.agentBackground.running.last24h', locale, { count: String(data.runsLast24Hours) })
              : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {data?.lastRefusal && (
        <div
          className="flex items-start gap-1.5 rounded-md border border-warning/40 bg-warning-subtle px-2.5 py-1.5 text-xs text-warning-subtle-foreground"
          data-testid="agent-background-refusal"
        >
          <AlertCircle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            {tFormat(
              data.lastRefusal.bound === 'chain_cap'
                ? 'engine.agentBackground.refusal.chainCap'
                : 'engine.agentBackground.refusal.rate',
              locale,
              {
                when: formatRunStart(data.lastRefusal.at, displayLocale),
                count: String(AGENT_CHAIN_MAX_RUNS),
                record: data.lastRefusal.recordId,
              },
            )}
            {onShowRuns && (
              <>
                {' · '}
                <button
                  type="button"
                  className="text-primary hover:underline"
                  onClick={() =>
                    onShowRuns(
                      data.lastRefusal?.chainRootRunId
                        ? { filter: 'all', chainRootRunId: data.lastRefusal.chainRootRunId }
                        : { filter: 'skipped' },
                    )
                  }
                >
                  {tr('engine.agentBackground.refusal.openRuns', locale)}
                </button>
              </>
            )}
          </span>
        </div>
      )}
    </StatusStrip>
  );

  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="agent-background-panel">
      {data && !canChange && (
        <div
          className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
          data-testid="agent-background-read-only"
        >
          <Lock aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {tr('engine.agentBackground.readOnly', locale)}
        </div>
      )}
      {data && nameShared && (
        <AgentNameSharedNotice name={agentName} locale={locale} testId="agent-background-name-shared" />
      )}
      {strip}
      {writeError && !bindOpen && (
        <p className="text-xs text-danger-subtle-foreground" role="alert" data-testid="agent-background-write-error">
          {writeError}
        </p>
      )}

      {data && (
        <>
          {/* Whose identity it runs as */}
          <Card
            icon={Bot}
            title={tr('engine.agentBackground.account.title', locale)}
            description={tFormat('engine.agentBackground.account.description', locale, { fields: names.fields })}
          >
            {account ? (
              <>
                <div className="flex items-start gap-3 border-t px-4 py-3 sm:px-5" data-testid="agent-background-account">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-violet-50 text-violet-600 dark:bg-violet-950/40 dark:text-violet-300">
                    <Bot aria-hidden className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-sm font-medium">{account.name}</span>
                      <span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-2xs text-violet-700 dark:border-violet-900 dark:bg-violet-950/40 dark:text-violet-300">
                        {tr('engine.agentBackground.account.kind', locale)}
                      </span>
                      <span
                        className={cn('rounded-full border px-2 py-0.5 text-2xs', ACCOUNT_STATE_TONE[account.state])}
                        data-testid="agent-background-account-state"
                      >
                        {tr(ACCOUNT_STATE_KEY[account.state], locale)}
                      </span>
                    </div>
                    <div className="mt-0.5 break-all text-xs text-muted-foreground">
                      {[
                        account.email,
                        tFormat('engine.agentBackground.account.owner', locale, {
                          owner: account.owner.name || account.owner.id,
                        }),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                  {canChange && (
                    <Button type="button" size="sm" variant="outline" onClick={openBind} data-testid="agent-background-change">
                      {tr('engine.agentBackground.account.change', locale)}
                    </Button>
                  )}
                </div>
                <div className="flex flex-col gap-1.5 border-t bg-muted/30 px-4 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between sm:px-5">
                  <span className="flex items-start gap-1.5">
                    <ShieldCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                    <span data-testid="agent-background-permission-sets">
                      {account.permissionSets.length === 0
                        ? tr('engine.agentBackground.account.noPermissionSets', locale)
                        : tFormat('engine.agentBackground.account.permissionSets', locale, {
                            count: String(account.permissionSets.length),
                            names: account.permissionSets.map((p) => p.label || p.name).join(tr('engine.agentBackground.listSeparator', locale)),
                          })}
                    </span>
                  </span>
                  {canChange && inRouter && (
                    <Link
                      to={setupUserRecordPath(account.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 text-primary hover:underline"
                      data-testid="agent-background-assign"
                    >
                      <ExternalLink aria-hidden className="h-3.5 w-3.5" />
                      {tr('engine.agentBackground.account.assign', locale)}
                    </Link>
                  )}
                </div>
                {/* Drawn for every such reading: the strip points here. A target the page does not know is named by a noun. */}
                {writeBackWarning && (
                  <div
                    className="flex items-start gap-1.5 border-t border-warning/40 bg-warning-subtle px-4 py-2.5 text-xs leading-relaxed text-warning-subtle-foreground sm:px-5"
                    role="status"
                    data-testid={`agent-background-write-back-access-${data.writeBackAccess}`}
                  >
                    <AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      {tFormat(canChange ? writeBackWarning.canChange : writeBackWarning.readOnly, locale, {
                        account: account.name,
                        object: names.object,
                        fields: names.fields,
                      })}
                    </span>
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-col items-center gap-1.5 border-t px-4 py-6 text-center" data-testid="agent-background-unbound">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-muted">
                  <UserX aria-hidden className="h-5 w-5 text-muted-foreground" />
                </span>
                <span className="text-sm font-medium">{tr('engine.agentBackground.account.none', locale)}</span>
                <span className="text-xs text-muted-foreground" data-testid="agent-background-unbound-hint">
                  {tr(unboundHint, locale)}
                </span>
              </div>
            )}
          </Card>

          {/* The background switch */}
          <Card icon={Power} title={tr('engine.agentBackground.switch.title', locale)}>
            <SwitchRow
              data={data}
              hasTrigger={!!publishedTrigger}
              saving={saving}
              onToggle={(enabled) => void write({ enabled })}
              locale={locale}
            />
          </Card>
        </>
      )}

      {/* When it runs: the published trigger */}
      <TriggerCard
        published={publishedTrigger}
        change={triggerDraftChange(publishedTrigger, draftTrigger)}
        hasWriteBack={!!writeBack}
        names={names}
        onEdit={canEditTrigger ? editTrigger : undefined}
        locale={locale}
      />

      {data && canChange && (
        <AgentBackgroundBindDialog
          open={bindOpen}
          onOpenChange={(next) => {
            setBindOpen(next);
            // A refusal said in the dialog leaves with it.
            if (!next) setWriteError(null);
          }}
          agentLabel={agentLabel}
          names={names}
          sharedName={nameShared ? agentName : undefined}
          currentAccountId={account?.id}
          error={writeError}
          listAccounts={listAccounts}
          onBind={async (accountId) => {
            if (await write({ accountId })) setBindOpen(false);
          }}
          locale={locale}
        />
      )}
    </div>
  );
}

function StatusStrip({
  tone,
  icon: Icon,
  title,
  body,
  action,
  testId,
  children,
}: {
  tone: Tone;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  body: string;
  action?: React.ReactNode;
  testId: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn('flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-start sm:p-5', STRIP_TONE[tone])}
      role="status"
      data-testid={testId}
    >
      <div className="flex min-w-0 flex-1 gap-3">
        <Icon aria-hidden className={cn('mt-0.5 h-5 w-5 shrink-0', ICON_TONE[tone])} />
        <div className="min-w-0 space-y-1.5">
          <div className="text-sm font-semibold">{title}</div>
          <p className="text-sm leading-relaxed text-muted-foreground">{body}</p>
          {children}
        </div>
      </div>
      {action && <div className="shrink-0 pl-8 sm:pl-0">{action}</div>}
    </div>
  );
}

function Card({
  icon: Icon,
  title,
  description,
  aside,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description?: React.ReactNode;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border bg-card">
      <div className="flex items-start justify-between gap-3 px-4 py-3 sm:px-5">
        <div className="min-w-0 space-y-1">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Icon aria-hidden className="h-4 w-4 text-muted-foreground" />
            {title}
          </h3>
          {description && <div className="text-xs leading-relaxed text-muted-foreground">{description}</div>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

function SwitchRow({
  data,
  hasTrigger,
  saving,
  onToggle,
  locale,
}: {
  data: AiAgentBackground;
  hasTrigger: boolean;
  saving: boolean;
  onToggle: (enabled: boolean) => void;
  locale?: string;
}) {
  const enabled = data.switch.enabled;
  const freePlan = data.notRunningReason === 'free_plan';
  const noAccount = !data.account;
  // Off, with nothing to run yet: say what must come first instead of offering a switch that does nothing.
  const blockedOff = !enabled && (noAccount || !hasTrigger);
  const hint = freePlan
    ? 'engine.agentBackground.switch.hintFreePlan'
    : blockedOff
      ? !hasTrigger && noAccount
        ? 'engine.agentBackground.switch.hintNeedBoth'
        : !hasTrigger
          ? 'engine.agentBackground.switch.hintNeedTrigger'
          : 'engine.agentBackground.switch.hintNeedAccount'
      : 'engine.agentBackground.switch.hint';
  const disabled = !data.canChange || saving || (freePlan && !enabled) || blockedOff;
  const label = tr(enabled ? 'engine.agentBackground.switch.on' : 'engine.agentBackground.switch.off', locale);
  return (
    <div className="flex items-center justify-between gap-4 border-t px-4 py-3 sm:px-5">
      <div className="min-w-0 space-y-0.5">
        <div className="text-sm font-medium" data-testid="agent-background-switch-state">{label}</div>
        <p className="text-xs leading-relaxed text-muted-foreground">{tr(hint, locale)}</p>
      </div>
      <Switch
        checked={enabled}
        onCheckedChange={(v: boolean) => onToggle(v)}
        disabled={disabled}
        aria-label={tr('engine.agentBackground.switch.title', locale)}
        data-testid="agent-background-switch"
      />
    </div>
  );
}

function TriggerCard({
  published,
  change,
  hasWriteBack,
  names,
  onEdit,
  locale,
}: {
  published?: AgentTriggerDef;
  change: TriggerDraftChange;
  hasWriteBack: boolean;
  /** The write-back object and fields as the card names them. */
  names: WriteBackNames;
  /** Absent: the card offers no edit (the host would refuse the save). */
  onEdit?: () => void;
  locale?: string;
}) {
  const row = 'grid grid-cols-[5.5rem_minmax(0,1fr)] gap-3 border-t px-4 py-2.5 text-sm sm:grid-cols-[7rem_minmax(0,1fr)] sm:px-5';
  return (
    <Card
      icon={Zap}
      title={tr('engine.agentBackground.trigger.title', locale)}
      description={
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{tr('engine.agentBackground.trigger.description', locale)}</span>
          {change && (
            <span
              className="rounded-full border border-warning/40 bg-warning-subtle px-2 py-0.5 text-2xs text-warning-subtle-foreground"
              data-testid="agent-background-draft-changed"
            >
              {tr(`engine.agentBackground.trigger.draftChanged.${change}`, locale)}
            </span>
          )}
        </span>
      }
      aside={
        onEdit && (
          <button type="button" onClick={onEdit} className="shrink-0 text-sm text-primary hover:underline" data-testid="agent-background-edit-trigger">
            {tr('engine.agentBackground.trigger.edit', locale)}
          </button>
        )
      }
    >
      {published ? (
        <dl data-testid="agent-background-trigger">
          <div className={row}>
            <dt className="text-muted-foreground">{tr('engine.agentBackground.trigger.when', locale)}</dt>
            <dd>{tFormat('engine.agentBackground.trigger.whenValue', locale, { object: names.object, on: tr(ON_KEY[published.on], locale) })}</dd>
          </div>
          <div className={row}>
            <dt className="text-muted-foreground">{tr('engine.agentBackground.trigger.condition', locale)}</dt>
            <dd className="min-w-0">
              {published.condition ? (
                <code className="break-all rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{published.condition}</code>
              ) : (
                tr('engine.agentBackground.trigger.noCondition', locale)
              )}
            </dd>
          </div>
          {hasWriteBack && (
            <div className={row}>
              <dt className="text-muted-foreground">{tr('engine.agentBackground.trigger.writeBack', locale)}</dt>
              <dd>{tFormat('engine.agentBackground.trigger.writeBackValue', locale, { object: names.object, fields: names.fields })}</dd>
            </div>
          )}
          <div className={row}>
            <dt className="text-muted-foreground">{tr('engine.agentBackground.trigger.never', locale)}</dt>
            <dd className="text-xs leading-relaxed text-muted-foreground">
              {tFormat(
                names.several ? 'engine.agentBackground.trigger.neverValueFields' : 'engine.agentBackground.trigger.neverValue',
                locale,
                { fields: names.fields, count: String(AGENT_CHAIN_MAX_RUNS) },
              )}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="border-t px-4 py-3 text-sm text-muted-foreground sm:px-5" data-testid="agent-background-no-trigger">
          {tr('engine.agentBackground.trigger.none', locale)}
        </p>
      )}
    </Card>
  );
}
