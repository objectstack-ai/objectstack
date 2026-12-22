// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41280] The permission-set write module, against a fake MetadataClient: the
 * body an edit starts from is the AUTHORED set (the untranslated layered read),
 * a pending draft is reported and never written over, every draft save carries
 * the first-write pin, the publish carries the published pin, a create is a
 * create, a refused publish takes back only this write's own draft, and a
 * delete goes to the set's package.
 */

import { describe, expect, it, vi } from 'vitest';
import { deleteSet, readSetForWrite, writeSetLive } from './permissionSetWrites';
import { emitSaveAdvisories, type TranslateFn } from '../../../providers/saveAdvisoryToast';

const PKG = 'com.example.app.custom';

function layers(over: Record<string, unknown> = {}) {
  return {
    code: null,
    overlay: { name: 'south', label: 'South (authored)', objects: { a: { allowRead: true } } },
    overlayScope: 'package',
    effective: { name: 'south', label: 'South (authored)', objects: { a: { allowRead: true } } },
    overlayVersion: 'v-pub',
    draft: null,
    ...over,
  };
}

describe('[#41280] readSetForWrite', () => {
  it('starts from the authored set and the published pin, never the served (translated) item', async () => {
    const client = { layered: vi.fn(async () => layers()), get: vi.fn(async () => ({ name: 'south', label: '华南（译文）' })) };
    const read = await readSetForWrite(client as never, 'south', PKG);
    expect(client.layered).toHaveBeenCalledWith('permission', 'south', { packageId: PKG });
    expect(client.get).not.toHaveBeenCalled();
    expect(read).not.toBeNull();
    expect(read!.body.label).toBe('South (authored)');
    expect(read!.pin).toEqual({ ifMatch: 'v-pub' });
    expect(read!.pendingDraft).toBe(false);
  });

  it('reports a pending draft', async () => {
    const client = { layered: vi.fn(async () => layers({ draft: { name: 'south', label: 'South (someone else)' } })) };
    const read = await readSetForWrite(client as never, 'south', PKG);
    expect(read!.pendingDraft).toBe(true);
  });

  it('answers null when no layer holds the set', async () => {
    const client = { layered: vi.fn(async () => layers({ overlay: null, effective: null, code: null, overlayVersion: null })) };
    expect(await readSetForWrite(client as never, 'south', PKG)).toBeNull();
  });
});

function writeClient(over: Record<string, unknown> = {}) {
  return {
    save: vi.fn(async () => ({ success: true, version: 'v-draft', state: 'draft' })),
    publish: vi.fn(async () => ({ success: true })),
    reset: vi.fn(async () => ({ success: true })),
    getDraft: vi.fn(async () => null),
    ...over,
  };
}

describe('[#41280] writeSetLive', () => {
  it('an edit saves a draft with the first-write pin, then publishes with the published pin', async () => {
    const client = writeClient();
    const body = { name: 'south', label: 'South (authored)' };
    const outcome = await writeSetLive(client as never, { name: 'south', packageId: PKG, body, pin: { ifMatch: 'v-pub' } });
    expect(outcome).toEqual({ kind: 'published' });
    expect(client.save).toHaveBeenCalledWith('permission', 'south', body, { mode: 'draft', packageId: PKG, ifNoneMatch: '*' });
    expect(client.publish).toHaveBeenCalledTimes(1);
    const [type, name, options] = client.publish.mock.calls[0] as unknown as [string, string, Record<string, unknown>];
    expect([type, name]).toEqual(['permission', 'south']);
    expect(options).toMatchObject({ packageId: PKG, ifMatch: 'v-pub', draftVersion: 'v-draft' });
  });

  it('a draft that appeared since the read refuses the save, and nothing is published', async () => {
    const conflict = Object.assign(new Error('conflict'), { status: 409, code: 'METADATA_CONFLICT' });
    const client = writeClient({ save: vi.fn(async () => { throw conflict; }) });
    const outcome = await writeSetLive(client as never, { name: 'south', packageId: PKG, body: {}, pin: { ifMatch: 'v-pub' } });
    expect(outcome).toEqual({ kind: 'refused', error: conflict });
    expect(client.publish).not.toHaveBeenCalled();
    expect(client.reset).not.toHaveBeenCalled();
  });

  it('a create is a create: first-write pin and createOnly', async () => {
    const client = writeClient();
    await writeSetLive(client as never, { name: 'south', packageId: PKG, body: { name: 'south' }, create: true });
    expect(client.save).toHaveBeenCalledWith('permission', 'south', { name: 'south' }, {
      mode: 'draft',
      packageId: PKG,
      ifNoneMatch: '*',
      createOnly: true,
    });
  });

  it('a refused publish takes back only the draft this write made', async () => {
    const refused = Object.assign(new Error('nope'), { status: 403, code: 'FORBIDDEN' });
    const client = writeClient({ publish: vi.fn(async () => { throw refused; }) });
    const outcome = await writeSetLive(client as never, { name: 'south', packageId: PKG, body: {}, pin: { ifMatch: 'v-pub' } });
    expect(outcome.kind).toBe('refused');
    expect(client.reset).toHaveBeenCalledWith('permission', 'south', { state: 'draft', packageId: PKG, ifMatch: 'v-draft' });
  });
});

describe('[#41280] deleteSet', () => {
  it('deletes at the set\'s package', async () => {
    const client = { reset: vi.fn(async () => ({ success: true })) };
    expect(await deleteSet(client as never, 'south', PKG)).toEqual({ kind: 'published' });
    expect(client.reset).toHaveBeenCalledWith('permission', 'south', { packageId: PKG });
  });
});

describe('[objectstack#42683] writeSetLive holds the draft\'s advisory toast until the publish answers', () => {
  const newSink = () => ({ warning: vi.fn<(title: string, options?: { description?: string; duration?: number }) => void>() });
  const FINDING = { severity: 'warning' as const, rule: 'hierarchy-scope-capability-required', path: 'objects.a.readScope', where: 'permission set "south"', message: 'no hierarchy resolver', hint: 'set readScope to own or org' };
  const t = ((key: string, options?: Record<string, unknown>) => {
    let out = String(options?.defaultValue ?? key);
    for (const [k, v] of Object.entries(options ?? {})) out = out.split(`{{${k}}}`).join(String(v));
    return out;
  }) as TranslateFn;
  // The adapter's listener: the draft save's 200 raises a save-door advisory event as it returns.
  function advisingClient(sink: ReturnType<typeof newSink>, over: Record<string, unknown> = {}) {
    return writeClient({
      save: vi.fn(async (type: string, name: string) => {
        emitSaveAdvisories({ type, name, door: 'save', mode: 'draft', advisories: [FINDING] }, t, sink);
        return { success: true, version: 'v-draft', state: 'draft' };
      }),
      ...over,
    });
  }

  it('a refused publish raises no "Saved" toast over the dialog\'s refusal', async () => {
    const sink = newSink();
    const refused = Object.assign(new Error('refused'), { status: 422, code: 'VALIDATION_FAILED' });
    const client = advisingClient(sink, { publish: vi.fn(async () => { throw refused; }) });
    const outcome = await writeSetLive(client as never, { name: 'south', packageId: PKG, body: {}, pin: { ifMatch: 'v-pub' } });
    expect(outcome).toEqual({ kind: 'refused', error: refused });
    expect(sink.warning).not.toHaveBeenCalled();
  });

  it('a publish that lands tells the findings once, as "Published"', async () => {
    const sink = newSink();
    const outcome = await writeSetLive(advisingClient(sink) as never, { name: 'south', packageId: PKG, body: {}, pin: { ifMatch: 'v-pub' } });
    expect(outcome).toEqual({ kind: 'published' });
    expect(sink.warning).toHaveBeenCalledTimes(1);
    expect(sink.warning.mock.calls[0][0]).toMatch(/^Published/);
  });
});
