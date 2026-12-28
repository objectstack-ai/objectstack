// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * EmailTemplatePreview — the email template as the mail renderer makes it.
 *
 * objectstack#39571 (ruling B on #39412: 「真实渲染加示例值预览」): the pane
 * renders nothing itself. It sends the template's name, its package, its locale
 * member and the sample values typed into the variables rail to the server render door
 * (`POST /api/v1/email/render`, `./email-template-render.ts`), and shows what
 * the door answers: the subject and body a send would produce from the SAVED
 * template (its pending draft included, labelled), or the refusal a send would
 * raise. The browser substitution it used to run is gone, and so are the From
 * and To rows it read off keys the schema does not declare.
 *
 * Why an iframe? Email HTML is full-document content (`<html>`, inline
 * styles, sometimes `<head>` blocks). Injecting it inline would let it
 * style the host page. `srcdoc` + `sandbox="allow-same-origin"` gives
 * us a clean visual without exposing the admin UI to template CSS.
 */

import * as React from 'react';
import { Mail, RefreshCw } from 'lucide-react';
import { EmptyDescription, cn } from '@object-ui/components';
import type { MetadataPreviewProps } from '../preview-registry.js';
import { useMetadataAreaHost } from '../metadataAreaHost.js';
import { subscribeMetadataRefresh } from '../../../assistant/assistantBus.js';
import { t as tr, tFormat } from '../i18n.js';
import { PreviewShell, PreviewMessage, PreviewErrorBoundary } from './PreviewShell.js';
import { withNodes } from './row-nodes.js';
import {
  acceptedLocaleTag,
  previewPackageOf,
  renderEmailTemplate,
  sampleData,
  sampleVariableNames,
  verdictStateOf,
  type EmailRenderOutcome,
} from './email-template-render.js';

/** How long the rail waits after the last keystroke before asking the door again. */
const SAMPLE_DEBOUNCE_MS = 400;

type RenderState = { kind: 'idle' } | { kind: 'loading' } | EmailRenderOutcome;

export function EmailTemplatePreview({ name, draft, locale }: MetadataPreviewProps) {
  const subject = typeof draft.subject === 'string' ? draft.subject : '';
  const bodyHtml = typeof draft.bodyHtml === 'string' ? draft.bodyHtml : '';
  const bodyText = typeof draft.bodyText === 'string' ? draft.bodyText : '';
  const templateLocale = typeof draft.locale === 'string' && draft.locale !== '' ? draft.locale : undefined;
  const packageId = previewPackageOf(draft, useMetadataAreaHost()?.packageId);
  const declared = draft.variables;

  const variables = React.useMemo(
    () => sampleVariableNames({ subject, bodyHtml, bodyText, variables: declared }),
    [subject, bodyHtml, bodyText, declared],
  );

  const [scope, setScope] = React.useState<Record<string, string>>({});
  const [refreshNonce, setRefreshNonce] = React.useState(0);
  // A publish or a discard changes which version the door renders.
  React.useEffect(() => subscribeMetadataRefresh(() => setRefreshNonce((n) => n + 1)), []);
  const [answer, setState] = React.useState<RenderState>({ kind: 'idle' });

  // Only the inputs the rail shows reach the door, keyed on their text so an
  // equal scope never asks twice.
  const dataKey = React.useMemo(() => {
    const shown: Record<string, string> = {};
    for (const v of variables) if (scope[v] !== undefined) shown[v] = scope[v];
    return JSON.stringify(sampleData(shown));
  }, [variables, scope]);

  const localeRefused = templateLocale !== undefined && !acceptedLocaleTag(templateLocale);
  const hasContent = !!(subject || bodyHtml || bodyText);
  const canRender = name !== '' && hasContent && !localeRefused;

  React.useEffect(() => {
    if (!canRender) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setState({ kind: 'loading' });
      renderEmailTemplate(
        {
          template: name,
          data: JSON.parse(dataKey) as Record<string, unknown>,
          ...(templateLocale ? { locale: templateLocale } : {}),
          ...(packageId ? { packageId } : {}),
        },
        controller.signal,
      ).then(
        (outcome) => { if (!controller.signal.aborted) setState(outcome); },
        () => { if (!controller.signal.aborted) setState({ kind: 'failed' }); },
      );
    }, SAMPLE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [canRender, name, packageId, templateLocale, dataKey, refreshNonce]);

  // Nothing is asked for a template the door cannot render; what was answered
  // for an earlier state of the draft is not shown for it.
  const state: RenderState = canRender ? answer : { kind: 'idle' };

  if (!hasContent) {
    return (
      <PreviewShell hint="email_template">
        <PreviewMessage>{tr('engine.emailTemplatePreview.empty', locale)}</PreviewMessage>
      </PreviewShell>
    );
  }

  const refresh = () => setRefreshNonce((n) => n + 1);
  const refreshButton = (
    <button
      type="button"
      onClick={refresh}
      disabled={!canRender}
      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground disabled:opacity-50"
    >
      <RefreshCw className={cn('h-3 w-3', state.kind === 'loading' && 'animate-spin')} />
      {tr('engine.emailTemplatePreview.refresh', locale)}
    </button>
  );

  return (
    <PreviewShell hint="email_template">
      <PreviewErrorBoundary>
        <div className="grid lg:grid-cols-[1fr_220px] gap-0">
          <div className="p-3 space-y-3 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {state.kind === 'rendered' && (
                <>
                  <span className="rounded border px-1.5 py-0.5 font-medium" data-testid="email-preview-version">
                    {tr(state.version === 'draft' ? 'engine.emailTemplatePreview.versionDraft' : 'engine.emailTemplatePreview.versionPublished', locale)}
                  </span>
                  {state.locale !== '' && (
                    <span className="text-muted-foreground">{tFormat('engine.emailTemplatePreview.renderedLocale', locale, { locale: state.locale })}</span>
                  )}
                </>
              )}
              {state.kind === 'loading' && (
                <span className="text-muted-foreground">{tr('engine.emailTemplatePreview.rendering', locale)}</span>
              )}
              <span className="ms-auto">{refreshButton}</span>
            </div>

            <EmailPreviewBody state={state} name={name} templateLocale={templateLocale} localeRefused={localeRefused} locale={locale} />

            <p className="text-[11px] text-muted-foreground">{tr('engine.emailTemplatePreview.savedNote', locale)}</p>
          </div>

          <div className="border-s bg-muted/20 p-3 text-xs space-y-2">
            <div className="flex items-center gap-1.5 font-medium text-muted-foreground">
              <Mail className="h-3 w-3" /> {tr('engine.emailTemplatePreview.variables', locale)}
            </div>
            {variables.length === 0 ? (
              <EmptyDescription className="text-xs italic">
                {withNodes(tr('engine.emailTemplatePreview.noVariables', locale), { var: <code>{'{{var}}'}</code> })}
              </EmptyDescription>
            ) : (
              <div className="space-y-2">
                {variables.map((v) => (
                  <label key={v} className="block">
                    <span className="block font-mono text-[10px] text-muted-foreground mb-0.5">{v}</span>
                    <input
                      type="text"
                      value={scope[v] ?? ''}
                      onChange={(e) => setScope((s) => ({ ...s, [v]: e.target.value }))}
                      placeholder={tFormat('engine.emailTemplatePreview.samplePlaceholder', locale, { name: v })}
                      className="w-full text-xs px-2 py-1 border rounded bg-background"
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>
      </PreviewErrorBoundary>
    </PreviewShell>
  );
}

/** The left column under the status line: whatever the door's answer lets the pane say. */
function EmailPreviewBody({
  state,
  name,
  templateLocale,
  localeRefused,
  locale,
}: {
  state: RenderState;
  name: string;
  templateLocale: string | undefined;
  localeRefused: boolean;
  locale: string | undefined;
}) {
  if (name === '') {
    return <PreviewMessage>{tr('engine.emailTemplatePreview.unsaved', locale)}</PreviewMessage>;
  }
  if (localeRefused) {
    return (
      <PreviewMessage tone="warn">
        {tFormat('engine.emailTemplatePreview.badLocale', locale, { locale: templateLocale ?? '' })}
      </PreviewMessage>
    );
  }
  if (state.kind === 'refused') {
    return (
      <PreviewMessage tone="error">
        <div className="font-medium">{tr('engine.emailTemplatePreview.refused', locale)}</div>
        <div className="mt-1 whitespace-pre-wrap" data-testid="email-preview-refusal">{state.message}</div>
      </PreviewMessage>
    );
  }
  if (state.kind === 'failed') {
    return <PreviewMessage tone="error">{tr('engine.emailTemplatePreview.failed', locale)}</PreviewMessage>;
  }
  if (state.kind !== 'rendered') return null;

  const verdict = verdictStateOf(state);
  // Wrap the body in a minimal HTML doc so emails missing their own
  // `<html>` shell still render with a sensible default font. The body is the
  // door's answer, unaltered.
  const srcDoc = `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;padding:16px;font:14px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#111;background:#fff;}
    a{color:#2563eb;}
  </style></head><body>${state.html || `<p style="color:#888">${tr('engine.emailTemplatePreview.emptyBody', locale)}</p>`}</body></html>`;

  return (
    <>
      {verdict === 'unverified' && (
        <PreviewMessage tone="warn">
          <span data-testid="email-preview-verdict" data-verdict="unverified">{tr('engine.emailTemplatePreview.verdictUnverified', locale)}</span>
        </PreviewMessage>
      )}
      {verdict === 'refused' && (
        <PreviewMessage tone="error">
          <div className="font-medium" data-testid="email-preview-verdict" data-verdict="refused">{tr('engine.emailTemplatePreview.verdictRefused', locale)}</div>
          <ul className="mt-1 list-disc ps-4">
            {(state.publishVerdict?.errors ?? []).map((issue, i) => (
              <li key={i}>{issue.path ? <code className="me-1 [unicode-bidi:isolate]">{issue.path}</code> : null}{issue.message}</li>
            ))}
          </ul>
        </PreviewMessage>
      )}
      {verdict === 'clean' && (
        <p className="text-xs text-muted-foreground" data-testid="email-preview-verdict" data-verdict="clean">
          {tr('engine.emailTemplatePreview.verdictClean', locale)}
        </p>
      )}
      <div className="rounded border bg-muted/30 px-3 py-2 text-xs">
        <div className="flex gap-2"><span className="w-12 text-muted-foreground shrink-0">{tr('engine.emailTemplatePreview.subject', locale)}</span><span className="font-medium truncate" data-testid="email-preview-subject">{state.subject || '—'}</span></div>
      </div>
      <iframe
        title={tr('engine.emailTemplatePreview.frameTitle', locale)}
        srcDoc={srcDoc}
        sandbox="allow-same-origin"
        className="w-full min-h-[400px] max-h-[60vh] border rounded bg-white"
      />
    </>
  );
}
