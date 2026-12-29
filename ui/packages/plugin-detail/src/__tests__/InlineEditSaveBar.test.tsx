/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { createOpenRowEdits, InlineEditProvider, OpenRowEditsContext, useInlineEdit } from '@object-ui/react';
import { NavigationOverlay, Popover, PopoverTrigger, PopoverContent } from '@object-ui/components';
import { InlineEditSaveBar } from '../InlineEditSaveBar';

/**
 * `<InlineEditSaveBar>` (objectui#2407 P1) commits the whole inline-edit draft
 * in ONE atomic write. These tests pin the acceptance contract:
 *   - DataSource mode issues exactly ONE `update` carrying only edited fields,
 *     OCC-guarded by `ifMatch: data.updated_at`, then refreshes;
 *   - a 409 keeps the record in edit and opens the conflict resolver;
 *   - callback mode (drawer) loops the caller's per-field save;
 *   - Cancel discards the draft without writing.
 */

// Drives the shared context so the bar has a draft to save. Buttons carry
// distinctive labels so the bar's own "Save" / "Cancel" stay unambiguous.
function Harness() {
  const inline = useInlineEdit()!;
  return (
    <>
      <button onClick={() => inline.enter('status')}>edit-enter</button>
      <button onClick={() => inline.setField('status', 'active')}>edit-status</button>
      <button onClick={() => inline.setField('budget', 100)}>edit-budget</button>
    </>
  );
}

function stageTwoFields() {
  fireEvent.click(screen.getByText('edit-enter'));
  fireEvent.click(screen.getByText('edit-status'));
  fireEvent.click(screen.getByText('edit-budget'));
}

describe('InlineEditSaveBar — DataSource (atomic OCC) mode', () => {
  it('issues exactly ONE update with only the edited fields + ifMatch, then refreshes', async () => {
    const update = vi.fn().mockResolvedValue({});
    const refresh = vi.fn().mockResolvedValue(undefined);
    render(
      <InlineEditProvider canEdit>
        <Harness />
        <InlineEditSaveBar
          dataSource={{ update }}
          objectName="proj"
          recordId="p1"
          data={{ updated_at: 'v1' }}
          refresh={refresh}
        />
      </InlineEditProvider>,
    );

    stageTwoFields();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith(
      'proj',
      'p1',
      { status: 'active', budget: 100 },
      { ifMatch: 'v1' },
    );
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    // Save exits edit mode → the bar (and its Save button) unmounts.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).toBeNull());
  });

  it('opens the conflict resolver on a 409 and stays in edit (no reset)', async () => {
    const update = vi.fn().mockRejectedValue({
      code: 'CONCURRENT_UPDATE',
      currentVersion: 'v2',
      currentRecord: { status: 'taken' },
    });
    render(
      <InlineEditProvider canEdit>
        <Harness />
        <InlineEditSaveBar
          dataSource={{ update }}
          objectName="proj"
          recordId="p1"
          data={{ updated_at: 'v1' }}
          refresh={vi.fn()}
        />
      </InlineEditProvider>,
    );

    fireEvent.click(screen.getByText('edit-enter'));
    fireEvent.click(screen.getByText('edit-status'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    // The ConcurrentUpdateDialog (Radix AlertDialog) surfaces the conflict with
    // a Reload / Overwrite resolver — proof the save stayed in edit rather than
    // silently discarding the draft. (The open modal aria-hides the background
    // bar, so we assert against the dialog's own controls.)
    await waitFor(() => expect(screen.getByRole('alertdialog')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /reload/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /overwrite/i })).toBeInTheDocument();
  });
});

describe('InlineEditSaveBar — callback (drawer) mode', () => {
  it('loops the caller onFieldSave over each edited field', async () => {
    const onFieldSave = vi.fn().mockResolvedValue(undefined);
    render(
      <InlineEditProvider canEdit>
        <Harness />
        <InlineEditSaveBar onFieldSave={onFieldSave} />
      </InlineEditProvider>,
    );

    stageTwoFields();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onFieldSave).toHaveBeenCalledTimes(2));
    expect(onFieldSave).toHaveBeenCalledWith('status', 'active');
    expect(onFieldSave).toHaveBeenCalledWith('budget', 100);
  });
});

describe('InlineEditSaveBar — the sentence the server marked for the person (objectstack#45163)', () => {
  const DEVELOPER = 'Field write denied: not permitted to edit [status] on proj';
  const MARKED = '您无权编辑“状态”，请撤销这些修改后重试，或联系管理员。';
  const denied = (carried: object = {}) =>
    Object.assign(new Error(DEVELOPER), { httpStatus: 403, code: 'PERMISSION_DENIED', details: { error: DEVELOPER } }, carried);

  /** One changed field, refused by `err`: what the bar says. */
  async function refusedSave(err: unknown, mode: 'record' | 'field') {
    const write = vi.fn().mockRejectedValue(err);
    render(
      <InlineEditProvider canEdit>
        <Harness />
        {mode === 'record'
          ? <InlineEditSaveBar dataSource={{ update: write }} objectName="proj" recordId="p1" data={{ updated_at: 'v1' }} />
          : <InlineEditSaveBar onFieldSave={write} />}
      </InlineEditProvider>,
    );
    fireEvent.click(screen.getByText('edit-enter'));
    fireEvent.click(screen.getByText('edit-status'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const alert = await screen.findByRole('alert');
    expect(write).toHaveBeenCalledTimes(1);
    return alert.textContent;
  }

  it.each([
    ['on the error', { userMessage: MARKED }],
    ['in the body the client keeps', { details: { error: DEVELOPER, userMessage: MARKED } }],
  ])('a refused save reads it word for word, %s', async (_where, carried) => {
    expect(await refusedSave(denied(carried), 'record')).toBe(MARKED);
  });

  it('a drawer that saves field by field reads it after the field it was saving', async () => {
    expect(await refusedSave(denied({ userMessage: MARKED }), 'field')).toBe(`status: ${MARKED}`);
  });

  it('CONTROL: a refusal without the marking reads as before', async () => {
    expect(await refusedSave(denied(), 'record')).toBe(DEVELOPER);
  });

  it('CONTROL: a refusal without the marking reads as before in a drawer', async () => {
    expect(await refusedSave(denied(), 'field')).toBe(`status: ${DEVELOPER}`);
  });
});

describe('InlineEditSaveBar — keyboard shortcuts (objectui#2572)', () => {
  it('Cmd/Ctrl+Enter commits the draft in one atomic update', async () => {
    const update = vi.fn().mockResolvedValue({});
    render(
      <InlineEditProvider canEdit>
        <Harness />
        <InlineEditSaveBar
          dataSource={{ update }}
          objectName="proj"
          recordId="p1"
          data={{ updated_at: 'v1' }}
          refresh={vi.fn()}
        />
      </InlineEditProvider>,
    );

    stageTwoFields();
    fireEvent.keyDown(window, { key: 'Enter', metaKey: true });

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith(
      'proj',
      'p1',
      { status: 'active', budget: 100 },
      { ifMatch: 'v1' },
    );
  });

  it('Cmd/Ctrl+Enter is a no-op while locked', () => {
    const update = vi.fn();
    render(
      <InlineEditProvider canEdit>
        <Harness />
        <InlineEditSaveBar dataSource={{ update }} objectName="proj" recordId="p1" data={{}} refresh={vi.fn()} locked />
      </InlineEditProvider>,
    );

    stageTwoFields();
    fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true });
    expect(update).not.toHaveBeenCalled();
    // Session stays live — the bar is still rendered.
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('Esc cancels the session without a write', () => {
    const update = vi.fn();
    render(
      <InlineEditProvider canEdit>
        <Harness />
        <InlineEditSaveBar dataSource={{ update }} objectName="proj" recordId="p1" data={{}} refresh={vi.fn()} />
      </InlineEditProvider>,
    );

    stageTwoFields();
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(update).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('Esc defers to an open floating layer (popover owns the key)', () => {
    render(
      <InlineEditProvider canEdit>
        <Harness />
        <InlineEditSaveBar dataSource={{ update: vi.fn() }} objectName="proj" recordId="p1" data={{}} refresh={vi.fn()} />
      </InlineEditProvider>,
    );

    stageTwoFields();
    // Simulate an open Radix layer (lookup/select popover) in the DOM.
    const popper = document.createElement('div');
    popper.setAttribute('data-radix-popper-content-wrapper', '');
    document.body.appendChild(popper);
    try {
      fireEvent.keyDown(window, { key: 'Escape' });
      // The session must survive — Esc belonged to the popover.
      expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    } finally {
      popper.remove();
    }

    // With the layer gone, Esc tears the session down.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('shortcuts are inert while not editing', () => {
    const update = vi.fn();
    render(
      <InlineEditProvider canEdit>
        <Harness />
        <InlineEditSaveBar dataSource={{ update }} objectName="proj" recordId="p1" data={{}} refresh={vi.fn()} />
      </InlineEditProvider>,
    );

    fireEvent.keyDown(window, { key: 'Enter', metaKey: true });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(update).not.toHaveBeenCalled();
  });
});

describe('InlineEditSaveBar — Cancel', () => {
  it('discards the draft without any write', () => {
    const update = vi.fn();
    render(
      <InlineEditProvider canEdit>
        <Harness />
        <InlineEditSaveBar dataSource={{ update }} objectName="proj" recordId="p1" data={{}} refresh={vi.fn()} />
      </InlineEditProvider>,
    );

    fireEvent.click(screen.getByText('edit-enter'));
    fireEvent.click(screen.getByText('edit-status'));
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });
});

describe('InlineEditSaveBar — the page is not read again under the session (objectstack#44608)', () => {
  const mount = (props: Partial<React.ComponentProps<typeof InlineEditSaveBar>>) => {
    const edits = createOpenRowEdits({ ofRecordPage: true });
    render(
      <OpenRowEditsContext.Provider value={edits}>
        <InlineEditProvider canEdit>
          <Harness />
          <InlineEditSaveBar dataSource={{ update: vi.fn() }} objectName="proj" recordId="p1" data={{ updated_at: 'v1' }} {...props} />
        </InlineEditProvider>
      </OpenRowEditsContext.Provider>,
    );
    return edits;
  };

  it('names the record from Edit until the save has settled', async () => {
    let land = () => {};
    const edits = mount({ dataSource: { update: () => new Promise<void>((done) => { land = done; }) } });
    expect(edits.has('p1')).toBe(false);
    stageTwoFields();
    expect(edits.has('p1')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled());
    expect(edits.has('p1')).toBe(true);
    land();
    await waitFor(() => expect(edits.has()).toBe(false));
  });

  it('CONTROL: a drawer that saves through its host holds nothing: its notice says the record changed', () => {
    const edits = mount({ onFieldSave: vi.fn() });
    stageTwoFields();
    expect(edits.has()).toBe(false);
  });
});

describe('InlineEditSaveBar — the record changed elsewhere during the edit (objectstack#35685)', () => {
  function renderBar(data: Record<string, unknown>, update = vi.fn().mockResolvedValue({})) {
    const bar = (record: Record<string, unknown>) => (
      <InlineEditProvider canEdit>
        <Harness />
        <InlineEditSaveBar
          dataSource={{ update }}
          objectName="proj"
          recordId="p1"
          data={record}
          refresh={vi.fn()}
        />
      </InlineEditProvider>
    );
    const utils = render(bar(data));
    return { ...utils, update, reread: (record: Record<string, unknown>) => utils.rerender(bar(record)) };
  }
  const notice = () => document.querySelector('[data-inline-record-changed]');

  it('keeps the draft, says so, and Save writes the draft over the version now read', async () => {
    const t = renderBar({ updated_at: 'v1', status: 'draft' });
    stageTwoFields();
    expect(notice()).toBeNull();
    // A list cell beside the drawer saved the record; the drawer read it again.
    t.reread({ updated_at: 'v2', status: 'review' });
    expect(notice()).toHaveTextContent('This record was changed elsewhere while you were editing.');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(t.update).toHaveBeenCalledTimes(1));
    expect(t.update).toHaveBeenCalledWith('proj', 'p1', { status: 'active', budget: 100 }, { ifMatch: 'v2' });
  });

  it('says nothing while the record is the one the edit began on, nor in the next session', () => {
    const t = renderBar({ updated_at: 'v1' });
    stageTwoFields();
    t.reread({ updated_at: 'v1' });
    expect(notice()).toBeNull();
    t.reread({ updated_at: 'v2' });
    expect(notice()).not.toBeNull();
    // Cancel ends the session; the next one begins on v2.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    stageTwoFields();
    expect(notice()).toBeNull();
  });
});

/**
 * objectstack#36472 — the record's side preview (the drawer `NavigationOverlay`
 * draws) holds an edit session the same way the full page does: the first Esc
 * ends the edit and the preview stays open; the next Esc closes the preview. A
 * layer over the record (a lookup or select popover) still closes first. Driven
 * through the real drawer and its Radix sheet: what is measured is who answers
 * the key.
 */
describe('InlineEditSaveBar — Esc inside the record\'s side preview (objectstack#36472)', () => {
  /** The preview, opened on one record; ✕/Esc closes it for real. */
  function Preview({
    update = vi.fn(),
    onBack,
    overList = true,
    children,
  }: {
    update?: ReturnType<typeof vi.fn>;
    onBack?: () => void;
    overList?: boolean;
    children?: React.ReactNode;
  }) {
    const [open, setOpen] = React.useState(true);
    return (
      <NavigationOverlay
        isOpen={open}
        isOverlay
        selectedRecord={{ id: 'p1' }}
        mode="drawer"
        close={() => setOpen(false)}
        setIsOpen={setOpen}
        onBack={onBack}
        title="Project"
        width="460px"
        mainContent={overList ? <div>list</div> : undefined}
      >
        {() => (
          <InlineEditProvider canEdit>
            <Harness />
            <input aria-label="status-field" />
            {children}
            <InlineEditSaveBar dataSource={{ update }} objectName="proj" recordId="p1" data={{ updated_at: 'v1' }} refresh={vi.fn()} />
          </InlineEditProvider>
        )}
      </NavigationOverlay>
    );
  }

  const pane = () => document.querySelector('[data-record-drawer-card]');
  const field = () => screen.getByLabelText('status-field');
  const editing = () => screen.queryByRole('button', { name: 'Save' }) !== null;
  const escape = (target: Element) => fireEvent.keyDown(target, { key: 'Escape', code: 'Escape', bubbles: true });

  it('no change: the first Esc ends the edit and the preview stays; the next Esc closes the preview', () => {
    const update = vi.fn();
    render(<Preview update={update} />);
    fireEvent.click(screen.getByText('edit-enter'));
    expect(editing()).toBe(true);
    expect(pane()?.contains(screen.getByRole('button', { name: 'Save' }))).toBe(true);

    escape(field());
    expect(editing()).toBe(false);
    expect(pane()).not.toBeNull();

    escape(field());
    expect(pane()).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });

  it('a changed field: Esc discards the draft with no write, as on the full page, and the preview stays', () => {
    const update = vi.fn();
    render(<Preview update={update} />);
    stageTwoFields();
    // Pressed on the drawer itself, not in a field: the session still owns it.
    escape(pane()!);
    expect(editing()).toBe(false);
    expect(update).not.toHaveBeenCalled();
    expect(pane()).not.toBeNull();
    // The draft is gone: entering again starts clean, and Save writes nothing changed.
    fireEvent.click(screen.getByText('edit-enter'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(update).not.toHaveBeenCalledWith('proj', 'p1', expect.objectContaining({ status: 'active' }), expect.anything());
  });

  it('the modal preview with no list behind it behaves the same', () => {
    render(<Preview overList={false} />);
    fireEvent.click(screen.getByText('edit-enter'));
    escape(field());
    expect(editing()).toBe(false);
    expect(pane()).not.toBeNull();
    escape(field());
    expect(pane()).toBeNull();
  });

  it('a level below the preview\'s root: Esc ends the edit and does not go back; the next Esc goes back', () => {
    const onBack = vi.fn();
    render(<Preview onBack={onBack} />);
    fireEvent.click(screen.getByText('edit-enter'));
    escape(pane()!);
    expect(editing()).toBe(false);
    expect(onBack).not.toHaveBeenCalled();
    escape(pane()!);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('a popover open over the record closes on Esc alone: the edit and the preview stay', () => {
    render(
      <Preview>
        <Popover defaultOpen>
          <PopoverTrigger>lookup</PopoverTrigger>
          <PopoverContent>
            <input aria-label="lookup-search" />
          </PopoverContent>
        </Popover>
      </Preview>,
    );
    fireEvent.click(screen.getByText('edit-enter'));
    const search = screen.getByLabelText('lookup-search');
    expect(pane()?.contains(search)).toBe(false); // portaled over the preview

    escape(search);
    expect(screen.queryByLabelText('lookup-search')).toBeNull();
    expect(editing()).toBe(true);
    expect(pane()).not.toBeNull();

    escape(field());
    expect(editing()).toBe(false);
    expect(pane()).not.toBeNull();
  });

  it('a layer open when Esc was pressed owns it, even when it is gone by the time the session hears the key', () => {
    render(<Preview />);
    fireEvent.click(screen.getByText('edit-enter'));
    // A floating layer that closes on the key before it bubbles: its node is
    // removed in the capture phase, as a layer whose close the browser flushes
    // between listeners is.
    const popper = document.createElement('div');
    popper.setAttribute('data-radix-popper-content-wrapper', '');
    document.body.appendChild(popper);
    const closeOnEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      popper.remove();
    };
    document.addEventListener('keydown', closeOnEsc, true);
    try {
      escape(field());
      expect(document.body.contains(popper)).toBe(false);
      expect(editing()).toBe(true);
      expect(pane()).not.toBeNull();
    } finally {
      document.removeEventListener('keydown', closeOnEsc, true);
    }
    escape(field());
    expect(editing()).toBe(false);
  });

  it('CONTROL: not editing, Esc closes the preview as before', () => {
    render(<Preview />);
    escape(field());
    expect(pane()).toBeNull();
  });

  it('the full page is unchanged: a key a field already handled is not the session\'s', () => {
    render(
      <InlineEditProvider canEdit>
        <Harness />
        <input aria-label="own-esc" onKeyDown={(e) => e.key === 'Escape' && e.preventDefault()} />
        <InlineEditSaveBar dataSource={{ update: vi.fn() }} objectName="proj" recordId="p1" data={{}} refresh={vi.fn()} />
      </InlineEditProvider>,
    );
    fireEvent.click(screen.getByText('edit-enter'));
    escape(screen.getByLabelText('own-esc'));
    expect(editing()).toBe(true);
    escape(document.body);
    expect(editing()).toBe(false);
  });
});
