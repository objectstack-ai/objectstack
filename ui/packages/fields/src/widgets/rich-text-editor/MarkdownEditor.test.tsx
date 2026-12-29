/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A `markdown` field is edited visually, with its source on a switch, and
 * stores Markdown (objectstack#40474), read through the widget the record
 * form draws (`RichTextField`).
 *
 *   - 「可视 | 源码」 is a radio group; visual is the default; the choice is
 *     one browser-wide preference; both modes edit and switching carries the
 *     value; focus follows a switch.
 *   - Opening writes nothing, for every corpus document (acceptance 1), and a
 *     value the visual editor cannot keep opens as source with a notice the
 *     textarea is described by, saved untouched (acceptance 3); forcing the
 *     visual mode takes a confirmation.
 *   - The toolbar writes Markdown, with section headings in business words
 *     and no H1 button; a paste stores plain Markdown (acceptance 5).
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { Editor } from '@tiptap/react';
import type { MarkdownFieldMetadata } from '@object-ui/types';
import { RichTextField } from '../RichTextField';
import { MODE_STORAGE_KEY } from './MarkdownEditor';
import { MARKDOWN_EDITOR_TABLE_CLASS } from './markdownExtensions';
import { readCorpus } from './__tests__/markdown/markdownReadings';
// The editor sits behind `import()`: load it at module scope so the lazy
// boundary resolves at once (ui/AGENTS.md, test discipline).
import './MarkdownEditor.js';

const markdown: MarkdownFieldMetadata = { type: 'markdown', name: 'body', label: 'Body' };

beforeEach(() => localStorage.removeItem(MODE_STORAGE_KEY));
afterEach(cleanup);

function editorOf(): Editor {
  const element = document.querySelector<HTMLElement>('[contenteditable]');
  const editor = (element as (HTMLElement & { editor?: Editor }) | null)?.editor;
  expect(editor, 'the editable element carries its editor').toBeDefined();
  return editor!;
}

async function openField(value: string, onChange = vi.fn()) {
  const view = render(<RichTextField value={value} onChange={onChange} field={markdown} />);
  await screen.findByTestId('markdown-mode-switch');
  return { ...view, onChange };
}

const radio = (name: string) => screen.getByRole('radio', { name });

describe('RichTextField — markdown gets a visual / source editor (objectstack#40474)', () => {
  it('opens visually by default, with the mode switch and the section-heading buttons and no H1 button', async () => {
    await openField('# Title\n\nHello **world**.');
    expect(screen.getByRole('radiogroup', { name: 'Editing mode' })).toBeInTheDocument();
    expect(radio('Visual')).toHaveAttribute('aria-checked', 'true');
    expect(radio('Source')).toHaveAttribute('aria-checked', 'false');
    const toolbar = screen.getByRole('toolbar', { name: 'Formatting' });
    expect(toolbar).toContainElement(screen.getByRole('button', { name: 'Section heading' }));
    expect(toolbar).toContainElement(screen.getByRole('button', { name: 'Subsection heading' }));
    expect(screen.queryByRole('button', { name: /heading 1/i })).toBeNull();
    expect(document.querySelector('[contenteditable="true"] h1')).toHaveTextContent('Title');
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('opening any corpus document and leaving it writes nothing; one the editor cannot keep opens as source', async () => {
    const corpus = await readCorpus();
    for (const doc of corpus) {
      const onChange = vi.fn();
      const view = render(<RichTextField value={doc.source} onChange={onChange} field={markdown} />);
      await screen.findByTestId('markdown-mode-switch');
      const textarea = document.querySelector('textarea');
      if (doc.group === 'fallback') {
        expect(textarea, doc.name).toHaveValue(doc.source);
        expect(screen.getByTestId('richtext-source-notice'), doc.name).toBeInTheDocument();
      }
      expect(onChange, doc.name).not.toHaveBeenCalled();
      view.unmount();
    }
  });

  it('switching to source shows the stored bytes, both modes edit, and switching back carries the edit', async () => {
    const value = 'Intro  \nnext\n\n* one\n* two\n';
    const { onChange, rerender } = await openField(value);
    fireEvent.click(radio('Source'));
    const textarea = document.querySelector('textarea')!;
    expect(textarea).toHaveValue(value);
    await waitFor(() => expect(textarea).toHaveFocus());
    fireEvent.change(textarea, { target: { value: `${value}\n## Added` } });
    expect(onChange).toHaveBeenLastCalledWith(`${value}\n## Added`);
    rerender(<RichTextField value={`${value}\n## Added`} onChange={onChange} field={markdown} />);
    fireEvent.click(radio('Visual'));
    await waitFor(() => expect(document.querySelector('[contenteditable="true"] h2')).toHaveTextContent('Added'));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('the mode switch moves with the arrow keys', async () => {
    await openField('Hello.');
    radio('Visual').focus();
    fireEvent.keyDown(radio('Visual'), { key: 'ArrowRight' });
    expect(radio('Source')).toHaveAttribute('aria-checked', 'true');
    expect(radio('Source')).toHaveFocus();
  });

  it('the mode choice is remembered across a remount (a refresh), one key for every field', async () => {
    const first = await openField('Hello.');
    fireEvent.click(radio('Source'));
    expect(localStorage.getItem(MODE_STORAGE_KEY)).toBe('source');
    first.unmount();
    render(<RichTextField value="Other." onChange={() => {}} field={{ ...markdown, name: 'summary' }} />);
    expect(await screen.findByTestId('markdown-editor-source')).toBeInTheDocument();
    expect(screen.queryByTestId('richtext-source-notice')).toBeNull();
  });

  it.each([
    ['richtext-toolbar-h2', '## hello'],
    ['richtext-toolbar-h3', '### hello'],
    ['richtext-toolbar-bullet-list', '- hello'],
    ['richtext-toolbar-ordered-list', '1. hello'],
    ['richtext-toolbar-bold', '**hello**'],
    ['richtext-toolbar-quote', '> hello'],
    ['richtext-toolbar-code-block', '```\nhello\n```'],
  ])('%s writes %s', async (button, expected) => {
    const { onChange } = await openField('hello');
    act(() => {
      editorOf().commands.selectAll();
    });
    fireEvent.click(screen.getByTestId(button));
    expect(onChange).toHaveBeenLastCalledWith(expected);
  });

  it('inserting a table writes a GFM table', async () => {
    const { onChange } = await openField('Totals');
    act(() => {
      editorOf().commands.focus('end');
    });
    fireEvent.click(screen.getByTestId('richtext-toolbar-table'));
    expect(onChange).toHaveBeenLastCalledWith('Totals\n\n|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |');
  });

  it("a table's header row, a row of th cells in the tbody, is styled the way the read-only display draws its thead", async () => {
    await openField('| Item | Owner |\n| --- | --- |\n| Laptop | IT |');
    const editable = document.querySelector<HTMLElement>('[contenteditable="true"]')!;
    expect(editable.querySelector('tbody > tr:first-child > th'), 'no thead in the editor').toHaveTextContent('Item');
    for (const token of MARKDOWN_EDITOR_TABLE_CLASS.split(/\s+/)) expect(editable).toHaveClass(token);
  });

  it('an edit undone writes the stored bytes back, not a re-serialization', async () => {
    const value = 'Intro\n\n* one\n* two\n';
    const { onChange } = await openField(value);
    act(() => {
      editorOf().chain().focus('end').insertContent('!').run();
    });
    expect(onChange).toHaveBeenLastCalledWith('Intro\n\n- one\n- two!');
    act(() => {
      editorOf().commands.undo();
    });
    expect(onChange).toHaveBeenLastCalledWith(value);
  });

  it('a value with an image opens as source with a notice the textarea is described by; visual says why and asks first', async () => {
    const value = 'See ![diagram](https://example.com/a.png) here.';
    const { onChange } = await openField(value);
    const notice = screen.getByTestId('richtext-source-notice');
    expect(notice).toHaveTextContent('This content has formatting the visual editor cannot keep, so it opened in source mode.');
    const textarea = document.querySelector('textarea')!;
    expect(textarea).toHaveValue(value);
    expect(textarea.getAttribute('aria-describedby')?.split(' ')).toContain(notice.id);
    expect(radio('Visual')).toHaveAttribute('aria-disabled', 'true');
    expect(radio('Visual')).toHaveAttribute('title', notice.textContent);

    fireEvent.click(radio('Visual'));
    expect(await screen.findByTestId('markdown-force-visual')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep source' }));
    expect(document.querySelector('textarea')).toHaveValue(value);

    fireEvent.click(radio('Visual'));
    fireEvent.click(await screen.findByTestId('markdown-force-visual-confirm'));
    expect(await screen.findByTestId('markdown-editor-visual')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a value reset from outside to one the editor cannot keep switches to source with the notice', async () => {
    const onChange = vi.fn();
    const { rerender } = await openField('Plain.', onChange);
    rerender(<RichTextField value={'<div>raw</div>'} onChange={onChange} field={markdown} />);
    expect(await screen.findByTestId('richtext-source-notice')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('pasted HTML stores plain Markdown: structure kept, styles and tags gone, an H1 becomes a section heading', async () => {
    const { onChange } = await openField('');
    act(() => {
      editorOf().view.pasteHTML(
        '<h1 style="font-size:20pt">Title</h1><ul><li><p class="MsoNormal"><b style="color:red">one</b></p></li><li><p>two</p></li></ul>' +
          '<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td><span style="x">2</span></td></tr></table><p><a href="https://example.com">link</a></p>',
      );
    });
    const stored = onChange.mock.lastCall?.[0] as string;
    expect(stored).toBe('## Title\n\n- **one**\n- two\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n[link](https://example.com)');
    expect(stored).not.toMatch(/<|style/);
  });

  it('a pasted image is left out, with a notice', async () => {
    const { onChange } = await openField('');
    act(() => {
      editorOf().view.pasteHTML('<p>before <img src="https://example.com/a.png"> after</p>');
    });
    expect(onChange).toHaveBeenLastCalledWith('before after');
    expect(screen.getByTestId('markdown-image-dropped')).toBeInTheDocument();
  });

  it('pasted plain text that reads as Markdown is parsed as Markdown', async () => {
    const { onChange } = await openField('');
    const editable = document.querySelector<HTMLElement>('[contenteditable="true"]')!;
    const text = '# Steps\n\n- **one**\n- two';
    fireEvent.paste(editable, { clipboardData: { getData: (type: string) => (type === 'text/plain' ? text : ''), files: [], types: ['text/plain'] } });
    expect(onChange).toHaveBeenLastCalledWith('## Steps\n\n- **one**\n- two');
  });
});

// Both surfaces share one class list, and jsdom has no layout: what is held
// here is the shape that makes the measured widths true in a browser.
const classesOf = (element: Element | null) => (element?.className ?? '').split(/\s+/);

describe('the formatting toolbar never sets the width of the form (objectstack#44731)', () => {
  it.each(['markdown', 'richtext'] as const)('%s: the buttons wrap where they do not fit, and the row has no fixed height', async (type) => {
    render(<RichTextField value="" onChange={() => {}} field={{ ...markdown, type } as unknown as MarkdownFieldMetadata} />);
    const classes = classesOf(await screen.findByRole('toolbar', { name: 'Formatting' }));
    expect(classes).toEqual(expect.arrayContaining(['flex', 'flex-wrap', 'min-h-8']));
    expect(classes).not.toContain('h-8');
    // Scrolling would hide the last buttons.
    expect(classes.join(' ')).not.toMatch(/overflow-/);
    // Nor does a long address or a wide table in the text.
    expect(classesOf(screen.getByTestId('richtext-content'))).toEqual(expect.arrayContaining(['[contain:inline-size]', 'overflow-x-auto']));
  });
});

describe('the full-screen button stands beside what the editor draws, never over it (objectstack#44730)', () => {
  const open = (type: 'markdown' | 'richtext', value: string, mobile_fullscreen = true) =>
    render(<RichTextField value={value} onChange={() => {}} field={{ ...markdown, type, mobile_fullscreen } as unknown as MarkdownFieldMetadata} />);

  it('markdown: the button is at the end of the Visual / Source row, which leaves it room', async () => {
    open('markdown', 'Hello.');
    const row = await screen.findByTestId('markdown-mode-row');
    expect(row).toContainElement(radio('Source'));
    expect(classesOf(row)).toEqual(expect.arrayContaining(['pe-9', 'min-h-7']));
    const toggle = screen.getByTestId('richtext-fullscreen-toggle');
    expect(classesOf(toggle.parentElement)).toEqual(
      expect.arrayContaining(['absolute', 'top-0', 'end-0', 'size-7', '[&>button]:top-0', '[&>button]:end-0']),
    );
  });

  it('markdown: the Source tab switches the mode, the button opens the dialog, and neither does the other', async () => {
    open('markdown', 'Hello.');
    await screen.findByTestId('markdown-mode-row');
    fireEvent.click(radio('Source'));
    expect(radio('Source')).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByTestId('richtext-fullscreen-dialog')).toBeNull();
    fireEvent.click(screen.getByTestId('richtext-fullscreen-toggle'));
    const dialog = screen.getByTestId('richtext-fullscreen-dialog');
    // The dialog's own copy has no button over it, so its row keeps no room.
    expect(classesOf(dialog.querySelector('[data-testid="markdown-mode-row"]'))).not.toContain('pe-9');
  });

  it('richtext: the toolbar, or the notice of a value that opens as HTML, leaves the corner free', async () => {
    const view = open('richtext', '<p>hello</p>');
    expect(classesOf(await screen.findByRole('toolbar'))).toContain('pe-10');
    view.unmount();
    open('richtext', '<table><tbody><tr><td>1</td></tr></tbody></table>');
    expect(classesOf(await screen.findByTestId('richtext-source-notice'))).toContain('pe-10');
  });

  it('CONTROL: with no button nothing is reserved', async () => {
    const view = open('markdown', 'Hello.', false);
    expect(classesOf(await screen.findByTestId('markdown-mode-row')).join(' ')).not.toMatch(/\bpe-/);
    view.unmount();
    open('richtext', '<p>hello</p>', false);
    expect(classesOf(await screen.findByRole('toolbar')).join(' ')).not.toMatch(/\bpe-/);
  });
});
