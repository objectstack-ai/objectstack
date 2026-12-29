/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The spec's API binding of a page element, rendered (objectui#12197).
 *
 * `ElementApiDataSourceSchema` declares that a node with
 * `dataSource: { provider: 'api', read: { url }, path? }` reads that one
 * same-origin endpoint with the host's signed-in fetch and binds the selected
 * value "which the element reads as `data` in its expression holes and its
 * `visibleWhen`". These cases drive the real `SchemaRenderer` with the host
 * fetch on `SchemaRendererContext.apiFetch`, the seat `ConsoleShell` fills.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import { I18nProvider } from '@object-ui/i18n';
import type { BaseSchema, DataSource } from '@object-ui/types';
import type { ElementApiDataSource } from '@objectstack/spec/ui';
import { SchemaRenderer } from '../../SchemaRenderer';
import { PreviewModeProvider } from '../../context/PreviewModeContext';
import { SchemaRendererContext, type ApiFetch } from '../../context/SchemaRendererContext';
import { useConfigBagEvaluator } from '../../hooks/useConfigBagEvaluator';
import { selectElementApiPath } from '../useElementApiDataSource';

type ApiProbeNode = BaseSchema & {
  type: 'api-probe';
  properties?: Record<string, unknown>;
  dataSource?: ElementApiDataSource | Record<string, unknown>;
  visibleWhen?: string;
};

declare module '@object-ui/types' {
  interface CustomNodeRegistry {
    'api-probe': ApiProbeNode;
  }
}

/** Draws its evaluated `content`, and a member bag evaluated one level down. */
function ApiProbe({ schema }: { schema: { properties?: Record<string, unknown> } }) {
  const evaluateMember = useConfigBagEvaluator();
  const member = evaluateMember(schema.properties?.member) as Record<string, unknown> | undefined;
  return (
    <div data-testid="api-probe">
      <span data-testid="api-probe-content">{String(schema.properties?.content ?? '')}</span>
      <span data-testid="api-probe-member">{String(member?.value ?? '')}</span>
    </div>
  );
}

const HOME = { success: true, data: { environments: [{ hostname: 'acme.objectos.app' }], members: { count: 3 } } };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function renderWithFetch(schema: ApiProbeNode, apiFetch: ApiFetch) {
  return render(
    <SchemaRendererContext.Provider value={{ dataSource: null as DataSource | null, apiFetch }}>
      <SchemaRenderer schema={schema} />
    </SchemaRendererContext.Provider>,
  );
}

describe('the API binding of a page element (objectui#12197)', () => {
  beforeEach(() => {
    ComponentRegistry.register('api-probe', ApiProbe);
  });
  afterEach(() => {
    ComponentRegistry.unregister?.('api-probe');
  });

  it('reads a same-origin endpoint through the host fetch and binds the selected value as `data`', async () => {
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse(HOME));
    renderWithFetch(
      {
        type: 'api-probe',
        dataSource: { provider: 'api', read: { url: '/api/v1/cloud/home' }, path: 'data' },
        properties: { content: '${data.environments[0].hostname}', member: { value: '${data.members.count}' } },
      },
      apiFetch,
    );
    // The binding's loading state stands in for the node until the read answers.
    expect(screen.getByRole('status')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('api-probe-content').textContent).toBe('acme.objectos.app'));
    // A member evaluated one level down sees the same `data` (the subtree scope).
    expect(screen.getByTestId('api-probe-member').textContent).toBe('3');
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(apiFetch.mock.calls[0][0]).toBe('/api/v1/cloud/home');
    expect(apiFetch.mock.calls[0][1]).toMatchObject({ method: 'GET' });
  });

  it('decides `visibleWhen` against the bound `data`', async () => {
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse(HOME));
    const { container } = renderWithFetch(
      {
        type: 'api-probe',
        dataSource: { provider: 'api', read: { url: '/api/v1/cloud/home-hidden' }, path: 'data' },
        visibleWhen: '${data.members.count > 5}',
        properties: { content: 'shown' },
      },
      apiFetch,
    );
    await waitFor(() => expect(apiFetch).toHaveBeenCalled());
    await waitFor(() => expect(container.querySelector('[role="status"]')).toBeNull());
    expect(screen.queryByTestId('api-probe')).toBeNull();
    expect(screen.queryByTestId('api-probe-datasource-error')).toBeNull();
  });

  it('shows the node when `visibleWhen` holds against the bound `data` (control)', async () => {
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse(HOME));
    renderWithFetch(
      {
        type: 'api-probe',
        dataSource: { provider: 'api', read: { url: '/api/v1/cloud/home-shown' }, path: 'data' },
        visibleWhen: '${data.members.count > 1}',
        properties: { content: 'shown' },
      },
      apiFetch,
    );
    await waitFor(() => expect(screen.getByTestId('api-probe-content').textContent).toBe('shown'));
  });

  it('refuses a cross-origin `url` with the spec\'s message and sends no request', () => {
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse(HOME));
    renderWithFetch(
      {
        type: 'api-probe',
        dataSource: { provider: 'api', read: { url: 'https://evil.example/api/v1/cloud/home' } },
        properties: { content: 'x' },
      },
      apiFetch,
    );
    const panel = screen.getByTestId('api-probe-datasource-error');
    expect(panel.textContent).toContain('same-origin');
    expect(screen.queryByTestId('api-probe')).toBeNull();
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('refuses a protocol-relative `url` too', () => {
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse(HOME));
    renderWithFetch(
      { type: 'api-probe', dataSource: { provider: 'api', read: { url: '//evil.example/x' } } },
      apiFetch,
    );
    expect(screen.getByTestId('api-probe-datasource-error')).toBeInTheDocument();
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('reports a failed read instead of rendering the node without its data', async () => {
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse({ error: 'nope' }, 503));
    renderWithFetch(
      { type: 'api-probe', dataSource: { provider: 'api', read: { url: '/api/v1/cloud/home-503' } } },
      apiFetch,
    );
    const panel = await screen.findByTestId('api-probe-datasource-error');
    expect(panel.textContent).toContain('can’t be reached right now');
    expect(screen.queryByTestId('api-probe')).toBeNull();
  });

  it('reports a `path` that selects nothing, naming the missing segment in the console', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse(HOME));
    renderWithFetch(
      {
        type: 'api-probe',
        dataSource: { provider: 'api', read: { url: '/api/v1/cloud/home-path' }, path: 'data.storage' },
      },
      apiFetch,
    );
    const panel = await screen.findByTestId('api-probe-datasource-error');
    // The title alone: nothing about a path helps the person who uses the page.
    expect(panel.textContent).toBe('This component’s API data source could not be read');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"storage"'));
    warn.mockRestore();
  });

  it('leaves a node without an API binding untouched: no request, no `data` root', () => {
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse(HOME));
    renderWithFetch({ type: 'api-probe', properties: { content: 'plain' } }, apiFetch);
    expect(screen.getByTestId('api-probe-content').textContent).toBe('plain');
    expect(apiFetch).not.toHaveBeenCalled();
  });
});

describe('the API binding\'s panel titles read the page\'s language (objectui#12197)', () => {
  beforeEach(() => {
    ComponentRegistry.register('api-probe', ApiProbe);
  });
  afterEach(() => {
    ComponentRegistry.unregister?.('api-probe');
  });

  const renderIn = (language: string, schema: ApiProbeNode, apiFetch: ApiFetch) =>
    render(
      <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        <SchemaRendererContext.Provider value={{ dataSource: null as DataSource | null, apiFetch }}>
          <SchemaRenderer schema={schema} />
        </SchemaRendererContext.Provider>
      </I18nProvider>,
    );
  const heading = () => screen.getByTestId('api-probe-datasource-error').querySelector('p.font-medium')?.textContent;

  it('titles a refused binding in zh-CN', () => {
    renderIn(
      'zh-CN',
      { type: 'api-probe', dataSource: { provider: 'api', read: { url: 'https://evil.example/x' } } },
      vi.fn<ApiFetch>(async () => jsonResponse(HOME)),
    );
    expect(heading()).toBe('此组件的 API 数据源被拒绝');
  });

  it('titles a failed read in zh-CN', async () => {
    renderIn(
      'zh-CN',
      { type: 'api-probe', dataSource: { provider: 'api', read: { url: '/api/v1/cloud/home-zh-503' } } },
      vi.fn<ApiFetch>(async () => jsonResponse({}, 503)),
    );
    await screen.findByTestId('api-probe-datasource-error');
    expect(heading()).toBe('无法读取此组件的 API 数据源');
  });

  it('CONTROL: under en, the titles are the en pack values', () => {
    renderIn(
      'en',
      { type: 'api-probe', dataSource: { provider: 'api', read: { url: '//evil.example/x' } } },
      vi.fn<ApiFetch>(async () => jsonResponse(HOME)),
    );
    expect(heading()).toBe('This component’s API data source is refused');
  });
});

describe('the API binding\'s quiet face: `face: \'quiet\'` (objectstack#41762)', () => {
  beforeEach(() => {
    ComponentRegistry.register('api-probe', ApiProbe);
  });
  afterEach(() => {
    ComponentRegistry.unregister?.('api-probe');
  });

  const quietBinding = (url: string, extra: Record<string, unknown> = {}) =>
    ({ provider: 'api', read: { url }, path: 'data', face: 'quiet', ...extra }) as ElementApiDataSource;
  const renderIn = (language: string, schema: ApiProbeNode, apiFetch: ApiFetch) =>
    render(
      <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        <SchemaRendererContext.Provider value={{ dataSource: null as DataSource | null, apiFetch }}>
          <SchemaRenderer schema={schema} />
        </SchemaRendererContext.Provider>
      </I18nProvider>,
    );

  it('draws an inline muted placeholder while the read is in flight: no loading block', async () => {
    let answer!: (r: Response) => void;
    const apiFetch = vi.fn<ApiFetch>(() => new Promise<Response>((resolve) => { answer = resolve; }));
    renderWithFetch(
      { type: 'api-probe', dataSource: quietBinding('/api/v1/cloud/home-quiet'), properties: { content: '${data.members.count}' } },
      apiFetch,
    );
    const face = screen.getByTestId('api-probe-datasource-quiet');
    expect(face.tagName).toBe('SPAN');
    expect(face).toHaveAttribute('data-state', 'loading');
    expect(face).toHaveAttribute('aria-busy', 'true');
    expect(face.querySelector('[aria-hidden="true"]')?.textContent).toBe('\u2014');
    expect(screen.queryByTestId('api-probe-resolving-view')).toBeNull();
    expect(screen.queryByTestId('api-probe')).toBeNull();
    answer(jsonResponse(HOME));
    await waitFor(() => expect(screen.getByTestId('api-probe-content').textContent).toBe('3'));
    expect(screen.queryByTestId('api-probe-datasource-quiet')).toBeNull();
  });

  it('draws the same placeholder on a failed read, with no alert, and keeps the failure as its accessible text', async () => {
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse({ error: 'nope' }, 503));
    renderWithFetch({ type: 'api-probe', dataSource: quietBinding('/api/v1/cloud/home-quiet-503') }, apiFetch);
    await waitFor(() => expect(screen.getByTestId('api-probe-datasource-quiet')).toHaveAttribute('data-state', 'error'));
    const face = screen.getByTestId('api-probe-datasource-quiet');
    expect(face.querySelector('[aria-hidden="true"]')?.textContent).toBe('\u2014');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByTestId('api-probe-datasource-error')).toBeNull();
    // Discoverable, quietly: the hover title and the screen-reader text name the failure.
    expect(face.getAttribute('title')).toContain('can’t be reached right now');
    expect(face.querySelector('.sr-only')?.textContent).toContain('can’t be reached right now');
    expect(screen.queryByTestId('api-probe')).toBeNull();
  });

  it('draws the placeholder for a refused binding, naming the refusal, and sends no request', () => {
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse(HOME));
    renderWithFetch(
      { type: 'api-probe', dataSource: quietBinding('https://evil.example/api/v1/cloud/home') },
      apiFetch,
    );
    const face = screen.getByTestId('api-probe-datasource-quiet');
    expect(face).toHaveAttribute('data-state', 'refused');
    expect(face.getAttribute('title')).toContain('same-origin');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('titles the failure in the page\'s language', async () => {
    renderIn(
      'zh-CN',
      { type: 'api-probe', dataSource: quietBinding('/api/v1/cloud/home-quiet-zh-503') },
      vi.fn<ApiFetch>(async () => jsonResponse({}, 503)),
    );
    await waitFor(() => expect(screen.getByTestId('api-probe-datasource-quiet')).toHaveAttribute('data-state', 'error'));
    const face = screen.getByTestId('api-probe-datasource-quiet');
    expect(face.getAttribute('title')).toMatch(/^无法读取此组件的 API 数据源/);
    expect(face.querySelector('.sr-only')?.textContent).toMatch(/^无法读取此组件的 API 数据源/);
  });

  it('still precedes `visibleWhen`: the placeholder stands while the read is in flight, then the predicate decides', async () => {
    let answer!: (r: Response) => void;
    const apiFetch = vi.fn<ApiFetch>(() => new Promise<Response>((resolve) => { answer = resolve; }));
    renderWithFetch(
      {
        type: 'api-probe',
        dataSource: quietBinding('/api/v1/cloud/home-quiet-hidden'),
        visibleWhen: '${data.members.count > 5}',
        properties: { content: 'shown' },
      },
      apiFetch,
    );
    expect(screen.getByTestId('api-probe-datasource-quiet')).toBeInTheDocument();
    answer(jsonResponse(HOME));
    await waitFor(() => expect(screen.queryByTestId('api-probe-datasource-quiet')).toBeNull());
    expect(screen.queryByTestId('api-probe')).toBeNull();
  });

  it('CONTROL: `face: \'panel\'` and an omitted face keep today\'s loading block and error panel', async () => {
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse({}, 503));
    renderWithFetch(
      { type: 'api-probe', dataSource: quietBinding('/api/v1/cloud/home-panel-503', { face: 'panel' }) },
      apiFetch,
    );
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByTestId('api-probe-datasource-quiet')).toBeNull();
    expect(await screen.findByTestId('api-probe-datasource-error')).toHaveAttribute('role', 'alert');
  });
});

describe('what a failed read tells the person, and what it tells the developer (objectstack#45350)', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    ComponentRegistry.register('api-probe', ApiProbe);
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    ComponentRegistry.unregister?.('api-probe');
    warn.mockRestore();
  });

  let urlSeq = 0;
  /** What the person reads: the text of the panel, or the title of the quiet dash. */
  const said = async (
    apiFetch: ApiFetch,
    { language = 'en', face = 'panel', designing = false }: { language?: string; face?: 'panel' | 'quiet'; designing?: boolean } = {},
  ) => {
    urlSeq += 1;
    const url = `/api/v1/refused-read/${urlSeq}`;
    const { unmount } = render(
      <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        <PreviewModeProvider value={designing}>
          <SchemaRendererContext.Provider value={{ dataSource: null as DataSource | null, apiFetch }}>
            <SchemaRenderer schema={{ type: 'api-probe', dataSource: { provider: 'api', read: { url }, face } }} />
          </SchemaRendererContext.Provider>
        </PreviewModeProvider>
      </I18nProvider>,
    );
    let text: string | null;
    if (face === 'panel') {
      text = (await screen.findByTestId('api-probe-datasource-error')).textContent;
    } else {
      await waitFor(() => expect(screen.getByTestId('api-probe-datasource-quiet')).toHaveAttribute('data-state', 'error'));
      const dash = screen.getByTestId('api-probe-datasource-quiet');
      text = dash.getAttribute('title');
      expect(dash.querySelector('.sr-only')?.textContent).toBe(text);
    }
    unmount();
    return { text, url };
  };
  const answering = (status: number, body: unknown = {}): ApiFetch => async () => jsonResponse(body, status);
  const REFUSED = { success: false, error: { code: 'X', message: 'diag', userMessage: '只有所有者可以查看用量。' } };

  for (const face of ['panel', 'quiet'] as const) {
    it(`${face}: shows the server's sentence for the person word for word, in place of the developer's line`, async () => {
      // The page is in English: the server's sentence is not translated or replaced.
      const { text, url } = await said(answering(403, REFUSED), { face });
      expect(text).toContain('只有所有者可以查看用量。');
      expect(text).not.toContain('You don’t have permission');
      expect(text).not.toContain(url);
      expect(text).not.toContain('403');
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(`GET ${url} answered 403.`));
    });

    it(`${face}: without one, says why by status in the page's language, and never the address`, async () => {
      const sentences: Array<[ApiFetch, string]> = [
        [answering(401), '请重新登录后查看这些数据。'],
        [answering(403, { error: { message: 'diag' } }), '你没有查看这些数据的权限。'],
        [answering(404), '这些数据不存在，或者你没有权限查看。'],
        [answering(429), '暂时无法获取这些数据。'],
        [answering(500), '暂时无法获取这些数据。'],
        [async () => { throw new TypeError('Failed to fetch'); }, '暂时无法获取这些数据。'],
      ];
      for (const [apiFetch, sentence] of sentences) {
        const { text } = await said(apiFetch, { language: 'zh-CN', face });
        expect(text).toContain(sentence);
        expect(text).not.toMatch(/GET|answered|diag|Failed to fetch/);
      }
    });

    it(`${face}: an answer that cannot be used says the title alone`, async () => {
      for (const apiFetch of [answering(400), async () => new Response('<html>', { status: 200 })]) {
        const { text } = await said(apiFetch, { language: 'zh-CN', face });
        expect(text).toBe('无法读取此组件的 API 数据源');
      }
    });

    it(`${face}: on a design or preview surface, the developer's line stands after the sentence`, async () => {
      const { text, url } = await said(answering(403, REFUSED), { face, designing: true });
      expect(text).toContain(`只有所有者可以查看用量。 GET ${url} answered 403.`);
    });
  }
});

/**
 * A block that draws its own figure beside static copy, such as a labelled
 * stat, declares `drawsQuietFace` on its registration: the quiet branch hands
 * it the binding's state instead of replacing it with the dash.
 */
function OwnFaceProbe({
  schema,
  elementApiPending,
}: {
  schema: { properties?: Record<string, unknown> };
  elementApiPending?: { state: string; message?: string; face: React.ReactNode };
}) {
  return (
    <div data-testid="own-face-probe">
      <span data-testid="own-face-probe-label">{String(schema.properties?.label ?? '')}</span>
      <span data-testid="own-face-probe-state">{elementApiPending?.state ?? 'ready'}</span>
      <span data-testid="own-face-probe-message">{elementApiPending?.message ?? ''}</span>
      <span data-testid="own-face-probe-value">
        {elementApiPending ? elementApiPending.face : String(schema.properties?.value ?? '')}
      </span>
    </div>
  );
}

describe('a block that draws the quiet face itself (objectstack#41762)', () => {
  beforeEach(() => {
    ComponentRegistry.register('own-face-probe', OwnFaceProbe, { drawsQuietFace: true });
  });
  afterEach(() => {
    ComponentRegistry.unregister?.('own-face-probe');
  });

  const quiet = (url: string, extra: Record<string, unknown> = {}) =>
    ({ provider: 'api', read: { url }, path: 'data', face: 'quiet', ...extra }) as ElementApiDataSource;
  const node = (dataSource: ElementApiDataSource, extra: Record<string, unknown> = {}) =>
    ({
      type: 'own-face-probe',
      dataSource,
      properties: { label: 'Members', value: '${data.members.count}' },
      ...extra,
    }) as unknown as ApiProbeNode;

  it('is drawn while the read is in flight, handed the loading state and the dash for its figure', async () => {
    let answer!: (r: Response) => void;
    const apiFetch = vi.fn<ApiFetch>(() => new Promise<Response>((resolve) => { answer = resolve; }));
    renderWithFetch(node(quiet('/api/v1/cloud/own-face-loading')), apiFetch);
    expect(screen.getByTestId('own-face-probe-label').textContent).toBe('Members');
    expect(screen.getByTestId('own-face-probe-state').textContent).toBe('loading');
    const face = screen.getByTestId('own-face-probe-datasource-quiet');
    expect(screen.getByTestId('own-face-probe-value')).toContainElement(face);
    expect(face).toHaveAttribute('data-state', 'loading');
    expect(face.querySelector('[aria-hidden="true"]')?.textContent).toBe('\u2014');
    expect(screen.queryByRole('alert')).toBeNull();
    answer(jsonResponse(HOME));
    await waitFor(() => expect(screen.getByTestId('own-face-probe-value').textContent).toBe('3'));
    expect(screen.getByTestId('own-face-probe-state').textContent).toBe('ready');
    expect(screen.queryByTestId('own-face-probe-datasource-quiet')).toBeNull();
  });

  it('is handed a failed read with its message, and the dash carries the failure', async () => {
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse({}, 503));
    renderWithFetch(node(quiet('/api/v1/cloud/own-face-503')), apiFetch);
    await waitFor(() => expect(screen.getByTestId('own-face-probe-state').textContent).toBe('error'));
    expect(screen.getByTestId('own-face-probe-message').textContent).toContain('503');
    const face = screen.getByTestId('own-face-probe-datasource-quiet');
    expect(face.getAttribute('title')).toContain('can’t be reached right now');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is handed a refused binding, and nothing is read', () => {
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse(HOME));
    renderWithFetch(node(quiet('https://evil.example/api/v1/cloud/home')), apiFetch);
    expect(screen.getByTestId('own-face-probe-state').textContent).toBe('refused');
    expect(screen.getByTestId('own-face-probe-datasource-quiet').getAttribute('title')).toContain('same-origin');
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('still precedes `visibleWhen`: drawn while the read is in flight, then the predicate decides', async () => {
    let answer!: (r: Response) => void;
    const apiFetch = vi.fn<ApiFetch>(() => new Promise<Response>((resolve) => { answer = resolve; }));
    renderWithFetch(
      node(quiet('/api/v1/cloud/own-face-hidden'), { visibleWhen: '${data.members.count > 5}' }),
      apiFetch,
    );
    expect(screen.getByTestId('own-face-probe-state').textContent).toBe('loading');
    answer(jsonResponse(HOME));
    await waitFor(() => expect(screen.queryByTestId('own-face-probe')).toBeNull());
  });

  it('CONTROL: the panel face is unchanged for such a block — the loading block, then the error panel, in its place', async () => {
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse({}, 503));
    renderWithFetch(node(quiet('/api/v1/cloud/own-face-panel-503', { face: 'panel' })), apiFetch);
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByTestId('own-face-probe')).toBeNull();
    expect(await screen.findByTestId('own-face-probe-datasource-error')).toHaveAttribute('role', 'alert');
    expect(screen.queryByTestId('own-face-probe')).toBeNull();
  });
});

/**
 * A declaring block that puts what the renderer hands it on its root, as most
 * blocks do: the scoped class, the aria props, `data-obj-*` and the authored
 * `data-testid`. It throws while pending when asked to, so the node's error
 * boundary can be seen.
 */
function FramedOwnFaceProbe({
  schema,
  elementApiPending,
  ...rest
}: {
  schema: { className?: string; properties?: Record<string, unknown> };
  elementApiPending?: { state: string; message?: string; face: React.ReactNode };
} & Record<string, unknown>) {
  if (elementApiPending && schema.properties?.throwWhilePending) throw new Error('pending draw failed');
  return (
    <div data-schema-class={schema.className ?? ''} {...(rest as Record<string, string>)}>
      <span data-testid="framed-probe-value">
        {elementApiPending ? elementApiPending.face : String(schema.properties?.value ?? '')}
      </span>
    </div>
  );
}

describe('the quiet hand-off draws the declaring block in the node\'s own frame (objectstack#41762)', () => {
  beforeEach(() => {
    ComponentRegistry.register('framed-own-face-probe', FramedOwnFaceProbe, { drawsQuietFace: true });
  });
  afterEach(() => {
    ComponentRegistry.unregister?.('framed-own-face-probe');
  });

  const framed = (url: string, extra: Record<string, unknown> = {}) =>
    ({
      type: 'framed-own-face-probe',
      id: 'seat_count',
      className: 'inline-flex',
      responsiveStyles: { xsmall: { display: 'none' } },
      ariaLabel: 'Seats in use',
      role: 'group',
      testId: 'seat-count',
      dataSource: { provider: 'api', read: { url }, path: 'data', face: 'quiet' },
      properties: { value: '${data.members.count}' },
      ...extra,
    }) as unknown as ApiProbeNode;

  /** What the node's frame put on the block's root and beside it. */
  const frameOf = (container: HTMLElement) => {
    const root = screen.getByTestId('seat-count');
    const scopeClass = Array.from(root.classList).find((c) => c !== 'inline-flex');
    return {
      ariaLabel: root.getAttribute('aria-label'),
      role: root.getAttribute('role'),
      objId: root.getAttribute('data-obj-id'),
      objType: root.getAttribute('data-obj-type'),
      authoredClass: root.classList.contains('inline-flex'),
      scoped: !!scopeClass && root.getAttribute('data-schema-class')!.includes(scopeClass),
      styleTag: !!scopeClass && !!container.querySelector(`style[data-os-scope="${scopeClass}"]`),
    };
  };
  const FRAMED = {
    ariaLabel: 'Seats in use',
    role: 'group',
    objId: 'seat_count',
    objType: 'framed-own-face-probe',
    authoredClass: true,
    scoped: true,
    styleTag: true,
  };

  it('while the read is in flight, the block has the frame it has once the binding answers', async () => {
    let answer!: (r: Response) => void;
    const apiFetch = vi.fn<ApiFetch>(() => new Promise<Response>((resolve) => { answer = resolve; }));
    const { container } = renderWithFetch(framed('/api/v1/cloud/framed-loading'), apiFetch);
    expect(screen.getByTestId('framed-own-face-probe-datasource-quiet')).toHaveAttribute('data-state', 'loading');
    expect(frameOf(container)).toEqual(FRAMED);
    answer(jsonResponse(HOME));
    await waitFor(() => expect(screen.getByTestId('framed-probe-value').textContent).toBe('3'));
    expect(frameOf(container)).toEqual(FRAMED);
  });

  it('on a failed read, the block keeps the same frame', async () => {
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse({}, 503));
    const { container } = renderWithFetch(framed('/api/v1/cloud/framed-503'), apiFetch);
    await waitFor(() =>
      expect(screen.getByTestId('framed-own-face-probe-datasource-quiet')).toHaveAttribute('data-state', 'error'));
    expect(frameOf(container)).toEqual(FRAMED);
  });

  it('a throw while pending is caught by the node\'s error boundary', () => {
    const quietConsole = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const apiFetch = vi.fn<ApiFetch>(() => new Promise<Response>(() => undefined));
      renderWithFetch(
        framed('/api/v1/cloud/framed-throw', { properties: { value: '${data.members.count}', throwWhilePending: true } }),
        apiFetch,
      );
      const fallback = screen.getByRole('alert');
      expect(fallback.textContent).toContain('Component "framed-own-face-probe" failed to render');
      expect(fallback.textContent).toContain('pending draw failed');
    } finally {
      quietConsole.mockRestore();
    }
  });
});

describe('selectElementApiPath', () => {
  it('walks dotted keys and numeric array segments', () => {
    expect(selectElementApiPath(HOME, 'data.environments.0.hostname')).toEqual({ found: true, value: 'acme.objectos.app' });
    expect(selectElementApiPath(HOME, undefined)).toEqual({ found: true, value: HOME });
  });

  it('answers not-found for an absent key or an index past the end', () => {
    expect(selectElementApiPath(HOME, 'data.nope')).toEqual({ found: false, segment: 'nope' });
    expect(selectElementApiPath(HOME, 'data.environments.4')).toEqual({ found: false, segment: '4' });
  });
});
