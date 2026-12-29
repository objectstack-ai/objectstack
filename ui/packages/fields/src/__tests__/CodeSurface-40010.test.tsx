/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40010 — the code surface `code` and `json` edit and read with:
 * a box that grows from 3 to 16 lines, Tab / Shift+Tab indenting by two
 * spaces, a read-only face, and highlighting that loads on first use and
 * falls back to plain text.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import {
  CodeSurface,
  CODE_SURFACE_LINE_PX,
  MAX_LINES,
  MIN_LINES,
  codeSurfaceLines,
  indentText,
  loadCodeHighlighter,
} from '../widgets/CodeSurface';
import { CodeField } from '../widgets/CodeField';

const surface = (container: HTMLElement) =>
  container.querySelector('[data-slot="code-surface"]') as HTMLElement;

/** The box height for `n` lines: 20px a line, 8px padding top and bottom, 1px border each side. */
const heightFor = (n: number) => `${n * CODE_SURFACE_LINE_PX + 18}px`;

function Controlled({ initial = '', language = 'json' }: { initial?: string; language?: string }) {
  const [value, setValue] = React.useState(initial);
  return <CodeSurface value={value} onChange={setValue} language={language} />;
}

describe('the box grows with the code (objectstack#40010)', () => {
  it('opens 3 lines tall when empty', () => {
    const { container } = render(<CodeSurface value="" onChange={vi.fn()} />);
    expect(surface(container)).toHaveAttribute('data-lines', String(MIN_LINES));
    expect(surface(container).style.height).toBe(heightFor(3));
  });

  it('grows line by line between the limits', () => {
    const { container } = render(<CodeSurface value={'a\nb\nc\nd\ne'} onChange={vi.fn()} />);
    expect(surface(container).style.height).toBe(heightFor(5));
  });

  it('stops at 16 lines for a 30-line value, and the box scrolls as one', () => {
    const thirty = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n');
    const { container } = render(<CodeSurface value={thirty} onChange={vi.fn()} />);
    expect(surface(container)).toHaveAttribute('data-lines', String(MAX_LINES));
    expect(surface(container).style.height).toBe(heightFor(16));
    expect(surface(container)).toHaveClass('overflow-auto');
    // The text area does not scroll on its own: the box does.
    expect(screen.getByRole('textbox')).toHaveClass('overflow-hidden');
  });

  it('counts lines, not characters', () => {
    expect(codeSurfaceLines('')).toBe(3);
    expect(codeSurfaceLines('x'.repeat(500))).toBe(3);
    expect(codeSurfaceLines('\n'.repeat(9))).toBe(10);
    expect(codeSurfaceLines('\n'.repeat(99))).toBe(16);
  });
});

describe('Tab and Shift+Tab (objectstack#40010)', () => {
  it('Tab inserts two spaces at the caret', () => {
    render(<Controlled initial="ab" />);
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    box.setSelectionRange(1, 1);
    fireEvent.keyDown(box, { key: 'Tab' });
    expect(box.value).toBe('a  b');
    expect(box.selectionStart).toBe(3);
  });

  it('Tab over a selection of lines indents each line', () => {
    render(<Controlled initial={'one\ntwo\nthree'} />);
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    box.setSelectionRange(0, 7);
    fireEvent.keyDown(box, { key: 'Tab' });
    expect(box.value).toBe('  one\n  two\nthree');
  });

  it('Shift+Tab outdents the line, and does nothing at the margin', () => {
    render(<Controlled initial={'    one\ntwo'} />);
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    box.setSelectionRange(5, 5);
    fireEvent.keyDown(box, { key: 'Tab', shiftKey: true });
    expect(box.value).toBe('  one\ntwo');
    box.setSelectionRange(9, 9);
    fireEvent.keyDown(box, { key: 'Tab', shiftKey: true });
    expect(box.value).toBe('  one\ntwo');
  });

  it('keeps the Tab key from leaving the box', () => {
    render(<Controlled initial="" />);
    const box = screen.getByRole('textbox');
    const notPrevented = fireEvent.keyDown(box, { key: 'Tab' });
    expect(notPrevented).toBe(false);
  });

  it('leaves Esc to the host', () => {
    const onKeyDown = vi.fn();
    render(
      <div onKeyDown={(e) => onKeyDown(e.key, e.defaultPrevented)}>
        <Controlled initial="x" />
      </div>,
    );
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(onKeyDown).toHaveBeenCalledWith('Escape', false);
  });

  it('keeps a bare Enter from the host, and lets Mod+Enter through', () => {
    const onKeyDown = vi.fn();
    render(
      <div onKeyDown={(e) => onKeyDown(e.key)}>
        <Controlled initial="x" />
      </div>,
    );
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(onKeyDown).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', ctrlKey: true });
    expect(onKeyDown).toHaveBeenCalledWith('Enter');
  });

  it('indentText is pure over the text and selection', () => {
    expect(indentText('x', 0, 0, false)).toEqual({ text: '  x', start: 2, end: 2 });
    expect(indentText('x', 0, 0, true)).toBeNull();
    expect(indentText(' x', 1, 1, true)).toEqual({ text: 'x', start: 0, end: 0 });
  });
});

describe('the read-only face (objectstack#40010)', () => {
  it('is the same box with no text area', () => {
    const { container } = render(<CodeSurface value={'{\n  "a": 1\n}'} language="json" readOnly />);
    expect(surface(container)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(surface(container).textContent).toContain('"a": 1');
  });

  it('CodeField reads through it', () => {
    const { container } = render(
      <CodeField value={'SELECT 1'} onChange={vi.fn()} field={{ name: 'q', type: 'code', language: 'sql' } as any} readonly />,
    );
    expect(surface(container)).toHaveAttribute('data-language', 'sql');
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('highlighting (objectstack#40010)', () => {
  it('colours JSON in edit and read once the highlighter has loaded', async () => {
    await loadCodeHighlighter();
    const edit = render(<CodeSurface value={'{"a": 1}'} onChange={vi.fn()} language="json" />);
    await waitFor(() => expect(surface(edit.container)).toHaveAttribute('data-highlighted', 'true'));
    expect(edit.container.querySelector('.hljs-attr')?.textContent).toBe('"a"');
    expect(edit.container.querySelector('.hljs-number')?.textContent).toBe('1');
    edit.unmount();

    const read = render(<CodeSurface value={'{"a": true}'} language="json" readOnly />);
    expect(surface(read.container)).toHaveAttribute('data-highlighted', 'true');
    expect(read.container.querySelector('.hljs-literal')?.textContent).toBe('true');
  });

  it('shows plain text for a language it does not know', async () => {
    await loadCodeHighlighter();
    const { container } = render(<CodeSurface value="whatever" onChange={vi.fn()} language="cobol" />);
    expect(surface(container)).toHaveAttribute('data-highlighted', 'false');
    expect(container.querySelector('pre')?.textContent).toBe('whatever');
    expect(container.querySelector('[class^="hljs-"]')).toBeNull();
  });
});
