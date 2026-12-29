/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `richtext` is edited as formatted text with a toolbar (objectstack#40012),
 * read through the widget the record form draws (`RichTextField`).
 *
 *   - `richtext` opens the formatted editor; `html` keeps the source
 *     textarea; the grid cell panel (`RichTextSourceField`) keeps it for all
 *     three.
 *   - Toolbar commands write the marks the read face draws.
 *   - Opening writes nothing; a value the editor cannot keep opens as source
 *     with a notice, and is saved untouched.
 *   - Paste keeps basic formatting and drops images; Ctrl/Cmd+Enter is left
 *     to the host.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { Editor } from '@tiptap/react';
import type { HtmlFieldMetadata, RichtextFieldMetadata } from '@object-ui/types';
import { RichTextField, RichTextSourceField } from '../RichTextField';
// The editor sits behind `import()`: load it at module scope so the lazy
// boundary resolves at once (ui/AGENTS.md, test discipline).
import './RichTextEditor.js';
import './MarkdownEditor.js';

afterEach(cleanup);

const richtext: RichtextFieldMetadata = { type: 'richtext', name: 'notes', label: 'Notes' };

/** The TipTap editor behind an editable element (TipTap stores it on the element). */
function editorOf(element: HTMLElement): Editor {
  const editor = (element as HTMLElement & { editor?: Editor }).editor;
  expect(editor, 'the editable element carries its editor').toBeDefined();
  return editor!;
}

async function openEditor(value: string, onChange = vi.fn(), field: RichtextFieldMetadata = richtext) {
  render(<RichTextField value={value} onChange={onChange} field={field} />);
  await screen.findByTestId('richtext-editor');
  const editable = document.querySelector<HTMLElement>('[contenteditable="true"]');
  expect(editable).not.toBeNull();
  return { editable: editable!, editor: editorOf(editable!), onChange };
}

describe('RichTextField — richtext is edited as formatted text (objectstack#40012)', () => {
  it('richtext draws the formatted editor with its toolbar, and no source textarea', async () => {
    await openEditor('<p>hello</p>');
    expect(screen.getByRole('toolbar', { name: 'Formatting' })).toBeInTheDocument();
    expect(document.querySelector('textarea')).toBeNull();
    const editable = screen.getByRole('textbox', { name: 'Notes' });
    expect(editable).toHaveAttribute('contenteditable', 'true');
    expect(editable.innerHTML).toBe('<p>hello</p>');
  });

  // `markdown` has its own visual / source editor (objectstack#40474,
  // `MarkdownEditor.test.tsx`).
  it('html keeps the source textarea', () => {
    const field: HtmlFieldMetadata = { type: 'html', name: 'body' };
    render(<RichTextField value="<p>hi</p>" onChange={() => {}} field={field} />);
    expect(document.querySelector('textarea')).not.toBeNull();
    expect(screen.queryByTestId('richtext-editor')).toBeNull();
  });

  it("the grid cell panel's source field keeps the textarea for richtext", () => {
    render(<RichTextSourceField value="<p>hi</p>" onChange={() => {}} field={richtext} />);
    expect(document.querySelector('textarea')).toHaveValue('<p>hi</p>');
    expect(screen.queryByTestId('richtext-editor')).toBeNull();
  });

  it('opening a value and leaving it writes nothing', async () => {
    const { onChange } = await openEditor('<p>keep <strong>me</strong></p><ul><li><p>as is</p></li></ul>');
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([
    ['richtext-toolbar-bold', '<p><strong>hello</strong></p>'],
    ['richtext-toolbar-italic', '<p><em>hello</em></p>'],
    ['richtext-toolbar-strike', '<p><s>hello</s></p>'],
    ['richtext-toolbar-code', '<p><code>hello</code></p>'],
    ['richtext-toolbar-h2', '<h2>hello</h2>'],
    ['richtext-toolbar-h3', '<h3>hello</h3>'],
    ['richtext-toolbar-bullet-list', '<ul><li><p>hello</p></li></ul>'],
    ['richtext-toolbar-ordered-list', '<ol><li><p>hello</p></li></ol>'],
    ['richtext-toolbar-quote', '<blockquote><p>hello</p></blockquote>'],
  ])('%s formats the selection and saves %s', async (button, expected) => {
    const { editor, onChange } = await openEditor('<p>hello</p>');
    act(() => {
      editor.commands.selectAll();
    });
    fireEvent.click(screen.getByTestId(button));
    expect(onChange).toHaveBeenLastCalledWith(expected);
  });

  it('clear formatting removes marks and blocks', async () => {
    const { editor, onChange } = await openEditor('<h2><strong>hello</strong></h2>');
    act(() => {
      editor.commands.selectAll();
    });
    fireEvent.click(screen.getByTestId('richtext-toolbar-clear'));
    expect(onChange).toHaveBeenLastCalledWith('<p>hello</p>');
  });

  it('the link button writes an href the sanitizer keeps, and refuses one it would strip', async () => {
    const { editor, onChange } = await openEditor('<p>hello</p>');
    act(() => {
      editor.commands.selectAll();
    });
    fireEvent.click(screen.getByTestId('richtext-toolbar-link'));
    const input = await screen.findByTestId('richtext-link-input');
    fireEvent.change(input, { target: { value: 'javascript:alert(1)' } });
    expect(screen.getByTestId('richtext-link-apply')).toBeDisabled();
    fireEvent.change(input, { target: { value: 'example.com' } });
    fireEvent.click(screen.getByTestId('richtext-link-apply'));
    expect(onChange).toHaveBeenLastCalledWith('<p><a href="https://example.com">hello</a></p>');
  });

  // The link popover portals out of the DOM, but React events follow the
  // component tree: a submit or an Enter inside it would reach the record form
  // that hosts the field, whose submit is Save.
  it.each([
    ['Apply', (input: HTMLElement) => {
      void input;
      fireEvent.click(screen.getByTestId('richtext-link-apply'));
    }],
    ['Enter', (input: HTMLElement) => {
      fireEvent.keyDown(input, { key: 'Enter' });
    }],
  ])('applying a link with %s writes it and leaves the host form unsubmitted', async (_how, applyLink) => {
    const onChange = vi.fn();
    const onHostSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    const onHostKeyDown = vi.fn();
    render(
      <form onSubmit={onHostSubmit} onKeyDown={onHostKeyDown}>
        <RichTextField value="<p>hello</p>" onChange={onChange} field={richtext} />
      </form>,
    );
    await screen.findByTestId('richtext-editor');
    const editor = editorOf(document.querySelector<HTMLElement>('[contenteditable="true"]')!);
    act(() => {
      editor.commands.selectAll();
    });
    fireEvent.click(screen.getByTestId('richtext-toolbar-link'));
    const input = await screen.findByTestId('richtext-link-input');
    fireEvent.change(input, { target: { value: 'example.com' } });
    applyLink(input);
    expect(onChange).toHaveBeenLastCalledWith('<p><a href="https://example.com">hello</a></p>');
    expect(onHostSubmit).not.toHaveBeenCalled();
    expect(onHostKeyDown).not.toHaveBeenCalled();
  });

  it('clearing the text stores an empty value, not an empty paragraph', async () => {
    const { editor, onChange } = await openEditor('<p>hello</p>');
    act(() => {
      editor.commands.clearContent(true);
    });
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('a stored table opens in the source editor with a notice, and saving keeps the table', async () => {
    const value = '<p>totals</p><table><tbody><tr><td>1</td></tr></tbody></table>';
    const onChange = vi.fn();
    render(<RichTextField value={value} onChange={onChange} field={richtext} />);
    expect(await screen.findByTestId('richtext-source-notice')).toBeInTheDocument();
    const textarea = document.querySelector('textarea')!;
    expect(textarea).toHaveValue(value);
    fireEvent.change(textarea, { target: { value: `${value}<p>more</p>` } });
    expect(onChange).toHaveBeenLastCalledWith(`${value}<p>more</p>`);
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  it('a value reset from outside to one the editor cannot keep switches to source', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<RichTextField value="<p>a</p>" onChange={onChange} field={richtext} />);
    await screen.findByTestId('richtext-editor');
    rerender(<RichTextField value={'<p><img src="https://example.com/a.png"></p>'} onChange={onChange} field={richtext} />);
    expect(await screen.findByTestId('richtext-source-notice')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a value reset from outside to one the editor keeps is shown without a write', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<RichTextField value="<p>a</p>" onChange={onChange} field={richtext} />);
    await screen.findByTestId('richtext-editor');
    rerender(<RichTextField value="<p>b</p>" onChange={onChange} field={richtext} />);
    const editable = document.querySelector<HTMLElement>('[contenteditable="true"]')!;
    expect(editable.innerHTML).toBe('<p>b</p>');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('paste keeps basic formatting and drops images and styles', async () => {
    const { editor, onChange } = await openEditor('');
    act(() => {
      editor.view.pasteHTML('<p style="color:red"><b>bold</b> <img src="https://example.com/a.png"> <span class="x">text</span></p>');
    });
    expect(onChange).toHaveBeenLastCalledWith('<p><strong>bold</strong> text</p>');
  });

  it('Ctrl/Cmd+Enter is left to the host: no line break is written', async () => {
    const { editable, onChange } = await openEditor('<p>hello</p>');
    // The host reads the key as the record page's panel does: a prevented key
    // is one the field already used.
    const seen: boolean[] = [];
    editable.parentElement!.addEventListener('keydown', (event) => seen.push(event.defaultPrevented));
    fireEvent.keyDown(editable, { key: 'Enter', ctrlKey: true });
    fireEvent.keyDown(editable, { key: 'Enter', metaKey: true });
    expect(onChange).not.toHaveBeenCalled();
    expect(seen).toEqual([false, false]);
  });

  it("the host's wiring lands on the editable element", async () => {
    render(
      <RichTextField
        value="<p>a</p>"
        onChange={() => {}}
        field={richtext}
        error="Required"
        {...({ id: 'notes-form-item', 'aria-describedby': 'notes-desc' } as object)}
      />,
    );
    await screen.findByTestId('richtext-editor');
    const editable = document.querySelector<HTMLElement>('[contenteditable="true"]')!;
    expect(editable).toHaveAttribute('id', 'notes-form-item');
    expect(editable).toHaveAttribute('aria-describedby', 'notes-desc');
    expect(editable).toHaveAttribute('aria-invalid', 'true');
  });

  it('a disabled field opens a read-only editor with the toolbar off', async () => {
    render(<RichTextField value="<p>a</p>" onChange={() => {}} field={richtext} {...({ disabled: true } as object)} />);
    await screen.findByTestId('richtext-editor');
    expect(document.querySelector('[contenteditable="false"]')).not.toBeNull();
    expect(screen.getByTestId('richtext-toolbar-bold')).toBeDisabled();
  });
});

describe('the formatted editors keep room for the character counter (objectstack#39768)', () => {
  // `pe-*` is the end side: the right, and the left in a right-to-left page.
  async function roomOf(field: Record<string, unknown>) {
    const { unmount } = render(<RichTextField value="" onChange={() => {}} field={{ name: 'notes', label: 'Notes', ...field } as any} />);
    await screen.findByTestId('richtext-editor');
    const classes = document.querySelector('[contenteditable="true"]')!.className.split(/\s+/);
    unmount();
    return classes.filter((c) => /^p[erlx]-/.test(c));
  }

  it.each(['richtext', 'markdown'])('%s: a full line stops before the counter, and with no limit nothing is reserved', async (type) => {
    expect(await roomOf({ type, maxLength: 500 })).toEqual(['px-3', 'pe-16']);
    expect(await roomOf({ type, maxLength: 32000 })).toEqual(['px-3', 'pe-24']);
    expect(await roomOf({ type })).toEqual(['px-3']);
    // The button stands over the toolbar or the switch row, not over the text.
    expect(await roomOf({ type, mobile_fullscreen: true })).toEqual(['px-3']);
  });

  it('the dialog counts in its footer, so its editor reserves nothing', async () => {
    render(<RichTextField value="" onChange={() => {}} field={{ ...richtext, maxLength: 500, mobile_fullscreen: true } as any} />);
    await screen.findByTestId('richtext-editor');
    fireEvent.click(screen.getByTestId('richtext-fullscreen-toggle'));
    const inDialog = await screen.findByTestId('richtext-fullscreen-input');
    expect(inDialog.className).toContain('px-3');
    expect(inDialog.className).not.toMatch(/\bpe-/);
  });
});
