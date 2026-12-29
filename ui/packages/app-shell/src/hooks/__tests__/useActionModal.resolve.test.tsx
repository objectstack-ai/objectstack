/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A `type: 'modal'` action's `target` names a PAGE, and only a page
 * (maintainer ruling on objectstack#6739, 2026-08-09).
 *
 * Origin (framework#3530 — "Console: modal-typed actions resolve `target` as an
 * object"): the console read the target as an OBJECT name and opened a create
 * form for it. That issued `GET /meta/object/<page>`, which 400s, so the modal
 * body was replaced with ModalForm's "Error loading form — Bad Request" and the
 * action never completed. The first fix made resolution page-FIRST, keeping an
 * object fallback behind it.
 *
 * That fallback is now RETIRED. The spec TSDoc, the published docs and
 * `defineStack`'s cross-reference walk all say a modal target is a page, and the
 * walk rejects a registered modal action targeting a non-page — so resolving one
 * anyway made the runtime serve what the build gate refuses. Opening an object's
 * form from an action is `type: 'form'`, validated end-to-end.
 *
 * These pin the resolution CONTRACT: a page resolves, anything else is REFUSED
 * with a diagnostic naming the target and pointing at `type: 'form'`. The pure
 * normalization step is covered separately in `useActionModal.test.ts`.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup, render, screen, within } from '@testing-library/react';
import React from 'react';
// The first load of this module is paid here, during collection, and not inside a case's clock.
import '@objectstack/formula/eval-permissions';
import { ActionProvider, MetadataCtx } from '@object-ui/react';
import { PageTitleHostContext } from '@object-ui/components';
import { I18nProvider } from '@object-ui/i18n';
import { useActionModal } from '../useActionModal';

const LOG_CALL_PAGE = { name: 'log_call', type: 'utility', label: 'Log a Call' };
const CONTACT_OBJECT = { name: 'contact', label: 'Contact', fields: {} };

/**
 * Stand-in metadata context. `getItem(type, name)` is the ONLY lookup the
 * resolver may use — reading the whole `pages` list would eagerly load a lazy
 * metadata type at the console root, which is what `getItem` exists to avoid.
 */
function makeWrapper(items: Record<string, any[]>) {
  const getItem = vi.fn(async (type: string, name: string) =>
    (items[type] ?? []).find((i) => i.name === name) ?? null);
  const value: any = {
    apps: [], objects: items.object ?? [], dashboards: [], reports: [], pages: [],
    loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
    getItem,
    getItemsByType: () => [],
    getTypeStatus: () => 'ready',
  };
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <MetadataCtx.Provider value={value}>{children}</MetadataCtx.Provider>
  );
  return { wrapper, getItem };
}

beforeEach(() => vi.clearAllMocks());

describe('useActionModal — a modal target names a page, only (objectstack#6739)', () => {
  it('resolves a string target to the PAGE of that name, never GET /meta/object', async () => {
    const { wrapper, getItem } = makeWrapper({ page: [LOG_CALL_PAGE] });
    const { result } = renderHook(() => useActionModal(), { wrapper });

    let d: any;
    await act(async () => { d = await result.current.resolveModalTarget('log_call'); });

    // Rendered as page CONTENT (same shape PageView feeds SchemaRenderer),
    // not as an object form.
    expect(d.content).toMatchObject({ name: 'log_call', type: 'utility' });
    expect(d.objectName).toBeUndefined();
    expect(d.title).toBe('Log a Call');

    // The object lookup that produced the 400 must never happen.
    expect(getItem).toHaveBeenCalledWith('page', 'log_call');
    expect(getItem).not.toHaveBeenCalledWith('object', 'log_call');
  });

  it('REFUSES a target that names an existing object but no page', async () => {
    // Replaces the old "falls back to an object create form" case, which pinned
    // exactly the limb being deleted. The object is deliberately PRESENT in the
    // metadata: a refusal against an empty object list would pass vacuously,
    // proving only that nothing was found rather than that nothing was looked
    // for. `contact` is a real object here and is still refused.
    const { wrapper, getItem } = makeWrapper({ page: [], object: [CONTACT_OBJECT] });
    const { result } = renderHook(() => useActionModal(), { wrapper });

    let d: any;
    await act(async () => { d = await result.current.resolveModalTarget('contact'); });

    expect(d).toBeNull();
    expect(getItem).toHaveBeenCalledWith('page', 'contact');
    expect(getItem).not.toHaveBeenCalledWith('object', 'contact');
  });

  it('resolves a page whose name happens to carry a create_ prefix', async () => {
    // A prefixed name is an ordinary page name. Asserting the object is never
    // consulted is what keeps this non-vacuous now that the fallback is gone:
    // without it, "the page won" would be true by default.
    const { wrapper, getItem } = makeWrapper({
      page: [{ name: 'create_opportunity', type: 'utility', label: 'New Opportunity' }],
      object: [{ name: 'opportunity' }],
    });
    const { result } = renderHook(() => useActionModal(), { wrapper });

    let d: any;
    await act(async () => { d = await result.current.resolveModalTarget('create_opportunity'); });

    expect(d.content).toMatchObject({ name: 'create_opportunity' });
    expect(d.objectName).toBeUndefined();
    expect(getItem).not.toHaveBeenCalledWith('object', 'opportunity');
    expect(getItem).not.toHaveBeenCalledWith('object', 'create_opportunity');
  });

  it('REFUSES a create_ prefixed target with no page — the prefix is not special', async () => {
    // Replaces "still honors the create_ prefix when no page owns the name".
    // The ruling declined the middle shape (keep the prefix, reject bare object
    // names), so this must be judged EXACTLY like the bare-object-name case
    // above: same refusal, and the `opportunity` object it would have been
    // parsed into is never asked for even though it exists.
    const { wrapper, getItem } = makeWrapper({ page: [], object: [{ name: 'opportunity' }] });
    const { result } = renderHook(() => useActionModal(), { wrapper });

    let d: any;
    await act(async () => { d = await result.current.resolveModalTarget('create_opportunity'); });

    expect(d).toBeNull();
    expect(getItem).not.toHaveBeenCalledWith('object', 'opportunity');
  });

  it('returns null when the target names no page at all', async () => {
    const { wrapper } = makeWrapper({ page: [], object: [] });
    const { result } = renderHook(() => useActionModal(), { wrapper });

    let d: any;
    await act(async () => { d = await result.current.resolveModalTarget('schedule_followup'); });
    expect(d).toBeNull();
  });

  it('passes an explicit { objectName, mode } descriptor through without lookups', async () => {
    // The lookup field's inline "create the referenced record" path
    // (`@object-ui/fields`' LookupField). UNAFFECTED by the retirement: the
    // object identity comes from the field's `referenceTo` in a fully-formed
    // descriptor, not from parsing an action's string target.
    const { wrapper, getItem } = makeWrapper({ page: [], object: [] });
    const { result } = renderHook(() => useActionModal(), { wrapper });

    let d: any;
    await act(async () => {
      d = await result.current.resolveModalTarget({ objectName: 'customers', mode: 'create' });
    });

    expect(d).toMatchObject({ objectName: 'customers', mode: 'create' });
    expect(getItem).not.toHaveBeenCalled();
  });

  it('modalHandler names the refused target and points at type: form', async () => {
    const { wrapper } = makeWrapper({ page: [], object: [CONTACT_OBJECT] });
    const { result } = renderHook(() => useActionModal(), { wrapper });

    // Assert the REFUSAL before invoking `modalHandler`. If the object fallback
    // ever comes back, `contact` resolves, `modalHandler` opens the dialog and
    // returns a promise that settles only when the dialog CLOSES — so this test
    // would hang to the suite timeout instead of failing, and the hung state
    // leaks into the next test in this file. Verified against the restored
    // fallback: the timeout cascaded a spurious failure onto the neighbour.
    // This line makes the regression fail fast, loudly, and locally.
    let d: any;
    await act(async () => { d = await result.current.resolveModalTarget('contact'); });
    expect(d).toBeNull();

    let r: any;
    await act(async () => { r = await result.current.modalHandler('contact'); });

    expect(r.success).toBe(false);
    // The diagnostic has to be actionable on its own: which target was refused,
    // and what to author instead.
    expect(r.error).toContain('contact');
    expect(r.error).toContain("type: 'form'");
  });

  it('modalHandler reports a missing target distinctly from a refused one', async () => {
    const { wrapper } = makeWrapper({ page: [], object: [] });
    const { result } = renderHook(() => useActionModal(), { wrapper });

    let r: any;
    await act(async () => { r = await result.current.modalHandler(''); });

    expect(r.success).toBe(false);
    expect(r.error).toBe('Modal action has no target to open.');
  });
});

/**
 * objectstack#45856 — the container draws the page's title, so the page says it
 * nowhere below. A container with no title of its own leaves it to the page.
 */
describe('useActionModal — a page opened from an action shows its title once (objectstack#45856)', () => {
  const BODY = 'Pick the new owner';
  // The react tier is off here, so this page's body is the tier's notice. The
  // title is the page frame's, drawn the same with the tier on or off.
  const TIER_OFF = 'React pages are disabled on this deployment';
  const react = { name: 'handover', label: 'Hand over', kind: 'react', regions: [], source: 'function Page() { return null; }' };
  const html = { name: 'handover', label: 'Hand over', kind: 'html', regions: [], source: `<flex><p>${BODY}</p></flex>` };
  const full = {
    name: 'handover', label: 'Hand over', kind: 'full',
    regions: [{ name: 'main', components: [{ type: 'element:text', properties: { content: BODY } }] }],
  };

  afterEach(cleanup);

  /** The page behind its action, opened by the real handler. `hostDrawsTitle`: what the page behind the dialog was told. */
  async function openPage(page: Record<string, unknown>, target: unknown, hostDrawsTitle = false) {
    const { wrapper: Metadata } = makeWrapper({ page: [page] });
    let open!: (schema: unknown) => Promise<unknown>;
    function Host() {
      const { modalHandler, modalElement } = useActionModal();
      React.useEffect(() => { open = modalHandler; }, [modalHandler]);
      return <ActionProvider>{modalElement}</ActionProvider>;
    }
    render(
      <Metadata>
        <PageTitleHostContext.Provider value={hostDrawsTitle}><Host /></PageTitleHostContext.Provider>
      </Metadata>,
    );
    await act(async () => { void open(target); });
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText(page.kind === 'react' ? TIER_OFF : BODY);
    return dialog.getAllByRole('heading', { name: 'Hand over' }).map((h) => h.tagName);
  }

  it.each([
    ['a react page', { ...react, type: 'app' }],
    ['a react page with no type', react],
    ['an html page', { ...html, type: 'app' }],
    ['an ordinary page', { ...full, type: 'app' }],
  ])('%s, by its name, as an action opens it: the dialog title alone', async (_case, page) => {
    expect(await openPage(page, 'handover')).toEqual(['H2']);
  });

  it.each(['center', 'fullscreen', 'side', 'bottom'])('placement %s: the container draws the one title', async (placement) => {
    expect(await openPage({ ...react, type: 'app' }, { targetName: 'handover', placement })).toEqual(['H2']);
  });

  it.each(['center', 'side', 'bottom'])('placement %s with no title of its own: the page draws it', async (placement) => {
    expect(await openPage({ ...react, type: 'app' }, { targetName: 'handover', placement, title: '' }, true)).toEqual(['H1']);
  });
});

/**
 * objectstack#39768: the dialog handed the page over with its kind in `type`
 * alone, so `PageRenderer` drew an app, home or utility page as a record page:
 * the record width, and no description anywhere.
 */
describe('useActionModal — a page in a dialog is drawn as its own kind (objectstack#39768)', () => {
  const BODY = 'Pick the new owner';
  const page = (extra: Record<string, unknown>) => ({
    name: 'handover', label: 'Hand over', description: 'Give this account to a colleague',
    regions: [{ name: 'main', components: [{ type: 'element:text', properties: { content: BODY } }] }],
    ...extra,
  });

  afterEach(cleanup);

  async function open(item: Record<string, unknown>, target: unknown = 'handover') {
    const { wrapper: Metadata } = makeWrapper({ page: [item] });
    let run!: (schema: unknown) => Promise<unknown>;
    function Host() {
      const { modalHandler, modalElement } = useActionModal();
      React.useEffect(() => { run = modalHandler; }, [modalHandler]);
      return <ActionProvider>{modalElement}</ActionProvider>;
    }
    render(<Metadata><Host /></Metadata>);
    await act(async () => { void run(target); });
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText(BODY);
    return dialog;
  }
  const kindOf = (dialog: HTMLElement) => dialog.querySelector('[data-page-type]')?.getAttribute('data-page-type');

  it.each(['app', 'home', 'utility'])('an `%s` page: its own layout, and its description once, under the title', async (type) => {
    const dialog = await open(page({ type }));
    expect(kindOf(dialog)).toBe(type);
    expect(within(dialog).getAllByText('Give this account to a colleague')).toHaveLength(1);
    expect(dialog.getAttribute('aria-describedby')).toBe(within(dialog).getByText('Give this account to a colleague').id);
  });

  it('a description written per language is drawn in the reader\'s', async () => {
    const dialog = await open(page({ type: 'home', description: { en: 'Written in English', 'zh-CN': '中文说明' } }));
    expect(within(dialog).getByText('Written in English')).toBeTruthy();
  });

  it('a description the action passes wins over the page\'s', async () => {
    const dialog = await open(page({ type: 'utility' }), { targetName: 'handover', description: 'From the action' });
    expect(within(dialog).getByText('From the action')).toBeTruthy();
    expect(within(dialog).queryByText('Give this account to a colleague')).toBeNull();
  });

  it.each([['record', { type: 'record' }], ['no', {}]])('control: a page of %s type stays a record page, with no description', async (_kind, extra) => {
    const dialog = await open(page(extra));
    expect(kindOf(dialog)).toBe('record');
    expect(within(dialog).queryByText('Give this account to a colleague')).toBeNull();
  });
});

/**
 * objectstack#46385: a title may be written as a map of languages. Each
 * container drew it as it was, which React refuses, so an error stood in place
 * of the page.
 */
describe('useActionModal: a title written per language (objectstack#46385)', () => {
  const BODY = 'Scan the first box';
  const LABEL = { en: 'Receive goods', 'zh-CN': '收货' };
  const page = (label: unknown) => ({
    name: 'receive', type: 'utility', label,
    regions: [{ name: 'main', components: [{ type: 'element:text', properties: { content: BODY } }] }],
  });

  afterEach(cleanup);

  async function open(target: unknown, { language = 'zh', label = LABEL as unknown } = {}) {
    const { wrapper: Metadata } = makeWrapper({ page: [page(label)] });
    let run!: (schema: unknown) => Promise<unknown>;
    function Host() {
      const { modalHandler, modalElement } = useActionModal();
      React.useEffect(() => { run = modalHandler; }, [modalHandler]);
      return <ActionProvider>{modalElement}</ActionProvider>;
    }
    render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
        <Metadata><Host /></Metadata>
      </I18nProvider>,
    );
    await act(async () => { void run(target); });
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText(BODY);
    return dialog;
  }
  const titles = (dialog: HTMLElement) => within(dialog).getAllByRole('heading').map((h) => h.textContent);

  describe.each(['center', 'fullscreen', 'side', 'bottom'])('placement %s', (placement) => {
    it('the page\'s label is drawn in the reader\'s language, and names the container', async () => {
      const dialog = await open({ targetName: 'receive', placement });
      expect(titles(dialog)).toEqual(['收货']);
      expect(dialog).toHaveAccessibleName('收货');
    });

    it('a title and a description the action passes are drawn the same way', async () => {
      const dialog = await open({
        targetName: 'receive', placement,
        title: { en: 'Receive at the dock', 'zh-CN': '月台收货' },
        description: { en: 'One box at a time', 'zh-CN': '一次一箱' },
      });
      expect(titles(dialog)).toEqual(['月台收货']);
      expect(dialog).toHaveAccessibleDescription('一次一箱');
    });
  });

  it('a string target, as a stored action carries it, opens the same page', async () => {
    expect(titles(await open('receive'))).toEqual(['收货']);
  });

  it('a language the map does not hold falls back to English', async () => {
    expect(titles(await open('receive', { language: 'fr' }))).toEqual(['Receive goods']);
  });

  it('a title over content the action brings itself is drawn in the reader\'s language', async () => {
    const dialog = await open({ title: LABEL, content: page('Not the title') });
    expect(titles(dialog)).toEqual(['收货']);
  });

  it('a map that holds no text leaves the title to the page', async () => {
    const { wrapper } = makeWrapper({ page: [page(LABEL)] });
    const { result } = renderHook(() => useActionModal(), { wrapper });
    let d: any;
    await act(async () => { d = await result.current.resolveModalTarget({ targetName: 'receive', title: {} }); });
    expect(d.title).toBe('Receive goods');
  });
});
