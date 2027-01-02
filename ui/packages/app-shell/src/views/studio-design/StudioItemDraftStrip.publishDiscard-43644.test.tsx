// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43644 — the All metadata area's item editor publishes and
 * discards the one draft it saved, on the page the edit was made on.
 *
 * Through the mounted editor, its real autosave and version pins. The metadata
 * client is a server double that keys rows by `(type, name, member)`, refuses
 * a stale pin as the publish door does, and answers a discard of nothing 200.
 */

import '@testing-library/jest-dom/vitest';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { t } from '../metadata-admin/i18n';
import { subscribeMetadataRefresh } from '../../assistant/assistantBus';

const PKG = 'com.example.crm';
type Row = Record<string, unknown>;

const srv = vi.hoisted(() => ({
  live: new Map<string, Record<string, unknown>>(),
  drafts: new Map<string, { body: Record<string, unknown>; version: string }>(),
  liveVersion: new Map<string, string>(),
  calls: [] as Array<{ op: string; type: string; name: string; opts: Record<string, unknown> }>,
  seq: 0,
  refusePublish: null as Error | null,
  /** Holds the next draft save open until released. */
  gate: null as Promise<void> | null,
}));
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const slot = (type: string, name: string, member?: unknown) => `${type}/${name}/${type === 'email_template' ? (member ?? 'en-US') : ''}`;

const mockClient = vi.hoisted(() => ({
  list: vi.fn(async () => []),
  listDrafts: vi.fn(async () => []),
  references: vi.fn(async () => []),
  history: vi.fn(async () => ({ events: [] })),
  getDraft: vi.fn(async (type: string, name: string, opts: { member?: string } = {}) => {
    const row = srv.drafts.get(slot(type, name, opts.member));
    return row ? { type, name, item: clone(row.body), version: row.version } : null;
  }),
  layered: vi.fn(async (type: string, name: string, opts: { member?: string } = {}) => {
    const key = slot(type, name, opts.member);
    const row = srv.live.get(key) ?? null;
    return {
      code: null,
      overlay: clone(row),
      overlayScope: row ? 'env' : null,
      effective: clone(row),
      overlayVersion: srv.liveVersion.get(key) ?? null,
      draft: clone(srv.drafts.get(key)?.body ?? null),
    };
  }),
  save: vi.fn(async (type: string, name: string, body: Record<string, unknown>, opts: Record<string, unknown> = {}) => {
    srv.calls.push({ op: 'save', type, name, opts: { ...opts, body: clone(body) } });
    if (srv.gate) await srv.gate;
    const version = `d${++srv.seq}`;
    srv.drafts.set(slot(type, name, body.locale), { body: clone(body), version });
    return { success: true, version, state: 'draft' };
  }),
  publish: vi.fn(async (type: string, name: string, opts: Record<string, unknown> = {}) => {
    srv.calls.push({ op: 'publish', type, name, opts: { ...opts } });
    if (srv.refusePublish) throw srv.refusePublish;
    const key = slot(type, name, opts.member);
    const draft = srv.drafts.get(key);
    if (!draft) throw Object.assign(new Error('No draft'), { status: 404, code: 'NO_DRAFT' });
    srv.live.set(key, draft.body);
    srv.drafts.delete(key);
    const version = `p${++srv.seq}`;
    srv.liveVersion.set(key, version);
    return { success: true, version };
  }),
  reset: vi.fn(async (type: string, name: string, opts: Record<string, unknown> = {}) => {
    srv.calls.push({ op: 'reset', type, name, opts: { ...opts } });
    if (opts.state === 'draft') srv.drafts.delete(slot(type, name, opts.member));
    return { success: true };
  }),
}));

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return { ...mod, useMetadataClient: () => mockClient, useMetadataTypes: () => ({ loading: false, error: null, entries: [] }) };
});
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { StudioBundleItemEditor } from './StudioBundleItemEditor';
import { registerDefaultMetadataSchemas } from '../metadata-admin/default-schemas';
import { StudioEntryPermissionsProvider } from './studioEntryPermissions';

const EN: Row = { name: 'welcome', label: 'Welcome', locale: 'en-US', subject: 'Welcome', bodyHtml: '<p>Hello</p>' };
const ZH: Row = { ...EN, locale: 'zh-CN', subject: '欢迎', bodyHtml: '<p>你好</p>' };
const BUNDLE: Row = { name: 'crm_zh', label: 'CRM zh-CN', locale: 'zh-CN', messages: {} };
const EN_KEY = slot('email_template', 'welcome', 'en-US');
const ZH_KEY = slot('email_template', 'welcome', 'zh-CN');
const ofOp = (op: string) => srv.calls.filter((c) => c.op === op);

beforeAll(() => registerDefaultMetadataSchemas());
// What the translation table reads beside the item; up for the whole file.
vi.stubGlobal('fetch', vi.fn(async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })));

beforeEach(() => {
  for (const map of [srv.live, srv.drafts, srv.liveVersion]) map.clear();
  srv.calls.length = 0;
  srv.refusePublish = null;
  srv.gate = null;
  toast.info.mockClear();
  for (const [key, row] of [[EN_KEY, EN], [ZH_KEY, ZH], [slot('translation', 'crm_zh'), BUNDLE]] as const) {
    srv.live.set(key, clone(row));
    srv.liveVersion.set(key, 'p0');
  }
});
afterEach(() => cleanup());

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}
function mount(props: { type?: string; name?: string; member?: string } = {}, caps: readonly string[] = ['studio.access', 'manage_metadata']) {
  const { type = 'email_template', name = 'welcome', member } = props;
  return render(
    <StudioEntryPermissionsProvider value={caps}>
      <MemoryRouter initialEntries={[`/studio/${PKG}/metadata/${type}/${name}`]}>
        <StudioBundleItemEditor packageId={PKG} type={type} name={name} member={member} readOnly={false} basePath={`/studio/${PKG}/metadata`} />
        <Where />
      </MemoryRouter>
    </StudioEntryPermissionsProvider>,
  );
}
const field = async (title: string) =>
  (await screen.findByLabelText(new RegExp(`^${title}\\b`), undefined, { timeout: 8000 })) as HTMLInputElement;
const strip = () => screen.findByTestId('studio-item-draft', undefined, { timeout: 8000 });

describe('an item’s draft, published and discarded on its own page (objectstack#43644)', () => {
  it('no draft, no strip; an edit brings it, and Publish makes that locale live and no other', async () => {
    srv.drafts.set(EN_KEY, { body: { ...EN, subject: 'English draft' }, version: 'other' });
    const pulse = vi.fn();
    const off = subscribeMetadataRefresh(pulse);
    mount({ member: 'zh-CN' });
    const subject = await field('Subject');
    expect(screen.queryByTestId('studio-item-draft')).toBeNull();

    fireEvent.change(subject, { target: { value: '欢迎加入' } });
    await strip();
    fireEvent.click(screen.getByTestId('studio-item-draft-publish'));
    await waitFor(() => expect(screen.queryByTestId('studio-item-draft')).toBeNull());

    expect(ofOp('publish')).toEqual([
      {
        op: 'publish',
        type: 'email_template',
        name: 'welcome',
        opts: { packageId: PKG, member: 'zh-CN', draftVersion: 'd1', ifMatch: 'p0' },
      },
    ]);
    expect(srv.live.get(ZH_KEY)).toMatchObject({ subject: '欢迎加入' });
    expect(srv.live.get(EN_KEY)).toEqual(EN);
    expect(srv.drafts.has(EN_KEY)).toBe(true);
    expect(pulse).toHaveBeenCalled();
    expect(await field('Subject')).toHaveValue('欢迎加入');

    // The next edit starts a new draft over what is now live.
    fireEvent.change(await field('Subject'), { target: { value: '欢迎再来' } });
    await strip();
    expect(ofOp('save').at(-1)!.opts).toMatchObject({ ifNoneMatch: '*' });
    fireEvent.click(screen.getByTestId('studio-item-draft-publish'));
    await waitFor(() => expect(srv.live.get(ZH_KEY)).toMatchObject({ subject: '欢迎再来' }));
    expect(ofOp('publish').at(-1)!.opts).toMatchObject({ ifMatch: 'p2' });
    off();
  });

  it('Publish waits for the running save and sends the last edit first', async () => {
    srv.drafts.set(EN_KEY, { body: { ...EN, subject: 'Draft' }, version: 'd0' });
    mount({ member: 'en-US' });
    await strip();
    let release!: () => void;
    srv.gate = new Promise<void>((r) => { release = r; });
    fireEvent.change(await field('Subject'), { target: { value: 'First' } });
    await waitFor(() => expect(ofOp('save')).toHaveLength(1), { timeout: 5000 });
    fireEvent.change(await field('Subject'), { target: { value: 'Last' } });
    fireEvent.click(screen.getByTestId('studio-item-draft-publish'));
    // Busy: the publish has started and the held save is all the server has seen.
    await waitFor(() => expect(screen.getByTestId('studio-item-draft-publish')).toBeDisabled());
    expect(srv.calls.map((c) => c.op)).toEqual(['save']);
    release();
    srv.gate = null;
    await waitFor(() => expect(srv.live.get(EN_KEY)).toMatchObject({ subject: 'Last' }), { timeout: 5000 });
    expect(srv.calls.map((c) => c.op)).toEqual(['save', 'save', 'publish']);
  });

  it('a refused publish shows the server’s reason and keeps the draft', async () => {
    srv.drafts.set(EN_KEY, { body: { ...EN, subject: 'Draft' }, version: 'd0' });
    srv.refusePublish = Object.assign(new Error('The locale "en-US" is not enabled.'), { status: 422, code: 'VALIDATION_ERROR' });
    mount({ member: 'en-US' });
    await strip();
    fireEvent.click(screen.getByTestId('studio-item-draft-publish'));
    await waitFor(() =>
      expect(screen.getByTestId('studio-refusal-message')).toHaveTextContent('The locale "en-US" is not enabled.'),
    );
    expect(screen.getByTestId('studio-item-draft-publish')).toBeEnabled();
    expect(srv.live.get(EN_KEY)).toEqual(EN);
    expect(srv.drafts.has(EN_KEY)).toBe(true);
  });

  it('Discard asks first, drops that locale’s draft alone and shows the live text again', async () => {
    srv.drafts.set(EN_KEY, { body: { ...EN, subject: 'English draft' }, version: 'other' });
    srv.drafts.set(ZH_KEY, { body: { ...ZH, subject: '草稿' }, version: 'd0' });
    mount({ member: 'zh-CN' });
    expect(await field('Subject')).toHaveValue('草稿');
    fireEvent.click(await screen.findByTestId('studio-item-draft-discard'));
    fireEvent.click(await screen.findByTestId('studio-item-draft-confirm-cancel'));
    expect(ofOp('reset')).toEqual([]);

    fireEvent.click(screen.getByTestId('studio-item-draft-discard'));
    fireEvent.click(await screen.findByTestId('studio-item-draft-confirm-discard'));
    await waitFor(() => expect(screen.getByLabelText(/^Subject\b/)).toHaveValue('欢迎'));
    expect(ofOp('reset').map((c) => c.opts)).toEqual([{ state: 'draft', packageId: PKG, member: 'zh-CN' }]);
    expect(screen.queryByTestId('studio-item-draft')).toBeNull();
    expect(srv.drafts.has(EN_KEY)).toBe(true);
  });

  it('an item never published: the confirm says the discard deletes it, and the page returns to the list', async () => {
    srv.live.delete(EN_KEY);
    srv.liveVersion.delete(EN_KEY);
    srv.drafts.set(EN_KEY, { body: clone(EN), version: 'd0' });
    mount({ member: 'en-US' });
    await strip();
    fireEvent.click(screen.getByTestId('studio-item-draft-discard'));
    const dialog = await screen.findByTestId('studio-item-draft-confirm');
    expect(dialog).toHaveTextContent(t('engine.studio.aiDraft.discardTitleUnpublished', 'en-US'));
    fireEvent.click(within(dialog).getByTestId('studio-item-draft-confirm-discard'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/\/metadata\/email_template$/));
  });

  it('a translation gets the same strip, and its publish names no member', async () => {
    mount({ type: 'translation', name: 'crm_zh' });
    fireEvent.change(await field('Label'), { target: { value: 'CRM 中文' } });
    await strip();
    fireEvent.click(screen.getByTestId('studio-item-draft-publish'));
    await waitFor(() => expect(srv.live.get(slot('translation', 'crm_zh'))).toMatchObject({ label: 'CRM 中文' }));
    expect(ofOp('publish')[0]!.opts).not.toHaveProperty('member');
  });

  it('a translation published elsewhere (`os push`) while it is edited: each draft holds both, and its publish takes nothing back (ADR-0171 D5)', async () => {
    const key = slot('translation', 'crm_zh');
    const pushed = { ...BUNDLE, messages: { hello: '你好' } };
    mount({ type: 'translation', name: 'crm_zh' });
    const label = await field('Label');
    srv.live.set(key, clone(pushed));
    srv.liveVersion.set(key, 'p1');

    fireEvent.change(label, { target: { value: 'CRM' } });
    await strip();
    expect(srv.drafts.get(key)!.body).toEqual({ ...pushed, label: 'CRM' });
    await waitFor(() => expect(toast.info).toHaveBeenCalledTimes(1));
    fireEvent.change(await field('Label'), { target: { value: 'CRM 中文' } });
    await waitFor(() => expect(srv.drafts.get(key)!.body).toEqual({ ...pushed, label: 'CRM 中文' }), { timeout: 5000 });

    fireEvent.click(screen.getByTestId('studio-item-draft-publish'));
    await waitFor(() => expect(srv.live.get(key)).toEqual({ ...pushed, label: 'CRM 中文' }));
    expect(ofOp('publish').map((c) => c.opts.ifMatch)).toEqual(['p1']);
    expect(toast.info).toHaveBeenCalledTimes(1);
  });

  it('a reader who may not author sees the notice without the buttons', async () => {
    srv.drafts.set(EN_KEY, { body: { ...EN, subject: 'Draft' }, version: 'd0' });
    mount({ member: 'en-US' }, ['studio.access']);
    expect(await strip()).toHaveTextContent(t('engine.edit.unpublishedChangesReadOnly', 'en-US'));
    expect(screen.queryByTestId('studio-item-draft-publish')).toBeNull();
  });
});
