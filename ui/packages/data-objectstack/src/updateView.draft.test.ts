/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectStackAdapter } from './index';

/**
 * `updateView` read/write addressing (#4139).
 *
 * ADR-0034 routes a runtime-created view through the per-item DRAFT seam
 * (`createRuntimeMetadata` → `metadataClient.save(..., { mode: 'draft' })`),
 * so a view made from the `+` tab exists ONLY as a draft row until an
 * explicit Publish. `updateView` used to read *and* write the published
 * overlay on both halves: the read 404ed, a `catch {}` labelled
 * "treat missing as create-equivalent" substituted `current = {}`, and the
 * merge degenerated into a `{label, name, object}` partial that the server
 * rejects (422) — while the draft row the UI actually reads back through
 * `?preview=draft` kept the old label. The rename was silently lost.
 *
 * These pins fix the addressing on BOTH halves: whichever row the read
 * resolved is the row the write updates.
 */

/** The canonical ViewItem envelope `viewEnvelope()` stages as a draft. */
const DRAFT_VIEW = {
  name: 'crm_activity.kanban_board',
  object: 'crm_activity',
  viewKind: 'list',
  label: 'Kanban Board',
  config: {
    type: 'kanban',
    columns: ['subject', 'status', 'due_date'],
    kanban: { columns: ['subject', 'status', 'due_date'], groupBy: 'status' },
    data: { provider: 'object', object: 'crm_activity' },
  },
};

interface Harness {
  ds: any;
  /** Published-overlay writes (`client.meta.saveItem`) — the wrong address for a draft. */
  saveItem: ReturnType<typeof vi.fn>;
  /** Draft-addressed writes: `[url, parsedBody]` per `PUT ...?mode=draft`. */
  draftPuts: Array<[string, any]>;
  /** objectstack#36350 — the request headers of each draft-addressed write, in order. */
  draftPutHeaders: Array<Record<string, string>>;
  /** Every metadata URL the adapter fetched, in order. */
  urls: string[];
}

/**
 * Build an adapter whose two metadata addresses answer independently.
 *
 * @param opts.draft      body served at `GET /meta/view/:name?state=draft`
 *                        (`null` → 404, i.e. nothing pending), wrapped in the
 *                        `{type,name,item}` envelope the framework sends for
 *                        draft reads.
 * @param opts.published  what `client.meta.getItem` (the published read) does:
 *                        a body to resolve, or an Error to throw.
 * @param opts.layers     what `GET /meta/view/:name/layers` answers
 *                        (objectstack#35054: the body `updateView` merges onto).
 *                        Defaults to the stored copy of the two reads above,
 *                        which here are the stored rows (no translation in
 *                        play): `draft` the pending draft, `effective` the
 *                        published view.
 */
function makeDS(opts: {
  draft: any | null;
  published: any | Error;
  packages?: Record<string, unknown>;
  layers?: Record<string, unknown>;
  /** objectstack#36350 — the `version` the draft read's envelope carries (`undefined`: none). */
  draftVersion?: string;
  /** objectstack#36350 — the status the draft-addressed write answers (default 200). */
  draftPutStatus?: number;
}): Harness {
  const draftPuts: Array<[string, any]> = [];
  const draftPutHeaders: Array<Record<string, string>> = [];
  const urls: string[] = [];

  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    // The pending-drafts ledger `MetadataClient.getDraft` asks first (objectui#11799).
    if (/\/meta\/_drafts(\?|$)/.test(url)) {
      urls.push(url);
      return json({ drafts: opts.draft == null ? [] : [{ type: 'view', name: opts.draft.name }] });
    }
    if (url.includes('/meta/view/')) {
      urls.push(url);
      if ((init?.method ?? 'GET') === 'PUT') {
        draftPuts.push([url, JSON.parse(String(init?.body ?? '{}'))]);
        draftPutHeaders.push({ ...((init?.headers ?? {}) as Record<string, string>) });
        if (opts.draftPutStatus && opts.draftPutStatus !== 200) {
          return json({ code: 'METADATA_CONFLICT', message: 'draft moved', currentVersion: 'hmac-sha256:moved' }, opts.draftPutStatus);
        }
        return json({ success: true, version: 2 });
      }
      if (/\/layers(\?|$)/.test(url)) {
        const effective = opts.published instanceof Error ? null : opts.published;
        return json(
          opts.layers ?? { code: null, overlay: effective, overlayScope: effective ? 'env' : null, effective, draft: opts.draft ?? null },
        );
      }
      if (url.includes('state=draft')) {
        if (opts.draft == null) return json({ error: 'not found' }, 404);
        // Draft reads answer the `{type,name,item}` envelope (unlike the
        // bare-body published read) — the asymmetry `unwrapDraftBody` exists for.
        return json({
          type: 'view',
          name: opts.draft.name,
          item: opts.draft,
          ...(opts.draftVersion !== undefined ? { version: opts.draftVersion } : {}),
        });
      }
      return json({ error: 'not found' }, 404);
    }
    return json({ success: true, data: { capabilities: {}, routes: {} } });
  });

  const ds: any = new ObjectStackAdapter({ baseUrl: 'http://test.local', fetch: fetchImpl });
  ds.connected = true;
  ds.connectionState = 'connected';
  const saveItem = vi.fn(async () => ({ success: true }));
  ds.client = {
    meta: {
      getItem: vi.fn(async () => {
        if (opts.published instanceof Error) throw opts.published;
        return { item: opts.published };
      }),
      saveItem,
    },
    ...(opts.packages ? { packages: opts.packages } : {}),
  };
  return { ds, saveItem, draftPuts, draftPutHeaders, urls };
}

/** A published read that 404s, decorated the way the SDK client decorates. */
function notFound(): Error {
  return Object.assign(new Error('Metadata item not found'), { httpStatus: 404 });
}

describe('ObjectStackDataSource.updateView — draft addressing (#4139)', () => {
  it('renames a draft-only view by merging onto the DRAFT body and writing the draft back', async () => {
    const { ds, saveItem, draftPuts } = makeDS({ draft: DRAFT_VIEW, published: notFound() });

    await ds.updateView('crm_activity', DRAFT_VIEW.name, { label: 'Pipeline Board' });

    // The write must be draft-addressed — the published overlay is the wrong
    // row, and writing it would publish a view the user never published.
    expect(saveItem).not.toHaveBeenCalled();
    expect(draftPuts).toHaveLength(1);
    const [url, body] = draftPuts[0];
    expect(url).toContain('mode=draft');
    expect(url).toContain(encodeURIComponent(DRAFT_VIEW.name));

    // …and it must carry the FULL merged document, not the
    // `{label, name, object}` partial the create-equivalent path produced.
    expect(body.label).toBe('Pipeline Board');
    expect(body.viewKind).toBe('list');
    expect(body.name).toBe(DRAFT_VIEW.name);
    expect(body.object).toBe('crm_activity');
    expect(body.config).toEqual(DRAFT_VIEW.config);
    // The pre-fix partial had exactly these three keys — pin the shape so a
    // regression cannot pass by carrying the label alone.
    expect(Object.keys(body).sort()).toEqual(
      ['config', 'label', 'name', 'object', 'viewKind'].sort(),
    );
  });

  it('probes the draft BEFORE the published overlay, so a pending draft is never shadowed', async () => {
    // A view with both a published overlay and a pending draft: the edit
    // belongs to the draft. Writing the published row instead would be
    // overwritten at publish time — the rename would vanish on Publish.
    const published = { ...DRAFT_VIEW, label: 'Old Published Label' };
    const { ds, saveItem, draftPuts } = makeDS({ draft: DRAFT_VIEW, published });

    await ds.updateView('crm_activity', DRAFT_VIEW.name, { label: 'Pipeline Board' });

    expect(saveItem).not.toHaveBeenCalled();
    expect(draftPuts).toHaveLength(1);
    expect(draftPuts[0][1].label).toBe('Pipeline Board');
  });

  it('carries the full document for a set-default patch too, not just renames', async () => {
    // `handleSetDefaultView` drives the same read-merge-write cycle with
    // `{isDefault}`, so it degraded into the same partial write (#4139).
    const { ds, draftPuts } = makeDS({ draft: DRAFT_VIEW, published: notFound() });

    await ds.updateView('crm_activity', DRAFT_VIEW.name, { isDefault: true });

    expect(draftPuts).toHaveLength(1);
    const body = draftPuts[0][1];
    expect(body.isDefault).toBe(true);
    expect(body.label).toBe('Kanban Board');
    expect(body.config).toEqual(DRAFT_VIEW.config);
  });

  it('CONTROL — a published view with no pending draft still updates the published overlay', async () => {
    const published = {
      name: 'crm_activity.all',
      object: 'crm_activity',
      viewKind: 'list',
      label: 'All Activities',
      config: { type: 'grid', data: { object: 'crm_activity' } },
    };
    const { ds, saveItem, draftPuts } = makeDS({ draft: null, published });

    await ds.updateView('crm_activity', 'crm_activity.all', { label: 'Everything' });

    // No draft row → the published path is unchanged.
    expect(draftPuts).toHaveLength(0);
    expect(saveItem).toHaveBeenCalledTimes(1);
    const [type, name, body] = saveItem.mock.calls[0];
    expect(type).toBe('view');
    expect(name).toBe('crm_activity.all');
    expect(body.label).toBe('Everything');
    expect(body.viewKind).toBe('list');
    expect(body.config).toEqual(published.config);
  });

  it('surfaces a genuinely-missing view instead of writing a create-equivalent partial', async () => {
    const { ds, saveItem, draftPuts } = makeDS({ draft: null, published: notFound() });

    await expect(
      ds.updateView('crm_activity', 'crm_activity.ghost', { label: 'Nope' }),
    ).rejects.toThrow(/crm_activity\.ghost/);

    // The whole point: no partial write is emitted on the way out.
    expect(saveItem).not.toHaveBeenCalled();
    expect(draftPuts).toHaveLength(0);
  });

  it('surfaces a transport failure on the published read rather than degrading to a partial write', async () => {
    const boom = Object.assign(new Error('Internal Server Error'), { httpStatus: 500 });
    const { ds, saveItem, draftPuts } = makeDS({ draft: null, published: boom });

    await expect(
      ds.updateView('crm_activity', 'crm_activity.all', { label: 'Nope' }),
    ).rejects.toThrow('Internal Server Error');

    expect(saveItem).not.toHaveBeenCalled();
    expect(draftPuts).toHaveLength(0);
  });

  it('surfaces a transport failure on the DRAFT probe rather than falling through to the published row', async () => {
    // A 500 on the draft probe is not "no draft pending" — falling through
    // would write the published overlay while a draft may still shadow it.
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      // The ledger lists the draft, so the strict draft read is sent (objectui#11799).
      if (url.includes('/meta/_drafts')) {
        return new Response(JSON.stringify({ drafts: [{ type: 'view', name: DRAFT_VIEW.name }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/meta/view/') && url.includes('state=draft')) {
        return new Response(JSON.stringify({ error: 'boom' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ success: true, data: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    const ds: any = new ObjectStackAdapter({ baseUrl: 'http://test.local', fetch: fetchImpl });
    ds.connected = true;
    ds.connectionState = 'connected';
    const saveItem = vi.fn(async () => ({ success: true }));
    ds.client = { meta: { getItem: vi.fn(async () => ({ item: DRAFT_VIEW })), saveItem } };

    await expect(
      ds.updateView('crm_activity', DRAFT_VIEW.name, { label: 'Nope' }),
    ).rejects.toThrow();
    expect(saveItem).not.toHaveBeenCalled();
  });
  /**
   * objectui#8181 — the merged draft written back carries no read decorations.
   *
   * The draft-addressed limb READS a served body and WRITES the merge of it
   * straight back, so it is a complete read->edit->write round trip. The
   * framework decorates the read (`_diagnostics` for any type with a
   * registered schema, plus `_draft: true` on the draft branch), and the spec
   * names those keys precisely so they do not go back out: `ViewSchema` and
   * every other closed schema refuse them by name.
   *
   * ⚠️ Today's server absorbs this — `saveMetaItem` strips read decorations on
   * ingress before its own schema gate — so the leak is invisible from the
   * response. That is a mitigation on the far side of the wire, not a reason
   * for this client to put them on it (AGENTS.md #0.1: one strict contract,
   * fixed at the producer). What this pin defends is the body this adapter
   * SENDS.
   */
  it('does not write the framework read decorations back onto the draft', async () => {
    const decorated = {
      ...DRAFT_VIEW,
      _diagnostics: { valid: true, errors: [] },
      _draft: true,
      // ADR-0010 protection carriers ride along and MUST survive: the schemas
      // declare them, and dropping them would lose provenance on every write.
      _provenance: 'package',
      _packageId: 'com.test.crm',
    };
    const { ds, draftPuts } = makeDS({ draft: decorated, published: new Error('unused') });

    const merged = await ds.updateView('crm_activity', DRAFT_VIEW.name, { label: 'Renamed' });

    // CONTROL: the draft limb really ran and really wrote (a published-limb
    // run, or no write at all, would satisfy every absence check below).
    expect(draftPuts).toHaveLength(1);
    const [url, body] = draftPuts[0]!;
    expect(url).toContain('mode=draft');
    expect(body.label).toBe('Renamed');

    // The decorations are not on the wire…
    expect(body).not.toHaveProperty('_diagnostics');
    expect(body).not.toHaveProperty('_draft');
    // …nor in what the caller is handed back to render.
    expect(merged).not.toHaveProperty('_diagnostics');
    expect(merged).not.toHaveProperty('_draft');

    // …and the protection envelope was NOT collateral damage.
    expect(body._provenance).toBe('package');
    expect(body._packageId).toBe('com.test.crm');
  });
});

/**
 * A view a READ-ONLY package ships is written into that package's
 * customization pair, declaring the override (ADR-0146 D11, D2, D3).
 *
 * The published write named no package, and the server closes that write onto
 * a shipped item: `PUT /meta/view/NAME` answers `403 NOT_OVERRIDABLE`, naming
 * the fix ("save it into `BASE.custom` (`?package=`), declaring `overrides:
 * { package, basedOn }`"). Set as Default clears the previous default with
 * `{ isDefault: false }` through this method, so a shipped previous default
 * was never cleared. Measured on a booted showcase: the package-less PUT of
 * `showcase_task.default` is 403; after `POST /packages/com.example.showcase/
 * ensure-customization` (201), the PUT `?package=com.example.showcase.custom`
 * with the declaration is 200, and `GET /meta/view?object=showcase_task`
 * serves the view with `isDefault: false`.
 */
describe('ObjectStackDataSource.updateView — a shipped view is written into its pair', () => {
  const BASE = 'com.example.showcase';
  const PAIR = 'com.example.showcase.custom';
  /** The shipped view as `GET /meta/view/NAME` serves it: the package stamps on the item. */
  const SHIPPED = {
    name: 'showcase_task.default',
    object: 'showcase_task',
    viewKind: 'list',
    label: 'All Tasks',
    isDefault: true,
    config: { type: 'grid', data: { provider: 'object', object: 'showcase_task' } },
    _packageId: BASE,
    _packageVersion: '0.1.0',
    _provenance: 'package',
  };

  /** The two package doors, as `client.packages` answers them. */
  function packageDoors(opts: { writable?: boolean; version?: string | null; ensure?: () => Promise<unknown> } = {}) {
    const get = vi.fn(async (id: string) => ({
      manifest: { id, ...(opts.version === null ? {} : { version: opts.version ?? '0.1.0' }) },
      writable: opts.writable ?? false,
    }));
    const ensureCustomization = vi.fn(
      opts.ensure ??
        (async (id: string) => ({
          basePackageId: id,
          packageId: PAIR,
          namespace: 'showcase_custom',
          dependencyRange: '^0',
          created: true,
          writable: true,
        })),
    );
    return { get, ensureCustomization };
  }

  it('clears a shipped default by writing it into the pair, declaring the override, and nowhere else', async () => {
    const packages = packageDoors();
    const { ds, saveItem, draftPuts } = makeDS({ draft: null, published: SHIPPED, packages });

    await ds.updateView('showcase_task', SHIPPED.name, { isDefault: false });

    expect(packages.get).toHaveBeenCalledWith(BASE);
    expect(packages.ensureCustomization).toHaveBeenCalledWith(BASE);
    expect(draftPuts).toHaveLength(0);
    // ONE write, and it names the pair the ensure door answered.
    expect(saveItem).toHaveBeenCalledTimes(1);
    const [type, name, body, options] = saveItem.mock.calls[0] as unknown as [string, string, any, any];
    expect(type).toBe('view');
    expect(name).toBe(SHIPPED.name);
    expect(options).toEqual({ packageId: PAIR });
    expect(body.overrides).toEqual({ package: BASE, basedOn: '0.1.0' });
    expect(body.isDefault).toBe(false);
    // The whole document goes, not a partial (the pair's row replaces the shipped view).
    expect(body.config).toEqual(SHIPPED.config);
    expect(body.viewKind).toBe('list');
  });

  it('a view already customized keeps the declaration it carries', async () => {
    const packages = packageDoors({ version: '0.2.0' });
    const customized = { ...SHIPPED, overrides: { package: BASE, basedOn: '0.1.0' } };
    const { ds, saveItem } = makeDS({ draft: null, published: customized, packages });

    await ds.updateView('showcase_task', SHIPPED.name, { isDefault: true });

    const [, , body, options] = saveItem.mock.calls[0] as unknown as [string, string, any, any];
    expect(options).toEqual({ packageId: PAIR });
    // `basedOn` is the version the customization was taken from, not today's.
    expect(body.overrides).toEqual({ package: BASE, basedOn: '0.1.0' });
  });

  it('a pin of a shipped view goes through the same seam (`isPinned`)', async () => {
    const packages = packageDoors();
    const { ds, saveItem } = makeDS({ draft: null, published: SHIPPED, packages });

    await ds.updateView('showcase_task', SHIPPED.name, { isPinned: true });

    const [, , body, options] = saveItem.mock.calls[0] as unknown as [string, string, any, any];
    expect(options).toEqual({ packageId: PAIR });
    expect(body.isPinned).toBe(true);
    expect(body.overrides).toEqual({ package: BASE, basedOn: '0.1.0' });
  });

  it('a refused ensure door writes nothing, and the refusal reaches the caller', async () => {
    const walled = Object.assign(new Error('Only the platform operator may ensure a customization package here.'), { status: 403 });
    const packages = packageDoors({ ensure: async () => { throw walled; } });
    const { ds, saveItem, draftPuts } = makeDS({ draft: null, published: SHIPPED, packages });

    await expect(ds.updateView('showcase_task', SHIPPED.name, { isDefault: false })).rejects.toBe(walled);
    expect(saveItem).not.toHaveBeenCalled();
    expect(draftPuts).toHaveLength(0);
  });

  it('a base that records no version is refused before the pair is asked for, and nothing is written', async () => {
    const packages = packageDoors({ version: null });
    const { ds, saveItem } = makeDS({ draft: null, published: SHIPPED, packages });

    await expect(ds.updateView('showcase_task', SHIPPED.name, { isDefault: false })).rejects.toThrow(
      /records no version.*Nothing was written/,
    );
    expect(packages.ensureCustomization).not.toHaveBeenCalled();
    expect(saveItem).not.toHaveBeenCalled();
  });

  it('CONTROL — a view no package ships is written package-less, and no package door is asked', async () => {
    const packages = packageDoors();
    const userView = { name: 'showcase_task.qa_x', object: 'showcase_task', viewKind: 'list', label: 'QA X', config: { type: 'grid' } };
    const { ds, saveItem } = makeDS({ draft: null, published: userView, packages });

    await ds.updateView('showcase_task', userView.name, { isDefault: true });

    expect(packages.get).not.toHaveBeenCalled();
    expect(packages.ensureCustomization).not.toHaveBeenCalled();
    expect(saveItem).toHaveBeenCalledTimes(1);
    // Exactly the three arguments it always had: no package named.
    expect(saveItem.mock.calls[0]).toHaveLength(3);
    const body = (saveItem.mock.calls[0] as unknown as [string, string, any])[2];
    expect(body.isDefault).toBe(true);
    expect(body).not.toHaveProperty('overrides');
  });

  it('CONTROL — a view a WRITABLE package ships is written as before, and no pair is ensured', async () => {
    const packages = packageDoors({ writable: true });
    const { ds, saveItem } = makeDS({ draft: null, published: { ...SHIPPED, _packageId: 'com.acme.mine' }, packages });

    await ds.updateView('showcase_task', SHIPPED.name, { isDefault: false });

    expect(packages.ensureCustomization).not.toHaveBeenCalled();
    expect(saveItem.mock.calls[0]).toHaveLength(3);
  });
});

/**
 * objectstack#35054 (route D) — `updateView` merges onto the view as its author
 * STORED it, never the served (translated) read.
 *
 * Manage views' Pin, Set as Default and Rename go through this method, which
 * writes the merged body back whole. The served reads are translated for the
 * console's locale, and the door stores a body verbatim, so a zh-CN Pin stored
 * the view's label in Chinese (measured live on `showcase_task.qatr_loose`).
 * Here the served reads answer the translated view and the layered read the
 * stored source.
 *
 * Direction, written before the run: with the served bodies merged (the
 * unmodified tree) the first two cases go RED on the label and the controls
 * (`isPinned`, `isDefault`) stay GREEN; the refusals go RED by writing.
 */
describe('ObjectStackDataSource.updateView — the stored view is the base (objectstack#35054)', () => {
  const SOURCE = {
    name: 'showcase_task.qatr_loose',
    object: 'showcase_task',
    viewKind: 'list',
    label: 'QA Loose List',
    config: { type: 'grid', columns: ['name'], data: { provider: 'object', object: 'showcase_task' } },
  };
  const TRANSLATED = { ...SOURCE, label: '游离测试列表' };

  it('a zh-CN Pin of a published view stores the source label, and the pin lands', async () => {
    const { ds, saveItem, draftPuts } = makeDS({
      draft: null,
      published: TRANSLATED,
      layers: { code: null, overlay: SOURCE, overlayScope: 'env', effective: SOURCE, draft: null },
    });

    await ds.updateView('showcase_task', SOURCE.name, { isPinned: true });

    expect(draftPuts).toHaveLength(0);
    expect(saveItem).toHaveBeenCalledTimes(1);
    const body = (saveItem.mock.calls[0] as unknown as [string, string, any])[2];
    expect(body.label).toBe('QA Loose List');
    // Control: the key this write decides.
    expect(body.isPinned).toBe(true);
    expect(body.config).toEqual(SOURCE.config);
  });

  it('a zh-CN Set as Default of a pending draft stores the draft as stored, and the flag lands', async () => {
    const storedDraft = { ...SOURCE, config: { ...SOURCE.config, columns: ['name', 'status'] } };
    const { ds, saveItem, draftPuts } = makeDS({
      draft: { ...storedDraft, label: '游离测试列表' },
      published: TRANSLATED,
      layers: { code: null, overlay: SOURCE, overlayScope: 'env', effective: SOURCE, draft: storedDraft },
    });

    await ds.updateView('showcase_task', SOURCE.name, { isDefault: true });

    expect(saveItem).not.toHaveBeenCalled();
    expect(draftPuts).toHaveLength(1);
    const [url, body] = draftPuts[0]!;
    expect(url).toContain('mode=draft');
    expect(body.label).toBe('QA Loose List');
    expect(body.config.columns).toEqual(['name', 'status']);
    // Control.
    expect(body.isDefault).toBe(true);
  });

  it('a pending draft whose stored copy the layers do not serve is refused, and nothing is written', async () => {
    const { ds, saveItem, draftPuts } = makeDS({
      draft: TRANSLATED,
      published: TRANSLATED,
      // No `draft` key: the layered read served no stored copy of the pending draft.
      layers: { code: null, overlay: SOURCE, overlayScope: 'env', effective: SOURCE },
    });

    await expect(ds.updateView('showcase_task', SOURCE.name, { isPinned: true })).rejects.toThrow(
      /pending draft whose stored copy was not served.*Nothing was written/,
    );
    expect(saveItem).not.toHaveBeenCalled();
    expect(draftPuts).toHaveLength(0);
  });

  it('a published view with nothing stored to read is refused, not written from the served copy', async () => {
    const { ds, saveItem, draftPuts } = makeDS({
      draft: null,
      published: TRANSLATED,
      layers: { code: null, overlay: null, overlayScope: null, effective: null, draft: null },
    });

    await expect(ds.updateView('showcase_task', SOURCE.name, { isPinned: true })).rejects.toThrow(
      /no stored body to read.*Nothing was written/,
    );
    expect(saveItem).not.toHaveBeenCalled();
    expect(draftPuts).toHaveLength(0);
  });
});

/**
 * objectstack#36350 (ruling 7168616260) — the draft branch writes pinned to the
 * draft it read. A draft write by someone else landing between this read and
 * this write (another author, or "Save to this view" in flight between its
 * draft write and its publish) is refused `409 METADATA_CONFLICT` by the save
 * door instead of being merged over: the edit never lands on a body it did not
 * read. The read that pins is the strict draft read (`getDraft`, whose envelope
 * carries `version`), taken before the layered read the body is merged from.
 */
describe('ObjectStackDataSource.updateView — the draft write is pinned to the draft it read (objectstack#36350)', () => {
  it('pins `If-Match` to the draft read\'s version, read before the layers', async () => {
    const { ds, draftPuts, draftPutHeaders, urls } = makeDS({
      draft: DRAFT_VIEW,
      published: notFound(),
      draftVersion: 'hmac-sha256:draft-v1',
    });

    await ds.updateView('crm_activity', DRAFT_VIEW.name, { label: 'Pipeline Board' });

    expect(draftPuts).toHaveLength(1);
    expect(draftPutHeaders[0]['If-Match']).toBe('hmac-sha256:draft-v1');
    expect(draftPutHeaders[0]).not.toHaveProperty('If-None-Match');
    // The version is read first: a write landing between the two reads leaves
    // the pin older than the body, so the write is refused rather than merged.
    const draftRead = urls.findIndex((u) => u.includes('state=draft'));
    const layersRead = urls.findIndex((u) => /\/layers(\?|$)/.test(u));
    expect(draftRead).toBeGreaterThanOrEqual(0);
    expect(layersRead).toBeGreaterThan(draftRead);
  });

  it('a draft that appeared after the read saw none is pinned "no draft" (`If-None-Match: *`)', async () => {
    const { ds, draftPutHeaders } = makeDS({
      draft: null,
      published: notFound(),
      // The layered read, sent after, sees a draft the strict read did not.
      layers: { code: null, overlay: null, overlayScope: null, effective: null, draft: DRAFT_VIEW },
    });

    await ds.updateView('crm_activity', DRAFT_VIEW.name, { label: 'Pipeline Board' });

    expect(draftPutHeaders).toHaveLength(1);
    expect(draftPutHeaders[0]['If-None-Match']).toBe('*');
    expect(draftPutHeaders[0]).not.toHaveProperty('If-Match');
  });

  it('a moved draft is refused 409 and the refusal reaches the caller', async () => {
    const { ds, draftPuts } = makeDS({
      draft: DRAFT_VIEW,
      published: notFound(),
      draftVersion: 'hmac-sha256:draft-v1',
      draftPutStatus: 409,
    });

    const refusal = await ds.updateView('crm_activity', DRAFT_VIEW.name, { label: 'Pipeline Board' }).then(
      () => null,
      (err: unknown) => err,
    );
    expect(draftPuts).toHaveLength(1);
    expect((refusal as { status?: number } | null)?.status).toBe(409);
  });

  it('CONTROL — a draft read that serves no version pins nothing, as before', async () => {
    const { ds, draftPutHeaders } = makeDS({ draft: DRAFT_VIEW, published: notFound() });

    await ds.updateView('crm_activity', DRAFT_VIEW.name, { label: 'Pipeline Board' });

    expect(draftPutHeaders).toHaveLength(1);
    expect(draftPutHeaders[0]).not.toHaveProperty('If-Match');
    expect(draftPutHeaders[0]).not.toHaveProperty('If-None-Match');
  });
});
