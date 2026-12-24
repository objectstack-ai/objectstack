// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The connector connection door, as the console reads and drives it — Setup →
 * Integrations → Connector Connections (ADR-0143 D5, item 7 of
 * objectstack#26702). An organization administrator connects an `oauth2`
 * `authorization_code` connector instance once; the platform refreshes the
 * grant per dispatch, and this page shows where each connection stands.
 *
 * Four routes, all asking the organization-scoped `manage_connector_connections`:
 *
 *   GET    /api/v1/automation/connectors/:name/connection   the status
 *   POST   /api/v1/automation/connectors/:name/connection   begin a connect
 *   DELETE /api/v1/automation/connectors/:name/connection   disconnect
 *   GET    /api/v1/automation/connectors/oauth/callback     the vendor's redirect
 *
 * The console never calls the callback: the vendor sends the administrator's
 * browser there. Which instances need a connection is read from their
 * declaration (`GET /meta/connector`: `auth.type: 'oauth2'` with
 * `grant: 'authorization_code'`), and each instance's registry state from
 * `GET /automation/connectors`.
 *
 * An instance declaring `clientSource: 'installer'` (ADR-0143 D2.1, the
 * 2026-11-02 amendment) takes the OAuth client the administrator registered
 * with the vendor: the begin leg sends it as `{ clientId, clientSecret }`,
 * and the status answers which client the connection keeps
 * (`client { source, clientId, hasSecret }`), never its secret. The secret
 * goes into that one request body and nowhere else: it is not returned,
 * kept, logged or rendered by this module.
 *
 * ⛔ No token crosses this module: every answer is a `ConnectorConnectionState`,
 * which carries a status, its reason, scopes and dates. The begin leg's
 * `authorizationUrl` carries the `state` and PKCE challenge the server minted;
 * it is handed to the sign-in window and nothing else — never rendered,
 * logged or rebuilt here.
 */

import type { ConnectorConnectionState } from '@objectstack/spec/contracts';
import type { ConnectorDescriptor } from '@objectstack/spec/integration';
import { actionErrorDetail } from '@object-ui/core';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { apiBase } from '../../utils/apiBase.js';
import { componentRefToUrlSegments } from '../../services/componentRegistry.js';
import { readMetadataItems } from './packagedFlows.js';

/**
 * The console component a Setup entry names. The entry is the automation
 * service's to contribute, gated on `manage_connector_connections`.
 */
export const CONNECTOR_CONNECTIONS_REF = 'automation:connector-connections';

/** Where the page opens inside the Setup app. */
export function connectorConnectionsPagePath(): string {
  return `/apps/setup/component/${componentRefToUrlSegments(CONNECTOR_CONNECTIONS_REF).join('/')}`;
}

/** A declared instance an administrator connects. */
export interface ConnectableInstance {
  name: string;
  label: string;
  /**
   * `true` when the declaration says `clientSource: 'installer'`: the
   * administrator enters the OAuth client on the connection. Absent for an
   * instance whose client is declared or registered dynamically.
   */
  installerClient?: true;
  /**
   * The credential the declaration names (`auth.credentialRef`): its name, as
   * the connector credentials page lists it, never its value. Absent for an
   * instance that needs none.
   */
  credentialRef?: string;
}

/** The OAuth client an administrator enters for an installer-client instance. */
export interface InstallerClientInput {
  clientId: string;
  /** Absent for a public client. */
  clientSecret?: string;
}

/** A refusal, in the server's own words: rendered, never parsed. */
export interface DoorRefusal {
  status: number;
  message: string;
}

export type ConnectionRead =
  | { ok: true; state: ConnectorConnectionState }
  | ({ ok: false } & DoorRefusal);

export type ConnectionBegin =
  | { ok: true; authorizationUrl: string; expiresAt: string }
  | ({ ok: false } & DoorRefusal);

/** What the registry says of an instance: whether it is live, and why not. */
export type InstanceState = Pick<ConnectorDescriptor, 'state' | 'degradedReason'>;

/** One row of the page: the instance, its registry state, and this organization's connection. */
export interface ConnectionRow {
  instance: ConnectableInstance;
  descriptor?: InstanceState;
  connection: ConnectionRead;
}

export type ConnectionListing =
  | { kind: 'listed'; rows: ConnectionRow[] }
  | { kind: 'failed'; message: string };

const JSON_HEADERS = { Accept: 'application/json' } as const;

/** The console's authenticated fetch: the stored bearer token beside the session cookie. */
function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return createAuthenticatedFetch()(input, init);
}
const STATUSES = new Set(['not_connected', 'connected', 'reconnect_required']);

function dataOf(payload: unknown): Record<string, unknown> | undefined {
  const data = (payload as { data?: unknown } | null | undefined)?.data;
  return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : undefined;
}

function refused(payload: unknown): boolean {
  return (payload as { success?: unknown } | null | undefined)?.success === false;
}

function isOk(status: number, payload: unknown): boolean {
  return status >= 200 && status < 300 && !refused(payload);
}

/**
 * The declared instances an administrator connects, out of a `/meta/connector`
 * list: provider-bound, `oauth2`, `grant: 'authorization_code'`. The other
 * grants mint their own tokens and need no one to connect them.
 */
export function readConnectableInstances(payload: unknown): ConnectableInstance[] {
  const out: ConnectableInstance[] = [];
  for (const item of readMetadataItems(payload)) {
    const i = item as {
      name?: unknown;
      label?: unknown;
      provider?: unknown;
      auth?: { type?: unknown; grant?: unknown; clientSource?: unknown; credentialRef?: unknown };
    } | null;
    if (typeof i?.name !== 'string' || i.name.length === 0 || typeof i.provider !== 'string') continue;
    if (i.auth?.type !== 'oauth2' || i.auth.grant !== 'authorization_code') continue;
    out.push({
      name: i.name,
      label: typeof i.label === 'string' && i.label.length > 0 ? i.label : i.name,
      ...(i.auth.clientSource === 'installer' ? { installerClient: true as const } : {}),
      ...(typeof i.auth.credentialRef === 'string' && i.auth.credentialRef.length > 0 ? { credentialRef: i.auth.credentialRef } : {}),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** A status read's (or a disconnect's) conclusion from its status and body. */
export function readConnectionState(status: number, payload: unknown): ConnectionRead {
  if (isOk(status, payload)) {
    const state = dataOf(payload) as ConnectorConnectionState | undefined;
    if (typeof state?.connector === 'string' && STATUSES.has(state.status as string)) return { ok: true, state };
    return { ok: false, status, message: 'The connection door answered without a connection status.' };
  }
  return { ok: false, status, message: actionErrorDetail(payload, `HTTP ${status}`) };
}

/**
 * The begin leg's conclusion. Only an `http(s)` authorization URL is accepted:
 * it is the one value that navigates a window.
 */
export function readConnectionBegin(status: number, payload: unknown): ConnectionBegin {
  if (!isOk(status, payload)) return { ok: false, status, message: actionErrorDetail(payload, `HTTP ${status}`) };
  const data = dataOf(payload);
  const url = data?.authorizationUrl;
  let protocol: string | undefined;
  try {
    protocol = typeof url === 'string' ? new URL(url).protocol : undefined;
  } catch {
    protocol = undefined;
  }
  if (protocol !== 'https:' && protocol !== 'http:') {
    return { ok: false, status, message: 'The connection door answered without an authorization URL to open.' };
  }
  return { ok: true, authorizationUrl: url as string, expiresAt: typeof data?.expiresAt === 'string' ? data.expiresAt : '' };
}

function connectionUrl(name: string): string {
  return `${apiBase()}/automation/connectors/${encodeURIComponent(name)}/connection`;
}

async function bodyOf(res: Response): Promise<unknown> {
  return res.json().catch(() => null);
}

async function call(url: string, init: RequestInit): Promise<{ status: number; body: unknown }> {
  try {
    const res = await authFetch(url, { credentials: 'include', headers: JSON_HEADERS, cache: 'no-store', ...init });
    return { status: res.status, body: await bodyOf(res) };
  } catch (err) {
    if ((err as { name?: unknown })?.name === 'AbortError') throw err;
    return { status: 0, body: { success: false, error: { message: (err as Error)?.message ?? String(err) } } };
  }
}

/** `GET …/:name/connection`. */
export async function fetchConnection(name: string, signal?: AbortSignal): Promise<ConnectionRead> {
  const { status, body } = await call(connectionUrl(name), { signal });
  return readConnectionState(status, body);
}

/**
 * `POST …/:name/connection` — no body, or, for an installer-client instance,
 * the client the administrator entered: `{ clientId, clientSecret? }`.
 */
export async function beginConnection(name: string, client?: InstallerClientInput): Promise<ConnectionBegin> {
  const init: RequestInit = client
    ? {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: client.clientId,
        ...(client.clientSecret === undefined ? {} : { clientSecret: client.clientSecret }),
      }),
    }
    : { method: 'POST' };
  const { status, body } = await call(connectionUrl(name), init);
  return readConnectionBegin(status, body);
}

/** `DELETE …/:name/connection`. */
export async function revokeConnection(name: string): Promise<ConnectionRead> {
  const { status, body } = await call(connectionUrl(name), { method: 'DELETE' });
  return readConnectionState(status, body);
}

/** The registry state of every connector, by name; empty when the list cannot be read. */
async function fetchInstanceStates(signal?: AbortSignal): Promise<Map<string, InstanceState>> {
  const registry = await call(`${apiBase()}/automation/connectors`, { signal });
  const listed = isOk(registry.status, registry.body) ? dataOf(registry.body)?.connectors : undefined;
  return new Map(
    (Array.isArray(listed) ? (listed as ConnectorDescriptor[]) : []).map((d) => [
      d.name,
      { state: d.state, ...(d.degradedReason ? { degradedReason: d.degradedReason } : {}) },
    ]),
  );
}

/** One instance's registry state; `undefined` when the registry cannot be read or does not list it. */
export async function fetchInstanceState(name: string): Promise<InstanceState | undefined> {
  return (await fetchInstanceStates()).get(name);
}

/** How far the server's check of a stored connect has come, and the row as read with it. */
export interface StoredConnectionCheck {
  /**
   * `accepted`: the instance is live with the connection. `answered`: the
   * check ended another way, and the row says which (refused, disconnected,
   * or connected while the instance does not work for another reason).
   * `open`: nothing read says that it ended.
   */
  outcome: 'accepted' | 'answered' | 'open';
  descriptor?: InstanceState;
  connection: ConnectionRead;
}

/**
 * Ask how the server's check of a stored connect stands. The server stores a
 * connect as `connected` and asks the vendor only then: until it has the
 * vendor's answer, an instance that was not live keeps the registry state it
 * had `before` the connect. One that was live stays `ready`, because a
 * reconnect of a working connection is not checked again.
 *
 * The registry is read first. A refusal marks the connection before it moves
 * the registry, so a registry state that moved because of one is always
 * followed by a connection that says so.
 */
export async function checkStoredConnection(name: string, before: InstanceState | undefined): Promise<StoredConnectionCheck> {
  const descriptor = await fetchInstanceState(name);
  const connection = await fetchConnection(name);
  const read = { ...(descriptor ? { descriptor } : {}), connection };
  if (!connection.ok) return { outcome: 'open', ...read };
  if (connection.state.status !== 'connected') return { outcome: 'answered', ...read };
  if (descriptor?.state === 'ready') return { outcome: 'accepted', ...read };
  const moved = descriptor !== undefined && before !== undefined
    && (descriptor.state !== before.state || descriptor.degradedReason !== before.degradedReason);
  return { outcome: moved ? 'answered' : 'open', ...read };
}

/**
 * Every connectable instance with its registry state and this organization's
 * connection. The declaration read failing is a failure; the descriptor list
 * failing only leaves the registry state out.
 */
export async function fetchConnectionListing(signal?: AbortSignal): Promise<ConnectionListing> {
  const meta = await call(`${apiBase()}/meta/connector`, { signal });
  if (meta.status < 200 || meta.status >= 300 || refused(meta.body)) {
    return { kind: 'failed', message: actionErrorDetail(meta.body, `HTTP ${meta.status}`) };
  }
  const instances = readConnectableInstances(meta.body);
  if (instances.length === 0) return { kind: 'listed', rows: [] };
  const states = await fetchInstanceStates(signal);
  const rows = await Promise.all(
    instances.map(async (instance): Promise<ConnectionRow> => {
      const descriptor = states.get(instance.name);
      return {
        instance,
        ...(descriptor ? { descriptor } : {}),
        connection: await fetchConnection(instance.name, signal),
      };
    }),
  );
  return { kind: 'listed', rows };
}
