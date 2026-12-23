// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # The per-dispatch credential of an `oauth2` instance (ADR-0143 D4)
 *
 * Implements the {@link ConnectorCredentialHandle} seam S0 typed on
 * `ConnectorProviderContext.credentialHandle` (#28137): a provider asks it on
 * every upstream request, and `callWithBorrowedCredential` (`@objectstack/types`)
 * is the call rule — refresh before an expired token is sent (skew margin),
 * refresh once on a `401` and retry once.
 *
 * Two grants, one shape each:
 *
 *   - **`client_credentials`** — no connection record (D3): the token is
 *     exchanged from the client's own secret and re-derived whenever it
 *     expires. It belongs to the instance, so a run's organization does not
 *     select anything.
 *   - **`authorization_code`** — the connection of the run's organization
 *     (Q1 = A) in `sys_connector_connection`. A run with no organization uses
 *     the instance's only connection, or is refused naming the missing
 *     organization — never an arbitrary one (D4, last bullet).
 *
 * **Single flight** (D4): concurrent requests that need a new token share
 * one token request — per instance for `client_credentials`, per organization
 * for `authorization_code`. A refresh additionally runs under the cluster
 * lock when the deployment has one, so two replicas never spend one rotating
 * refresh token (an authorization server that detects reuse would revoke the
 * whole grant). Inside the lock the row is read again, so a replica that waited
 * refreshes with the token the first one stored.
 *
 * **Failure** follows D4's split: an unreachable or `5xx` token endpoint is
 * `CONNECTOR_UPSTREAM_UNAVAILABLE` (thrown by `requestOAuth2Token`); a refused
 * grant marks the connection `reconnect_required`, tells the plugin (which
 * re-judges the instance's state), and refuses the dispatch "reconnect
 * required".
 *
 * ⛔ Access tokens live in this handle's memory only. A value leaves it only as
 * the return of `get` / `refresh`; every refusal names the instance and the
 * organization, never a token.
 */

import {
    BORROWED_CREDENTIAL_SKEW_MS,
    borrowedCredentialForms,
    connectorCredentialRefusal,
    type BorrowedConnectorCredential,
    type ConnectorCredentialHandle,
    type ConnectorCredentialRequest,
} from '@objectstack/types';
import { ConnectorUpstreamUnavailableError } from '@objectstack/spec/integration';
import type { ILock } from '@objectstack/spec/contracts';
import { ConnectorConnectionConflictError, type ConnectorConnectionRecord, type ConnectorConnectionStore } from '../connector-connections.js';
import { OAuth2GrantRefusedError, requestOAuth2Token, type OAuth2Client, type OAuth2TokenResponse } from './token-endpoint.js';
import { parseKeptConnectionClient } from './installer-client.js';

/**
 * What an `oauth2` instance's handle needs from its declaration, already
 * judged servable. An `authorization_code` instance whose endpoints or client
 * the MCP authorization flow discovers (ADR-0143 D2.1) declares neither
 * `tokenUrl` nor `clientId`: each connection then keeps its own client
 * (`registered_client`), which its refreshes use. So does an instance that
 * declares `clientSource: 'installer'` (the 2026-11-02 amendment): the
 * administrator entered each connection's client, and it declares none.
 */
export interface OAuth2GrantConfig {
    readonly grant: 'authorization_code' | 'client_credentials';
    readonly tokenUrl?: string;
    readonly clientId?: string;
    /**
     * `'installer'`: every connection authorizes with the client its
     * administrator entered, and with nothing else — never a client a
     * connection kept from a discovery or registration under an earlier
     * declaration. Without it, a kept installer's client is never used either.
     */
    readonly clientSource?: 'installer';
    /** The resolved client secret; absent for a public `authorization_code` client. */
    readonly clientSecret?: string;
    readonly scopes?: readonly string[];
    readonly resource?: string;
}

export interface OAuth2GrantHandleDeps {
    /** The connector instance — named in every refusal. */
    readonly connector: string;
    /**
     * [#31699] The instance's package (`null`: the environment's or the
     * platform's instance): its connections are read by `(package, name)`.
     * Absent, every connection of the name answers, as before. A function is
     * asked on every read, so a package the instance's name resolves to
     * (an unstamped entry's) is read as it is now, never as it was when the
     * handle was made.
     */
    readonly packageId?: string | null | (() => string | null);
    readonly config: OAuth2GrantConfig;
    /** The connection store (`authorization_code` only). */
    readonly connections: ConnectorConnectionStore;
    /** The cluster lock, when the deployment has a cluster service. Read at refresh time. */
    readonly lock?: () => ILock | undefined;
    /**
     * Told when a refresh marked an organization's connection
     * `reconnect_required`, with the `reason` it stored (whose cause is the
     * one that happened on that path), so the plugin logs it and re-judges
     * the instance. A throw here is the listener's own.
     */
    readonly onGrantRefused?: (organizationId: string, reason: string) => void;
    readonly timeoutMs?: number;
    readonly fetch?: typeof fetch;
    readonly now?: () => number;
}

/** The handle, plus what the connect door needs to hand it a token it just obtained. */
export interface OAuth2GrantHandle extends ConnectorCredentialHandle {
    /**
     * Keep the access token a completed connect obtained for `organizationId`,
     * under the connection's `revision` and [#31699] its row id (`rowId`).
     */
    seed(organizationId: string, revision: number, token: OAuth2TokenResponse, rowId: string): void;
    /** Drop every cached access token (a revoke, a reconnect, the instance torn down). */
    forget(organizationId?: string): void;
}

/** How many answered credentials {@link rememberingAnswered} keeps for one organization, and in all. */
const ANSWERED_KEPT = { perOrganization: 4, inAll: 256 };

interface AnsweredCredential {
    readonly auth: BorrowedConnectorCredential['auth'];
    /** Its spellings, built on the first failure that needs them. */
    forms?: readonly string[];
}

/**
 * `handle`, with the credentials it answered lately kept beside it, in memory
 * only: a provider presents one per dispatch, and a call's failure has to be
 * withheld from the one it presented, whichever provider threw it. `forms`
 * answers every spelling (`borrowedCredentialForms`) of them and of
 * `resolved`, longest first. The organization answered longest ago is let go
 * first, and `forget` lets go what the handle forgets.
 */
export function rememberingAnswered(
    handle: OAuth2GrantHandle,
    resolved: readonly string[] = [],
): { readonly handle: OAuth2GrantHandle; forms(): readonly string[] } {
    // Per organization asked for, newest first; the organization asked for last is the map's last.
    const answered = new Map<string | undefined, readonly AnsweredCredential[]>();
    let kept = 0;
    let forms: readonly string[] | undefined;
    const letGo = (organizationId: string | undefined): readonly AnsweredCredential[] => {
        const credentials = answered.get(organizationId) ?? [];
        if (answered.delete(organizationId)) kept -= credentials.length;
        return credentials;
    };
    const remember = (organizationId: string | undefined, auth: AnsweredCredential['auth']): void => {
        const spelled = JSON.stringify(auth);
        const before = letGo(organizationId);
        const same = before.find((credential) => JSON.stringify(credential.auth) === spelled);
        const now = [same ?? { auth }, ...before.filter((credential) => credential !== same)].slice(0, ANSWERED_KEPT.perOrganization);
        answered.set(organizationId, now);
        kept += now.length;
        if (same === undefined) forms = undefined;
        while (kept > ANSWERED_KEPT.inAll) {
            letGo(answered.keys().next().value);
            forms = undefined;
        }
    };
    const remembering = async (
        request: ConnectorCredentialRequest | undefined,
        answer: Promise<BorrowedConnectorCredential>,
    ): Promise<BorrowedConnectorCredential> => {
        const credential = await answer;
        remember(request?.organizationId, credential.auth);
        return credential;
    };
    return {
        handle: {
            connector: handle.connector,
            get: (request) => remembering(request, handle.get(request)),
            refresh: (request) => remembering(request, handle.refresh(request)),
            seed: (organizationId, revision, token, rowId) => handle.seed(organizationId, revision, token, rowId),
            forget: (organizationId) => {
                handle.forget(organizationId);
                // A request that named no organization was answered from one's connection, maybe this one's.
                for (const key of organizationId === undefined ? [...answered.keys()] : [organizationId, undefined]) letGo(key);
                forms = undefined;
            },
        },
        forms: () => {
            forms ??= [
                ...resolved,
                ...[...answered.values()].flat().flatMap((credential) => (credential.forms ??= borrowedCredentialForms(credential.auth))),
            ].sort((a, b) => b.length - a.length);
            return forms;
        },
    };
}

/** How long a refresh may hold the connection's cluster lock, and how long another replica waits for it. */
export const OAUTH2_REFRESH_LOCK_TTL_MS = 30_000;

interface CachedToken {
    readonly revision: number;
    /**
     * [#31699] The id of the connection row the token was obtained for. A
     * revision is per row and every row starts at 1, so a token is served only
     * for its own row: never for another package's connection of the
     * organization that a later read chose. A client_credentials token has
     * no row.
     */
    readonly rowId?: string;
    readonly accessToken: string;
    readonly expiresAt?: number;
}

const toCredential = (token: CachedToken): BorrowedConnectorCredential => ({
    auth: { type: 'bearer', token: token.accessToken },
    ...(token.expiresAt === undefined ? {} : { expiresAt: token.expiresAt }),
});

const unavailable = (message: string): Error => connectorCredentialRefusal(message, 'SERVICE_UNAVAILABLE', 503);

/** The dispatch refusal of an organization whose connection does not exist. */
export function notConnectedReason(connector: string, organizationId?: string): string {
    return `connector instance '${connector}' is not connected${organizationId ? ` for organization '${organizationId}'` : ''}: `
        + 'an administrator connects it (POST /api/v1/automation/connectors/' + connector + '/connection), and the next '
        + 'dispatch uses that connection (ADR-0143 D4)';
}

/**
 * [#28863] Why a refresh left a connection `reconnect_required`, as
 * {@link reconnectRequiredReason} words it: the authorization server refused
 * the grant (`invalid_grant`); it issued no refresh token; or the connection
 * keeps no client to refresh with. The last two never ask the server. (The
 * fourth way a connection is marked, the upstream refusing its token at MCP
 * tool discovery, words its own reason in `plugin.ts`.)
 */
export type ReconnectRequiredCause = 'refused' | 'no_refresh_token' | 'no_client';

const RECONNECT_REQUIRED_CAUSES: Readonly<Record<ReconnectRequiredCause, string>> = {
    refused: 'its authorization server refused the grant (revoked, or expired with no usable refresh)',
    // Not "expired": a refresh also runs on a cache miss (a fresh replica, a
    // revision another replica moved) and on a dispatch's 401, while the
    // access token may still be valid.
    no_refresh_token: 'its authorization server issued no refresh token, so an access token the connection has to renew '
        + 'cannot be renewed',
    no_client: 'its connection keeps no client to refresh with, so an access token it has to renew cannot be renewed',
};

/**
 * The dispatch refusal, and the stored `status_reason`, of an organization
 * whose connection needs to be reconnected. `cause` names what happened on
 * the path that marked it; with none, the authorization server's refusal, as
 * before.
 */
export function reconnectRequiredReason(
    connector: string,
    organizationId: string,
    cause: ReconnectRequiredCause = 'refused',
): string {
    return `connector instance '${connector}' needs to be reconnected for organization '${organizationId}': `
        + `${RECONNECT_REQUIRED_CAUSES[cause]}. Reconnect required: an administrator connects it again, and the next dispatch `
        + 'uses the new connection (ADR-0143 D4)';
}

/**
 * The dispatch refusal of a connection already marked `reconnect_required`:
 * the reason the row stores, whose cause is the one that marked it, and the
 * authorization server's refusal only for a row that stores none.
 */
function markedReason(connector: string, record: ConnectorConnectionRecord): string {
    return record.statusReason ?? reconnectRequiredReason(connector, record.organizationId);
}

/** Create the handle of one `oauth2` instance. */
export function createOAuth2GrantHandle(deps: OAuth2GrantHandleDeps): OAuth2GrantHandle {
    const { connector, config } = deps;
    const now = deps.now ?? Date.now;
    const fresh = (token: CachedToken | undefined): token is CachedToken =>
        token !== undefined && (token.expiresAt === undefined || token.expiresAt - BORROWED_CREDENTIAL_SKEW_MS > now());
    const declaredClient = config.clientId === undefined
        ? undefined
        : { clientId: config.clientId, ...(config.clientSecret === undefined ? {} : { clientSecret: config.clientSecret }) };
    const tokenRequest = (params: Record<string, string>, endpoint: { tokenUrl: string; client: OAuth2Client }) => requestOAuth2Token({
        connector,
        tokenUrl: endpoint.tokenUrl,
        client: endpoint.client,
        params,
        ...(deps.timeoutMs === undefined ? {} : { timeoutMs: deps.timeoutMs }),
        ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
        now,
    });

    if (config.grant === 'client_credentials') {
        if (config.tokenUrl === undefined || declaredClient === undefined) {
            throw new Error(`connector instance '${connector}': a client_credentials grant needs its declared tokenUrl and clientId`);
        }
        const endpoint = { tokenUrl: config.tokenUrl, client: declaredClient };
        let held: CachedToken | undefined;
        let inflight: Promise<CachedToken> | undefined;
        const fill = (): Promise<CachedToken> => {
            inflight ??= (async () => {
                const params: Record<string, string> = { grant_type: 'client_credentials' };
                if (config.scopes && config.scopes.length > 0) params.scope = config.scopes.join(' ');
                if (config.resource) params.resource = config.resource;
                const token = await tokenRequest(params, endpoint);
                held = { revision: 0, accessToken: token.accessToken, ...(token.expiresAt === undefined ? {} : { expiresAt: token.expiresAt }) };
                return held;
            })().finally(() => { inflight = undefined; });
            return inflight;
        };
        return {
            connector,
            async get() {
                return toCredential(fresh(held) ? held : await fill());
            },
            async refresh() {
                held = undefined;
                return toCredential(await fill());
            },
            seed() { /* a client_credentials instance is never connected */ },
            forget() { held = undefined; },
        };
    }

    // authorization_code
    const cache = new Map<string, CachedToken>();
    /** [#31699] The instance's package as it is at this read ({@link OAuth2GrantHandleDeps.packageId}). */
    const packageNow = (): string | null | undefined =>
        typeof deps.packageId === 'function' ? deps.packageId() : deps.packageId;
    const inflight = new Map<string, Promise<CachedToken>>();

    /** The connection a request dispatches with (D4, Q1 = A). */
    const select = async (request?: ConnectorCredentialRequest): Promise<ConnectorConnectionRecord> => {
        const organizationId = request?.organizationId;
        let record: ConnectorConnectionRecord | undefined;
        try {
            if (organizationId !== undefined) {
                record = await deps.connections.read(organizationId, connector, packageNow());
            } else {
                const all = await deps.connections.listFor(connector, packageNow());
                if (all.length > 1) {
                    throw connectorCredentialRefusal(
                        `connector instance '${connector}' is connected for ${all.length} organizations, and this dispatch carries `
                            + 'no organization to choose one by: run it in the organization whose connection it should use. A '
                            + 'connection is never chosen for a run (ADR-0143 D4)',
                        'VALIDATION_ERROR',
                        422,
                    );
                }
                record = all[0];
                // [#31699] The one organization's read is refused: said as the read
                // says it, its row never taken for the connection.
                if (record?.conflict !== undefined) throw new ConnectorConnectionConflictError(record.conflict);
            }
        } catch (err) {
            if ((err as { status?: unknown })?.status === 422) throw err;
            // [#31699] Two connections answering the instance: said as the store
            // says it (a retry does not settle it), never one of them used.
            if (err instanceof ConnectorConnectionConflictError) throw unavailable(err.message.replace(/\.$/, ''));
            throw unavailable(`the connection of connector instance '${connector}' could not be read now; the next dispatch retries`);
        }
        if (!record) throw unavailable(notConnectedReason(connector, organizationId));
        if (record.status === 'reconnect_required') throw unavailable(markedReason(connector, record));
        return record;
    };

    /** Mark the grant gone, tell the plugin, and answer the dispatch's refusal. */
    const grantRefused = async (record: ConnectorConnectionRecord, reason: string): Promise<Error> => {
        cache.delete(record.organizationId);
        try {
            await deps.connections.markReconnectRequired(record, reason);
        } catch {
            /* the refusal stands either way; the row is re-judged on the next dispatch */
        }
        try {
            deps.onGrantRefused?.(record.organizationId, reason);
        } catch {
            /* the listener's throw is its own */
        }
        return unavailable(reason);
    };

    /**
     * Where `record`'s refresh is sent, and as which client: the declared ones,
     * else the client the connection keeps (an MCP instance's discovered or
     * registered one, or the installer's); `undefined` when it keeps none it
     * can be read back as, or one of the other kind than the declaration says
     * (an installer's client under a declaration that no longer takes one,
     * or the reverse).
     */
    const endpointOf = async (
        record: ConnectorConnectionRecord,
    ): Promise<{ tokenUrl: string; client: OAuth2Client; resource?: string } | undefined> => {
        if (config.tokenUrl !== undefined && declaredClient !== undefined) {
            return { tokenUrl: config.tokenUrl, client: declaredClient, ...(config.resource ? { resource: config.resource } : {}) };
        }
        let text: string | undefined;
        try {
            text = await deps.connections.resolveRegisteredClient(record);
        } catch {
            throw unavailable(`the connection of connector instance '${connector}' for organization '${record.organizationId}' could `
                + 'not be read back now; the next dispatch retries');
        }
        const kept = parseKeptConnectionClient(text);
        if (!kept || kept.installer !== (config.clientSource === 'installer')) return undefined;
        const tokenUrl = config.tokenUrl ?? kept.tokenUrl;
        if (tokenUrl === undefined) return undefined;
        const resource = config.resource ?? kept.resource;
        return {
            tokenUrl,
            client: declaredClient ?? { clientId: kept.clientId, ...(kept.clientSecret === undefined ? {} : { clientSecret: kept.clientSecret }) },
            ...(resource === undefined ? {} : { resource }),
        };
    };

    /** One refresh of `organizationId`'s connection, read again under the lock. */
    const refreshOnce = async (organizationId: string): Promise<CachedToken> => {
        let current: ConnectorConnectionRecord | undefined;
        try {
            current = await deps.connections.read(organizationId, connector, packageNow());
        } catch (err) {
            // [#31699] As `select` says it: a conflict is no transient fault, never a 409 out of the dispatch.
            if (err instanceof ConnectorConnectionConflictError) throw unavailable(err.message.replace(/\.$/, ''));
            throw err;
        }
        if (!current) throw unavailable(notConnectedReason(connector, organizationId));
        if (current.status === 'reconnect_required') throw unavailable(markedReason(connector, current));
        let refreshToken: string | undefined;
        try {
            refreshToken = await deps.connections.resolveRefreshToken(current);
        } catch {
            throw unavailable(`the connection of connector instance '${connector}' for organization '${organizationId}' could not be `
                + 'read back now; the next dispatch retries');
        }
        if (refreshToken === undefined) {
            throw await grantRefused(current, reconnectRequiredReason(connector, organizationId, 'no_refresh_token'));
        }
        const endpoint = await endpointOf(current);
        if (endpoint === undefined) {
            throw await grantRefused(current, reconnectRequiredReason(connector, organizationId, 'no_client'));
        }
        const params: Record<string, string> = { grant_type: 'refresh_token', refresh_token: refreshToken };
        if (endpoint.resource) params.resource = endpoint.resource;
        let token: OAuth2TokenResponse;
        try {
            token = await tokenRequest(params, endpoint);
        } catch (err) {
            if (err instanceof OAuth2GrantRefusedError) {
                throw await grantRefused(current, reconnectRequiredReason(connector, organizationId, 'refused'));
            }
            throw err;
        }
        const written = await deps.connections.recordRefresh(current, {
            ...(token.refreshToken === undefined ? {} : { refreshToken: token.refreshToken }),
            ...(token.scope === undefined ? {} : { scopes: token.scope }),
            ...(token.expiresAt === undefined ? {} : { expiresAt: new Date(token.expiresAt) }),
        });
        if (!written) {
            // A reconnect or revoke moved the row while the request was out:
            // what came back belongs to a grant that is no longer this one.
            throw new ConnectorUpstreamUnavailableError(
                `the connection of connector instance '${connector}' for organization '${organizationId}' changed while it was `
                    + 'being refreshed; the next dispatch uses the new one',
            );
        }
        const cached: CachedToken = {
            revision: token.refreshToken === undefined ? current.revision : current.revision + 1,
            rowId: current.id,
            accessToken: token.accessToken,
            ...(token.expiresAt === undefined ? {} : { expiresAt: token.expiresAt }),
        };
        cache.set(organizationId, cached);
        return cached;
    };

    const refreshFor = (organizationId: string): Promise<CachedToken> => {
        let flight = inflight.get(organizationId);
        if (!flight) {
            flight = (async () => {
                const lock = deps.lock?.();
                if (!lock) return refreshOnce(organizationId);
                const result = await lock.withLock(
                    `connector-connection:${connector}:${organizationId}:refresh`,
                    () => refreshOnce(organizationId),
                    { ttlMs: OAUTH2_REFRESH_LOCK_TTL_MS, waitMs: OAUTH2_REFRESH_LOCK_TTL_MS },
                );
                if (result === null) {
                    throw new ConnectorUpstreamUnavailableError(
                        `the connection of connector instance '${connector}' for organization '${organizationId}' is being refreshed `
                            + 'by another replica; the next dispatch retries',
                    );
                }
                return result;
            })().finally(() => { inflight.delete(organizationId); });
            inflight.set(organizationId, flight);
        }
        return flight;
    };

    /**
     * [#31699] A refresh already in flight for the organization may be of
     * another row than the one this read chose (the instance's package changed
     * while it was out): its token is not this row's, so the dispatch is
     * refused and the next one refreshes the row it chooses.
     */
    const ownRow = (token: CachedToken, record: ConnectorConnectionRecord): CachedToken => {
        if (token.rowId === record.id) return token;
        throw unavailable(`the connection of connector instance '${connector}' for organization '${record.organizationId}' `
            + 'changed while it was being refreshed; the next dispatch uses the new one');
    };

    return {
        connector,
        async get(request) {
            const record = await select(request);
            const held = cache.get(record.organizationId);
            if (fresh(held) && held.revision === record.revision && held.rowId === record.id) {
                return toCredential(held);
            }
            return toCredential(ownRow(await refreshFor(record.organizationId), record));
        },
        async refresh(request) {
            const record = await select(request);
            cache.delete(record.organizationId);
            return toCredential(ownRow(await refreshFor(record.organizationId), record));
        },
        seed(organizationId, revision, token, rowId) {
            cache.set(organizationId, {
                revision,
                rowId,
                accessToken: token.accessToken,
                ...(token.expiresAt === undefined ? {} : { expiresAt: token.expiresAt }),
            });
        },
        forget(organizationId) {
            if (organizationId === undefined) cache.clear();
            else cache.delete(organizationId);
        },
    };
}
