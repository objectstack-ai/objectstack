/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39569 — the notification template preview pane (ruling
 * 7405856818 on #39412, item 2 = B): a `sys_notification_template` record
 * shows its SAVED subject and body as the server's preview door renders them,
 * `POST /api/v1/messaging/notification-templates/:id/preview`
 * (service-messaging `notification-template-preview-routes.ts`), against
 * sample values the administrator types.
 *
 * The pins hold what the ruling and the card promise:
 *
 *  - the placeholders found in the saved row are the sample-value inputs —
 *    one input per value the render context reads, `{{ topic }}` excepted (the
 *    door fills it from the row);
 *  - the door is the only renderer: what is shown is the door's answer, byte
 *    for byte, and a refusal is shown as its own text;
 *  - typing a sample value asks nothing; the preview is asked again when the
 *    administrator asks for it, and when the saved row changes;
 *  - the read face sits under the body on the record page, and a grid cell of
 *    the same field draws the body alone and asks nothing.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SchemaRendererProvider } from '@object-ui/react';
import { I18nProvider } from '@object-ui/i18n';
import {
  NotificationTemplatePreviewField,
  notificationTemplatePreviewUrl,
  samplePayload,
  samplePlaceholders,
} from '../NotificationTemplatePreviewField';
import { getCellRenderer, resolveCellRendererType } from '../../index';

type DoorCall = { url: string; init?: RequestInit };

/** A stub of the host's authenticated fetch that answers `answer` and records every call. */
function door(answer: (call: DoorCall) => Response | Promise<Response>) {
  const calls: DoorCall[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), init };
    calls.push(call);
    return answer(call);
  });
  return { fetch, calls };
}

const ok = (data: unknown) => () => new Response(JSON.stringify({ success: true, data }), { status: 200 });
const refused = (status: number, code: string, message: string) => () =>
  new Response(JSON.stringify({ success: false, error: { code, message } }), { status });

/** The body the door was sent, parsed. */
function sentBody(call: DoorCall): unknown {
  return JSON.parse(String(call.init?.body ?? 'null'));
}

const ROW = {
  id: 'tpl_1',
  topic: 'invoice.paid',
  format: 'markdown',
  subject: 'Invoice {{ payload.number }} paid',
  body: 'Hi {{ customer.name }}, we received {{ amount }} for {{ payload.number }} ({{ topic }}).',
  updated_at: '2026-12-04T10:00:00.000Z',
};

/** The host the pane is drawn in: the console's i18n and its authenticated fetch. */
function Host({ apiFetch, language = 'en', children }: { apiFetch?: ReturnType<typeof door>['fetch']; language?: string; children: React.ReactNode }) {
  return (
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <SchemaRendererProvider dataSource={null} apiFetch={apiFetch}>
        {children}
      </SchemaRendererProvider>
    </I18nProvider>
  );
}

function mount(apiFetch: ReturnType<typeof door>['fetch'] | undefined, row: Record<string, unknown> = ROW, language = 'en') {
  const view = render(
    <Host apiFetch={apiFetch} language={language}>
      <NotificationTemplatePreviewField dependentValues={row} />
    </Host>,
  );
  const rerender = (next: Record<string, unknown>) =>
    view.rerender(
      <Host apiFetch={apiFetch} language={language}>
        <NotificationTemplatePreviewField dependentValues={next} />
      </Host>,
    );
  return { ...view, rerender };
}

afterEach(() => cleanup());

describe('the placeholders of the saved row are the sample-value inputs', () => {
  it('reads the holes the renderer substitutes, subject first, one input per value the payload carries', () => {
    expect(samplePlaceholders(ROW.subject, ROW.body)).toEqual(['number', 'customer.name', 'amount']);
  });

  it('a title or body hole reads the payload too; topic and the bare payload are not inputs', () => {
    expect(samplePlaceholders('{{title}} {{ payload.title }} {{ body }}', '{{ topic }} {{ payload }} {{ payload.topic }}')).toEqual([
      'title',
      'body',
      'topic',
    ]);
  });

  it('text the renderer leaves verbatim is not a placeholder', () => {
    expect(samplePlaceholders('{{ not a hole }} {{}} { single } {{ a-b }}', undefined)).toEqual([]);
  });

  it('the sample payload nests a dotted path and leaves an empty input out', () => {
    expect(samplePayload(['number', 'customer.name', 'amount'], { number: 'INV-7', 'customer.name': 'Ada', amount: '' })).toEqual({
      number: 'INV-7',
      customer: { name: 'Ada' },
    });
  });
});

describe('NotificationTemplatePreviewField — the door is the only renderer', () => {
  it('asks the door for the saved row on mount and shows its subject and text body as answered', async () => {
    const { fetch, calls } = door(ok({ subject: 'Invoice  paid', text: 'Hi , we received  for  (invoice.paid).' }));
    mount(fetch);

    expect(await screen.findByTestId('notification-template-preview-subject')).toHaveTextContent('Invoice paid');
    expect(screen.getByTestId('notification-template-preview-text').textContent).toBe('Hi , we received  for  (invoice.paid).');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(notificationTemplatePreviewUrl('tpl_1'));
    expect(calls[0].url).toBe('/api/v1/messaging/notification-templates/tpl_1/preview');
    expect(calls[0].init?.method).toBe('POST');
    expect(sentBody(calls[0])).toEqual({ payload: {} });
  });

  it('one input per placeholder, labelled by the value it fills', async () => {
    const { fetch } = door(ok({ subject: 's', text: 't' }));
    mount(fetch);
    await screen.findByTestId('notification-template-preview-subject');
    expect(screen.getByLabelText('number')).toBeInTheDocument();
    expect(screen.getByLabelText('customer.name')).toBeInTheDocument();
    expect(screen.getByLabelText('amount')).toBeInTheDocument();
    expect(screen.queryByLabelText('topic')).toBeNull();
  });

  it('typing a sample value asks nothing; asking for the preview sends the typed values', async () => {
    const { fetch, calls } = door(ok({ subject: 'Invoice INV-7 paid', text: 'Hi Ada' }));
    mount(fetch);
    await screen.findByTestId('notification-template-preview-subject');
    expect(calls).toHaveLength(1);

    fireEvent.change(screen.getByLabelText('number'), { target: { value: 'INV-7' } });
    fireEvent.change(screen.getByLabelText('customer.name'), { target: { value: 'Ada' } });
    expect(calls).toHaveLength(1);

    fireEvent.click(screen.getByTestId('notification-template-preview-render'));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(sentBody(calls[1])).toEqual({ payload: { number: 'INV-7', customer: { name: 'Ada' } } });
  });

  it('an html row shows the door’s html through the package sanitizer, never as script', async () => {
    const { fetch } = door(ok({ subject: 'S', html: '<p>Hi &lt;b&gt;Ada&lt;/b&gt;</p><script>window.__pwned = 1</script>' }));
    mount(fetch, { ...ROW, format: 'html' });
    const face = await screen.findByTestId('notification-template-preview-html');
    await waitFor(() => expect(face).toHaveTextContent('Hi <b>Ada</b>'));
    expect(face.querySelector('script')).toBeNull();
    expect(face.querySelector('b')).toBeNull();
  });

  it.each([
    [403, 'PERMISSION_DENIED', 'You may not read this notification template.'],
    [404, 'RECORD_NOT_FOUND', "There is no notification template 'tpl_1' that you can read."],
    [400, 'VALIDATION_ERROR', '`payload` must be a JSON object of the sample values the template reads.'],
  ])('a %s refusal is shown as its own text, with its code', async (status, code, message) => {
    const { fetch } = door(refused(status, code, message));
    mount(fetch);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(alert).toHaveTextContent(code);
    expect(screen.queryByTestId('notification-template-preview-subject')).toBeNull();
  });

  it('a failed request is shown as text too', async () => {
    const { fetch } = door(() => {
      throw new TypeError('Failed to fetch');
    });
    mount(fetch);
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to fetch');
  });

  it('the saved row changing asks again; the same saved row re-rendered does not', async () => {
    const { fetch, calls } = door(ok({ subject: 's', text: 't' }));
    const view = mount(fetch);
    await screen.findByTestId('notification-template-preview-subject');
    expect(calls).toHaveLength(1);

    view.rerender({ ...ROW });
    await act(async () => {});
    expect(calls).toHaveLength(1);

    view.rerender({ ...ROW, subject: 'Paid: {{ payload.number }}', updated_at: '2026-12-04T10:05:00.000Z' });
    await waitFor(() => expect(calls).toHaveLength(2));
  });

  it('an unsaved draft on the record page asks nothing until it is saved', async () => {
    const { fetch, calls } = door(ok({ subject: 's', text: 't' }));
    const view = mount(fetch);
    await screen.findByTestId('notification-template-preview-subject');

    // The record page merges an unsaved inline draft into the record it hands
    // its fields; the save stamps a new `updated_at`.
    view.rerender({ ...ROW, subject: 'Draft {{ x }}' });
    view.rerender({ ...ROW, subject: 'Draft {{ xy }}' });
    await act(async () => {});
    expect(calls).toHaveLength(1);
  });

  it('a row with no id (not saved yet) asks nothing and says to save it', async () => {
    const { fetch, calls } = door(ok({ subject: 's', text: 't' }));
    mount(fetch, { ...ROW, id: undefined });
    expect(await screen.findByTestId('notification-template-preview-unsaved')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('a host with no fetch asks nothing and says so', async () => {
    mount(undefined);
    expect(await screen.findByTestId('notification-template-preview-unavailable')).toBeInTheDocument();
  });
});

describe('the `notification-template-preview` widget hint is the body’s read face', () => {
  const FIELD = { name: 'body', type: 'markdown', label: 'Body', widget: 'notification-template-preview' } as any;

  it('a markdown field declaring the hint resolves to its read face', () => {
    expect(resolveCellRendererType(FIELD)).toBe('notification-template-preview');
    // Any other markdown field keeps the markdown face.
    expect(resolveCellRendererType({ type: 'markdown' })).toBe('markdown');
    expect(resolveCellRendererType({ type: 'markdown', widget: 'object-ref' })).toBe('markdown');
  });

  it('on the record page the face draws the body and the preview under it', async () => {
    const { fetch, calls } = door(ok({ subject: 'Invoice paid', text: 'Hi' }));
    const Cell = getCellRenderer(resolveCellRendererType(FIELD));
    render(
      <Host apiFetch={fetch}>
        <Cell value={ROW.body} field={FIELD} dependentValues={ROW} />
      </Host>,
    );
    expect(await screen.findByTestId('notification-template-preview-subject')).toHaveTextContent('Invoice paid');
    expect(calls).toHaveLength(1);
  });

  it('a grid cell of the same field draws the body alone and asks nothing', async () => {
    const { fetch, calls } = door(ok({ subject: 'Invoice paid', text: 'Hi' }));
    const Cell = getCellRenderer(resolveCellRendererType(FIELD));
    render(
      <Host apiFetch={fetch}>
        <Cell value={ROW.body} field={FIELD} dependentValues={ROW} inGridColumn />
      </Host>,
    );
    await act(async () => {});
    expect(screen.queryByTestId('notification-template-preview')).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('a host that hands no row draws the body alone and asks nothing', async () => {
    const { fetch, calls } = door(ok({ subject: 'Invoice paid', text: 'Hi' }));
    const Cell = getCellRenderer(resolveCellRendererType(FIELD));
    render(
      <Host apiFetch={fetch}>
        <Cell value={ROW.body} field={FIELD} />
      </Host>,
    );
    await act(async () => {});
    expect(screen.queryByTestId('notification-template-preview')).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe('the pane speaks the reader’s language', () => {
  it('en reads the pack’s words, and a refusal carries the door’s own text', async () => {
    const { fetch } = door(refused(404, 'RECORD_NOT_FOUND', 'No such template.'));
    mount(fetch);
    expect(await screen.findByRole('heading', { name: 'Preview' })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('Not rendered: No such template. (RECORD_NOT_FOUND)');
  });

  it('zh-CN reads Chinese, with no English word of the pane left', async () => {
    const { fetch } = door(ok({ subject: 's', text: 't' }));
    mount(fetch, ROW, 'zh-CN');
    expect(await screen.findByRole('heading', { name: '预览' })).toBeInTheDocument();
    expect(screen.getByTestId('notification-template-preview-render')).toHaveTextContent('用这些值预览');
    expect(screen.queryByText('Preview with these values')).toBeNull();
    expect(screen.queryByText('Sample values')).toBeNull();
  });
});
