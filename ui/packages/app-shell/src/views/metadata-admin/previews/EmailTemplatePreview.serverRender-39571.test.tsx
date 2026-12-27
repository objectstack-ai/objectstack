// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39571 — Studio's email-template pane shows the server render
 * door's answer (`POST /api/v1/email/render`, ruling B on #39412:
 * 「真实渲染加示例值预览」) and runs no substitution of its own.
 *
 * Every case mounts the real pane with `fetch` stubbed as the door. What is
 * pinned:
 *  - the request: the saved template's name, its locale member, the typed
 *    sample values at their dotted paths, and `previewDrafts`;
 *  - the package of the item (Studio's open package, else the one the draft is
 *    served under) as `package`, and none for an item of no package: two
 *    packages may hold one template name, and the door refuses it unnamed;
 *  - the answer shown as the door worded it (subject, body), never re-rendered;
 *  - the sample inputs: the holes the mail grammar reads, not `${name}`;
 *  - the version label, and the publish verdict: clean, refused, and — a
 *    draft with no verdict (pins N2/N3) — unverified, never clean, refreshable;
 *  - a refusal shown with no version or verdict claimed; a server fault;
 *  - pin N1: a locale tag `Intl` refuses is never sent;
 *  - the From and To rows are gone.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { EmailTemplatePreview } from './EmailTemplatePreview';
import { sampleData, sampleVariableNames, acceptedLocaleTag } from './email-template-render';
import { MetadataAreaHostContext } from '../metadataAreaHost';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Answer = { status: number; body: unknown };

/** Stub the door: each call answers the next of `answers` (the last repeats). */
function stubDoor(...answers: Answer[]) {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, body: JSON.parse(String(init?.body ?? '{}')) });
    const answer = answers[Math.min(calls.length - 1, answers.length - 1)];
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

const ok = (data: Record<string, unknown>): Answer => ({ status: 200, body: { success: true, data } });
const refusal = (status: number, code: string, message: string): Answer => ({ status, body: { success: false, error: { code, message } } });

const DRAFT = {
  name: 'welcome',
  locale: 'en-US',
  subject: 'Hi {{ user.name }}',
  bodyHtml: '<p>Reset: <a href="{{{resetUrl}}}">link</a> {{ amount | currency:EUR }} ${name}</p>',
  variables: [{ name: 'user', type: 'record' }, { name: 'ticket', type: 'string', required: true }],
};

function srcDoc(): string {
  return document.body.querySelector('iframe')?.getAttribute('srcdoc') ?? '';
}

const WAIT = { timeout: 3000 };

describe('EmailTemplatePreview calls the server render door (objectstack#39571)', () => {
  it('sends the saved template\'s name, locale and previewDrafts, and shows the door\'s subject and body unaltered', async () => {
    const html = '<p>Reset: <a href="https://x.test/r?a=1&amp;b=2">link</a> €12.00 ${name}</p>';
    const { calls } = stubDoor(ok({ subject: 'Hi Ann &amp; co', html, text: 't', version: 'published', locale: 'en-US' }));
    render(<EmailTemplatePreview type="email_template" name="welcome" draft={DRAFT} />);

    expect(await screen.findByTestId('email-preview-subject', undefined, WAIT)).toBeTruthy();
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toMatch(/\/api\/v1\/email\/render$/);
    expect(calls[0].body).toEqual({ template: 'welcome', data: {}, locale: 'en-US', previewDrafts: true });
    // The door's wording, character for character: no client-side substitution.
    expect(screen.getByTestId('email-preview-subject').textContent).toBe('Hi Ann &amp; co');
    expect(srcDoc()).toContain(`<body>${html}</body>`);
    expect(screen.getByTestId('email-preview-version').textContent).toBe('Published');
    expect(screen.queryByTestId('email-preview-verdict')).toBeNull();
  });

  it('sends the item\'s package: the one Studio is open on, else the one the draft is served under; none for an item of no package', async () => {
    const sentPackage = async (openPackageId: string | null | undefined, served?: string) => {
      const { calls } = stubDoor(ok({ subject: 's', html: '<p>b</p>', text: 'b', version: 'published', locale: 'en-US' }));
      const draft = served === undefined ? DRAFT : { ...DRAFT, _packageId: served };
      const pane = <EmailTemplatePreview type="email_template" name="welcome" draft={draft} />;
      render(openPackageId === undefined ? pane : (
        <MetadataAreaHostContext.Provider value={{ packageId: openPackageId, readOnly: false, basePath: '/studio/x/metadata' }}>{pane}</MetadataAreaHostContext.Provider>
      ));
      await screen.findByTestId('email-preview-subject', undefined, WAIT);
      expect(calls).toHaveLength(1);
      cleanup();
      return calls[0].body;
    };
    expect(await sentPackage('app.source')).toMatchObject({ package: 'app.source' });
    expect(await sentPackage('app.source', 'app.source.custom')).toMatchObject({ package: 'app.source' });
    expect(await sentPackage(null, 'app.copy')).toMatchObject({ package: 'app.copy' });
    expect(await sentPackage(null)).not.toHaveProperty('package');
    expect(await sentPackage(undefined)).not.toHaveProperty('package');
    expect(await sentPackage('app.source', 'sys_metadata')).not.toHaveProperty('package');
  });

  it('offers the holes the mail grammar reads (and an uncovered declared variable), never `${name}`; typed samples travel at their dotted paths', async () => {
    const { calls } = stubDoor(ok({ subject: 's', html: '<p>b</p>', text: 'b', version: 'published', locale: 'en-US' }));
    render(<EmailTemplatePreview type="email_template" name="welcome" draft={DRAFT} />);
    await screen.findByTestId('email-preview-subject', undefined, WAIT);

    const labels = Array.from(document.querySelectorAll('label > span')).map((n) => n.textContent);
    expect(labels).toEqual(['amount', 'resetUrl', 'ticket', 'user.name']);

    fireEvent.change(screen.getByPlaceholderText('sample for user.name'), { target: { value: 'Ann' } });
    fireEvent.change(screen.getByPlaceholderText('sample for amount'), { target: { value: '12' } });
    await waitFor(() => expect(calls).toHaveLength(2), WAIT);
    expect(calls[1].body.data).toEqual({ amount: '12', user: { name: 'Ann' } });
  });

  it('a draft with a clean verdict says it passes; a refused verdict lists why', async () => {
    stubDoor(ok({ subject: 's', html: '<p>b</p>', text: 'b', version: 'draft', locale: 'en-US', publishVerdict: { valid: true, errors: [], warnings: [] } }));
    render(<EmailTemplatePreview type="email_template" name="welcome" draft={DRAFT} />);
    const clean = await screen.findByTestId('email-preview-verdict', undefined, WAIT);
    expect(clean.getAttribute('data-verdict')).toBe('clean');
    expect(screen.getByTestId('email-preview-version').textContent).toBe('Pending draft');
    cleanup();

    stubDoor(ok({ subject: 's', html: '<p>b</p>', text: 'b', version: 'draft', locale: 'en-US', publishVerdict: { valid: false, errors: [{ path: 'bodyHtml', message: 'the hole is refused' }] } }));
    render(<EmailTemplatePreview type="email_template" name="welcome" draft={DRAFT} />);
    const refused = await screen.findByTestId('email-preview-verdict', undefined, WAIT);
    expect(refused.getAttribute('data-verdict')).toBe('refused');
    expect(screen.getByText('the hole is refused')).toBeTruthy();
  });

  it('pins N2/N3: a draft answered with no publishVerdict is unverified, never clean, and a refresh asks the door again', async () => {
    const { calls } = stubDoor(
      ok({ subject: 's', html: '<p>b</p>', text: 'b', version: 'draft', locale: 'en-US' }),
      ok({ subject: 's', html: '<p>b</p>', text: 'b', version: 'draft', locale: 'en-US', publishVerdict: { valid: true } }),
    );
    render(<EmailTemplatePreview type="email_template" name="welcome" draft={DRAFT} />);
    const verdict = await screen.findByTestId('email-preview-verdict', undefined, WAIT);
    expect(verdict.getAttribute('data-verdict')).toBe('unverified');

    fireEvent.click(screen.getByRole('button', { name: /Refresh/ }));
    await waitFor(() => expect(calls).toHaveLength(2), WAIT);
    await waitFor(() => expect(screen.getByTestId('email-preview-verdict').getAttribute('data-verdict')).toBe('clean'), WAIT);
  });

  it('a refused render shows the door\'s refusal and claims no version or verdict', async () => {
    stubDoor(refusal(400, 'VALIDATION_ERROR', 'MISSING_VARIABLES: ticket'));
    render(<EmailTemplatePreview type="email_template" name="welcome" draft={DRAFT} />);
    expect((await screen.findByTestId('email-preview-refusal', undefined, WAIT)).textContent).toBe('MISSING_VARIABLES: ticket');
    expect(screen.queryByTestId('email-preview-version')).toBeNull();
    expect(screen.queryByTestId('email-preview-verdict')).toBeNull();
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('a server fault reads as "could not be rendered", not as a refusal of the template', async () => {
    stubDoor(refusal(500, 'INTERNAL_ERROR', 'The email template could not be rendered.'));
    render(<EmailTemplatePreview type="email_template" name="welcome" draft={DRAFT} />);
    expect(await screen.findByText('The preview could not be rendered. Refresh to try again.', undefined, WAIT)).toBeTruthy();
    expect(screen.queryByTestId('email-preview-refusal')).toBeNull();
  });

  it('pin N1: a locale tag Intl refuses is never sent to the door', async () => {
    const { fetchMock } = stubDoor(ok({ subject: 's', html: '', text: '', version: 'published', locale: 'en-US' }));
    render(<EmailTemplatePreview type="email_template" name="welcome" draft={{ ...DRAFT, locale: 'zh_CN' }} />);
    expect(await screen.findByText(/'zh_CN' is not a valid language tag/)).toBeTruthy();
    await new Promise((r) => setTimeout(r, 600));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('an unsaved template (no name) asks nothing and says to save first', async () => {
    const { fetchMock } = stubDoor(ok({ subject: 's', html: '', text: '', version: 'published', locale: 'en-US' }));
    render(<EmailTemplatePreview type="email_template" name="" draft={DRAFT} />);
    expect(screen.getByText(/Save the template to preview it/)).toBeTruthy();
    await new Promise((r) => setTimeout(r, 600));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('the From and To rows are gone, whatever keys the draft carries', async () => {
    stubDoor(ok({ subject: 's', html: '<p>b</p>', text: 'b', version: 'published', locale: 'en-US' }));
    render(
      <EmailTemplatePreview
        type="email_template"
        name="welcome"
        draft={{ ...DRAFT, from: 'a@x.test', fromAddress: 'b@x.test', to: 'c@x.test', fromOverride: { address: 'd@x.test' } }}
      />,
    );
    await screen.findByTestId('email-preview-subject', undefined, WAIT);
    expect(screen.queryByText('From')).toBeNull();
    expect(screen.queryByText('To')).toBeNull();
    for (const address of ['a@x.test', 'b@x.test', 'c@x.test', 'd@x.test']) expect(screen.queryByText(address)).toBeNull();
  });
});

describe('email-template-render helpers (objectstack#39571)', () => {
  it('sampleVariableNames reads holes with the mail grammar, including a currency:@path code path', () => {
    expect(sampleVariableNames({
      subject: '{{ total | currency:@deal.code }} {{ not a path }} ${x}',
      bodyText: '{{deal.name}}',
      variables: [{ name: 'deal' }, { name: 'extra' }],
    })).toEqual(['deal.code', 'deal.name', 'extra', 'total']);
  });

  it('sampleData nests dotted paths and leaves blank values out', () => {
    expect(sampleData({ 'a.b': '1', 'a.c': '2', d: '', e: '3' })).toEqual({ a: { b: '1', c: '2' }, e: '3' });
    // A longer path never descends through a value typed for a shorter one.
    expect(sampleData({ a: 'x', 'a.b': 'y' })).toEqual({ a: 'x' });
  });

  it('acceptedLocaleTag follows Intl', () => {
    expect(acceptedLocaleTag('zh-CN')).toBe(true);
    expect(acceptedLocaleTag('zh_CN')).toBe(false);
    expect(acceptedLocaleTag('')).toBe(false);
  });
});
