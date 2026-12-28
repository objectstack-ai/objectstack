// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * "Connect an AI Assistant" — registered as the SDUI widget `mcp:connect-agent`
 * (framework#2714 Phase 1, #2363).
 *
 * The page ships as METADATA with `@objectstack/mcp` (plugin-carried, like the
 * marketplace pages): its header is the page's own `page:header`, one line on
 * what connecting does. This widget is the body, two columns when the page is
 * wide enough (one when it is narrow — a phone, or a desktop with the AI side
 * panel docked — the rail under the steps; the widths are the page's own,
 * container queries, never the window's):
 *
 *  - the picker — which AI assistant the person uses, six tiles; the choice is
 *    the reader's, kept on this browser (`CONNECT_CLIENT_PREFERENCE`);
 *  - three steps for that assistant (`ConnectSteps.tsx`): copy the address,
 *    add it in the assistant, try one request. The address comes from
 *    `/discovery` → `routes.mcp`. OAuth is the default story for every client
 *    (the deployment is its own authorization server; you sign in as
 *    yourself). Protocol words (MCP, OAuth, Streamable HTTP) appear only where
 *    a client's own form or menu asks for them;
 *  - a footer line: the portable SKILL.md download (`GET /api/v1/mcp/skill`)
 *    and, for scripts and CI, the way to a new API key;
 *  - the Connected rail (`AuthorizedAccessList`): the assistants and API keys
 *    that act as the person, each revoked in place, and New API key at its
 *    bottom (`NewApiKey.tsx`). The rail's line under its title is the only
 *    place the page says they act as the person. In one column a bar on top
 *    says how many are connected and jumps to the rail.
 *
 * When `/discovery` does not advertise `routes.mcp` (deployment opted out via
 * `OS_MCP_SERVER_ENABLED=false`) the steps give way to a disabled note — the
 * server 404s the whole MCP surface — but the Connected rail stays, so access
 * granted before the switch can still be revoked here.
 */

import { useEffect, useState } from 'react';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@object-ui/components';
import { AlertCircle, ChevronDown, Download, ExternalLink } from 'lucide-react';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { useObjectTranslation } from '@object-ui/i18n';
import { ComponentRegistry } from '@object-ui/core';
import { useWorkspacePreference } from '../../utils/workspacePreference.js';
import {
  CONNECT_CLIENT_PREFERENCE,
  DEFAULT_CONNECT_CLIENT,
  type ConnectClientId,
} from './connectClientPreference.js';
import { isPublicHttpsAddress } from './deploymentReach.js';
import { AuthorizedAccessList, CONNECTED_RAIL_ID } from './AuthorizedAccessList.js';
import { DeveloperNamespaceGate } from './DeveloperNamespaceGate.js';
import { useConnectedAccess } from './connectedAccess.js';
import { AssistantPicker, ConnectSteps } from './ConnectSteps.js';
import { NEW_API_KEY_NAME_ID, NewApiKey } from './NewApiKey.js';
import { HeldInPreview } from '../blocks/HeldInPreview.js';
import { useAiServiceState } from '../../hooks/useAiService.js';

/** The console's authenticated fetch: the stored bearer token beside the session cookie. */
function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return createAuthenticatedFetch()(input, init);
}

const SERVER_URL = (import.meta.env.VITE_SERVER_URL || '').replace(/\/$/, '');

/** Absolute MCP URL from the discovery-relative route. */
function absoluteUrl(path: string): string {
  const base = SERVER_URL || (typeof window !== 'undefined' ? window.location.origin : '');
  try {
    return new URL(path, base || undefined).toString();
  } catch {
    return path;
  }
}

/**
 * objectstack#42404 — where the upgrade line points: the public page that
 * compares what each edition's AI does. A fixed address, not a setting.
 */
export const AI_EDITIONS_URL = 'https://objectstack.ai/docs/ai/agents';

/**
 * On a deployment that serves no AI inside the product, one line saying what
 * the paid editions add, with the public link. Nothing elsewhere, so a
 * deployment with an AI service shows the page as before.
 */
function UpgradeLine() {
  const { t } = useObjectTranslation();
  const { absent } = useAiServiceState();
  if (!absent) return null;
  return (
    <p className="px-1 text-sm text-muted-foreground" data-testid="connect-upgrade">
      {t('connectAgent.upgrade.text')}{' '}
      <a
        href={AI_EDITIONS_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline"
      >
        {t('connectAgent.upgrade.link')}
        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
      </a>
    </p>
  );
}

/** Brings the Connected rail into view (it sits under the steps in one column). */
function scrollToRail(): void {
  document.getElementById(CONNECTED_RAIL_ID)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
}

/**
 * One column only: how many assistants and keys are connected, and a jump to
 * the rail where they are listed and revoked. Nothing until the count is read,
 * so the bar does not flip after a moment.
 */
function ConnectedJumpBar() {
  const { t } = useObjectTranslation();
  const access = useConnectedAccess();
  if (access.state !== 'ready') return null;
  return (
    <button
      type="button"
      onClick={scrollToRail}
      data-testid="connected-jump"
      className="flex w-full items-center justify-between rounded-md border bg-muted/40 px-3 py-2 text-start text-sm @4xl:hidden"
    >
      <span className="flex items-center gap-1.5">
        {t('connectAgent.access.title')}
        <Badge variant="secondary">{access.entries.length}</Badge>
        <span aria-hidden="true">·</span>
        {t('connectAgent.jump')}
      </span>
      <ChevronDown className="h-4 w-4 text-muted-foreground" />
    </button>
  );
}

/**
 * The Connect an assistant page's widget. Its strings are the lazy `developer`
 * namespace's, so the body renders under `DeveloperNamespaceGate`.
 */
export function ConnectAgent() {
  return (
    <DeveloperNamespaceGate>
      <ConnectAgentBody />
    </DeveloperNamespaceGate>
  );
}

function ConnectAgentBody() {
  const { t } = useObjectTranslation();
  const [loading, setLoading] = useState(true);
  const [mcpUrl, setMcpUrl] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [client, setClient] = useWorkspacePreference(
    CONNECT_CLIENT_PREFERENCE,
    'user',
    DEFAULT_CONNECT_CLIENT,
  );
  const [newKeyOpen, setNewKeyOpen] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const res = await authFetch(`${SERVER_URL}/api/v1/discovery`, { credentials: 'include' });
        const json = await res.json().catch(() => ({}));
        const routes = (json?.data ?? json)?.routes ?? {};
        setMcpUrl(typeof routes.mcp === 'string' ? absoluteUrl(routes.mcp) : null);
      } catch (e: unknown) {
        setLoadError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  // Brand names stay as the client spells them; the two Chinese clients'
  // names are translated (their English names differ from their Chinese ones).
  const clientLabels: Record<ConnectClientId, string> = {
    claude: 'Claude',
    codex: 'Codex',
    cursor: 'Cursor',
    workbuddy: 'WorkBuddy',
    doubao: t('connectAgent.doubao.title'),
    qwenwork: t('connectAgent.qwenwork.title'),
  };

  /** "Scripts or CI": open the rail's New API key form, bring it into view and focus its name. */
  const openNewKey = () => {
    setNewKeyOpen(true);
    requestAnimationFrame(() => {
      scrollToRail();
      document.getElementById(NEW_API_KEY_NAME_ID)?.focus();
    });
  };

  if (loading) {
    return (
      <div className="space-y-3 p-1">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const main = mcpUrl ? (
    <div className="min-w-0 space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{t('connectAgent.client.title')}</CardTitle>
          <p className="text-xs text-muted-foreground">{t('connectAgent.client.hint')}</p>
        </CardHeader>
        <CardContent>
          <AssistantPicker value={client} onChange={setClient} labels={clientLabels} />
        </CardContent>
      </Card>
      <Card>
        <CardContent className="pt-6">
          <ConnectSteps
            client={client}
            clientLabel={clientLabels[client]}
            mcpUrl={mcpUrl}
            cloudReachable={isPublicHttpsAddress(mcpUrl)}
          />
        </CardContent>
      </Card>
      <div
        className="flex flex-wrap items-center gap-x-6 gap-y-1 px-1 text-sm text-muted-foreground"
        data-testid="connect-footer"
      >
        <Button variant="link" size="sm" className="h-auto gap-1 px-0" asChild>
          <a href={`${mcpUrl}/skill`} download="SKILL.md">
            <Download className="h-3.5 w-3.5" />
            {t('connectAgent.url.downloadSkill')}
          </a>
        </Button>
        <span className="flex items-center gap-1">
          {t('connectAgent.footer.scripts')}
          <Button variant="link" size="sm" className="h-auto px-0" onClick={openNewKey}>
            {t('connectAgent.access.newKey')}
          </Button>
        </span>
      </div>
    </div>
  ) : (
    <Card className="min-w-0">
      <CardContent className="flex items-center gap-3 py-8 text-muted-foreground">
        <AlertCircle className="h-5 w-5 shrink-0" />
        <div>
          <div className="font-medium text-foreground">{t('connectAgent.disabled.title')}</div>
          <div className="text-sm">{loadError ? loadError : t('connectAgent.disabled.body')}</div>
        </div>
      </CardContent>
    </Card>
  );

  // objectstack#42693 — the columns follow the width the page is GIVEN, not
  // the window's: with the AI side panel docked a 1280px window leaves the
  // page about 540px, and a viewport `lg:` split there left the steps 188px,
  // which drew the assistant names one character a line. Two columns only
  // when the page itself is 56rem wide (the steps then keep at least ~30rem).
  return (
    <div className="@container space-y-4" data-testid="connect-agent">
      <ConnectedJumpBar />
      <div className="grid gap-4 @4xl:grid-cols-[minmax(0,1fr)_22rem] @4xl:items-start">
        <div className="min-w-0 space-y-4">
          {main}
          <UpgradeLine />
        </div>
        <aside className="min-w-0 @4xl:sticky @4xl:top-4">
          <AuthorizedAccessList
            footer={
              <HeldInPreview>
                <NewApiKey open={newKeyOpen} onOpenChange={setNewKeyOpen} />
              </HeldInPreview>
            }
          />
        </aside>
      </div>
    </div>
  );
}

// SDUI registration — the metadata page shipped by @objectstack/mcp
// references this widget by type.
ComponentRegistry.register('mcp:connect-agent', () => <ConnectAgent />, {
  namespace: 'app-shell',
  label: 'Connect an Agent',
  category: 'plugin',
  inputs: [],
});
