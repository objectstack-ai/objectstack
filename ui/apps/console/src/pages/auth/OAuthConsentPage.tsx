/**
 * OAuthConsentPage — /oauth/consent screen.
 *
 * Ported from `framework/apps/account/src/routes/oauth.consent.tsx`.
 *
 * The `@better-auth/oauth-provider` plugin redirects the user here when
 * an OAuth client requests consent. The full query string (including the
 * signed `sig`/`exp` carrier) is the canonical authorization request and
 * must be forwarded back to the consent endpoint as `oauth_query` so the
 * server can verify and re-issue an authorization code.
 *
 * After accept/deny we POST to `/api/v1/auth/oauth2/consent` which
 * returns `{ redirect_uri }` pointing at the OAuth client's callback.
 *
 * ## Naming the application
 *
 * The page names the requesting application by its REGISTERED name, read
 * from `GET /api/v1/auth/oauth2/public-client?client_id=…` — the route the
 * server serves (`@better-auth/oauth-provider`'s `getOAuthClientPublic`, the
 * same URL `@objectstack/client`'s `oauth.applications.getPublic` builds).
 * It needs a signed-in session, so the lookup waits for one. Its answer is
 * the client's RFC 7591 metadata, verbatim: the name is `client_name`, the
 * logo `logo_uri`.
 *
 * When the lookup gives no name — any non-2xx (an unknown or disabled client
 * is a 404), a network failure, or an answer without `client_name` — the page
 * says the application could not be identified and shows the raw `client_id`
 * labelled as the id. ⛔ The id is never shown in the name's place: an id
 * the user cannot recognise must not read as the name of something they can.
 *
 * ## Where the grant goes, and who registered the client
 *
 * The name and logo are what the client declared at registration, so the page
 * never lets them stand alone as the identity a person approves. It asks
 * `POST /api/v1/auth/oauth-consent/request` with the signed query, and the
 * server answers from the request it signed: the redirect a consent sends the
 * code to (`redirectUri`), and whether a platform administrator registered the
 * client (`registeredByAdministrator`). The page names that destination — the
 * host of an `http(s)` redirect, a loopback one included, and any other
 * redirect (a native app's custom scheme) as it is — and marks every client no
 * administrator registered as unverified, a dynamically registered one
 * included. Until the server has answered, Authorize is
 * disabled; when it cannot answer, the page says the destination could not be
 * confirmed and Authorize stays disabled. Deny always works.
 *
 * ## What a data scope never covers
 *
 * Where a data scope is asked for, one sentence under the list says that
 * records the app marks as private (`access: { default: 'private' }`) stay
 * closed to an assistant connected this way, whatever the person holds: the
 * grant's ceiling covers no such object (ADR-0066 D2, ADR-0090 D10).
 *
 * ## After a decision
 *
 * Once the server has answered a decision with a redirect, the signed query is
 * spent, so the page is terminal: Authorize and Deny are never enabled again.
 * An `http(s)` redirect navigates the tab away. Any other redirect (a native
 * app's custom scheme) is handed to the operating system and leaves this tab
 * where it is, so the page replaces the consent card with the outcome, tells
 * the person to return to the application, and offers a link that opens the
 * same redirect again. A decision the server refused keeps the consent card
 * and enables the buttons again.
 */

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, KeyRound, ShieldAlert, X } from 'lucide-react';
import { toast } from 'sonner';
import type { OAuthApplicationPublic } from '@objectstack/client';
import {
  MCP_OAUTH_SCOPE_ACTIONS,
  MCP_OAUTH_SCOPE_CONSENT_COPY,
  MCP_OAUTH_SCOPE_DATA_READ,
  MCP_OAUTH_SCOPE_DATA_WRITE,
  MCP_OAUTH_SCOPE_METADATA_WRITE,
  MCP_OAUTH_SCOPES,
  type McpOauthScope,
} from '@objectstack/spec/ai';
import { useAuth } from '@object-ui/auth';
import { useObjectTranslation } from '@object-ui/i18n';
import { notifyDataChanged } from '@object-ui/react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@object-ui/components';

const AUTH_BASE = `${import.meta.env.VITE_SERVER_URL || ''}/api/v1/auth`;

/** What the public-client lookup established about the requesting client. */
type ClientLookup =
  | { state: 'pending' }
  | { state: 'identified'; name: string; logoUri?: string }
  | { state: 'unidentified' };

const PENDING: ClientLookup = { state: 'pending' };
const UNIDENTIFIED: ClientLookup = { state: 'unidentified' };

/** What the server established about the signed request being authorized. */
type RequestLookup =
  | { state: 'pending' }
  | { state: 'confirmed'; destination: string; registeredByAdministrator: boolean }
  | { state: 'unconfirmed' };

const REQUEST_PENDING: RequestLookup = { state: 'pending' };
const REQUEST_UNCONFIRMED: RequestLookup = { state: 'unconfirmed' };

/**
 * The host (with its port) of an `http(s)` redirect, the kind a browser tab
 * navigates to; `null` for any other redirect (a native app's custom scheme,
 * which the operating system takes and the tab never leaves for).
 */
function webRedirectHost(redirectUri: string): string | null {
  try {
    const url = new URL(redirectUri);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && url.host) return url.host;
  } catch {
    // Not a URL the platform can parse: not a web redirect.
  }
  return null;
}

/**
 * Where a redirect sends the grant, as a person reads it: the host (with its
 * port) of an `http(s)` redirect, and any other redirect exactly as it is.
 */
function redirectDestination(redirectUri: string): string {
  return webRedirectHost(redirectUri) ?? redirectUri;
}

/** A decision the server answered with a redirect the tab does not leave for. */
type HandedOff = { accept: boolean; redirect: string };

/** Read the server's account of the signed request. */
async function readConsentRequest(res: Response): Promise<RequestLookup> {
  if (!res.ok) return REQUEST_UNCONFIRMED;
  const body = (await res.json().catch(() => null)) as {
    data?: { redirectUri?: unknown; registeredByAdministrator?: unknown };
  } | null;
  const redirectUri = body?.data?.redirectUri;
  const registeredByAdministrator = body?.data?.registeredByAdministrator;
  if (typeof redirectUri !== 'string' || !redirectUri || typeof registeredByAdministrator !== 'boolean') {
    return REQUEST_UNCONFIRMED;
  }
  return { state: 'confirmed', destination: redirectDestination(redirectUri), registeredByAdministrator };
}

/** Read the server's answer: identified only by a non-empty `client_name`. */
async function readPublicClient(res: Response): Promise<ClientLookup> {
  if (!res.ok) return UNIDENTIFIED;
  const body = (await res.json().catch(() => null)) as OAuthApplicationPublic | null;
  const name = typeof body?.client_name === 'string' ? body.client_name.trim() : '';
  if (!name) return UNIDENTIFIED;
  const logoUri = typeof body?.logo_uri === 'string' && body.logo_uri ? body.logo_uri : undefined;
  return { state: 'identified', name, logoUri };
}

export function OAuthConsentPage() {
  const { t } = useObjectTranslation();
  const navigate = useNavigate();
  const { user, isLoading } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [handedOff, setHandedOff] = useState<HandedOff | null>(null);
  // Keyed by the client id it answers for, so the lookup below is derived
  // rather than reset from an effect.
  const [answer, setAnswer] = useState<{ clientId: string; lookup: ClientLookup } | null>(null);
  const [requestAnswer, setRequestAnswer] = useState<{ query: string; lookup: RequestLookup } | null>(null);

  // Read raw query so the signed `sig=` is forwarded verbatim.
  const rawSearch = typeof window !== 'undefined' ? window.location.search : '';
  const oauthQuery = rawSearch.startsWith('?') ? rawSearch.slice(1) : rawSearch;
  const params = new URLSearchParams(oauthQuery);
  const clientId = params.get('client_id') ?? undefined;
  const scope = params.get('scope') ?? '';

  // Unauthenticated → bounce to /login with a return-to that brings the
  // user back here once signed in.
  useEffect(() => {
    if (isLoading) return;
    if (!user) {
      const here = window.location.pathname + window.location.search;
      navigate(`/login?redirect=${encodeURIComponent(here)}`, { replace: true });
    }
  }, [user, isLoading, navigate]);

  // Look the client up by its registered name. The route requires a session,
  // so a signed-out visitor (bounced to /login above) never asks it.
  const userId = user?.id;
  useEffect(() => {
    if (!clientId || !userId) return;
    let cancelled = false;
    fetch(`${AUTH_BASE}/oauth2/public-client?client_id=${encodeURIComponent(clientId)}`, {
      credentials: 'include',
    })
      .then(readPublicClient, () => UNIDENTIFIED)
      .then((lookup) => {
        if (!cancelled) setAnswer({ clientId, lookup });
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, userId]);

  // Ask the server where the signed request sends the grant and who
  // registered the client. Session-required, like the lookup above.
  useEffect(() => {
    if (!oauthQuery || !userId) return;
    let cancelled = false;
    fetch(`${AUTH_BASE}/oauth-consent/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ oauth_query: oauthQuery }),
    })
      .then(readConsentRequest, () => REQUEST_UNCONFIRMED)
      .then((lookup) => {
        if (!cancelled) setRequestAnswer({ query: oauthQuery, lookup });
      });
    return () => {
      cancelled = true;
    };
  }, [oauthQuery, userId]);

  const request: RequestLookup = !oauthQuery
    ? REQUEST_UNCONFIRMED
    : requestAnswer?.query === oauthQuery
      ? requestAnswer.lookup
      : REQUEST_PENDING;
  const confirmed = request.state === 'confirmed' ? request : null;

  const lookup: ClientLookup = !clientId
    ? UNIDENTIFIED
    : answer?.clientId === clientId
      ? answer.lookup
      : PENDING;
  const identified = lookup.state === 'identified' ? lookup : null;

  const scopes = scope.split(/\s+/).filter(Boolean);

  const handleDecision = async (accept: boolean) => {
    setSubmitting(true);
    // Set once the server has answered with a redirect: the signed query is
    // spent, so the buttons are never enabled again.
    let terminal = false;
    try {
      const res = await fetch(`${AUTH_BASE}/oauth2/consent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ accept, oauth_query: oauthQuery }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          (data as { message?: string })?.message || `Consent failed: ${res.status}`,
        );
      }
      // Before the redirect leaves the page: what it granted is a new record.
      if (accept) notifyDataChanged({ objectName: 'sys_oauth_consent' });
      const redirect =
        (data as { redirect_uri?: string; redirectURI?: string; url?: string })
          .redirect_uri ??
        (data as { redirectURI?: string }).redirectURI ??
        (data as { url?: string }).url;
      if (redirect) {
        terminal = true;
        if (webRedirectHost(redirect) === null) setHandedOff({ accept, redirect });
        window.location.assign(redirect);
        return;
      }
      const title = accept
        ? t('oauth.consent.granted', { defaultValue: 'Access granted' })
        : t('oauth.consent.denied', { defaultValue: 'Access denied' });
      toast(title, {
        description: t('oauth.consent.noRedirect', {
          defaultValue: 'No redirect URL returned by the server.',
        }),
      });
    } catch (err) {
      toast.error(
        t('oauth.consent.failed', { defaultValue: 'Consent failed' }),
        { description: (err as Error).message },
      );
    } finally {
      if (!terminal) setSubmitting(false);
    }
  };

  const appName =
    identified?.name ?? t('oauth.consent.unknownApp', { defaultValue: 'an application' });

  if (handedOff) {
    return (
      <div className="flex min-h-svh w-full flex-1 items-center justify-center bg-background px-4">
        <Card className="w-full max-w-md" data-testid="oauth-consent-handed-off">
          <CardHeader className="items-center text-center">
            <div className="mb-3 rounded-full border bg-muted p-3">
              {handedOff.accept ? (
                <Check className="h-7 w-7 text-green-600 dark:text-green-400" />
              ) : (
                <X className="h-7 w-7 text-muted-foreground" />
              )}
            </div>
            <CardTitle className="text-xl">
              {handedOff.accept
                ? t('oauth.consent.granted', { defaultValue: 'Access granted' })
                : t('oauth.consent.denied', { defaultValue: 'Access denied' })}
            </CardTitle>
            <CardDescription>
              {identified
                ? t('oauth.consent.returnToApp', {
                    appName: identified.name,
                    defaultValue: `Return to ${identified.name} to continue. You can close this tab.`,
                  })
                : t('oauth.consent.returnToUnnamedApp', {
                    defaultValue: 'Return to the application to continue. You can close this tab.',
                  })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline" className="w-full">
              <a href={handedOff.redirect} data-testid="oauth-consent-open-app">
                {identified
                  ? t('oauth.consent.openApp', {
                      appName: identified.name,
                      defaultValue: `Open ${identified.name}`,
                    })
                  : t('oauth.consent.openUnnamedApp', { defaultValue: 'Open the application' })}
              </a>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-h-svh w-full flex-1 items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md">
        <CardHeader className="items-center text-center">
          <div className="mb-3 rounded-full border bg-muted p-3">
            {identified?.logoUri ? (
              <img
                src={identified.logoUri}
                alt=""
                className="h-8 w-8 rounded"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = 'none';
                }}
              />
            ) : (
              <KeyRound className="h-7 w-7 text-muted-foreground" />
            )}
          </div>
          <CardTitle className="text-xl">
            {t('oauth.consent.title', {
              appName,
              defaultValue: `${appName} wants to access your account`,
            })}
          </CardTitle>
          <CardDescription>
            {t('oauth.consent.request', {
              appName,
              suffix: user?.email ? ` (${user.email})` : '',
              defaultValue: `${appName} is requesting permission${
                user?.email ? ` for ${user.email}` : ''
              }.`,
            })}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {lookup.state === 'unidentified' && (
            <Alert>
              <ShieldAlert className="size-4" />
              <AlertTitle>
                {t('oauth.consent.unidentified', {
                  defaultValue: 'This application could not be identified.',
                })}
              </AlertTitle>
              {clientId && (
                <AlertDescription>
                  <dl className="text-xs">
                    <dt className="text-muted-foreground">
                      {t('oauth.consent.clientId', { defaultValue: 'Client ID' })}
                    </dt>
                    <dd>
                      <code className="break-all font-mono">{clientId}</code>
                    </dd>
                  </dl>
                </AlertDescription>
              )}
            </Alert>
          )}

          {confirmed && !confirmed.registeredByAdministrator && (
            <Alert data-testid="oauth-consent-unverified">
              <ShieldAlert className="size-4" />
              <AlertTitle>
                {t('oauth.consent.unverified', { defaultValue: 'Unverified application' })}
              </AlertTitle>
              <AlertDescription>
                {t('oauth.consent.unverifiedHint', {
                  destination: confirmed.destination,
                  defaultValue:
                    'No administrator here registered this application, so its name has not been checked. Authorize it only if you trust {{destination}}.',
                })}
              </AlertDescription>
            </Alert>
          )}

          {request.state === 'unconfirmed' && (
            <Alert variant="destructive" data-testid="oauth-consent-unconfirmed">
              <ShieldAlert className="size-4" />
              <AlertTitle>
                {t('oauth.consent.destinationUnconfirmed', {
                  defaultValue:
                    'Where this access would be sent could not be confirmed, so it cannot be authorized here.',
                })}
              </AlertTitle>
            </Alert>
          )}

          {confirmed && (
            <div data-testid="oauth-consent-destination">
              <p className="mb-1 text-sm font-medium">
                {t('oauth.consent.sentTo', { defaultValue: 'Access will be sent to:' })}
              </p>
              <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
                <code className="break-all font-mono">{confirmed.destination}</code>
              </p>
            </div>
          )}

          {scopes.length > 0 && (
            <div>
              <p className="mb-2 text-sm font-medium">
                {t('oauth.consent.willAllow', {
                  defaultValue: 'This app will be able to:',
                })}
              </p>
              <ul className="space-y-1.5 rounded-md border bg-muted/40 p-3 text-sm">
                {scopes.map((s) => (
                  <li key={s} className="flex items-start gap-2">
                    <Check className="mt-0.5 h-4 w-4 text-green-600 dark:text-green-400" />
                    <span>{describeScope(s, t)}</span>
                  </li>
                ))}
              </ul>
              {scopes.some(isDataScope) && (
                <p className="mt-2 text-xs text-muted-foreground" data-testid="oauth-consent-private-records">
                  {t('oauth.consent.privateRecords', {
                    defaultValue:
                      'Records your app marks as private stay closed to assistants connected this way, even if you can open them.',
                  })}
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 pt-2">
            <Button
              variant="outline"
              onClick={() => handleDecision(false)}
              disabled={submitting}
            >
              <X className="me-2 h-4 w-4" />
              {t('oauth.consent.deny', { defaultValue: 'Deny' })}
            </Button>
            <Button onClick={() => handleDecision(true)} disabled={submitting || !confirmed}>
              <Check className="me-2 h-4 w-4" />
              {submitting
                ? t('oauth.consent.submitting', { defaultValue: 'Authorizing…' })
                : t('oauth.consent.authorize', { defaultValue: 'Authorize' })}
            </Button>
          </div>

          <p className="pt-2 text-center text-xs text-muted-foreground">
            {t('oauth.consent.footer', {
              defaultValue: 'You can revoke access at any time from your account settings.',
            })}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

type Translate = ReturnType<typeof useObjectTranslation>['t'];

function isMcpOauthScope(scope: string): scope is McpOauthScope {
  return (MCP_OAUTH_SCOPES as readonly string[]).includes(scope);
}

/** A scope that lets the assistant reach records, so the page says which it never reaches. */
function isDataScope(scope: string): boolean {
  return scope === MCP_OAUTH_SCOPE_DATA_READ || scope === MCP_OAUTH_SCOPE_DATA_WRITE;
}

function describeScope(scope: string, t: Translate): string {
  if (isMcpOauthScope(scope)) return describeAgentScope(scope, t);
  switch (scope) {
    case 'openid':
      return t('oauth.consent.scope.openid', {
        defaultValue: 'Confirm your identity',
      });
    case 'profile':
      return t('oauth.consent.scope.profile', {
        defaultValue: 'Read your basic profile (name, picture)',
      });
    case 'email':
      return t('oauth.consent.scope.email', {
        defaultValue: 'Read your email address',
      });
    case 'offline_access':
      return t('oauth.consent.scope.offlineAccess', {
        defaultValue: 'Stay signed in (refresh access)',
      });
    // A scope the page cannot name is still a grant the user is asked to
    // make, so it is announced as unrecognised, never shown as its bare
    // spelling: a raw string reads like a description of what is granted.
    default:
      return t('oauth.consent.scope.unrecognised', {
        scope,
        defaultValue: 'Unrecognised permission: {{scope}}',
      });
  }
}

/**
 * The MCP agent scopes, as the server grants them: the agent's tools and data
 * ceiling follow the scope, and every call still runs under the signed-in
 * user's own permissions, so each sentence carries that bound. The sentence is
 * the spec's `MCP_OAUTH_SCOPE_CONSENT_COPY`, the one the server side declares
 * beside the scope; the pack translates it. The switch is exhaustive over
 * `McpOauthScope`, so a scope added to the spec without a case here fails to
 * compile instead of reaching the user as "unrecognised".
 */
function describeAgentScope(scope: McpOauthScope, t: Translate): string {
  const defaultValue = MCP_OAUTH_SCOPE_CONSENT_COPY[scope];
  switch (scope) {
    case MCP_OAUTH_SCOPE_DATA_READ:
      return t('oauth.consent.scope.dataRead', { defaultValue });
    case MCP_OAUTH_SCOPE_DATA_WRITE:
      return t('oauth.consent.scope.dataWrite', { defaultValue });
    case MCP_OAUTH_SCOPE_ACTIONS:
      return t('oauth.consent.scope.actionsExecute', { defaultValue });
    case MCP_OAUTH_SCOPE_METADATA_WRITE:
      return t('oauth.consent.scope.metadataWrite', { defaultValue });
  }
}

export default OAuthConsentPage;
