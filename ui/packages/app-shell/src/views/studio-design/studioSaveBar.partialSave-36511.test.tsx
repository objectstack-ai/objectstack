// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#36511 — the top bar's one Save over every buffer on the page.
 *
 * - objectstack#43060 — a draft's advisory finding is told once its item's
 *   publish landed, and never beside that item's refusal.
 * - The pair is drawn only while a registered buffer is dirty.
 * - Save sends the dirty buffers in `order`, every one of them: a refused one
 *   does not stop the rest, and the toast names each refused item with its
 *   reason and lists the items that were saved.
 * - A held buffer refuses the whole Save before anything is sent.
 * - Cancel drops every dirty buffer, and only those, once the author agrees
 *   (objectstack#43645).
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), message: vi.fn(), dismiss: vi.fn() },
  Toaster: () => null,
}));

import { toast } from 'sonner';
import { publishSavedItem, renamedTo, useStudioSaveEntry, type StudioSaveEntry } from './studioSaveBar';
import { DRAFT_ADVISORY, raiseDraftAdvisory } from './__tests__/draftAdvisory-43060';
import { StudioSaveHarness, pressStudioCancel, pressStudioSave } from './__tests__/studioSaveHarness';
import { tFormat } from '../metadata-admin/i18n';

afterEach(() => {
  cleanup();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.warning).mockClear();
});

function Buffer(props: Partial<StudioSaveEntry> & { label: string }) {
  useStudioSaveEntry({
    order: 0,
    dirty: true,
    held: null,
    save: async () => ({ kind: 'saved' }),
    cancel: () => {},
    ...props,
  });
  return null;
}

describe('a draft write\'s advisory findings wait for the item\'s publish (objectstack#43060)', () => {
  /** A buffer that drafts `name` (its answer carries a finding), then publishes it through `publishSavedItem`. */
  function savesItem(name: string, refuse: boolean): StudioSaveEntry['save'] {
    const client = {
      publish: async () => {
        if (refuse) throw new Error(`${name} is refused`);
        return {};
      },
      reset: async () => ({}),
    } as unknown as Parameters<typeof publishSavedItem>[0];
    return async () => {
      raiseDraftAdvisory('hook', name);
      const live = await publishSavedItem(client, { type: 'hook', name, packageId: 'com.acme.crm' }, false);
      return live.ok ? { kind: 'saved' } : { kind: 'refused', reason: `${name} is refused` };
    };
  }

  it('one refused, one landed: the landed one\'s finding is told once, as "Published"; nothing says "Saved"', async () => {
    render(
      <StudioSaveHarness>
        <Buffer label="Stamp" order={0} save={savesItem('stamp', true)} />
        <Buffer label="Notify" order={1} save={savesItem('notify', false)} />
      </StudioSaveHarness>,
    );
    await pressStudioSave();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(vi.mocked(toast.warning).mock.calls.map(([title]) => title)).toEqual([
      'Published — the authoring check raised 1 advisory finding(s)',
    ]);
    expect(vi.mocked(toast.warning).mock.calls[0]![1]?.description).toContain(DRAFT_ADVISORY.message);
  });
});

describe('the name a Save gave its item (objectstack#48358)', () => {
  it.each([
    ['another name', { label: 'Request' }, { label: 'Leave request' }, 'Leave request'],
    ['the same name, so a page that shows a translation of it keeps that one', { label: 'Request' }, { label: 'Request' }, undefined],
    ['a name taken off: the machine name', { label: 'Request' }, { name: 'leave_request', label: ' ' }, 'leave_request'],
    ['one language of an inline map', { label: 'Request' }, { label: { en: 'Request', 'zh-CN': '请假申请' } }, '请假申请'],
    ['nothing made live', { label: 'Request' }, null, undefined],
  ] as const)('%s', (_case, opened, saved, name) => {
    expect(renamedTo(opened, saved, 'zh-CN')).toBe(name);
  });
});

describe('the top bar Save over every buffer of the page (objectstack#36511)', () => {
  it('is drawn only while a buffer is dirty', async () => {
    const { rerender } = render(
      <StudioSaveHarness>
        <Buffer label="Task" dirty={false} />
      </StudioSaveHarness>,
    );
    expect(screen.queryByTestId('studio-save')).toBeNull();
    expect(screen.queryByTestId('studio-cancel')).toBeNull();
    rerender(
      <StudioSaveHarness>
        <Buffer label="Task" dirty />
      </StudioSaveHarness>,
    );
    expect(await screen.findByTestId('studio-save')).toBeInTheDocument();
    expect(screen.getByTestId('studio-cancel')).toBeInTheDocument();
  });

  it('sends every dirty buffer in order; a refusal names its item and reason and lists what was saved', async () => {
    const sent: string[] = [];
    const clean = vi.fn(async () => ({ kind: 'saved' as const }));
    render(
      <StudioSaveHarness>
        <Buffer
          label="Customer fields"
          order={1}
          save={async () => {
            sent.push('fields');
            return { kind: 'refused', reason: 'Field “Due” is not valid.' };
          }}
        />
        <Buffer
          label="Customer"
          order={0}
          save={async () => {
            sent.push('object');
            return { kind: 'saved' };
          }}
        />
        <Buffer label="Hooks" order={2} save={async () => (sent.push('hooks'), { kind: 'saved' })} />
        <Buffer label="Untouched" order={3} dirty={false} save={clean} />
      </StudioSaveHarness>,
    );
    await pressStudioSave();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(sent).toEqual(['object', 'fields', 'hooks']);
    expect(clean).not.toHaveBeenCalled();
    const [title, opts] = vi.mocked(toast.error).mock.calls[0];
    expect(title).toBe(tFormat('engine.studio.save.refused', 'en', { items: 'Customer fields' }));
    expect((opts as { description: string }).description.split('\n')).toEqual([
      tFormat('engine.studio.save.refusedLine', 'en', { item: 'Customer fields', reason: 'Field “Due” is not valid.' }),
      tFormat('engine.studio.save.savedLine', 'en', { items: 'Customer, Hooks' }),
    ]);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('an item its Save renamed is told by the new name; a refused one keeps the name it has (objectstack#48358)', async () => {
    const renamed = <Buffer label="Request" order={0} save={async () => ({ kind: 'saved', label: 'Leave request' })} />;
    // The same object's translations, saved after it: one item, named once.
    const beside = <Buffer label="Request" order={2} save={async () => ({ kind: 'saved', label: 'Leave request' })} />;
    render(<StudioSaveHarness>{renamed}{beside}</StudioSaveHarness>);
    await pressStudioSave();
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledWith('Saved, live now: Leave request', { id: 'studio-save' });
    cleanup();
    render(
      <StudioSaveHarness>
        {renamed}
        <Buffer label="Hooks" order={1} save={async () => ({ kind: 'refused', reason: 'No.' })} />
      </StudioSaveHarness>,
    );
    await pressStudioSave();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(vi.mocked(toast.error).mock.calls[0]).toEqual([
      tFormat('engine.studio.save.refused', 'en', { items: 'Hooks' }),
      {
        description: [
          tFormat('engine.studio.save.refusedLine', 'en', { item: 'Hooks', reason: 'No.' }),
          tFormat('engine.studio.save.savedLine', 'en', { items: 'Leave request' }),
        ].join('\n'),
      },
    ]);
  });

  it('an item saved switched off is told apart from the live ones, beside them and beside a refusal (objectstack#47388)', async () => {
    const off = tFormat('engine.studio.save.savedOff', 'en', { items: 'Escalate' });
    const live = <Buffer label="Customer" order={0} save={async () => ({ kind: 'saved' })} />;
    const switchedOff = <Buffer label="Escalate" order={1} save={async () => ({ kind: 'saved', off: true })} />;
    render(<StudioSaveHarness>{live}{switchedOff}</StudioSaveHarness>);
    await pressStudioSave();
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledWith(tFormat('engine.studio.save.done', 'en', { items: 'Customer' }), {
      id: 'studio-save',
      description: off,
    });
    cleanup();
    render(
      <StudioSaveHarness>
        {switchedOff}
        <Buffer label="Hooks" order={2} save={async () => ({ kind: 'refused', reason: 'No.' })} />
      </StudioSaveHarness>,
    );
    await pressStudioSave();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(vi.mocked(toast.error).mock.calls[0][1]).toEqual({
      description: [tFormat('engine.studio.save.refusedLine', 'en', { item: 'Hooks', reason: 'No.' }), off].join('\n'),
    });
  });

  it('a held buffer refuses the whole Save before anything is sent', async () => {
    const save = vi.fn(async () => ({ kind: 'saved' as const }));
    render(
      <StudioSaveHarness>
        <Buffer label="Customer" save={save} />
        <Buffer label="Stage" order={1} held="the field “Stage” needs at least one option" save={save} />
      </StudioSaveHarness>,
    );
    await pressStudioSave();
    expect(save).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      tFormat('engine.studio.save.held', 'en', { clause: 'the field “Stage” needs at least one option' }),
    );
  });

  it('Cancel drops every dirty buffer, and only those', async () => {
    const dropped: string[] = [];
    render(
      <StudioSaveHarness>
        <Buffer label="Customer" cancel={() => dropped.push('object')} />
        <Buffer label="Extension" order={1} cancel={() => dropped.push('extension')} />
        <Buffer label="Clean" order={2} dirty={false} cancel={() => dropped.push('clean')} />
      </StudioSaveHarness>,
    );
    await pressStudioCancel();
    expect(dropped).toEqual(['object', 'extension']);
  });

  it('Cancel asks what is lost; keep editing and Escape drop nothing (objectstack#43645)', async () => {
    const cancel = vi.fn();
    render(
      <StudioSaveHarness>
        <Buffer label="Customer" cancel={cancel} />
      </StudioSaveHarness>,
    );
    fireEvent.click(await screen.findByTestId('studio-cancel'));
    expect(screen.getByTestId('discard-question-lost')).toHaveTextContent(tFormat('engine.studio.save.cancelLoses', 'en', {}));
    fireEvent.click(screen.getByTestId('discard-question-keep'));
    await waitFor(() => expect(screen.queryByTestId('discard-question')).toBeNull());
    fireEvent.click(screen.getByTestId('studio-cancel'));
    fireEvent.keyDown(screen.getByTestId('discard-question'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('discard-question')).toBeNull());
    expect(cancel).not.toHaveBeenCalled();
    expect(screen.getByTestId('studio-cancel')).toBeInTheDocument();

    await pressStudioCancel();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
