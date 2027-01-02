// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D5] Rule 11 of the draft-version guard (`DraftConflictDialog.tsx`):
 * a Save of a buffer whose published document the guard was given is put
 * together with what went live since, before its draft is written.
 */

import { describe, expect, it, vi } from 'vitest';
import '@objectstack/metadata-core';
import { DraftVersionGuard, heldDraftVersionOf, loadDraftPinSchemas, publishedBasis, publishedPinOf, type DraftConflictChoice, type DraftPin, type PublishedBasis } from './draftVersionGuard';
import type { ClashAnswer } from './liveMerge';
import { publishSavedItem } from '../studio-design/studioSaveBar';
import { draftPublishDoor } from '../__tests__/draftPublishDoor-37440';

type Doc = Record<string, unknown>;

const schemas = await loadDraftPinSchemas();
const PKG = 'com.acme.leave';
const AT = ['object', 'leave'] as const;
const READ: Doc = { name: 'leave', label: 'Leave', fields: { days: { label: 'Days' } } };
const MINE: Doc = { ...READ, label: 'Absence' };
/** What an `os push` of the AI changes meanwhile: one more field. */
const MORE: Doc = { fields: { days: { label: 'Days' }, more: { label: 'More' } } };
const NO_DRAFT: DraftPin = { ifNoneMatch: '*' };

/** An editor that has the item open: its guard, and its Save, the draft and then that draft's publish. */
async function openEditor(...answers: Array<DraftConflictChoice | ClashAnswer>) {
  return open({}, answers);
}

/** `basis`: what the editor says about its saves. */
async function open(basis: Pick<PublishedBasis, 'savesDrafts'>, answers: Array<DraftConflictChoice | ClashAnswer>) {
  const door = draftPublishDoor();
  const opened = door.seedLive(...AT, PKG, READ);
  const answer = async () => answers.shift() ?? 'cancel';
  const ask = vi.fn(answer as () => Promise<DraftConflictChoice>);
  const askClash = vi.fn(answer as () => Promise<ClashAnswer>);
  const cameIn = vi.fn();
  const guard = new DraftVersionGuard({
    client: () => door.metadataClient,
    ask,
    askClash,
    cameIn,
    reload: vi.fn(),
    notSaved: ({ layer = 'draft' }) => new Error(`not saved: ${layer}`),
  });
  const readLayers = () => door.client.layered(...AT, { packageId: PKG }) as Promise<{ effective: Doc }>;
  /** The page reads the item, with no draft of it pending. */
  const load = async () => {
    const layers = await readLayers();
    guard.recordRead(...AT, PKG, NO_DRAFT);
    guard.recordPublished(...AT, PKG, publishedPinOf(schemas, layers), { ...publishedBasis(layers, (l) => l.effective, readLayers), ...basis });
  };
  await load();
  door.calls.length = 0;
  return {
    door,
    guard,
    load,
    opened,
    ask,
    askClash,
    cameIn,
    live: () => door.liveOf(...AT, PKG),
    /** Somebody else publishes `change` of what is live. */
    push: (change: Doc) => door.seedLive(...AT, PKG, { ...(door.liveOf(...AT, PKG) as Doc), ...change }),
    /** What happens right after the next draft is written, before its publish. */
    afterDraft(then: () => unknown): void {
      const write = door.client.save;
      door.client.save = async (...args) => {
        const receipt = await write(...args);
        door.client.save = write;
        await then();
        return receipt;
      };
    },
    async save(buffer: Doc): Promise<void> {
      await guard.save(...AT, buffer, { mode: 'draft', packageId: PKG });
      const item = { type: AT[0], name: AT[1], packageId: PKG, draftVersion: heldDraftVersionOf(guard)(...AT, PKG) };
      const live = await publishSavedItem(door.metadataClient, item, false, guard.publish);
      if (live.ok || live.draftDiscarded) guard.recordRead(...AT, PKG, NO_DRAFT);
      if (!live.ok && 'error' in live) throw live.error;
    },
    calls: () => door.calls.map(([call]) => call),
    publishPins: () => door.calls.filter(([call]) => call === 'publish').map(([, , , options]) => options.ifMatch),
  };
}

describe('DraftVersionGuard — a Save holds what went live since its buffer was read (ADR-0171 D5, rule 11)', () => {
  it('each side changed another place: the draft carries both, its publish is pinned to what it was put together with', async () => {
    const editor = await openEditor();
    const pushed = editor.push(MORE);
    await editor.save(MINE);
    expect(editor.live()).toEqual({ ...MINE, ...MORE });
    expect(editor.publishPins()).toEqual([pushed]);
    expect(editor.cameIn.mock.calls).toEqual([['object', MINE, { ...MINE, ...MORE }]]);
    expect([editor.ask, editor.askClash].map((fn) => fn.mock.calls.length)).toEqual([0, 0]);
  });

  it('nothing went live since: the buffer goes as it is, and the editor\'s own last Save is nothing from elsewhere', async () => {
    const editor = await openEditor();
    await editor.save(MINE);
    expect(editor.live()).toBe(MINE);
    const first = editor.publishPins();
    await editor.save({ ...MINE, label: 'Absences' });
    expect(editor.live()).toEqual({ ...MINE, label: 'Absences' });
    expect(first).toEqual([editor.opened]);
    expect(editor.publishPins()[1]).not.toBe(editor.opened);
    expect(editor.cameIn).not.toHaveBeenCalled();
    expect([editor.ask, editor.askClash].map((fn) => fn.mock.calls.length)).toEqual([0, 0]);
  });

  it('one place changed by both: asked before anything is written, and each answer is taken', async () => {
    const editor = await openEditor('cancel', 'theirs', 'ours');
    editor.push({ ...MORE, label: 'Time off' });
    const live = editor.live();
    await expect(editor.save(MINE)).rejects.toThrow('not saved: published');
    expect(editor.askClash).toHaveBeenCalledExactlyOnceWith({
      type: 'object',
      name: 'leave',
      ours: { ...MINE, ...MORE },
      theirs: { ...READ, ...MORE, label: 'Time off' },
    });
    expect(editor.calls()).toEqual(['layered']);
    expect(editor.live()).toBe(live);

    await editor.save(MINE);
    expect(editor.live()).toEqual({ ...READ, ...MORE, label: 'Time off' });

    // The page still holds "Absence": changed again, it meets the "Time off" that the last Save took.
    await editor.save({ ...MINE, label: 'Absences' });
    expect(editor.live()).toEqual({ ...MINE, ...MORE, label: 'Absences' });
  });

  it('says what a Save made live, for what is stored beside the item: as it was taken, and nothing once the next Save is refused', async () => {
    const editor = await openEditor('theirs', 'cancel');
    const live = () => editor.guard.liveBody(...AT, PKG);
    expect(live()).toBeNull();
    editor.push({ ...MORE, label: 'Time off' });
    await editor.save(MINE);
    expect(live()).toEqual({ ...READ, ...MORE, label: 'Time off' });
    await expect(editor.save({ ...MINE, label: 'Absences' })).rejects.toThrow('not saved: published');
    expect(live()).toBeNull();
    for (const install of [editor.load, async () => editor.guard.forget()]) {
      await editor.load();
      await editor.save(MINE);
      expect(live()).toBe(MINE);
      await install();
      expect(live()).toBeNull();
    }
  });

  it('a second Save before the item is read again does not take back what the first one let in', async () => {
    const editor = await openEditor();
    editor.push(MORE);
    await editor.save(MINE);
    await editor.save({ ...MINE, label: 'Absences' });
    expect(editor.live()).toEqual({ ...MINE, ...MORE, label: 'Absences' });
    expect(editor.askClash).not.toHaveBeenCalled();
  });

  it('a draft that could be neither published nor taken back keeps what came in, whatever the next Save writes into it', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const next of [{ ...MINE, label: 'Absences' }, READ]) {
      const editor = await openEditor();
      editor.push(MORE);
      const { publish, reset } = editor.door.client;
      const offline = () => Promise.reject(new Error('offline'));
      Object.assign(editor.door.client, { publish: offline, reset: offline });
      await expect(editor.save(MINE)).rejects.toThrow('offline');
      expect(editor.door.draftOf(...AT, PKG)).toEqual({ ...MINE, ...MORE });

      Object.assign(editor.door.client, { publish, reset });
      await editor.save(next);
      expect(editor.live()).toEqual({ ...next, ...MORE });
      expect(editor.cameIn.mock.calls).toEqual([['object', next, { ...next, ...MORE }]]);
      expect([editor.ask, editor.askClash].map((fn) => fn.mock.calls.length)).toEqual([0, 0]);
    }
    said.mockRestore();
  });

  it('…and is asked about where the next Save changes the same place', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const editor = await openEditor('cancel', 'theirs');
    editor.push(MORE);
    const { publish, reset } = editor.door.client;
    const offline = () => Promise.reject(new Error('offline'));
    Object.assign(editor.door.client, { publish: offline, reset: offline });
    await expect(editor.save(MINE)).rejects.toThrow('offline');
    Object.assign(editor.door.client, { publish, reset });

    const next = { ...MINE, fields: { ...(READ.fields as Doc), more: { label: 'Mine too' } } };
    await expect(editor.save(next)).rejects.toThrow('not saved: published');
    expect(editor.askClash).toHaveBeenCalledExactlyOnceWith({ type: 'object', name: 'leave', ours: next, theirs: { ...MINE, ...MORE } });
    expect(editor.door.draftOf(...AT, PKG)).toEqual({ ...MINE, ...MORE });
    await editor.save(next);
    expect(editor.live()).toEqual({ ...MINE, ...MORE });
    said.mockRestore();
  });

  it('published while the draft is being written: the refused publish is sent again with both, and nothing is asked', async () => {
    const editor = await openEditor();
    let pushed = '';
    editor.afterDraft(() => { pushed = editor.push(MORE); });
    await editor.save(MINE);
    expect(editor.live()).toEqual({ ...MINE, ...MORE });
    expect(editor.publishPins()).toEqual([editor.opened, pushed]);
    expect(editor.cameIn.mock.calls).toEqual([['object', MINE, { ...MINE, ...MORE }]]);
    expect([editor.ask, editor.askClash].map((fn) => fn.mock.calls.length)).toEqual([0, 0]);

    await editor.save({ ...MINE, label: 'Absences' });
    expect(editor.live()).toEqual({ ...MINE, ...MORE, label: 'Absences' });
  });

  it('…and a publish that is refused then, for another reason, leaves no draft behind', async () => {
    const editor = await openEditor();
    editor.afterDraft(() => editor.push(MORE));
    const { publish } = editor.door.client;
    let sent = 0;
    editor.door.client.publish = (...args) => (++sent === 1 ? publish(...args) : Promise.reject(new Error('rule')));
    await expect(editor.save(MINE)).rejects.toThrow('rule');
    expect(editor.live()).toEqual({ ...READ, ...MORE });
    expect(editor.door.draftOf(...AT, PKG)).toBeUndefined();
  });

  it('content the server refuses with what came in: that is said with the refusal, whichever write is refused', async () => {
    const rule = Object.assign(new Error('highlightFields[1]: no such field'), { status: 422 });
    const refuse = (editor: Awaited<ReturnType<typeof openEditor>>, door: 'save' | 'publish') => { editor.door.client[door] = () => Promise.reject(rule); };
    const writes = [
      (editor: Awaited<ReturnType<typeof openEditor>>) => { editor.push(MORE); refuse(editor, 'save'); },
      (editor: Awaited<ReturnType<typeof openEditor>>) => { editor.push(MORE); refuse(editor, 'publish'); },
      // Written anew for the publish, and refused at that.
      (editor: Awaited<ReturnType<typeof openEditor>>) => editor.afterDraft(() => { editor.push(MORE); refuse(editor, 'save'); }),
    ];
    for (const write of writes) {
      const editor = await openEditor();
      write(editor);
      await expect(editor.save(MINE)).rejects.toBe(rule);
      expect(editor.cameIn.mock.calls).toEqual([['object', MINE, { ...MINE, ...MORE }, true]]);
      expect(editor.door.draftOf(...AT, PKG)).toBeUndefined();
    }

    const alone = await openEditor();
    refuse(alone, 'publish');
    await expect(alone.save(MINE)).rejects.toBe(rule);
    expect(alone.cameIn).not.toHaveBeenCalled();
  });

  it('a refusal by the pin where nothing else is live: asked about as before, not sent again and again', async () => {
    const editor = await openEditor('cancel');
    const refused = Object.assign(new Error('conflict'), { status: 409, code: 'METADATA_CONFLICT' });
    editor.door.client.publish = vi.fn(() => Promise.reject(refused));
    await expect(editor.save(MINE)).rejects.toThrow('not saved: published');
    expect(editor.door.client.publish).toHaveBeenCalledTimes(1);
    expect(editor.ask).toHaveBeenCalledTimes(1);
  });

  it('the same place changed by both while the draft is being written: asked, and undecided leaves no draft behind', async () => {
    const editor = await openEditor('cancel', 'ours');
    editor.afterDraft(() => editor.push({ ...MORE, label: 'Time off' }));
    await expect(editor.save(MINE)).rejects.toThrow('not saved: published');
    expect(editor.askClash).toHaveBeenCalledExactlyOnceWith({
      type: 'object',
      name: 'leave',
      ours: { ...MINE, ...MORE },
      theirs: { ...READ, ...MORE, label: 'Time off' },
    });
    expect(editor.live()).toEqual({ ...READ, ...MORE, label: 'Time off' });
    expect(editor.door.draftOf(...AT, PKG)).toBeUndefined();

    await editor.save(MINE);
    expect(editor.live()).toEqual({ ...MINE, ...MORE });
    expect(editor.ask).not.toHaveBeenCalled();
  });

  it('deleted while the draft is being written: there is nothing to put together, so it is asked about as before', async () => {
    const editor = await openEditor('cancel');
    editor.afterDraft(() => editor.door.client.reset(...AT, { packageId: PKG }));
    await expect(editor.save(MINE)).rejects.toThrow('not saved: published');
    expect(editor.ask).toHaveBeenCalledExactlyOnceWith({ type: 'object', name: 'leave', layer: 'published' });
    expect(editor.live()).toBeUndefined();
  });

  it('a Save refused for another reason and sent again is not asked about twice; another clash is', async () => {
    const editor = await openEditor('ours', 'ours');
    editor.push({ label: 'Time off' });
    const write = editor.door.client.save;
    const refused = Object.assign(new Error('Field "days" removed'), { status: 409, code: 'DESTRUCTIVE_CHANGE' });
    editor.door.client.save = () => Promise.reject(refused);
    await expect(editor.save(MINE)).rejects.toBe(refused);
    expect(editor.cameIn).not.toHaveBeenCalled();
    editor.door.client.save = write;
    await editor.save(MINE);
    expect(editor.live()).toEqual(MINE);
    expect(editor.askClash).toHaveBeenCalledTimes(1);

    editor.push({ label: 'Time off' });
    await editor.save({ ...MINE, label: 'Absences' });
    expect(editor.live()).toEqual({ ...MINE, label: 'Absences' });
    expect(editor.askClash).toHaveBeenCalledTimes(2);
  });

  it('an answer is for its Save: the very same clash later is asked about again', async () => {
    const editor = await openEditor('ours', 'theirs');
    for (const label of ['Absence', 'Time off']) {
      editor.push({ label: READ.label });
      await editor.load();
      editor.push({ label: 'Time off' });
      await editor.save(MINE);
      expect(editor.live()).toEqual({ ...READ, label });
    }
    expect(editor.askClash).toHaveBeenCalledTimes(2);
    expect(editor.askClash.mock.calls[0]).toEqual(editor.askClash.mock.calls[1]);
  });

  it('a draft pending when the item was read is the buffer\'s own document: saved as before, and its publish asks', async () => {
    const editor = await openEditor('cancel');
    await editor.door.client.save(...AT, READ, { mode: 'draft', packageId: PKG });
    const draft = (await editor.door.client.getDraft(...AT, { packageId: PKG })) as { version: string };
    editor.guard.recordRead(...AT, PKG, { ifMatch: draft.version });
    editor.push(MORE);
    await expect(editor.save(MINE)).rejects.toThrow('not saved: published');
    expect(editor.calls()).not.toContain('layered');
    expect(editor.publishPins()).toEqual([editor.opened]);
    expect(editor.live()).toEqual({ ...READ, ...MORE });
  });

  it('an editor that leaves its drafts for a later publish says with the draft what came in, and at the publish only what is new', async () => {
    const editor = await open({ savesDrafts: true }, []);
    const draft = (buffer: Doc) => editor.guard.save(...AT, buffer, { mode: 'draft', packageId: PKG });
    const publish = () => editor.guard.publish(editor.door.metadataClient, ...AT, { packageId: PKG, draftVersion: heldDraftVersionOf(editor.guard)(...AT, PKG) });
    editor.push(MORE);
    await draft(MINE);
    expect(editor.cameIn.mock.calls).toEqual([['object', MINE, { ...MINE, ...MORE }]]);
    const next = { ...MINE, label: 'Absences' };
    await draft(next);
    expect(editor.door.draftOf(...AT, PKG)).toEqual({ ...next, ...MORE });
    expect(editor.cameIn).toHaveBeenCalledTimes(1);

    editor.push({ icon: 'sun' });
    await publish();
    expect(editor.live()).toEqual({ ...next, ...MORE, icon: 'sun' });
    expect(editor.cameIn.mock.calls.slice(1)).toEqual([['object', next, { ...next, ...MORE, icon: 'sun' }]]);

    editor.guard.recordRead(...AT, PKG, NO_DRAFT);
    await draft({ ...next, label: 'Away' });
    await publish();
    expect(editor.live()).toEqual({ ...next, ...MORE, icon: 'sun', label: 'Away' });
    expect(editor.cameIn).toHaveBeenCalledTimes(3);
    expect([editor.ask, editor.askClash].map((fn) => fn.mock.calls.length)).toEqual([0, 0]);

    // Saved twice and published with nothing new: said with the first draft alone.
    editor.guard.recordRead(...AT, PKG, NO_DRAFT);
    editor.push({ icon: 'moon' });
    await draft({ ...next, label: 'Out' });
    await draft({ ...next, label: 'Out today' });
    await publish();
    expect(editor.live()).toEqual({ ...next, ...MORE, icon: 'moon', label: 'Out today' });
    expect(editor.cameIn).toHaveBeenCalledTimes(4);
  });

  it('a look that fails leaves the edit to the pin of its publish', async () => {
    const editor = await openEditor('cancel');
    editor.door.client.layered = () => Promise.reject(new Error('offline'));
    editor.push(MORE);
    await expect(editor.save(MINE)).rejects.toThrow('not saved: published');
    expect(editor.publishPins()).toEqual([editor.opened]);
    expect(editor.live()).toEqual({ ...READ, ...MORE });
  });
});
