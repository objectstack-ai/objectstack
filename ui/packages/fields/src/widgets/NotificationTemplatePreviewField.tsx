/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The notification template preview pane: the read face a
 * `sys_notification_template` body declaring `widget:
 * 'notification-template-preview'` draws under the body on the record page
 * (objectstack#39569; ruling 7405856818 on #39412, item 2 = B).
 *
 * ## The door is the only renderer
 *
 * The pane renders nothing itself. It asks the messaging service's preview
 * door, `POST /api/v1/messaging/notification-templates/:id/preview`
 * (service-messaging `notification-template-preview-routes.ts`), which renders
 * the SAVED row with the function the email and SMS channels send with and
 * answers `{ subject, html | text }`. The pane shows that answer as it came:
 * an `html` face through this package's one sanitizer (`HtmlCellRenderer`), a
 * `text` face as plain text, because that is what the channels send. A refusal
 * is shown as its own text and code.
 *
 * ## The sample values
 *
 * No topic declares its payload, so the inputs are the placeholders found in
 * the saved subject and body ({@link samplePlaceholders}), read with the
 * renderer's own hole grammar (`TOKEN` in service-messaging
 * `template-renderer.ts`) and mapped onto the payload the door takes: the
 * render context spreads the payload at its top level, so `{{ amount }}` and
 * `{{ payload.amount }}` read one value, and `{{ title }}` / `{{ body }}` read
 * the payload's when the notification gives none. `{{ topic }}` is the row's
 * own topic, filled by the door, so it is not an input.
 *
 * ## When it asks
 *
 * On mount, when the SAVED row changes, and when the administrator asks with
 * the values typed. Typing asks nothing, and neither does an unsaved inline
 * draft the record page merges into the record it hands its fields: the row is
 * judged saved again only when its `updated_at` stamp moves (or, for a row
 * that carries none, when its rendered columns do).
 *
 * The request rides the host's authenticated fetch
 * (`SchemaRendererContext.apiFetch`), as `preferenceOptions.ts` does; a
 * surface whose host supplies none says the preview is not available here.
 */

import React from 'react';
import { Button, Input, cn } from '@object-ui/components';
import { SchemaRendererContext, type ApiFetch } from '@object-ui/react';
import type { CellRendererProps } from '../index.js';
import { HtmlCellRenderer } from './richTextDisplay.js';
import { useFieldTranslation } from './useFieldTranslation.js';

/** The preview door for the saved template `id`. */
export function notificationTemplatePreviewUrl(id: string): string {
  return `/api/v1/messaging/notification-templates/${encodeURIComponent(id)}/preview`;
}

/** The renderer's hole grammar: `TOKEN` in service-messaging `template-renderer.ts`. */
const HOLE = /\{\{\s*([\w.$]+)\s*\}\}/g;

/** Render-context names the door fills itself: never a sample value. */
const DOOR_FILLED = new Set(['topic', 'payload']);

/**
 * The payload paths the holes of `templates` read, in order of first
 * appearance, each once. `payload.x` and `x` are one path (the render context
 * spreads the payload at its top level); `topic` and the bare `payload` are not
 * inputs.
 */
export function samplePlaceholders(...templates: unknown[]): string[] {
  const paths: string[] = [];
  for (const template of templates) {
    if (typeof template !== 'string' || template === '') continue;
    for (const match of template.matchAll(HOLE)) {
      const hole = match[1];
      if (DOOR_FILLED.has(hole)) continue;
      const path = hole.startsWith('payload.') ? hole.slice('payload.'.length) : hole;
      if (path === '' || paths.includes(path)) continue;
      paths.push(path);
    }
  }
  return paths;
}

/**
 * The sample payload: each path with a typed value, a dotted path nested. An
 * empty input is left out, so its hole renders empty, as it does in a send
 * whose payload lacks the value. A path that would nest under a value already
 * set as text is left out too, so no typed value is overwritten.
 */
export function samplePayload(paths: readonly string[], values: Readonly<Record<string, string>>): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const path of paths) {
    const value = values[path];
    if (value === undefined || value === '') continue;
    const keys = path.split('.');
    let node: Record<string, unknown> | undefined = payload;
    for (const key of keys.slice(0, -1)) {
      const next: unknown = node[key];
      if (next === undefined) {
        const child: Record<string, unknown> = {};
        node[key] = child;
        node = child;
      } else if (next !== null && typeof next === 'object') {
        node = next as Record<string, unknown>;
      } else {
        node = undefined;
        break;
      }
    }
    const leaf = keys[keys.length - 1];
    if (node && node[leaf] === undefined) node[leaf] = value;
  }
  return payload;
}

/** What the door answered, or why there is no answer. */
type Answer =
  | { kind: 'loading' }
  | { kind: 'rendered'; subject: string; html?: string; text?: string }
  | { kind: 'refused'; code?: string; message: string };

/** The columns the door renders, and the stamp a save moves. */
interface SavedRow {
  key: string;
  id: string | undefined;
  subject: unknown;
  body: unknown;
}

function savedRow(row: Record<string, unknown> | undefined): SavedRow {
  const id = typeof row?.id === 'string' && row.id !== '' ? row.id : undefined;
  const stamp = row?.updated_at;
  const key =
    typeof stamp === 'string' && stamp !== ''
      ? JSON.stringify([id, stamp])
      : JSON.stringify([id, row?.subject, row?.body, row?.format, row?.topic]);
  return { key, id, subject: row?.subject, body: row?.body };
}

async function askDoor(doFetch: ApiFetch, id: string, payload: Record<string, unknown>): Promise<Answer> {
  let res: Response;
  try {
    res = await doFetch(notificationTemplatePreviewUrl(id), {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ payload }),
    });
  } catch (err) {
    return { kind: 'refused', message: err instanceof Error ? err.message : String(err) };
  }
  let body: { success?: unknown; data?: unknown; error?: { code?: unknown; message?: unknown } } | null = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const data = body?.data as { subject?: unknown; html?: unknown; text?: unknown } | undefined;
  if (res.ok && body?.success !== false && data && typeof data.subject === 'string') {
    return {
      kind: 'rendered',
      subject: data.subject,
      ...(typeof data.html === 'string' ? { html: data.html } : {}),
      ...(typeof data.text === 'string' ? { text: data.text } : {}),
    };
  }
  const code = typeof body?.error?.code === 'string' ? body.error.code : undefined;
  const message =
    typeof body?.error?.message === 'string' && body.error.message !== '' ? body.error.message : `HTTP ${res.status}`;
  return { kind: 'refused', code, message };
}

/** The pane. Reads the record off `dependentValues`, as every widget-hinted read face does. */
export function NotificationTemplatePreviewField({ dependentValues }: Pick<CellRendererProps, 'dependentValues'>) {
  const { t } = useFieldTranslation();
  const apiFetch = React.useContext(SchemaRendererContext)?.apiFetch;
  const baseId = React.useId();

  // The saved row, replaced only when a save moves it (see the header).
  const current = savedRow(dependentValues);
  const [saved, setSaved] = React.useState<SavedRow>(current);
  if (saved.key !== current.key) setSaved(current);

  const placeholders = samplePlaceholders(saved.subject, saved.body);
  const [values, setValues] = React.useState<Record<string, string>>({});
  // The values the last request carried; a new object only when asked.
  const [submitted, setSubmitted] = React.useState<Record<string, string>>({});
  const [answer, setAnswer] = React.useState<Answer>({ kind: 'loading' });

  const id = saved.id;
  const payloadJson = JSON.stringify(samplePayload(placeholders, submitted));

  React.useEffect(() => {
    if (!apiFetch || !id) return;
    let live = true;
    setAnswer({ kind: 'loading' });
    void askDoor(apiFetch, id, JSON.parse(payloadJson) as Record<string, unknown>).then((next) => {
      if (live) setAnswer(next);
    });
    return () => {
      live = false;
    };
  }, [apiFetch, id, saved.key, payloadJson, submitted]);

  const shell = (children: React.ReactNode) => (
    <section
      data-testid="notification-template-preview"
      aria-labelledby={`${baseId}-title`}
      className="mt-3 space-y-3 rounded-md border bg-muted/30 p-3"
    >
      <h4 id={`${baseId}-title`} className="text-sm font-medium">
        {t('fields.notificationTemplatePreview.title', { defaultValue: 'Preview' })}
      </h4>
      {children}
    </section>
  );

  if (!id) {
    return shell(
      <p data-testid="notification-template-preview-unsaved" className="text-sm text-muted-foreground">
        {t('fields.notificationTemplatePreview.unsaved', { defaultValue: 'Save the template to preview it.' })}
      </p>,
    );
  }
  if (!apiFetch) {
    return shell(
      <p data-testid="notification-template-preview-unavailable" className="text-sm text-muted-foreground">
        {t('fields.notificationTemplatePreview.unavailable', { defaultValue: 'The preview is not available here.' })}
      </p>,
    );
  }

  return shell(
    <>
      <p className="text-xs text-muted-foreground">
        {t('fields.notificationTemplatePreview.intro', {
          defaultValue: 'The saved template, rendered by the server that sends it. Save the template to refresh it.',
        })}
      </p>
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          setSubmitted({ ...values });
        }}
      >
        <div className="text-xs font-medium">
          {t('fields.notificationTemplatePreview.samples', { defaultValue: 'Sample values' })}
        </div>
        {placeholders.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {t('fields.notificationTemplatePreview.noPlaceholders', { defaultValue: 'This template has no placeholders.' })}
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {placeholders.map((path, i) => (
              <div key={path} className="space-y-1">
                <label htmlFor={`${baseId}-v${i}`} className="font-mono text-xs">
                  {path}
                </label>
                <Input
                  id={`${baseId}-v${i}`}
                  value={values[path] ?? ''}
                  onChange={(event) => setValues((prev) => ({ ...prev, [path]: event.target.value }))}
                />
              </div>
            ))}
          </div>
        )}
        <Button type="submit" size="sm" variant="outline" data-testid="notification-template-preview-render">
          {t('fields.notificationTemplatePreview.render', { defaultValue: 'Preview with these values' })}
        </Button>
      </form>
      <PreviewAnswer answer={answer} t={t} />
    </>,
  );
}

function PreviewAnswer({ answer, t }: { answer: Answer; t: ReturnType<typeof useFieldTranslation>['t'] }) {
  if (answer.kind === 'loading') {
    return (
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {t('fields.notificationTemplatePreview.loading', { defaultValue: 'Rendering…' })}
      </p>
    );
  }
  if (answer.kind === 'refused') {
    return (
      <p role="alert" className="text-sm text-destructive">
        {answer.code
          ? t('fields.notificationTemplatePreview.refused', {
              defaultValue: 'Not rendered: {{message}} ({{code}})',
              message: answer.message,
              code: answer.code,
            })
          : t('fields.notificationTemplatePreview.failed', {
              defaultValue: 'Not rendered: {{message}}',
              message: answer.message,
            })}
      </p>
    );
  }
  return (
    <dl className="space-y-2 text-sm">
      <div>
        <dt className="text-xs font-medium text-muted-foreground">
          {t('fields.notificationTemplatePreview.subject', { defaultValue: 'Subject' })}
        </dt>
        <dd data-testid="notification-template-preview-subject">{answer.subject}</dd>
      </div>
      <div>
        <dt className="text-xs font-medium text-muted-foreground">
          {t('fields.notificationTemplatePreview.body', { defaultValue: 'Body' })}
        </dt>
        <dd>
          {answer.html !== undefined ? (
            <div data-testid="notification-template-preview-html" className="rounded border bg-background p-2">
              <HtmlCellRenderer value={answer.html} field={HTML_FACE_FIELD} />
            </div>
          ) : (
            <pre
              data-testid="notification-template-preview-text"
              className={cn('whitespace-pre-wrap break-words rounded border bg-background p-2 font-sans')}
            >{answer.text ?? ''}</pre>
          )}
        </dd>
      </div>
    </dl>
  );
}

/** The field the html face is drawn as: the door's answer, not a stored column. */
const HTML_FACE_FIELD = { name: 'html', type: 'html' } as CellRendererProps['field'];
