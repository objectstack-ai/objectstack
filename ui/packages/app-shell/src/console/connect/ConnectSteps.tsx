// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The two halves of the Connect an AI Assistant flow under the page header:
 *
 *  - `AssistantPicker` — "Which AI assistant do you use?": six neutral tiles,
 *    each a letter placeholder and the assistant's name (real logos replace
 *    the letters one by one as their licensing clears). The selected tile
 *    carries the accent outline and a soft fill. No tile says whether that
 *    assistant is connected: an authorized client carries no assistant
 *    identity, so the page cannot tell which tile one belongs to.
 *  - `ConnectSteps` — three numbered steps for the chosen assistant:
 *     1. copy the connection address (the primary copy button);
 *     2. add it in that assistant. Claude has two ways in, chosen with a
 *        segmented control (claude.ai / Desktop | Claude Code). claude.ai on
 *        the web and Doubao Work's cloud tasks connect from their vendor's
 *        servers, so on an address that is not public HTTPS
 *        (`deploymentReach.ts`) Claude opens on Claude Code, the web segment
 *        is struck through, and the note that says why sits here, in step 2,
 *        for those two assistants only;
 *     3. try one request, shown as a chat bubble with a copy button, with two
 *        alternatives a click away, and where the assistant shows up once it
 *        has made its first call.
 */

import { useState } from 'react';
import { Button, cn } from '@object-ui/components';
import { ExternalLink } from 'lucide-react';
import { useObjectTranslation } from '@object-ui/i18n';
import { CONNECT_CLIENT_IDS, type ConnectClientId } from './connectClientPreference.js';
import { CopyButton, FieldRows, Snippet, Unavailable } from './connectPieces.js';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** The tile's placeholder: the first character of the name it shows, as that name is written. */
function placeholderLetter(label: string): string {
  return (Array.from(label)[0] ?? '?').toUpperCase();
}

export function AssistantPicker({
  value,
  onChange,
  labels,
}: {
  value: ConnectClientId;
  onChange: (next: ConnectClientId) => void;
  labels: Record<ConnectClientId, string>;
}) {
  const { t } = useObjectTranslation();
  // objectstack#42693 — the columns follow the card's own width (container
  // queries), not the window's. A tile holds its longest name on ONE line —
  // Doubao Work, 76px at text-xs in every non-Chinese locale — plus 18px of
  // padding and border, so ~95px: six fit from 38rem, three from 19rem, two
  // below. A smaller step lets "Doubao Work" break onto two lines while the
  // other five names sit on one (objectstack#42601).
  return (
    <div className="@container" data-testid="assistant-picker">
      <div
        role="radiogroup"
        aria-label={t('connectAgent.client.title')}
        className="grid grid-cols-2 gap-2 @min-[19rem]:grid-cols-3 @min-[38rem]:grid-cols-6"
      >
        {CONNECT_CLIENT_IDS.map((id) => {
          const selected = id === value;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={selected}
              data-client={id}
              onClick={() => onChange(id)}
              className={cn(
                'flex min-w-0 flex-col items-center gap-1.5 rounded-lg border px-2 py-3 text-xs transition-colors',
                'hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                selected && 'border-primary bg-primary/5 ring-1 ring-primary hover:bg-primary/5',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'flex h-8 w-8 items-center justify-center rounded-md bg-muted text-sm font-semibold text-muted-foreground',
                  selected && 'bg-primary/10 text-primary',
                )}
              >
                {placeholderLetter(labels[id])}
              </span>
              <span className="max-w-full break-words text-center font-medium leading-tight">{labels[id]}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3" data-testid={`connect-step-${n}`}>
      <span
        aria-hidden="true"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
      >
        {n}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <h3 className="text-sm font-medium leading-6">{title}</h3>
        {children}
      </div>
    </li>
  );
}

/** The `mcpServers` JSON shape most clients import, with the client's own transport spelling. */
function mcpServersJson(type: string | null, url: string): string {
  const server = type ? { type, url } : { url };
  return JSON.stringify({ mcpServers: { objectstack: server } }, null, 2);
}

/** The scheme and host a reader recognises (`http://localhost:3000`), not the full MCP path. */
function addressOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

type ClaudeWay = 'web' | 'code';

/** Claude's two ways in, one at a time, under a segmented control. */
function ClaudeSteps({ mcpUrl, cloudReachable, t }: { mcpUrl: string; cloudReachable: boolean; t: Translate }) {
  // Off public HTTPS the web way cannot reach this deployment: open on Claude Code.
  const [way, setWay] = useState<ClaudeWay>(cloudReachable ? 'web' : 'code');
  const segments: Array<{ id: ClaudeWay; label: string; struck: boolean }> = [
    { id: 'web', label: t('connectAgent.claude.web'), struck: !cloudReachable },
    { id: 'code', label: 'Claude Code', struck: false },
  ];
  return (
    <div className="space-y-2 text-sm">
      <div
        role="radiogroup"
        aria-label={t('connectAgent.claude.wayLabel')}
        className="inline-flex max-w-full flex-wrap rounded-md border bg-muted p-0.5"
      >
        {segments.map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={way === s.id}
            data-struck={s.struck ? 'true' : undefined}
            onClick={() => setWay(s.id)}
            className={cn(
              'whitespace-nowrap rounded px-3 py-1 text-xs font-medium text-muted-foreground transition-colors',
              way === s.id && 'bg-background text-foreground shadow-sm',
              s.struck && 'line-through decoration-muted-foreground/70',
            )}
          >
            {s.label}
          </button>
        ))}
      </div>
      {cloudReachable ? null : (
        <Unavailable
          title={t('connectAgent.unreachable.claudeWebTitle')}
          reason={t('connectAgent.unreachable.claudeWebReason', { address: addressOf(mcpUrl) })}
          remedy={t('connectAgent.unreachable.remedy')}
        />
      )}
      {way === 'web' ? (
        <div className="space-y-2" data-testid="claude-web-steps">
          <p className="text-muted-foreground">{t('connectAgent.claude.body')}</p>
          {cloudReachable ? (
            <p className="text-xs text-muted-foreground">{t('connectAgent.claude.reachability')}</p>
          ) : null}
        </div>
      ) : (
        <div className="space-y-2" data-testid="claude-code-steps">
          <p className="text-muted-foreground">{t('connectAgent.claudeCode.body')}</p>
          <Snippet text={`claude mcp add --transport http objectstack ${mcpUrl}`} />
          <p className="text-muted-foreground">{t('connectAgent.claudeCode.plugin')}</p>
          <Snippet text={'claude plugin marketplace add objectstack-ai/claude-plugin'} />
        </div>
      )}
    </div>
  );
}

/** Step 2 for the chosen assistant: what to do in its own menus, in its own words. */
function AddInClient({
  client,
  mcpUrl,
  cloudReachable,
  t,
}: {
  client: ConnectClientId;
  mcpUrl: string;
  cloudReachable: boolean;
  t: Translate;
}) {
  switch (client) {
    case 'claude':
      // Keyed on the address, so a re-read that changes reachability re-picks the default way.
      return <ClaudeSteps key={String(cloudReachable)} mcpUrl={mcpUrl} cloudReachable={cloudReachable} t={t} />;
    case 'codex':
      return (
        <div className="space-y-2 text-sm">
          <p className="text-muted-foreground">{t('connectAgent.codex.body')}</p>
          <FieldRows
            rows={[
              { label: t('connectAgent.fields.name'), value: 'objectstack' },
              { label: t('connectAgent.fields.transport'), value: 'Streamable HTTP' },
              { label: t('connectAgent.fields.url'), value: mcpUrl },
            ]}
          />
          <p className="text-xs text-muted-foreground">{t('connectAgent.codex.hint')}</p>
        </div>
      );
    case 'cursor': {
      // Cursor install deeplink: base64(JSON server config) in the query.
      const deeplink = `cursor://anysphere.cursor-deeplink/mcp/install?name=objectstack&config=${encodeURIComponent(
        btoa(JSON.stringify({ url: mcpUrl })),
      )}`;
      return (
        <div className="space-y-2 text-sm">
          <Button variant="outline" size="sm" asChild>
            <a href={deeplink}>
              <ExternalLink className="me-1 h-3.5 w-3.5" />
              {t('connectAgent.cursor.addButton')}
            </a>
          </Button>
          <p className="text-muted-foreground">{t('connectAgent.cursor.body')}</p>
          <Snippet text={mcpServersJson(null, mcpUrl)} />
        </div>
      );
    }
    case 'workbuddy':
      return (
        <div className="space-y-2 text-sm">
          <p className="text-muted-foreground">{t('connectAgent.workbuddy.body')}</p>
          <Snippet text={mcpServersJson('streamableHttp', mcpUrl)} />
          <p className="text-xs text-muted-foreground">{t('connectAgent.workbuddy.hint')}</p>
        </div>
      );
    case 'doubao':
      return (
        <div className="space-y-2 text-sm">
          <p className="text-muted-foreground">{t('connectAgent.doubao.body')}</p>
          <FieldRows
            rows={[
              { label: t('connectAgent.fields.name'), value: 'objectstack' },
              { label: t('connectAgent.fields.transport'), value: 'HTTP' },
              { label: t('connectAgent.fields.url'), value: mcpUrl },
            ]}
          />
          <p className="text-xs text-muted-foreground">{t('connectAgent.doubao.hint')}</p>
          {cloudReachable ? null : (
            <Unavailable
              title={t('connectAgent.unreachable.doubaoCloudTitle')}
              reason={t('connectAgent.unreachable.doubaoCloudReason', { address: addressOf(mcpUrl) })}
              remedy={t('connectAgent.unreachable.remedy')}
            />
          )}
        </div>
      );
    case 'qwenwork':
      return (
        <div className="space-y-2 text-sm">
          <p className="text-muted-foreground">{t('connectAgent.qwenwork.body')}</p>
          <Snippet text={mcpServersJson('streamable-http', mcpUrl)} />
          <p className="text-xs text-muted-foreground">{t('connectAgent.qwenwork.hint')}</p>
        </div>
      );
  }
}

/** The requests step 3 offers, in order; the first is the one shown until another is picked. */
export const TRY_REQUEST_KEYS = [
  'connectAgent.examples.first',
  'connectAgent.examples.second',
  'connectAgent.examples.third',
] as const;

function TryIt({ t }: { t: Translate }) {
  const [shown, setShown] = useState(0);
  const prompt = t(TRY_REQUEST_KEYS[shown]);
  const others = TRY_REQUEST_KEYS.map((key, index) => ({ key, index })).filter(({ index }) => index !== shown);
  return (
    <div className="space-y-2 text-sm">
      <div className="flex items-start justify-end gap-2">
        <p
          className="max-w-[85%] rounded-2xl rounded-br-sm bg-primary/10 px-3 py-2"
          data-testid="try-request"
        >
          {prompt}
        </p>
        <CopyButton text={prompt} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">{t('connectAgent.steps.orTry')}</span>
        {others.map(({ key, index }) => (
          <Button
            key={key}
            variant="outline"
            size="sm"
            className="h-auto whitespace-normal rounded-full px-3 py-1 text-start text-xs font-normal"
            onClick={() => setShown(index)}
          >
            {t(key)}
          </Button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{t('connectAgent.steps.afterFirstCall')}</p>
    </div>
  );
}

export function ConnectSteps({
  client,
  clientLabel,
  mcpUrl,
  cloudReachable,
}: {
  client: ConnectClientId;
  clientLabel: string;
  mcpUrl: string;
  cloudReachable: boolean;
}) {
  const { t } = useObjectTranslation();
  return (
    <ol className="space-y-5">
      <Step n={1} title={t('connectAgent.steps.copyTitle')}>
        <div className="flex items-start gap-2">
          <pre dir="ltr" className="min-w-0 flex-1 whitespace-pre-wrap break-all rounded-md bg-muted px-3 py-2 text-xs leading-relaxed">
            <code>{mcpUrl}</code>
          </pre>
          <CopyButton
            text={mcpUrl}
            variant="default"
            label={t('connectAgent.steps.copy')}
            copiedLabel={t('connectAgent.steps.copied')}
          />
        </div>
      </Step>
      <Step n={2} title={t('connectAgent.steps.addTitle', { assistant: clientLabel })}>
        <AddInClient client={client} mcpUrl={mcpUrl} cloudReachable={cloudReachable} t={t} />
      </Step>
      <Step n={3} title={t('connectAgent.steps.tryTitle')}>
        <TryIt t={t} />
      </Step>
    </ol>
  );
}
