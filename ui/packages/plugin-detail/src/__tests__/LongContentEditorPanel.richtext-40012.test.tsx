/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40012 item 5 — on the record page a `richtext` value is written in
 * the long-content panel's formatted editor, with a "Source" toggle at the
 * header's right for its raw HTML instead of "Write | Preview". The panel's save
 * rules hold inside the editor: Ctrl/Cmd+Enter saves, Esc asks over a change,
 * and the link popover counts as inside the panel.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { DetailViewSection } from '@object-ui/types';
import { InlineEditProvider, RecordContextProvider, useInlineEdit } from '@object-ui/react';
// The source editor loads behind `React.lazy`: import it at module scope so the
// lazy factory resolves at once (ui/AGENTS.md, flaky-test discipline).
import '../../../fields/src/widgets/RichTextField';
import '../../../fields/src/widgets/rich-text-editor/RichTextEditor';
import { DetailSection } from '../DetailSection';
import { DefaultRecordPageContext, DetailsColumnCapContext } from '../defaultRecordPage';
import { createEmptyFieldTally, RecordFieldListContext } from '../recordFieldList';
import { act } from '@testing-library/react';

const OBJECT = 'zoo';
const objectSchema = {
  name: OBJECT,
  fields: {
    f_markdown: { type: 'markdown', label: 'Markdown' },
    f_html: { type: 'html', label: 'HTML' },
    f_richtext: { type: 'richtext', label: 'Rich text' },
  },
};

const section = {
  title: 'Long content',
  fields: [
    { name: 'f_markdown', label: 'Markdown' },
    { name: 'f_html', label: 'HTML' },
    { name: 'f_richtext', label: 'Rich text' },
  ],
} as unknown as DetailViewSection;

const record = {
  id: 'r1',
  f_markdown: 'Plain **bold** words',
  f_html: '<p>Hello html</p>',
  f_richtext: '<p>Hello rich</p>',
  updated_at: '2026-12-07T00:00:00.000Z',
};

function Section() {
  const inline = useInlineEdit();
  return (
    <DetailSection
      section={section}
      data={{ ...record, ...(inline?.draft ?? {}) }}
      objectSchema={objectSchema}
      objectName={OBJECT}
      isEditing={inline?.editing ?? false}
      onFieldChange={inline?.setField}
      onEnterInlineEdit={vi.fn()}
    />
  );
}

function setup() {
  const dataSource = { update: vi.fn(async (..._args: unknown[]) => ({})) };
  const reread = vi.fn(async () => {});
  render(
    <RecordContextProvider
      objectName={OBJECT}
      recordId="r1"
      data={record}
      objectSchema={objectSchema as any}
      dataSource={dataSource as any}
      reread={reread}
    >
      <InlineEditProvider canEdit>
        <DefaultRecordPageContext.Provider value>
          <DetailsColumnCapContext.Provider value={1}>
            <RecordFieldListContext.Provider
              value={{ showEmpty: true, toggleShowEmpty: vi.fn(), emptyFields: createEmptyFieldTally() }}
            >
              <Section />
              <div data-testid="elsewhere">elsewhere</div>
            </RecordFieldListContext.Provider>
          </DetailsColumnCapContext.Provider>
        </DefaultRecordPageContext.Provider>
      </InlineEditProvider>
    </RecordContextProvider>,
  );
  return { dataSource, reread };
}

const layerOf = (name: string) =>
  document.querySelector(`[data-field-in-place-editor="${name}"]`) as HTMLElement | null;
const panelOf = (name: string) => layerOf(name)?.querySelector('[data-long-content-editor]') as HTMLElement | null;

/**
 * The part of the TipTap editor these tests drive. Structural, because this
 * package does not depend on TipTap: the fields package owns the editor.
 */
interface Editor {
  commands: {
    selectAll: () => boolean;
    insertContentAt: (position: number, content: string) => boolean;
    setContent: (content: string, options?: { emitUpdate?: boolean }) => boolean;
  };
  state: { doc: { content: { size: number } } };
}

/** The TipTap editor behind an editable element (TipTap stores it on the element). */
function editorOf(element: HTMLElement): Editor {
  const editor = (element as HTMLElement & { editor?: Editor }).editor;
  expect(editor, 'the editable element carries its editor').toBeDefined();
  return editor!;
}

/** One click on the row's value, then the formatted editor inside `scope`. */
async function openRich(scope: () => HTMLElement | null = () => layerOf('f_richtext')) {
  const row = document.querySelector('[data-detail-field="f_richtext"]') as HTMLElement;
  fireEvent.click(row.querySelector('[title="Click to edit"]') as HTMLElement);
  await waitFor(() => expect(panelOf('f_richtext')).not.toBeNull());
  return editableIn(scope);
}

async function editableIn(scope: () => HTMLElement | null) {
  const editable = await waitFor(() => {
    const el = scope()?.querySelector<HTMLElement>('[contenteditable="true"]');
    expect(el).toBeTruthy();
    return el as HTMLElement;
  });
  return { editable, editor: editorOf(editable) };
}

const clickElsewhere = () => {
  const target = screen.getByTestId('elsewhere');
  fireEvent.pointerDown(target);
  fireEvent.mouseDown(target);
  fireEvent.click(target);
};

afterEach(cleanup);

const panel = () => panelOf('f_richtext')!;
const sourceToggle = () => screen.getByRole('button', { name: 'Source' });

describe('richtext in the long-content panel is written formatted (objectstack#40012 item 5)', () => {
  it('opens the formatted editor with its toolbar and a Source toggle, not Write | Preview', async () => {
    setup();
    const { editable } = await openRich();
    expect(panel().getAttribute('data-long-content-editor')).toBe('richtext');
    expect(editable.innerHTML).toBe('<p>Hello rich</p>');
    expect(screen.getByRole('toolbar', { name: 'Formatting' })).toBeTruthy();
    expect(panel().querySelector('textarea')).toBeNull();
    expect(sourceToggle().getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Write' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
    // The toggle sits at the header's right, before Expand.
    const header = sourceToggle().parentElement!;
    const buttons: HTMLElement[] = Array.from(header.querySelectorAll('button'));
    expect(buttons.indexOf(sourceToggle())).toBe(buttons.length - 2);
    expect(buttons[buttons.length - 1].getAttribute('aria-label')).toBe('Expand');
  });

  it('a toolbar edit and Save write the HTML once', async () => {
    const { dataSource } = setup();
    const { editor } = await openRich();
    act(() => {
      editor.commands.selectAll();
    });
    fireEvent.click(screen.getByTestId('richtext-toolbar-bold'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update.mock.calls[0][2]).toEqual({ f_richtext: '<p><strong>Hello rich</strong></p>' });
    await waitFor(() => expect(layerOf('f_richtext')).toBeNull());
  });

  it.each([
    ['Ctrl', { ctrlKey: true }],
    ['Cmd', { metaKey: true }],
  ])('%s+Enter in the editor saves, with no line break written', async (_key, modifier) => {
    const { dataSource } = setup();
    const { editable, editor } = await openRich();
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size - 1, ' again');
    });
    fireEvent.keyDown(editable, { key: 'Enter', ...modifier });
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update.mock.calls[0][2]).toEqual({ f_richtext: '<p>Hello rich again</p>' });
  });

  it('Source shows the raw HTML; an edit there is what the editor shows back and what Save writes', async () => {
    const { dataSource } = setup();
    await openRich();
    fireEvent.click(sourceToggle());
    expect(sourceToggle().getAttribute('aria-pressed')).toBe('true');
    const area = await waitFor(() => {
      const el = panel().querySelector('textarea');
      expect(el).not.toBeNull();
      return el as HTMLTextAreaElement;
    });
    expect(area.value).toBe('<p>Hello rich</p>');
    expect(panel().querySelector('[contenteditable]')).toBeNull();
    fireEvent.change(area, { target: { value: '<h2>Raw</h2><p>edit</p>' } });
    fireEvent.click(sourceToggle());
    const { editable } = await editableIn(panel);
    expect(editable.innerHTML).toBe('<h2>Raw</h2><p>edit</p>');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update.mock.calls[0][2]).toEqual({ f_richtext: '<h2>Raw</h2><p>edit</p>' });
  });

  it('Esc in the editor over a changed value asks first; over an unchanged one it closes', async () => {
    const { dataSource } = setup();
    let { editable, editor } = await openRich();
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size - 1, '!');
    });
    fireEvent.keyDown(editable, { key: 'Escape' });
    expect(await screen.findByText('Discard changes?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(layerOf('f_richtext')).toBeNull());

    ({ editable, editor } = await openRich());
    fireEvent.keyDown(editable, { key: 'Escape' });
    await waitFor(() => expect(layerOf('f_richtext')).toBeNull());
    expect(dataSource.update).not.toHaveBeenCalled();
  });

  it('the link popover is part of the panel: typing and applying a link there neither saves nor closes it', async () => {
    const { dataSource } = setup();
    const { editor } = await openRich();
    act(() => {
      editor.commands.selectAll();
    });
    fireEvent.click(screen.getByTestId('richtext-toolbar-link'));
    const input = await screen.findByTestId('richtext-link-input');
    fireEvent.pointerDown(input);
    fireEvent.mouseDown(input);
    fireEvent.change(input, { target: { value: 'example.com' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(layerOf('f_richtext')).not.toBeNull();
    expect(dataSource.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update.mock.calls[0][2]).toEqual({ f_richtext: '<p><a href="https://example.com">Hello rich</a></p>' });
  });

  it('Expand opens the formatted editor in the fullscreen dialog, with the Source toggle; Save there writes once', async () => {
    const { dataSource } = setup();
    await openRich();
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    const dialog = await screen.findByTestId('long-content-fullscreen-dialog');
    const { editor } = await editableIn(() => dialog);
    expect(dialog.querySelector('[data-long-content-mode="source"]')).not.toBeNull();
    expect(dialog.querySelector('[data-long-content-mode="preview"]')).toBeNull();
    act(() => {
      editor.commands.setContent('<p>finished in fullscreen</p>', { emitUpdate: true });
    });
    fireEvent.click(screen.getByTestId('long-content-fullscreen-save'));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update.mock.calls[0][2]).toEqual({ f_richtext: '<p>finished in fullscreen</p>' });
  });
});

// The follow-up recorded on objectstack#40011: in the fullscreen dialog the
// source editor filled only half the screen and left the rest of the body
// empty. Filled, it takes the body's height down to the footer.
describe('the fullscreen source editor fills the dialog body', () => {
  it.each([
    ['f_html', null],
    ['f_richtext', 'Source'],
  ])('%s', async (name, toggle) => {
    setup();
    const row = document.querySelector(`[data-detail-field="${name}"]`) as HTMLElement;
    fireEvent.click(row.querySelector('[title="Click to edit"]') as HTMLElement);
    await waitFor(() => expect(panelOf(name)).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    const dialog = await screen.findByTestId('long-content-fullscreen-dialog');
    if (toggle) fireEvent.click(await waitFor(() => dialog.querySelector('[data-long-content-mode="source"]') as HTMLElement));
    const area = await waitFor(() => {
      const el = dialog.querySelector('textarea');
      expect(el).not.toBeNull();
      return el as HTMLTextAreaElement;
    });
    expect(area.className).toContain('h-full');
    expect(area.className).not.toContain('min-h-[50vh]');
    // Every box between the textarea and the dialog body's scroller fills it.
    let box = area.parentElement!;
    while (!box.className.includes('flex-1 overflow-auto')) {
      expect(box.className, box.outerHTML.slice(0, 120)).toMatch(/h-full|flex-1/);
      box = box.parentElement!;
    }
  });
});
