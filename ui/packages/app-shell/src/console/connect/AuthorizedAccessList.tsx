// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Connected — the rail beside the Connect an AI Assistant steps: the AI
 * assistants the signed-in person authorized on the OAuth consent page, and the
 * API keys they created that still work. The consent page tells the person they
 * can manage that access from their account; Connect an AI Assistant sits in
 * Account's AI Assistant group, so this list is where that promise lands.
 *
 * Its one line under the title says that each of them acts as the person, with
 * the person's own permissions: the only place the page says it.
 *
 * Two reads, both scoped to the session's own person:
 *
 *  - assistants: `oauth.authorizedClients.list()` (`GET /auth/authorized-clients`,
 *    newest first). `lastUsedAt` is the START of an hour, so it is shown as
 *    "in the hour from …", never as a moment. Revoke withdraws the grant
 *    through `oauth.authorizedClients.withdraw(id)`: the server deletes the
 *    consent and its refresh grant, so the assistant's token is refused on its
 *    next call. The list is read again after every withdraw, answered or
 *    refused, so a grant already withdrawn elsewhere (the server answers 404
 *    for it) leaves the list too;
 *  - API keys: the data API's `sys_api_key` rows filtered to `user_id` = the
 *    signed-in person (a platform administrator reads every person's keys, so
 *    the filter is what keeps this list "mine"). Only a key that still
 *    authenticates is listed: a revoked key, or one past its `expires_at`, is
 *    not connected. Revoke writes `revoked: true` through the adapter, which is
 *    what ends a key's access; the adapter's mutation event re-reads the list,
 *    and the key leaves it.
 *
 * Revoke asks first, in the row itself: the row turns into "Revoke X? It loses
 * access at once." with Cancel and Revoke. There is no undo — a withdrawn
 * grant is deleted, a revoked key stays revoked.
 *
 * The title carries the count of rows listed. `footer` renders at the bottom
 * of the rail (the page's New API key form). Renders nothing without an
 * adapter or a signed-in person.
 *
 * `AuthorizedAssistantsSection` is the assistants half on its own. Given
 * `forUserId` it is the administrator's view over that person instead:
 * `listForUser(userId)` and `withdrawForUser(userId, id)`, the platform-admin
 * doors (anyone else is refused 403, which the section shows as a failed read).
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Skeleton,
  cn,
} from '@object-ui/components';
import { AlertCircle, Bot, KeyRound } from 'lucide-react';
import { useAuth } from '@object-ui/auth';
import { formatDateTime, useObjectTranslation } from '@object-ui/i18n';
import { notifyDataChanged, useAdapter, useDataInvalidation } from '@object-ui/react';
import {
  API_KEY_LIST_FIELDS,
  isExpired,
  type ApiKeyRow,
  type AuthorizedClient,
  type AuthorizedClientsList,
} from './accessRecords.js';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * A granted scope in the words the consent page used to ask for it, so the
 * person reads the same sentence they agreed to. A scope the page cannot name
 * is still shown, as unrecognised, never dropped.
 */
const SCOPE_KEYS: Record<string, string> = {
  openid: 'oauth.consent.scope.openid',
  profile: 'oauth.consent.scope.profile',
  email: 'oauth.consent.scope.email',
  offline_access: 'oauth.consent.scope.offlineAccess',
  'data:read': 'oauth.consent.scope.dataRead',
  'data:write': 'oauth.consent.scope.dataWrite',
  'actions:execute': 'oauth.consent.scope.actionsExecute',
  'metadata:write': 'oauth.consent.scope.metadataWrite',
};

function describeGrantedScope(scope: string, t: Translate): string {
  const key = SCOPE_KEYS[scope];
  return key ? t(key) : t('oauth.consent.scope.unrecognised', { scope });
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function assistantName(c: AuthorizedClient, t: Translate): string {
  return c.name ?? t('connectAgent.access.unnamed');
}

/**
 * One listed row, or — once its Revoke is pressed — the question in its place:
 * the title naming what is revoked, what follows, and Cancel / Revoke.
 */
function RevocableRow({
  testId,
  confirming,
  busy,
  confirmTitle,
  confirmBody,
  onAsk,
  onCancel,
  onConfirm,
  children,
}: {
  testId: string;
  confirming: boolean;
  /** A revoke is in flight somewhere in this list: every Revoke waits for the answer. */
  busy: boolean;
  confirmTitle: string;
  confirmBody: string;
  onAsk: () => void;
  onCancel: () => void;
  onConfirm: () => void;
  children: ReactNode;
}) {
  const { t } = useObjectTranslation();
  if (confirming) {
    return (
      <li
        className="space-y-2 bg-destructive/5 px-3 py-2 text-sm"
        data-testid={testId}
        data-confirming="true"
        role="group"
        aria-label={confirmTitle}
      >
        <p>
          <span className="font-medium">{confirmTitle}</span>{' '}
          <span className="text-muted-foreground">{confirmBody}</span>
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button variant="destructive" size="sm" disabled={busy} onClick={onConfirm}>
            {t('connectAgent.access.revoke')}
          </Button>
        </div>
      </li>
    );
  }
  return (
    <li className="flex items-start gap-2 px-3 py-2 text-sm" data-testid={testId}>
      <div className="min-w-0 flex-1 space-y-0.5">{children}</div>
      <Button variant="ghost" size="sm" className="h-7 shrink-0 px-2" disabled={busy} onClick={onAsk}>
        {t('connectAgent.access.revoke')}
      </Button>
    </li>
  );
}

function AssistantRows({
  clients,
  truncated,
  managed,
  activeOrganizationId,
  organizationNames,
  confirmingId,
  withdrawingId,
  onAsk,
  onCancel,
  onWithdraw,
}: {
  clients: AuthorizedClient[];
  truncated: boolean;
  /** Another person's grants, read by an administrator: the empty and truncated lines speak of "this person". */
  managed: boolean;
  activeOrganizationId: string | null;
  organizationNames: Map<string, string>;
  /** The grant whose row asks "Revoke?" now. */
  confirmingId: string | null;
  /** The grant a withdraw is in flight for; every Revoke waits for the answer. */
  withdrawingId: string | null;
  onAsk: (client: AuthorizedClient) => void;
  onCancel: () => void;
  onWithdraw: (client: AuthorizedClient) => void;
}) {
  const { t, language } = useObjectTranslation();
  if (clients.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t(managed ? 'connectAgent.access.managedEmpty' : 'connectAgent.access.assistantsEmpty')}
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <ul className="divide-y rounded-md border">
        {clients.map((c) => (
          <RevocableRow
            key={c.id}
            testId="authorized-assistant"
            confirming={confirmingId === c.id}
            busy={withdrawingId !== null}
            confirmTitle={t('connectAgent.access.withdrawTitle', { name: assistantName(c, t) })}
            confirmBody={t('connectAgent.access.withdrawBody')}
            onAsk={() => onAsk(c)}
            onCancel={onCancel}
            onConfirm={() => onWithdraw(c)}
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-medium">{assistantName(c, t)}</span>
              {c.name ? null : <span className="font-mono text-xs text-muted-foreground">{c.clientId}</span>}
              {/* The organization says something only when it is not the one the person is in now. */}
              {c.organizationId && c.organizationId !== activeOrganizationId ? (
                <Badge variant="outline">
                  {t('connectAgent.access.inOrganization', {
                    name: organizationNames.get(c.organizationId) ?? c.organizationId,
                  })}
                </Badge>
              ) : null}
            </div>
            {c.scopes.length > 0 ? (
              <p className="text-xs text-muted-foreground" data-testid="granted-scopes">
                {c.scopes.map((s) => describeGrantedScope(s, t)).join(t('connectAgent.access.scopeSeparator'))}
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              {c.lastUsedAt
                ? t('connectAgent.access.lastUsedHour', {
                    time: formatDateTime(c.lastUsedAt, { locale: language }),
                  })
                : t('connectAgent.access.notRecorded')}
            </p>
          </RevocableRow>
        ))}
      </ul>
      {truncated ? (
        <p className="text-xs text-muted-foreground">
          {t(managed ? 'connectAgent.access.managedTruncated' : 'connectAgent.access.truncated')}
        </p>
      ) : null}
    </div>
  );
}

function KeyRows({
  keys,
  confirmingId,
  revokingId,
  onAsk,
  onCancel,
  onRevoke,
}: {
  keys: ApiKeyRow[];
  confirmingId: string | null;
  revokingId: string | null;
  onAsk: (row: ApiKeyRow) => void;
  onCancel: () => void;
  onRevoke: (row: ApiKeyRow) => void;
}) {
  const { t, language } = useObjectTranslation();
  if (keys.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('connectAgent.access.keysEmpty')}</p>;
  }
  return (
    <ul className="divide-y rounded-md border">
      {keys.map((k) => (
        <RevocableRow
          key={k.id}
          testId="api-key-row"
          confirming={confirmingId === k.id}
          busy={revokingId !== null}
          confirmTitle={t('connectAgent.access.revokeTitle', { name: k.name || k.id })}
          confirmBody={t('connectAgent.access.revokeBody')}
          onAsk={() => onAsk(k)}
          onCancel={onCancel}
          onConfirm={() => onRevoke(k)}
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="font-medium">{k.name || k.id}</span>
            {k.prefix ? <span className="font-mono text-xs text-muted-foreground">{k.prefix}…</span> : null}
          </div>
          {/* A key's grant never admits the authoring tools: records and actions only. */}
          <p className="text-xs text-muted-foreground">{t('connectAgent.access.keyScope')}</p>
          <p className="text-xs text-muted-foreground">
            {k.last_used_at
              ? t('connectAgent.access.keyLastUsed', {
                  time: formatDateTime(k.last_used_at, { locale: language }),
                })
              : t('connectAgent.access.neverUsed')}
          </p>
        </RevocableRow>
      ))}
    </ul>
  );
}

type Load<T> = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; value: T };

/** The person's own assistant grants (or, given `forUserId`, an administrator's read of that person's). */
function useAssistantGrants(forUserId: string | undefined) {
  const adapter = useAdapter();
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [assistants, setAssistants] = useState<Load<AuthorizedClientsList>>({ state: 'loading' });
  const [readNonce, setReadNonce] = useState(0);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);

  useEffect(() => {
    if (!adapter || !userId) return;
    let live = true;
    const doors = adapter.getClient().oauth.authorizedClients;
    (forUserId !== undefined ? doors.listForUser(forUserId) : doors.list()).then(
      (value) => live && setAssistants({ state: 'ready', value }),
      (e: unknown) => live && setAssistants({ state: 'error', message: errorText(e) }),
    );
    return () => {
      live = false;
    };
  }, [adapter, userId, forUserId, readNonce]);

  const withdraw = async (client: AuthorizedClient) => {
    if (!adapter) return;
    setWithdrawingId(client.id);
    setWithdrawError(null);
    try {
      const doors = adapter.getClient().oauth.authorizedClients;
      await (forUserId !== undefined ? doors.withdrawForUser(forUserId, client.id) : doors.withdraw(client.id));
    } catch (e) {
      setWithdrawError(errorText(e));
    } finally {
      setWithdrawingId(null);
      setConfirmingId(null);
      // Read again either way: a refused withdraw is most often a grant that is already gone.
      setReadNonce((n) => n + 1);
      // The withdraw bypasses the adapter, so tell every other reader of the
      // person's grants (`useConnectedAccess`) it changed.
      notifyDataChanged({ objectName: 'sys_oauth_consent', recordId: client.id });
    }
  };

  return {
    enabled: Boolean(adapter && userId),
    assistants,
    confirmingId,
    setConfirmingId,
    withdrawingId,
    withdrawError,
    withdraw,
  };
}

type AssistantGrants = ReturnType<typeof useAssistantGrants>;

function AssistantsGroup({ grants, managed }: { grants: AssistantGrants; managed: boolean }) {
  const { t } = useObjectTranslation();
  const { activeOrganization, organizations } = useAuth();
  const organizationNames = useMemo(
    () => new Map((organizations ?? []).map((o) => [o.id, o.name] as const)),
    [organizations],
  );
  const headingId = managed ? 'managed-assistants-heading' : 'authorized-assistants-heading';
  const { assistants } = grants;
  return (
    <section className="space-y-2" aria-labelledby={headingId}>
      <h4 id={headingId} className="flex items-center gap-2 text-sm font-medium">
        <Bot className="h-3.5 w-3.5" />
        {t('connectAgent.access.assistants')}
      </h4>
      {assistants.state === 'loading' ? (
        <Skeleton className="h-12 w-full" />
      ) : assistants.state === 'error' ? (
        <p className="flex items-center gap-1 text-xs text-destructive">
          <AlertCircle className="h-3.5 w-3.5" />
          {t('connectAgent.access.loadFailed', { message: assistants.message })}
        </p>
      ) : (
        <AssistantRows
          clients={assistants.value.clients}
          truncated={assistants.value.truncated}
          managed={managed}
          activeOrganizationId={activeOrganization?.id ?? null}
          organizationNames={organizationNames}
          confirmingId={grants.confirmingId}
          withdrawingId={grants.withdrawingId}
          onAsk={(c) => grants.setConfirmingId(c.id)}
          onCancel={() => grants.setConfirmingId(null)}
          onWithdraw={(c) => void grants.withdraw(c)}
        />
      )}
      {grants.withdrawingId ? (
        <p className="text-xs text-muted-foreground">{t('connectAgent.access.revoking')}</p>
      ) : null}
      {grants.withdrawError ? (
        <p className="flex items-center gap-1 text-xs text-destructive">
          <AlertCircle className="h-3.5 w-3.5" /> {grants.withdrawError}
        </p>
      ) : null}
    </section>
  );
}

/**
 * The assistants half: the list, its in-row Revoke and the re-read after it.
 * Without `forUserId` it is the signed-in person's own grants; with it, an
 * administrator's view over that person's.
 */
export function AuthorizedAssistantsSection({ forUserId }: { forUserId?: string }) {
  const grants = useAssistantGrants(forUserId);
  if (!grants.enabled) return null;
  return <AssistantsGroup grants={grants} managed={forUserId !== undefined} />;
}

/** The DOM id of the Connected rail, so a link elsewhere on the page can jump to it. */
export const CONNECTED_RAIL_ID = 'connected-rail';

export interface AuthorizedAccessListProps {
  /** Rendered at the bottom of the rail, under the two groups (the page's New API key form). */
  footer?: ReactNode;
  className?: string;
}

export function AuthorizedAccessList({ footer, className }: AuthorizedAccessListProps = {}) {
  const { t } = useObjectTranslation();
  const adapter = useAdapter();
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const grants = useAssistantGrants(undefined);

  const [keys, setKeys] = useState<Load<ApiKeyRow[]>>({ state: 'loading' });
  const [confirmKeyId, setConfirmKeyId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const keysNonce = useDataInvalidation('sys_api_key');

  useEffect(() => {
    if (!adapter || !userId) return;
    let live = true;
    adapter
      .find('sys_api_key', {
        $filter: { user_id: userId },
        $select: [...API_KEY_LIST_FIELDS],
        $orderby: [{ field: 'created_at', order: 'desc' }],
      })
      .then(
        (res) => {
          if (!live) return;
          // Judged against the read, not against each render.
          const readAt = Date.now();
          const rows = (res?.data ?? []) as ApiKeyRow[];
          setKeys({ state: 'ready', value: rows.filter((k) => !k.revoked && !isExpired(k, readAt)) });
        },
        (e: unknown) => live && setKeys({ state: 'error', message: errorText(e) }),
      );
    return () => {
      live = false;
    };
  }, [adapter, userId, keysNonce]);

  if (!adapter || !userId) return null;

  const revoke = async (row: ApiKeyRow) => {
    setRevokingId(row.id);
    setRevokeError(null);
    try {
      // The adapter's mutation event reaches `useDataInvalidation('sys_api_key')`,
      // which re-reads the list in place.
      await adapter.update('sys_api_key', row.id, { revoked: true });
    } catch (e) {
      setRevokeError(errorText(e));
    } finally {
      setRevokingId(null);
      setConfirmKeyId(null);
    }
  };

  const count =
    grants.assistants.state === 'ready' && keys.state === 'ready'
      ? grants.assistants.value.clients.length + keys.value.length
      : null;

  return (
    <Card id={CONNECTED_RAIL_ID} className={cn('scroll-mt-4', className)} data-testid="connected-rail">
      <CardHeader className="space-y-1 pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          {t('connectAgent.access.title')}
          {count !== null ? (
            <Badge variant="secondary" data-testid="connected-count">
              {count}
            </Badge>
          ) : null}
        </CardTitle>
        <p className="text-xs text-muted-foreground">{t('connectAgent.access.body')}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <AssistantsGroup grants={grants} managed={false} />

        <section className="space-y-2" aria-labelledby="api-keys-heading">
          <h4 id="api-keys-heading" className="flex items-center gap-2 text-sm font-medium">
            <KeyRound className="h-3.5 w-3.5" />
            {t('connectAgent.access.keys')}
          </h4>
          {keys.state === 'loading' ? (
            <Skeleton className="h-12 w-full" />
          ) : keys.state === 'error' ? (
            <p className="flex items-center gap-1 text-xs text-destructive">
              <AlertCircle className="h-3.5 w-3.5" />
              {t('connectAgent.access.loadFailed', { message: keys.message })}
            </p>
          ) : (
            <KeyRows
              keys={keys.value}
              confirmingId={confirmKeyId}
              revokingId={revokingId}
              onAsk={(row) => setConfirmKeyId(row.id)}
              onCancel={() => setConfirmKeyId(null)}
              onRevoke={(row) => void revoke(row)}
            />
          )}
          {revokingId ? <p className="text-xs text-muted-foreground">{t('connectAgent.access.revoking')}</p> : null}
          {revokeError ? (
            <p className="flex items-center gap-1 text-xs text-destructive">
              <AlertCircle className="h-3.5 w-3.5" /> {revokeError}
            </p>
          ) : null}
        </section>

        {footer}
      </CardContent>
    </Card>
  );
}
