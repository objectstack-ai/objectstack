/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { cn } from '@object-ui/components';
import type { highlightCode as HighlightCode } from './code-highlight/highlightCode.js';

/**
 * CodeSurface — the one code box of the field widgets (objectstack#40010).
 *
 * `code` and `json` edit and read through it. It is a `pre` of highlighted
 * tokens under a `textarea` whose text is transparent, both in the same grid
 * cell with the same font, so the caret and selection sit on the coloured
 * text. The box grows with the content from {@link MIN_LINES} to
 * {@link MAX_LINES} lines; past that the box scrolls as one, both layers
 * together, so there is no scroll position to keep in step.
 *
 * Keys: Tab indents by two spaces (each selected line when the selection
 * spans lines), Shift+Tab outdents, Enter is a new line (the in-place host's
 * Enter-to-save is left to Mod+Enter), and Esc is the host's.
 *
 * Highlighting is `lowlight` with nine grammars, loaded on first use in a
 * chunk of its own (`./code-highlight/highlightCode`). Until it has loaded,
 * if it fails to load, and for a language it does not know, the text shows
 * plain.
 */

/** The box's line height in px: `leading-5`. */
export const CODE_SURFACE_LINE_PX = 20;
/** The fewest lines the box shows, empty included. */
export const MIN_LINES = 3;
/** The most lines the box shows before it scrolls. */
export const MAX_LINES = 16;
/** `py-2` above and below, and a 1px border on each side. */
const CHROME_PX = 16 + 2;

/**
 * The token colours, light and dark. Written as classes on the box rather
 * than as rules in `index.css`: the console compiles the fields source with
 * its own Tailwind entry and never loads that stylesheet, so a rule there
 * would colour nothing in the app.
 */
const TOKEN_COLOURS = cn(
  '[&_.hljs-keyword]:text-violet-700 dark:[&_.hljs-keyword]:text-violet-300',
  '[&_.hljs-built_in]:text-cyan-700 dark:[&_.hljs-built_in]:text-cyan-300',
  '[&_.hljs-type]:text-cyan-700 dark:[&_.hljs-type]:text-cyan-300',
  '[&_.hljs-literal]:text-rose-700 dark:[&_.hljs-literal]:text-rose-300',
  '[&_.hljs-number]:text-amber-700 dark:[&_.hljs-number]:text-amber-300',
  '[&_.hljs-string]:text-emerald-700 dark:[&_.hljs-string]:text-emerald-300',
  '[&_.hljs-regexp]:text-emerald-700 dark:[&_.hljs-regexp]:text-emerald-300',
  '[&_.hljs-attr]:text-sky-700 dark:[&_.hljs-attr]:text-sky-300',
  '[&_.hljs-attribute]:text-sky-700 dark:[&_.hljs-attribute]:text-sky-300',
  '[&_.hljs-property]:text-sky-700 dark:[&_.hljs-property]:text-sky-300',
  '[&_.hljs-variable]:text-sky-700 dark:[&_.hljs-variable]:text-sky-300',
  '[&_.hljs-title]:text-blue-700 dark:[&_.hljs-title]:text-blue-300',
  '[&_.hljs-tag]:text-pink-700 dark:[&_.hljs-tag]:text-pink-300',
  '[&_.hljs-name]:text-pink-700 dark:[&_.hljs-name]:text-pink-300',
  '[&_.hljs-selector-tag]:text-pink-700 dark:[&_.hljs-selector-tag]:text-pink-300',
  '[&_.hljs-selector-class]:text-blue-700 dark:[&_.hljs-selector-class]:text-blue-300',
  '[&_.hljs-meta]:text-muted-foreground',
  '[&_.hljs-comment]:text-muted-foreground [&_.hljs-comment]:italic',
);

type Highlighter = typeof HighlightCode;

let highlighter: Highlighter | null = null;
let loading: Promise<Highlighter | null> | null = null;

/** Loads the highlighter once; `null` when its chunk cannot be fetched. */
export function loadCodeHighlighter(): Promise<Highlighter | null> {
  if (highlighter) return Promise.resolve(highlighter);
  if (!loading) {
    loading = import('./code-highlight/highlightCode.js').then(
      (m) => (highlighter = m.highlightCode),
      () => {
        // A failed fetch leaves the text plain; the next surface tries again.
        loading = null;
        return null;
      },
    );
  }
  return loading;
}

function useHighlighter(): Highlighter | null {
  const [loaded, setLoaded] = React.useState<Highlighter | null>(() => highlighter);
  React.useEffect(() => {
    if (loaded) return;
    let live = true;
    void loadCodeHighlighter().then((h) => {
      if (live && h) setLoaded(() => h);
    });
    return () => {
      live = false;
    };
  }, [loaded]);
  return loaded;
}

/** How many lines the box shows for a text. */
export function codeSurfaceLines(text: string): number {
  const lines = text.split('\n').length;
  return Math.min(MAX_LINES, Math.max(MIN_LINES, lines));
}

/** The line starts (indices) a selection touches. */
function selectedLineStarts(text: string, start: number, end: number): number[] {
  const starts: number[] = [];
  let i = text.lastIndexOf('\n', start - 1) + 1;
  // A selection ending at a line's first character does not take that line.
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
  while (i <= last) {
    starts.push(i);
    const next = text.indexOf('\n', i);
    if (next === -1 || next >= last) break;
    i = next + 1;
  }
  return starts;
}

/**
 * Tab and Shift+Tab: the next text and selection, or `null` when Shift+Tab
 * has nothing to outdent.
 */
export function indentText(
  text: string,
  start: number,
  end: number,
  outdent: boolean,
): { text: string; start: number; end: number } | null {
  const multiLine = text.slice(start, end).includes('\n');
  if (!outdent && !multiLine) {
    return { text: text.slice(0, start) + '  ' + text.slice(end), start: start + 2, end: start + 2 };
  }
  const starts = selectedLineStarts(text, start, end);
  let next = text;
  let newStart = start;
  let newEnd = end;
  // From the last line back, so earlier indices stay valid.
  for (let k = starts.length - 1; k >= 0; k--) {
    const at = starts[k];
    if (outdent) {
      const remove = next.startsWith('  ', at) ? 2 : next.startsWith(' ', at) ? 1 : 0;
      if (!remove) continue;
      next = next.slice(0, at) + next.slice(at + remove);
      if (at < newStart) newStart = Math.max(at, newStart - remove);
      newEnd = Math.max(at, newEnd - remove);
    } else {
      next = next.slice(0, at) + '  ' + next.slice(at);
      if (at <= newStart) newStart += 2;
      newEnd += 2;
    }
  }
  if (next === text) return null;
  return { text: next, start: newStart, end: newEnd };
}

export interface CodeSurfaceProps {
  value: string;
  onChange?: (next: string) => void;
  /** A highlight.js language name or alias; unknown ones show plain text. */
  language?: string;
  /** The read face: the same box, no text area. */
  readOnly?: boolean;
  disabled?: boolean;
  placeholder?: string;
  /** In a grid cell or the record page's in-place layer: at least 28rem wide. */
  inCell?: boolean;
  invalid?: boolean;
  className?: string;
  /** DOM props for the text area (id, name, aria-*, handlers). */
  textareaProps?: React.TextareaHTMLAttributes<HTMLTextAreaElement> & Record<string, unknown>;
  textareaRef?: React.Ref<HTMLTextAreaElement>;
}

export function CodeSurface({
  value,
  onChange,
  language,
  readOnly,
  disabled,
  placeholder,
  inCell,
  invalid,
  className,
  textareaProps,
  textareaRef,
}: CodeSurfaceProps) {
  const highlight = useHighlighter();
  const ownRef = React.useRef<HTMLTextAreaElement | null>(null);
  const pendingSelection = React.useRef<[number, number] | null>(null);

  React.useLayoutEffect(() => {
    const sel = pendingSelection.current;
    if (!sel || !ownRef.current) return;
    pendingSelection.current = null;
    ownRef.current.setSelectionRange(sel[0], sel[1]);
  });

  const setRefs = React.useCallback(
    (el: HTMLTextAreaElement | null) => {
      ownRef.current = el;
      if (typeof textareaRef === 'function') textareaRef(el);
      else if (textareaRef) (textareaRef as React.MutableRefObject<HTMLTextAreaElement | null>).current = el;
    },
    [textareaRef],
  );

  const tokens = React.useMemo(
    () => (highlight && value ? highlight(value, language) : null),
    [highlight, value, language],
  );
  const lines = codeSurfaceLines(value);

  // A trailing new line draws no line box in a `pre`; the space makes the
  // last, empty line as tall as the text area's.
  const tail = value.endsWith('\n') ? ' ' : '';
  const layer = 'col-start-1 row-start-1 m-0 min-w-full p-2 whitespace-pre [tab-size:2] font-mono text-[13px] leading-5';

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    (textareaProps?.onKeyDown as React.KeyboardEventHandler<HTMLTextAreaElement> | undefined)?.(e);
    if (e.defaultPrevented || e.nativeEvent.isComposing) return;
    if (e.key === 'Tab' && !e.altKey && !e.metaKey && !e.ctrlKey) {
      const el = e.currentTarget;
      const next = indentText(el.value, el.selectionStart, el.selectionEnd, e.shiftKey);
      e.preventDefault();
      if (!next) return;
      pendingSelection.current = [next.start, next.end];
      onChange?.(next.text);
      return;
    }
    // Enter is a new line here; a host's Enter-to-save waits for Mod+Enter.
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) e.stopPropagation();
  };

  return (
    <div
      data-slot="code-surface"
      data-language={language || undefined}
      data-highlighted={tokens ? 'true' : 'false'}
      data-lines={lines}
      className={cn(
        'relative overflow-auto rounded-md border border-input bg-background text-foreground shadow-xs',
        !readOnly && 'focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50',
        invalid && 'border-destructive focus-within:border-destructive focus-within:ring-destructive/20',
        disabled && 'cursor-not-allowed opacity-50',
        inCell ? 'min-w-[28rem]' : 'w-full',
        TOKEN_COLOURS,
        className,
      )}
      style={{ height: lines * CODE_SURFACE_LINE_PX + CHROME_PX }}
    >
      <div className="grid min-h-full w-max min-w-full">
        <pre aria-hidden={readOnly ? undefined : true} className={cn(layer, 'pointer-events-none')}>
          {readOnly && !value ? null : tokens ?? value}
          {tail}
        </pre>
        {readOnly ? null : (
          <textarea
            {...textareaProps}
            ref={setRefs}
            value={value}
            onChange={(e) => onChange?.(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={placeholder}
            disabled={disabled}
            readOnly={false}
            rows={1}
            wrap="off"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            aria-invalid={!!invalid}
            className={cn(
              layer,
              'h-full w-full resize-none overflow-hidden border-0 bg-transparent text-transparent caret-foreground outline-none',
              'placeholder:text-muted-foreground selection:bg-primary/20 selection:text-transparent',
              'disabled:cursor-not-allowed',
            )}
          />
        )}
      </div>
    </div>
  );
}
