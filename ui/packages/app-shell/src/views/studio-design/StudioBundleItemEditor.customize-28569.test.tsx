// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#28569 (ADR-0146 Consequences, D2) — the All metadata area's form
 * editor of an email template and a translation.
 *
 * Through the mounted editor, its real autosave and version pin, Setup's real
 * form (`SchemaForm` over `default-schemas.ts`'s entries), the real Customize
 * controls and the real ensure-door client (`ensureCustomizationPackage`)
 * over a fetch stub. The metadata client is a server double that keys every
 * row by `(type, name, member)`, as the server does since ruling 6116165299:
 * an email template's member is its locale, a translation has none. The
 * editor is handed what the Studio surface hands it (`StudioBaseCustomization`)
 * by a host that takes the pair's id from the door's answer.
 *
 * Pinned:
 *  - a writable package: an edit writes that package's draft, no door, no declaration;
 *  - a read-only base: Customize and an edit write the pair's draft declaring
 *    the override, for one email template locale and for one translation
 *    bundle; the base is untouched;
 *  - the other locale of the same template is neither read for the badge nor
 *    written, and still serves the base's version;
 *  - the translation says it replaces the whole bundle before the first save;
 *  - Restore deletes the pair's draft and row of that one member, and the
 *    base's version reads back;
 *  - a walled caller sees Customize disabled, and nothing is asked or sent.
 *
 * objectstack#30064 — a read-only base's dataset, in the same editor with the
 * type's registered designer (a probe here): the whole dataset written into
 * the pair, declared; what uses it listed from the references read before
 * anything is published, a failed read said as failed; a designer's blocking
 * issue holding the edit unsent; and a kept publish refusal shown at the item.
 *
 * objectstack#30859 — on a zh-CN console the dataset's pending draft is edited
 * as stored (the layered read's `draft` at the pair), never as the translated
 * `?state=draft` read, and a served draft with no stored copy opens nothing.
 */

import '@testing-library/jest-dom/vitest';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
// The source under test reaches a dynamic import of this module: its first load is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
// The reach also holds a lazy `@objectstack/metadata-core` load (a tool binding's
// fields); it is paid at collection as well (`check:test-source-alias`).
import '@objectstack/metadata-core';
import * as React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
// Paid at collection as well (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';

const BASE = 'com.example.hotcrm';
const PAIR = 'com.example.hotcrm.custom';
const WRITABLE = 'com.example.crm';

const srv = vi.hoisted(() => ({
  /** `type/name/member` → body, per package. */
  rows: new Map<string, Map<string, Record<string, unknown>>>(),
  drafts: new Map<string, Map<string, Record<string, unknown>>>(),
  pairExists: false,
  ensure: [] as number[],
  saves: [] as Array<{ type: string; name: string; body: Record<string, unknown>; opts: Record<string, unknown> }>,
  resets: [] as Array<{ type: string; name: string; opts: Record<string, unknown> }>,
  reads: [] as Array<{ op: string; type: string; name: string; opts: Record<string, unknown> }>,
  version: 0,
  /** objectstack#30859 — the console's locale: `zh` serves `?state=draft` translated, as the server does. */
  servedLocale: 'en' as 'en' | 'zh',
  /** `false` models a server that does not serve the stored `draft` layer to this caller. */
  servesDraftLayer: true,
}));

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
/** objectstack#30859 — the zh-CN catalog's labels for the dataset, as `translateDataset` applies them. */
const ZH_LABELS: Record<string, string> = { 'Opportunity Metrics': '商机指标', Opportunities: '商机数', 'Total Amount': '总金额' };
const translated = (doc: Record<string, unknown>): Record<string, unknown> =>
  JSON.parse(JSON.stringify(doc), (key, value) =>
    key === 'label' && typeof value === 'string' ? (ZH_LABELS[value] ?? value) : value,
  ) as Record<string, unknown>;
/** The canonical member when none is named, as the server reads a bare name. */
const slot = (type: string, name: string, member?: string) =>
  `${type}/${name}/${type === 'email_template' ? (member ?? 'en-US') : ''}`;
const at = (map: Map<string, Map<string, Record<string, unknown>>>, pkg: string) => {
  if (!map.has(pkg)) map.set(pkg, new Map());
  return map.get(pkg)!;
};

const mockClient = vi.hoisted(() => ({
  list: vi.fn(async () => []),
  listDrafts: vi.fn(async () => []),
  getDraft: vi.fn(async (type: string, name: string, opts: { packageId?: string; member?: string } = {}) => {
    srv.reads.push({ op: 'getDraft', type, name, opts: clone(opts) });
    const draft = srv.drafts.get(opts.packageId ?? '')?.get(slot(type, name, opts.member));
    if (!draft) return null;
    return { type, name, item: srv.servedLocale === 'zh' ? translated(draft) : clone(draft), version: `v${srv.version}` };
  }),
  /** The published item as `/meta` serves it in the console's language: the pair's row over the base's. */
  get: vi.fn(async (type: string, name: string) => {
    const key = slot(type, name);
    const row = srv.rows.get(PAIR)?.get(key) ?? srv.rows.get(BASE)?.get(key);
    return row ? (srv.servedLocale === 'zh' ? translated(row) : clone(row)) : null;
  }),
  layered: vi.fn(async (type: string, name: string, opts: { packageId?: string; member?: string } = {}) => {
    srv.reads.push({ op: 'layered', type, name, opts: clone(opts) });
    const key = slot(type, name, opts.member);
    const code = srv.rows.get(opts.packageId ?? '')?.get(key) ?? null;
    // N-10: the pair's declaring row is served over the base's item, member by member.
    const overlay = opts.packageId === BASE ? (srv.rows.get(PAIR)?.get(key) ?? null) : null;
    // objectstack#30859 — the pending draft at that package, as stored (never
    // translated), served to an admitted author; an item with only a draft has layers too.
    const draft = srv.drafts.get(opts.packageId ?? '')?.get(key) ?? null;
    if (!code && !overlay && !draft) throw Object.assign(new Error('Not found'), { status: 404 });
    return {
      code: code ? clone(code) : null,
      overlay: overlay ? clone(overlay) : null,
      overlayScope: overlay ? 'env' : null,
      effective: clone(overlay ?? code),
      ...(srv.servesDraftLayer ? { draft: draft ? clone(draft) : null } : {}),
    };
  }),
  save: vi.fn(async (type: string, name: string, item: unknown, opts: Record<string, unknown> = {}) => {
    srv.saves.push({ type, name, body: clone(item) as Record<string, unknown>, opts: clone(opts) });
    const pkg = String(opts.packageId ?? '');
    if (pkg !== PAIR && pkg !== WRITABLE) {
      throw Object.assign(new Error(`Package '${pkg}' is read-only.`), { status: 403 });
    }
    const body = item as Record<string, unknown>;
    at(srv.drafts, pkg).set(slot(type, name, body.locale as string | undefined), clone(body));
    srv.version += 1;
    return { success: true, version: `v${srv.version}`, state: 'draft' };
  }),
  references: vi.fn(async (_type: string, _name: string): Promise<unknown[]> => []),
  history: vi.fn(async () => ({
    events: [
      { seq: 2, op: 'update', version: 2, actor: 'ada' },
      { seq: 1, op: 'create', version: 1, actor: 'ada' },
    ],
  })),
  publish: vi.fn(async (type: string, name: string, opts: Record<string, unknown> = {}) => {
    const key = slot(type, name, opts.member as string | undefined);
    const pkg = String(opts.packageId ?? '');
    const draft = srv.drafts.get(pkg)?.get(key);
    if (!draft) throw Object.assign(new Error('No draft'), { status: 404, code: 'NO_DRAFT' });
    at(srv.rows, pkg).set(key, draft);
    srv.drafts.get(pkg)?.delete(key);
    return { success: true, version: 'p1' };
  }),
  reset: vi.fn(async (type: string, name: string, opts: Record<string, unknown> = {}) => {
    srv.resets.push({ type, name, opts: clone(opts) });
    const map = opts.state === 'draft' ? srv.drafts : srv.rows;
    map.get(String(opts.packageId ?? ''))?.delete(slot(type, name, opts.member as string | undefined));
    return { success: true };
  }),
}));

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return {
    ...mod,
    useMetadataClient: () => mockClient,
    // No served schema: the form is `default-schemas.ts`'s, as against a server that serves none.
    useMetadataTypes: () => ({ loading: false, error: null, entries: [] }),
  };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

// Monaco's loader fails (offline), so the JSON source editor is its textarea.
vi.mock('@monaco-editor/react', () => {
  const Editor = () => null;
  return { Editor, default: Editor, loader: { init: () => Promise.reject(new Error('offline')) } };
});
vi.mock('@object-ui/plugin-editor', () => ({ configureBundledMonaco: () => Promise.resolve() }));

import { StudioBundleItemEditor } from './StudioBundleItemEditor';
import { emitMetadataRefresh } from '../../assistant/assistantBus';
import type { StudioBaseCustomization } from './StudioDesignSurface';
import { ensureCustomizationPackage } from './packages-io';
import { registerMetadataPreview } from '../metadata-admin/preview-registry';
import { registerDefaultMetadataSchemas } from '../metadata-admin/default-schemas';
import {
  registerMetadataDefaultInspector,
  type MetadataDefaultInspectorProps,
} from '../metadata-admin/default-inspector-registry';
import type { StudioRefusal } from './metadataError';
import { t } from '../metadata-admin/i18n';
import { StudioEntryPermissionsProvider } from './studioEntryPermissions';

/**
 * The dataset's designer slot: the draft it is handed, its read-only gate, one
 * edit (the second measure's aggregate) and one blocking report.
 */
function DesignerProbe({ draft, onPatch, onBlockingIssuesChange, readOnly }: MetadataDefaultInspectorProps) {
  const measures = Array.isArray(draft.measures) ? (draft.measures as Array<Record<string, unknown>>) : [];
  return (
    <div data-testid="designer-probe" data-readonly={String(readOnly)}>
      <p data-testid="designer-probe-aggregate">{String(measures[1]?.aggregate ?? '')}</p>
      <p data-testid="designer-probe-labels">{[draft.label, ...measures.map((m) => m.label)].map(String).join(' | ')}</p>
      <button
        type="button"
        data-testid="designer-probe-avg"
        disabled={readOnly}
        onClick={() => onPatch({ measures: measures.map((m, i) => (i === 1 ? { ...m, aggregate: 'avg' } : m)) })}
      >
        avg
      </button>
      <button
        type="button"
        data-testid="designer-probe-blank-dimension"
        disabled={readOnly}
        onClick={() => {
          onPatch({ dimensions: [{ name: 'stage' }] });
          onBlockingIssuesChange?.(1);
        }}
      >
        blank
      </button>
    </div>
  );
}

/** The preview slot, printing the live draft it is handed. */
function PreviewProbe({ draft }: { draft: Record<string, unknown> }) {
  return <p data-testid="preview-probe">{String(draft.subject ?? draft.label ?? '')}</p>;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const WELCOME_EN = {
  name: 'welcome',
  label: 'Welcome',
  locale: 'en-US',
  subject: 'Welcome to HotCRM',
  bodyHtml: '<p>Hello {{user.name}}</p>',
  _packageId: BASE,
};
const WELCOME_ZH = { ...WELCOME_EN, locale: 'zh-CN', subject: '欢迎使用 HotCRM', bodyHtml: '<p>你好 {{user.name}}</p>' };
const METRICS = {
  name: 'opportunity_metrics',
  label: 'Opportunity Metrics',
  object: 'crm_opportunity',
  dimensions: [{ name: 'stage', label: 'Stage', field: 'stage', type: 'string' }],
  measures: [
    { name: 'opp_count', label: 'Opportunities', aggregate: 'count' },
    { name: 'total_amount', label: 'Total Amount', aggregate: 'sum', field: 'amount' },
  ],
  _packageId: BASE,
};
/** What the references read answers for the dataset (`client.references`, mapped from the served `references[]`). */
const USED_BY = [
  {
    fromType: 'dashboard',
    fromName: 'pipeline_dashboard',
    fromLabel: 'Pipeline Dashboard',
    path: 'widgets[].dataset',
    kind: 'dashboard dataset',
    value: 'opportunity_metrics',
  },
  {
    fromType: 'dashboard',
    fromName: 'pipeline_dashboard',
    fromLabel: 'Pipeline Dashboard',
    path: 'widgets[].compare.dataset',
    kind: 'dashboard dataset',
    value: 'opportunity_metrics',
  },
  { fromType: 'report', fromName: 'won_by_stage', path: 'dataset', kind: 'report dataset', value: 'opportunity_metrics' },
];
const BUNDLE_ZH = {
  name: 'hotcrm_zh',
  label: 'HotCRM zh-CN',
  locale: 'zh-CN',
  strings: { greeting: '你好', farewell: '再见' },
  _packageId: BASE,
};

beforeAll(() => {
  registerDefaultMetadataSchemas();
  registerMetadataPreview('email_template', PreviewProbe as never);
  registerMetadataPreview('translation', PreviewProbe as never);
  registerMetadataDefaultInspector('dataset', DesignerProbe);
});

beforeEach(() => {
  srv.rows.clear();
  srv.drafts.clear();
  at(srv.rows, BASE).set(slot('email_template', 'welcome', 'en-US'), clone(WELCOME_EN));
  at(srv.rows, BASE).set(slot('email_template', 'welcome', 'zh-CN'), clone(WELCOME_ZH));
  at(srv.rows, BASE).set(slot('translation', 'hotcrm_zh'), clone(BUNDLE_ZH));
  at(srv.rows, WRITABLE).set(slot('email_template', 'welcome', 'zh-CN'), { ...clone(WELCOME_ZH), _packageId: WRITABLE });
  at(srv.rows, BASE).set(slot('dataset', 'opportunity_metrics'), clone(METRICS));
  srv.pairExists = false;
  srv.ensure.length = 0;
  srv.saves.length = 0;
  srv.resets.length = 0;
  srv.reads.length = 0;
  srv.version = 0;
  srv.servedLocale = 'en';
  srv.servesDraftLayer = true;
  for (const fn of Object.values(mockClient)) fn.mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      if (path === `/api/v1/packages/${BASE}/ensure-customization` && init?.method === 'POST') {
        const created = !srv.pairExists;
        srv.pairExists = true;
        srv.ensure.push(created ? 201 : 200);
        return json(
          {
            success: true,
            data: { basePackageId: BASE, packageId: PAIR, namespace: 'hotcrm_custom', dependencyRange: '^4', created, writable: true },
          },
          created ? 201 : 200,
        );
      }
      return json([]);
    }) as unknown as typeof fetch,
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** What the Studio surface hands the editor on a read-only base: the pair's id comes from the door's answer. */
function Host({
  type,
  name,
  member,
  packageId = BASE,
  walled = false,
  listedPair = null,
  publishRefusal = null,
}: {
  type: string;
  name: string;
  member?: string;
  packageId?: string;
  walled?: boolean;
  listedPair?: string | null;
  publishRefusal?: StudioRefusal | null;
}) {
  const readOnly = packageId === BASE;
  const [pairId, setPairId] = React.useState<string | null>(listedPair);
  const ensurePackage = React.useCallback(async () => {
    const answer = await ensureCustomizationPackage(BASE);
    setPairId(answer.packageId);
    return answer;
  }, []);
  const ensure = React.useCallback(async () => (await ensurePackage()).packageId, [ensurePackage]);
  const customization = React.useMemo<StudioBaseCustomization | null>(
    () =>
      readOnly
        ? { base: BASE, baseLabel: 'HotCRM', basedOn: '4.0.0', walled, pairId, ensure, ensurePackage, marks: { status: 'off' } }
        : null,
    [readOnly, walled, pairId, ensure, ensurePackage],
  );
  return (
    <StudioBundleItemEditor
      packageId={packageId}
      type={type}
      name={name}
      member={member}
      readOnly={readOnly}
      customization={customization}
      basePath={`/studio/${packageId}/metadata`}
      publishRefusal={publishRefusal}
    />
  );
}

function mount(props: React.ComponentProps<typeof Host>) {
  return render(
    <MemoryRouter initialEntries={[`/studio/${props.packageId ?? BASE}/metadata/${props.type}/${props.name}`]}>
      <Host {...props} />
    </MemoryRouter>,
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A form field by its label; a required one carries a mark after its title. */
const labelled = (title: string) => new RegExp(`^${title}\\b`);
async function field(title: string): Promise<HTMLInputElement> {
  return (await screen.findByLabelText(labelled(title), undefined, { timeout: 8000 })) as HTMLInputElement;
}

async function customize(): Promise<void> {
  fireEvent.click(await screen.findByTestId('studio-customize', undefined, { timeout: 8000 }));
  await waitFor(() => expect(screen.queryByTestId('studio-customize')).toBeNull());
}

/** objectstack#29692 — Restore is asked from the override mark's popover. */
async function restore(): Promise<void> {
  fireEvent.click(await screen.findByTestId('studio-override-chip', undefined, { timeout: 8000 }));
  const popover = await screen.findByTestId('studio-override-popover');
  await waitFor(() => expect(within(popover).getByTestId('studio-override-restore')).toBeEnabled(), { timeout: 8000 });
  fireEvent.click(within(popover).getByTestId('studio-override-restore'));
  const dialog = await screen.findByTestId('studio-restore-original-dialog');
  fireEvent.click(within(dialog).getByTestId('studio-restore-original-confirm'));
}

describe('a writable package (objectstack#28569)', () => {
  it('an edit writes that package’s draft of the member, with no door and no declaration', async () => {
    mount({ type: 'email_template', name: 'welcome', member: 'zh-CN', packageId: WRITABLE });
    const subject = await field('Subject');
    expect(subject).toHaveValue('欢迎使用 HotCRM');
    expect(subject).not.toHaveAttribute('readonly');
    // The member is the item: the form never offers it.
    expect(screen.queryByLabelText(labelled('Locale'))).toBeNull();
    expect(screen.getByTestId('studio-bundle-editor-locale')).toHaveTextContent('zh-CN');
    expect(screen.queryByTestId('studio-customize')).toBeNull();

    fireEvent.change(subject, { target: { value: '欢迎！' } });
    // The preview is handed the live draft.
    expect(screen.getByTestId('preview-probe')).toHaveTextContent('欢迎！');
    await waitFor(() => expect(srv.saves).toHaveLength(1), { timeout: 5000 });

    const [save] = srv.saves;
    expect(save).toMatchObject({ type: 'email_template', name: 'welcome' });
    expect(save.opts).toMatchObject({ mode: 'draft', packageId: WRITABLE, ifNoneMatch: '*' });
    expect(save.body).toMatchObject({ locale: 'zh-CN', subject: '欢迎！' });
    expect(save.body).not.toHaveProperty('overrides');
    expect(Object.keys(save.body).filter((key) => key.startsWith('_'))).toEqual([]);
    expect(srv.ensure).toEqual([]);
    expect(await screen.findByTestId('studio-bundle-editor-status')).toHaveTextContent('Unpublished draft');
  });

  // objectstack-ai/objectstack#41209 — the console mounts Studio with no
  // session permission provider; the entry gate's loaded set decides History's
  // rollback on a writable package's member.
  it.each([
    [['studio.access'], 0],
    [['studio.access', 'manage_metadata'], 2],
  ] as const)('under the Studio gate holding %j, History offers %i rollbacks', async (entrySet, rollbacks) => {
    // The open tab is written to the window's address, which outlives a case:
    // put it back for the cases after this one, pass or fail.
    onTestFinished(() => window.history.replaceState(null, '', '/'));
    render(
      <StudioEntryPermissionsProvider value={entrySet}>
        <MemoryRouter initialEntries={[`/studio/${WRITABLE}/metadata/email_template/welcome`]}>
          <Host type="email_template" name="welcome" member="zh-CN" packageId={WRITABLE} />
        </MemoryRouter>
      </StudioEntryPermissionsProvider>,
    );
    await field('Subject');
    fireEvent.click(screen.getByTestId('item-tab-history'));
    const panel = await screen.findByTestId('item-tab-panel-history');
    await waitFor(() => expect(mockClient.history).toHaveBeenCalled());
    await waitFor(() => expect(within(panel).getAllByText('ada').length).toBeGreaterThan(0), { timeout: 8000 });
    expect(within(panel).queryAllByTitle(t('engine.edit.rollback', 'en'))).toHaveLength(rollbacks);
  });

  it('objectstack#36901 — under the detail header the tabs share the one buffer, and × returns to the list', async () => {
    function Where() {
      const { pathname, search } = useLocation();
      return <output data-testid="where">{pathname + search}</output>;
    }
    render(
      <MemoryRouter initialEntries={[`/studio/${WRITABLE}/metadata/email_template/welcome?package=${WRITABLE}&member=zh-CN`]}>
        <Host type="email_template" name="welcome" member="zh-CN" packageId={WRITABLE} />
        <Where />
      </MemoryRouter>,
    );
    const subject = await field('Subject');
    expect(screen.getByTestId('studio-bundle-editor-header')).toBeInTheDocument();
    // A form editor has no canvas tab: its preview is drawn beside the form.
    expect(screen.queryByTestId('item-tab-preview')).toBeNull();
    fireEvent.change(subject, { target: { value: '欢迎！' } });

    fireEvent.click(screen.getByTestId('item-tab-source'));
    const source = await screen.findByRole('textbox', { name: 'JSON source' }, { timeout: 8000 });
    expect((source as HTMLTextAreaElement).value).toContain('欢迎！');
    fireEvent.click(screen.getByTestId('item-tab-details'));
    expect(await field('Subject')).toHaveValue('欢迎！');

    // × waits for the edit to be kept (the leave guard), then opens the list,
    // the member left behind.
    await waitFor(() => expect(srv.saves).toHaveLength(1), { timeout: 5000 });
    await waitFor(() => expect(screen.getByTestId('studio-bundle-editor-status')).toHaveTextContent('Unpublished draft'));
    fireEvent.click(screen.getByTestId('studio-detail-close'));
    expect(screen.getByTestId('where').textContent).toBe(`/studio/${WRITABLE}/metadata/email_template?package=${WRITABLE}`);
  }, 20000);
});

/**
 * objectstack#48074 — `os push` publishes an item past the open editor and
 * leaves no draft: the editor reads it in on the live-metadata pulse.
 */
describe('what is published past the editor shows on the pulse (objectstack#48074)', () => {
  const push = (subject: string) =>
    at(srv.rows, WRITABLE).set(slot('email_template', 'welcome', 'zh-CN'), { ...clone(WELCOME_ZH), subject, _packageId: WRITABLE });
  const pulse = () => act(async () => emitMetadataRefresh());
  const open = async () => {
    mount({ type: 'email_template', name: 'welcome', member: 'zh-CN', packageId: WRITABLE });
    return field('Subject');
  };
  /** The next layered read waits for the answer: `null` fails it. */
  const holdNextRead = () => {
    let answer!: (ok: true | null) => void;
    const answered = new Promise<true | null>((ok) => { answer = ok; });
    const served = mockClient.layered.getMockImplementation()!;
    let read: Promise<unknown> | undefined;
    mockClient.layered.mockImplementationOnce((...args) => {
      const late = answered.then((ok) => {
        if (!ok) throw new Error('503 Service Unavailable');
        return served(...args);
      });
      read = late;
      return late;
    });
    return (ok: true | null) => act(async () => { answer(ok); await read?.catch(() => {}); });
  };

  it('the open item, and an edit goes on from it', async () => {
    const subject = await open();
    push('推送的主题');
    await pulse();
    await waitFor(() => expect(subject).toHaveValue('推送的主题'));
    fireEvent.change(subject, { target: { value: '接着改' } });
    await waitFor(() => expect(srv.saves).toHaveLength(1), { timeout: 5000 });
    expect(srv.saves[0].body).toMatchObject({ subject: '接着改' });
  });

  it('⛔ an edit made while the read is out is not replaced', async () => {
    const subject = await open();
    push('推送的主题');
    const answer = holdNextRead();
    await pulse();
    fireEvent.change(subject, { target: { value: '我写的' } });
    await answer(true);
    expect(subject).toHaveValue('我写的');
    await waitFor(() => expect(srv.saves).toHaveLength(1), { timeout: 5000 });
    expect(srv.saves[0].body).toMatchObject({ subject: '我写的' });
  });

  it('⛔ under a pending draft nothing is read: its publish stays pinned to what was read before it', async () => {
    at(srv.drafts, WRITABLE).set(slot('email_template', 'welcome', 'zh-CN'), { ...clone(WELCOME_ZH), subject: '草稿' });
    const subject = await open();
    expect(subject).toHaveValue('草稿');
    const reads = srv.reads.length;
    push('推送的主题');
    await pulse();
    expect(srv.reads).toHaveLength(reads);
    expect(subject).toHaveValue('草稿');
  });

  it('a read that fails leaves the item as it is, open for edits', async () => {
    const subject = await open();
    const answer = holdNextRead();
    await pulse();
    await answer(null);
    expect(subject).toHaveValue('欢迎使用 HotCRM');
    expect(subject).not.toHaveAttribute('readonly');
  });
});

describe('Customize a read-only base’s email template, one locale (objectstack#28569)', () => {
  it('Customize unlocks the form and writes nothing; the first saved edit asks the door once and writes the pair’s draft of that locale', async () => {
    mount({ type: 'email_template', name: 'welcome', member: 'zh-CN' });
    const subject = await field('Subject');
    expect(subject).toHaveAttribute('readonly');
    expect(screen.getByTestId('studio-bundle-editor-one-locale')).toHaveTextContent('zh-CN');

    await customize();
    expect(await field('Subject')).not.toHaveAttribute('readonly');
    await sleep(2000);
    expect(srv.ensure).toEqual([]);
    expect(srv.saves).toEqual([]);
    expect(screen.queryByTestId('studio-override-chip')).toBeNull();

    fireEvent.change(await field('Subject'), { target: { value: '欢迎加入' } });
    await waitFor(() => expect(srv.saves).toHaveLength(1), { timeout: 5000 });
    expect(srv.ensure).toEqual([201]);
    const [save] = srv.saves;
    expect(save.opts).toMatchObject({ mode: 'draft', packageId: PAIR, ifNoneMatch: '*' });
    expect(save.body).toEqual({
      name: 'welcome',
      label: 'Welcome',
      locale: 'zh-CN',
      subject: '欢迎加入',
      bodyHtml: '<p>你好 {{user.name}}</p>',
      overrides: { package: BASE, basedOn: '4.0.0' },
    });
    // The badge reads the declaration the server now serves for this member.
    expect(await screen.findByTestId('studio-override-chip')).toHaveTextContent('Overrides HotCRM');
    expect(screen.queryByTestId('studio-bundle-editor-one-locale')).toBeNull();
    // The base is untouched.
    expect(srv.rows.get(BASE)?.get(slot('email_template', 'welcome', 'zh-CN'))).toEqual(WELCOME_ZH);

    // The pair's draft is asked for this member, never the canonical one.
    const pairDraftReads = srv.reads.filter((r) => r.op === 'getDraft' && r.opts.packageId === PAIR);
    expect(pairDraftReads.length).toBeGreaterThan(0);
    expect(pairDraftReads.every((r) => r.opts.member === 'zh-CN')).toBe(true);
  });

  it('objectstack#43644 — Publish on the page makes the pair’s draft of that locale live, the base untouched', async () => {
    mount({ type: 'email_template', name: 'welcome', member: 'zh-CN' });
    await field('Subject');
    await customize();
    fireEvent.change(await field('Subject'), { target: { value: '欢迎加入' } });
    fireEvent.click(await screen.findByTestId('studio-item-draft-publish', undefined, { timeout: 5000 }));
    await waitFor(() => expect(screen.queryByTestId('studio-item-draft')).toBeNull());
    expect(mockClient.publish).toHaveBeenCalledTimes(1);
    expect(mockClient.publish).toHaveBeenCalledWith('email_template', 'welcome', {
      packageId: PAIR,
      member: 'zh-CN',
      draftVersion: 'v1',
      ifNoneMatch: '*',
    });
    expect(srv.rows.get(PAIR)?.get(slot('email_template', 'welcome', 'zh-CN'))).toMatchObject({ subject: '欢迎加入' });
    expect(srv.rows.get(BASE)?.get(slot('email_template', 'welcome', 'zh-CN'))).toEqual(WELCOME_ZH);
    // The customized version stays open to edit.
    expect(await field('Subject')).not.toHaveAttribute('readonly');
  });

  it('the other locale of the same template is untouched: no badge, the base’s version, nothing written', async () => {
    // zh-CN is customized and published in the pair; en-US is not.
    at(srv.rows, PAIR).set(slot('email_template', 'welcome', 'zh-CN'), {
      ...clone(WELCOME_ZH),
      subject: '欢迎加入',
      overrides: { package: BASE, basedOn: '4.0.0' },
    });
    delete at(srv.rows, PAIR).get(slot('email_template', 'welcome', 'zh-CN'))!._packageId;
    srv.pairExists = true;

    mount({ type: 'email_template', name: 'welcome', member: 'en-US', listedPair: PAIR });
    expect(await field('Subject')).toHaveValue('Welcome to HotCRM');
    await sleep(500);
    expect(screen.queryByTestId('studio-override-chip')).toBeNull();
    expect(screen.getByTestId('studio-customize')).toBeEnabled();
    const memberReads = srv.reads.filter((r) => r.opts.packageId === BASE || r.opts.packageId === PAIR);
    expect(memberReads.every((r) => r.opts.member === 'en-US')).toBe(true);

    cleanup();
    mount({ type: 'email_template', name: 'welcome', member: 'zh-CN', listedPair: PAIR });
    expect(await field('Subject')).toHaveValue('欢迎加入');
    expect(await screen.findByTestId('studio-override-chip')).toBeInTheDocument();
    expect(srv.saves).toEqual([]);
  });

  it('Restore deletes the pair’s draft and row of that locale alone, and the base’s version reads back', async () => {
    at(srv.rows, PAIR).set(slot('email_template', 'welcome', 'zh-CN'), {
      name: 'welcome',
      label: 'Welcome',
      locale: 'zh-CN',
      subject: '欢迎加入',
      overrides: { package: BASE, basedOn: '4.0.0' },
    });
    at(srv.drafts, PAIR).set(slot('email_template', 'welcome', 'zh-CN'), {
      name: 'welcome',
      label: 'Welcome',
      locale: 'zh-CN',
      subject: '欢迎回来',
      overrides: { package: BASE, basedOn: '4.0.0' },
    });
    srv.pairExists = true;

    mount({ type: 'email_template', name: 'welcome', member: 'zh-CN', listedPair: PAIR });
    expect(await field('Subject')).toHaveValue('欢迎回来');
    expect(await screen.findByTestId('studio-override-chip')).toBeInTheDocument();
    // objectstack#29692 — one door: the History tab (the ⋯ menu's place
    // since objectstack#36901) offers no Restore.
    fireEvent.click(screen.getByTestId('item-tab-history'));
    await screen.findByTestId('item-tab-panel-history');
    expect(screen.queryByTestId('studio-restore-original')).toBeNull();
    fireEvent.click(screen.getByTestId('item-tab-details'));
    expect(await field('Subject')).toHaveValue('欢迎回来');

    await restore();
    await waitFor(() => expect(srv.resets).toHaveLength(2));
    expect(srv.resets).toEqual([
      { type: 'email_template', name: 'welcome', opts: { state: 'draft', packageId: PAIR, member: 'zh-CN' } },
      { type: 'email_template', name: 'welcome', opts: { packageId: PAIR, member: 'zh-CN' } },
    ]);
    await waitFor(() => expect(screen.getByLabelText(labelled('Subject'))).toHaveValue('欢迎使用 HotCRM'));
    await waitFor(() => expect(screen.queryByTestId('studio-override-chip')).toBeNull());
    expect(screen.getByTestId('studio-customize')).toBeInTheDocument();
    expect(srv.saves).toEqual([]);
  });

  it('a walled caller sees Customize disabled with its reason, and nothing is asked or sent', async () => {
    mount({ type: 'email_template', name: 'welcome', member: 'zh-CN', walled: true });
    expect(await field('Subject')).toHaveAttribute('readonly');
    const blocked = await screen.findByTestId('studio-customize-blocked');
    expect(blocked).toHaveAttribute('data-block', 'walled');
    expect(within(blocked).getByTestId('studio-customize')).toBeDisabled();
    fireEvent.click(within(blocked).getByTestId('studio-customize'));
    await sleep(2000);
    expect(screen.getByLabelText(labelled('Subject'))).toHaveAttribute('readonly');
    expect(srv.ensure).toEqual([]);
    expect(srv.saves).toEqual([]);
  });
});

describe('Customize a read-only base’s translation bundle (objectstack#28569)', () => {
  it('says the bundle is replaced whole before the first save, then writes the whole bundle into the pair, declared', async () => {
    mount({ type: 'translation', name: 'hotcrm_zh' });
    const label = await field('Label');
    expect(label).toHaveValue('HotCRM zh-CN');
    expect(screen.getByTestId('studio-bundle-editor-whole-bundle')).toHaveTextContent(
      'Customizing a translation replaces HotCRM’s whole zh-CN bundle',
    );

    await customize();
    expect(screen.getByTestId('studio-bundle-editor-whole-bundle')).toBeInTheDocument();
    fireEvent.change(await field('Label'), { target: { value: 'HotCRM 中文' } });
    await waitFor(() => expect(srv.saves).toHaveLength(1), { timeout: 5000 });
    expect(srv.ensure).toEqual([201]);
    const [save] = srv.saves;
    expect(save.opts).toMatchObject({ mode: 'draft', packageId: PAIR });
    // The whole bundle, every string included, as one replacement.
    expect(save.body).toEqual({
      name: 'hotcrm_zh',
      label: 'HotCRM 中文',
      locale: 'zh-CN',
      strings: { greeting: '你好', farewell: '再见' },
      overrides: { package: BASE, basedOn: '4.0.0' },
    });
    // A translation has no member: no read or write names one.
    expect(srv.reads.every((r) => !('member' in r.opts))).toBe(true);
    expect(await screen.findByTestId('studio-override-chip')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('studio-bundle-editor-whole-bundle')).toBeNull());
  });
});

describe('Customize a read-only base’s dataset (objectstack#30064)', () => {
  beforeEach(() => {
    mockClient.references.mockImplementation(async () => clone(USED_BY));
  });

  it('opens the designer read-only, says the whole dataset is copied, and lists what uses it before anything is published', async () => {
    mount({ type: 'dataset', name: 'opportunity_metrics' });
    const probe = await screen.findByTestId('designer-probe', undefined, { timeout: 8000 });
    expect(probe).toHaveAttribute('data-readonly', 'true');
    expect(screen.getByTestId('designer-probe-aggregate')).toHaveTextContent('sum');
    expect(screen.getByTestId('studio-bundle-editor-whole-dataset')).toHaveTextContent(
      'Customizing a dataset copies HotCRM’s whole dataset into your customization',
    );
    const usedBy = await screen.findByTestId('studio-bundle-editor-used-by');
    await waitFor(() => expect(usedBy).toHaveAttribute('data-state', 'loaded'));
    expect(mockClient.references).toHaveBeenCalledWith('dataset', 'opportunity_metrics');
    // One entry per referring item: the dashboard binding it twice is one dashboard.
    const items = within(usedBy).getAllByTestId('studio-bundle-editor-used-by-item');
    expect(items.map((el) => [el.getAttribute('data-type'), el.getAttribute('data-name')])).toEqual([
      ['dashboard', 'pipeline_dashboard'],
      ['report', 'won_by_stage'],
    ]);
    expect(items[0]).toHaveTextContent('Pipeline Dashboard');
    expect(items[1]).toHaveTextContent('won_by_stage');
    expect(usedBy).toHaveTextContent('reaches the 2 items built on this dataset');
    expect(srv.saves).toEqual([]);
  });

  it('Customize and an edit in the designer write the whole dataset into the pair’s draft, declared; the base is untouched', async () => {
    mount({ type: 'dataset', name: 'opportunity_metrics' });
    await screen.findByTestId('designer-probe', undefined, { timeout: 8000 });
    await customize();
    await waitFor(() => expect(screen.getByTestId('designer-probe')).toHaveAttribute('data-readonly', 'false'));
    fireEvent.click(screen.getByTestId('designer-probe-avg'));
    await waitFor(() => expect(srv.saves).toHaveLength(1), { timeout: 5000 });
    expect(srv.ensure).toEqual([201]);
    const [save] = srv.saves;
    expect(save).toMatchObject({ type: 'dataset', name: 'opportunity_metrics' });
    expect(save.opts).toMatchObject({ mode: 'draft', packageId: PAIR, ifNoneMatch: '*' });
    const { _packageId: _dropped, ...whole } = clone(METRICS);
    expect(save.body).toEqual({
      ...whole,
      measures: [whole.measures[0], { ...whole.measures[1], aggregate: 'avg' }],
      overrides: { package: BASE, basedOn: '4.0.0' },
    });
    expect(await screen.findByTestId('studio-override-chip')).toHaveTextContent('Overrides HotCRM');
    await waitFor(() => expect(screen.queryByTestId('studio-bundle-editor-whole-dataset')).toBeNull());
    // What uses it stays in view until the change is published.
    expect(screen.getByTestId('studio-bundle-editor-used-by')).toBeInTheDocument();
    expect(srv.rows.get(BASE)?.get(slot('dataset', 'opportunity_metrics'))).toEqual(METRICS);
  });

  it('holds an edit the designer reports as blocking: nothing is sent', async () => {
    mount({ type: 'dataset', name: 'opportunity_metrics' });
    await screen.findByTestId('designer-probe', undefined, { timeout: 8000 });
    await customize();
    await waitFor(() => expect(screen.getByTestId('designer-probe')).toHaveAttribute('data-readonly', 'false'));
    fireEvent.click(screen.getByTestId('designer-probe-blank-dimension'));
    await sleep(2500);
    expect(srv.ensure).toEqual([]);
    expect(srv.saves).toEqual([]);
  });

  it('a references read that failed says so and asks again; it never reads as nothing using the dataset', async () => {
    mockClient.references.mockRejectedValueOnce(Object.assign(new Error('Service Unavailable'), { status: 503 }));
    mount({ type: 'dataset', name: 'opportunity_metrics' });
    const usedBy = await screen.findByTestId('studio-bundle-editor-used-by', undefined, { timeout: 8000 });
    await waitFor(() => expect(usedBy).toHaveAttribute('data-state', 'error'));
    expect(within(usedBy).getByRole('alert')).toHaveTextContent('could not be read');
    expect(usedBy).not.toHaveTextContent('Nothing uses this dataset');
    fireEvent.click(within(usedBy).getByTestId('studio-bundle-editor-used-by-retry'));
    await waitFor(() => expect(usedBy).toHaveAttribute('data-state', 'loaded'));
    expect(within(usedBy).getAllByTestId('studio-bundle-editor-used-by-item')).toHaveLength(2);
  });

  it('a read that answers no reference says nothing uses the dataset', async () => {
    mockClient.references.mockImplementation(async () => []);
    mount({ type: 'dataset', name: 'opportunity_metrics' });
    const usedBy = await screen.findByTestId('studio-bundle-editor-used-by', undefined, { timeout: 8000 });
    await waitFor(() => expect(usedBy).toHaveAttribute('data-state', 'loaded'));
    expect(usedBy).toHaveTextContent('Nothing uses this dataset yet');
  });

  it('shows the refusal the header’s Publish kept for the dataset at the item, with the server’s text under Details', async () => {
    mount({
      type: 'dataset',
      name: 'opportunity_metrics',
      listedPair: PAIR,
      publishRefusal: {
        message: 'Not published. Check Aggregate of the measure “Total Amount”: Details say what to change.',
        target: null,
        input: 'Aggregate',
        detail: 'datasets.opportunity_metrics.measures[1].aggregate — aggregate "sum" over field "expected_revenue" is refused',
      },
    });
    const strip = await screen.findByTestId('studio-bundle-editor-publish-refusal', undefined, { timeout: 8000 });
    expect(within(strip).getByRole('alert')).toHaveTextContent('Check Aggregate of the measure “Total Amount”');
    expect(within(strip).getByTestId('studio-refusal-detail')).toHaveTextContent('expected_revenue');
  });
});

describe('a read-only base’s dataset draft is edited as stored on a zh-CN console (objectstack#30859)', () => {
  /** The pair's pending draft as its author saved it: source labels, declared. */
  const pendingDraft = () => {
    const { _packageId: _dropped, ...whole } = clone(METRICS);
    return { ...whole, overrides: { package: BASE, basedOn: '4.0.0' } };
  };

  beforeEach(() => {
    srv.servedLocale = 'zh';
    at(srv.drafts, PAIR).set(slot('dataset', 'opportunity_metrics'), pendingDraft());
  });

  it('the designer shows the names as this language reads them, and an edit saves source labels', async () => {
    mount({ type: 'dataset', name: 'opportunity_metrics', listedPair: PAIR });
    // objectstack#43802 — shown in the console's language, over a buffer that is the stored draft.
    await waitFor(
      () =>
        expect(screen.getByTestId('designer-probe-labels')).toHaveTextContent('商机指标 | 商机数 | 总金额'),
      { timeout: 8000 },
    );
    // The stored draft is read at the draft read's address: the pair.
    expect(srv.reads).toContainEqual({ op: 'layered', type: 'dataset', name: 'opportunity_metrics', opts: { packageId: PAIR } });

    if (screen.queryByTestId('studio-customize')) await customize();
    await waitFor(() => expect(screen.getByTestId('designer-probe')).toHaveAttribute('data-readonly', 'false'));
    fireEvent.click(screen.getByTestId('designer-probe-avg'));
    await waitFor(() => expect(srv.saves).toHaveLength(1), { timeout: 5000 });
    const [save] = srv.saves;
    expect(save.opts).toMatchObject({ mode: 'draft', packageId: PAIR });
    const sent = save.body as { label: unknown; measures: Array<{ label: unknown; aggregate: unknown }> };
    expect(sent.label).toBe('Opportunity Metrics');
    expect(sent.measures.map((m) => [m.label, m.aggregate])).toEqual([
      ['Opportunities', 'count'],
      ['Total Amount', 'avg'],
    ]);
    expect(JSON.stringify(save.body)).not.toMatch(/[㐀-鿿]/u);
  });

  it('a served draft whose stored copy the layers do not serve opens no buffer, and nothing is sent', async () => {
    srv.servesDraftLayer = false;
    mount({ type: 'dataset', name: 'opportunity_metrics', listedPair: PAIR });
    expect(
      await screen.findByText(t('engine.studio.refusal.draftUnreadable', 'en-US'), undefined, { timeout: 8000 }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('designer-probe')).toBeNull();
    await act(async () => {
      await sleep(2500);
    });
    expect(srv.saves).toEqual([]);
    expect(srv.drafts.get(PAIR)?.get(slot('dataset', 'opportunity_metrics'))).toEqual(pendingDraft());
  });
});
