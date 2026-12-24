// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * AgentBackgroundBindDialog — pick the AI service account a customer agent's
 * background runs run as (card #40917, ADR-0165 D4).
 *
 * Only this organization's AI service accounts are offered: the `sys_user`
 * rows of kind `agent` (ADR-0151 D1) the caller's own read returns, which the
 * object's row scope already holds to the caller's organization. A person's
 * row is never offered, and the route refuses one anyway
 * (`account_not_agent`). A suspended account is listed, greyed, with why: the
 * route refuses to bind it. Registering a new account happens in Setup: the
 * link opens the users list with its declared `register_service_account`
 * action already asking for the account's name (the list's `runAction` deep
 * link), in a new tab. When the administrator comes back to this tab the
 * account choices are read again, so the new account is there to bind.
 *
 * Binding grants nothing (D4, "The platform adds no grant"), and the dialog
 * says so before the button is pressed.
 *
 * When two packages hold the agent's name, the account picked here is bound for
 * both agents. The panel's notice of that is behind this dialog, so the dialog
 * draws it too, and it is part of the dialog's accessible description
 * (objectstack#43845).
 */

import * as React from 'react';
import { Bot, Info, Loader2 } from 'lucide-react';
import { useInRouterContext, Link } from 'react-router-dom';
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
import { useAdapter } from '@object-ui/react';
import { t as tr, tFormat } from '../i18n.js';
import { NAV_RUN_ACTION_PARAM } from '../../../urlParams.js';
import { useReloadOnReturn } from './agent-run-api.js';
import type { WriteBackNames } from './write-back-labels.js';

/** One AI service account the dialog offers. */
export interface AgentAccountOption {
  id: string;
  name: string;
  email?: string;
  /** How many permission sets are assigned to it directly; absent when the read did not say. */
  permissionSetCount?: number;
  /** Its ban is in force: listed, and not offered. */
  suspended: boolean;
}

/** Reads the organization's AI service accounts. */
export type ListAgentAccounts = () => Promise<AgentAccountOption[]>;

/** Setup's users list: where "Register AI Service Account" is offered. */
export const SETUP_USERS_PATH = '/apps/setup/sys_user';

/** The `sys_user` list action that registers an AI service account (ADR-0151 D1). */
export const REGISTER_SERVICE_ACCOUNT_ACTION = 'register_service_account';

/**
 * Setup's users list with {@link REGISTER_SERVICE_ACCOUNT_ACTION} requested
 * through the list's declared deep link: the list opens the action's own
 * param dialog, and its `visible` gate and the route's judgement still apply.
 */
export const REGISTER_SERVICE_ACCOUNT_PATH =
  `${SETUP_USERS_PATH}?${NAV_RUN_ACTION_PARAM}=${encodeURIComponent(REGISTER_SERVICE_ACCOUNT_ACTION)}`;

/** An account's own page in Setup, where its permission sets are assigned. */
export function setupUserRecordPath(userId: string): string {
  return `${SETUP_USERS_PATH}/record/${encodeURIComponent(userId)}`;
}

interface FindingDataSource {
  find(object: string, params: Record<string, unknown>): Promise<unknown>;
  /** The grouped door (`POST /data/:object/query`); absent on a source without it. */
  queryGroupHeaders?(object: string, query: Record<string, unknown>): Promise<unknown>;
}

function rowsOf(res: unknown): Record<string, unknown>[] {
  const rows = Array.isArray(res) ? res : (res as { data?: unknown } | null)?.data;
  return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
}

/** The column the grouped count read answers each account's count under. */
const GRANT_COUNT_ALIAS = 'count';

/**
 * Each account's direct permission-set count, counted in the database: one
 * grouped read of `sys_user_permission_set` by `user_id` (AGENTS.md Prime
 * Directive 5 — the count is never made in the browser). Only an answer that
 * is whole says "none" for an account it does not name. When the door cut the
 * groups (`hasMore` on the answer), an account it does not name has no count
 * at all, never a zero: the count sits beside the account an administrator is
 * choosing, where a missing grant is the failure that matters. `null` when the
 * source has no grouped door or the answer is not a list of rows.
 */
export async function countAgentAccountGrants(
  dataSource: FindingDataSource,
  ids: readonly string[],
): Promise<Map<string, number> | null> {
  if (ids.length === 0 || typeof dataSource.queryGroupHeaders !== 'function') return null;
  const answer = await dataSource.queryGroupHeaders('sys_user_permission_set', {
    where: { user_id: { $in: [...ids] } },
    groupBy: ['user_id'],
    aggregations: [{ function: 'count', alias: GRANT_COUNT_ALIAS }],
  });
  if (!Array.isArray(answer)) return null;
  const asked = new Set(ids);
  const counts = new Map<string, number>();
  for (const row of answer as unknown[]) {
    if (!row || typeof row !== 'object') continue;
    const key = (row as Record<string, unknown>).user_id;
    if (key === null || key === undefined || !asked.has(String(key))) continue;
    const raw = (row as Record<string, unknown>)[GRANT_COUNT_ALIAS];
    const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0) counts.set(String(key), value);
  }
  const cut = (answer as { hasMore?: unknown }).hasMore === true;
  if (!cut) for (const id of ids) if (!counts.has(id)) counts.set(id, 0);
  return counts;
}

/**
 * The organization's AI service accounts, through the console's data source:
 * `sys_user` rows with `principal_kind = 'agent'`, and their direct permission
 * set assignments counted in the database ({@link countAgentAccountGrants}).
 */
export function listAgentAccountsFrom(dataSource: FindingDataSource): ListAgentAccounts {
  return async () => {
    const accounts = rowsOf(
      await dataSource.find('sys_user', {
        $filter: { principal_kind: 'agent' },
        $select: ['id', 'name', 'email', 'banned'],
        $orderby: { name: 'asc' },
        $top: 200,
      }),
    );
    let counts: Map<string, number> | null = null;
    try {
      counts = await countAgentAccountGrants(dataSource, accounts.map((a) => String(a.id)));
    } catch {
      // The count is a hint in the list; without it the accounts are still offered, with no count shown.
    }
    return accounts.map((a) => {
      const count = counts?.get(String(a.id));
      return {
        id: String(a.id),
        name: String(a.name ?? a.email ?? a.id),
        ...(typeof a.email === 'string' && a.email ? { email: a.email } : {}),
        ...(count !== undefined ? { permissionSetCount: count } : {}),
        suspended: a.banned === true,
      };
    });
  };
}

/**
 * The notice that another package holds an agent of this name too, so both use
 * the one account and the one switch. The Background tab draws it above its
 * strip, and the bind dialog above its buttons.
 */
export function AgentNameSharedNotice({
  id,
  name,
  locale,
  testId,
}: {
  id?: string;
  name: string;
  locale?: string;
  testId: string;
}) {
  return (
    <div
      id={id}
      className="flex items-start gap-2 rounded-lg border border-info/30 bg-info-subtle px-3 py-2 text-xs leading-relaxed text-info-subtle-foreground"
      role="note"
      data-testid={testId}
    >
      <Info aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 break-words">{tFormat('engine.agentBackground.nameShared', locale, { name })}</span>
    </div>
  );
}

export interface AgentBackgroundBindDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agentLabel: string;
  /** The write-back object and fields as the dialog's sentences name them. */
  names: WriteBackNames;
  /** The agent's name when another package holds it too; absent when none does, or while that is unread. */
  sharedName?: string;
  /** The account bound now, preselected. */
  currentAccountId?: string;
  /** Bind the picked account; resolves when the write is answered. */
  onBind: (accountId: string) => Promise<void>;
  /** Why the last bind was refused, shown in the dialog: the page behind it is hidden while it is open. */
  error?: string | null;
  /** Overrides the console data source read (tests, harnesses). */
  listAccounts?: ListAgentAccounts;
  locale?: string;
}

type Load = { status: 'loading' } | { status: 'ready'; accounts: AgentAccountOption[] } | { status: 'failed' };

export function AgentBackgroundBindDialog({
  open,
  onOpenChange,
  agentLabel,
  names,
  sharedName,
  currentAccountId,
  onBind,
  error,
  listAccounts,
  locale,
}: AgentBackgroundBindDialogProps) {
  const adapter = useAdapter() as unknown as FindingDataSource | null;
  const inRouter = useInRouterContext();
  const [load, setLoad] = React.useState<Load>({ status: 'loading' });
  const [picked, setPicked] = React.useState<string | undefined>(currentAccountId);
  const [binding, setBinding] = React.useState(false);
  const descriptionId = React.useId();
  const sharedNoticeId = React.useId();
  // Each open starts a read generation: a return read answered after the next open is dropped.
  const generation = React.useRef(0);
  const readList = (): ListAgentAccounts | null =>
    listAccounts ?? (adapter && typeof adapter.find === 'function' ? listAgentAccountsFrom(adapter) : null);

  React.useEffect(() => {
    if (!open) return;
    const list = listAccounts ?? (adapter && typeof adapter.find === 'function' ? listAgentAccountsFrom(adapter) : null);
    generation.current++;
    let alive = true;
    setPicked(currentAccountId);
    if (!list) {
      setLoad({ status: 'failed' });
      return;
    }
    setLoad({ status: 'loading' });
    list().then(
      (accounts) => alive && setLoad({ status: 'ready', accounts }),
      () => alive && setLoad({ status: 'failed' }),
    );
    return () => {
      alive = false;
    };
  }, [open, listAccounts, currentAccountId, adapter]);

  // Back from registering an account in the tab the link opened: read the
  // accounts again. The pick and the list stay on screen until the answer
  // arrives, and a failed read leaves the last answer in place.
  useReloadOnReturn(open, () => {
    const list = readList();
    if (!list) return;
    const mine = generation.current;
    list().then(
      (accounts) => generation.current === mine && setLoad({ status: 'ready', accounts }),
      () => undefined,
    );
  });

  const choosable = load.status === 'ready' ? load.accounts.find((a) => a.id === picked && !a.suspended) : undefined;

  const bind = async () => {
    if (!choosable) return;
    setBinding(true);
    try {
      await onBind(choosable.id);
    } finally {
      setBinding(false);
    }
  };

  const registerLink = inRouter ? (
    <Link
      to={REGISTER_SERVICE_ACCOUNT_PATH}
      target="_blank"
      rel="noreferrer"
      className="font-medium text-primary hover:underline"
    >
      {tr('engine.agentBackground.bind.register', locale)}
    </Link>
  ) : (
    <span className="font-medium">{tr('engine.agentBackground.bind.register', locale)}</span>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        // A column no taller than the window: the account list gives up height, so Bind stays on screen.
        className="flex max-h-[calc(100dvh-2rem)] max-w-[calc(100vw-2rem)] flex-col overflow-y-auto sm:max-w-lg"
        aria-describedby={sharedName ? `${descriptionId} ${sharedNoticeId}` : descriptionId}
        data-testid="agent-background-bind-dialog"
      >
        <DialogHeader>
          <DialogTitle>{tr('engine.agentBackground.bind.title', locale)}</DialogTitle>
          <DialogDescription id={descriptionId}>
            {tFormat('engine.agentBackground.bind.description', locale, { agent: agentLabel, fields: names.fields })}
          </DialogDescription>
        </DialogHeader>

        {load.status === 'loading' && (
          <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> {tr('engine.agentBackground.bind.loading', locale)}
          </div>
        )}
        {load.status === 'failed' && (
          <p className="py-2 text-sm text-muted-foreground" data-testid="agent-background-bind-failed">
            {tr('engine.agentBackground.bind.failed', locale)}
          </p>
        )}
        {load.status === 'ready' && load.accounts.length === 0 && (
          <p className="py-2 text-sm text-muted-foreground" data-testid="agent-background-bind-none">
            {tr('engine.agentBackground.bind.none', locale)}
          </p>
        )}
        {load.status === 'ready' && load.accounts.length > 0 && (
          <div
            role="radiogroup"
            aria-label={tr('engine.agentBackground.bind.title', locale)}
            // Never squeezed below two rows (one, when there is one).
            className={cn(
              'max-h-[50vh] divide-y overflow-auto rounded-lg border',
              load.accounts.length > 1 ? 'min-h-28' : 'min-h-14',
            )}
          >
            {load.accounts.map((a) => {
              const checked = picked === a.id;
              return (
                <button
                  key={a.id}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  disabled={a.suspended}
                  onClick={() => setPicked(a.id)}
                  className={cn(
                    'flex w-full items-center gap-3 px-3 py-2.5 text-start transition-colors',
                    checked ? 'bg-primary/5' : 'hover:bg-muted/50',
                    a.suspended && 'cursor-not-allowed opacity-60',
                  )}
                  data-testid="agent-background-bind-option"
                >
                  <span
                    aria-hidden
                    className={cn(
                      'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                      checked ? 'border-primary' : 'border-input',
                    )}
                  >
                    {checked && <span className="h-2 w-2 rounded-full bg-primary" />}
                  </span>
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-violet-50 text-violet-600 dark:bg-violet-950/40 dark:text-violet-300">
                    <Bot aria-hidden className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{a.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[
                        a.email,
                        a.permissionSetCount != null
                          ? tFormat('engine.agentBackground.bind.permissionSets', locale, { count: String(a.permissionSetCount) })
                          : undefined,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    {a.suspended && (
                      <span className="block text-xs text-danger-subtle-foreground">
                        {tr('engine.agentBackground.bind.suspended', locale)}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <p className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
          <Info aria-hidden className="h-3.5 w-3.5" />
          {tr('engine.agentBackground.bind.noneFits', locale)} {registerLink}
          <span>{tr('engine.agentBackground.bind.registerHint', locale)}</span>
        </p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {tFormat('engine.agentBackground.bind.grantsNothing', locale, { object: names.object, fields: names.fields })}
        </p>

        {sharedName && (
          <AgentNameSharedNotice
            id={sharedNoticeId}
            name={sharedName}
            locale={locale}
            testId="agent-background-bind-name-shared"
          />
        )}

        {error && (
          <p className="text-xs text-danger-subtle-foreground" role="alert" data-testid="agent-background-bind-error">
            {error}
          </p>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {tr('engine.agentBackground.bind.cancel', locale)}
          </Button>
          <Button type="button" onClick={bind} disabled={!choosable || binding} data-testid="agent-background-bind-confirm">
            {binding && <Loader2 className="me-1 h-3.5 w-3.5 animate-spin" />}
            {tr('engine.agentBackground.bind.confirm', locale)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
