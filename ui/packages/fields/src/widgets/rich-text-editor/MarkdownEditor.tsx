/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The `markdown` field's editor: visual by default, its source on a switch,
 * and the stored value always Markdown (objectstack#40474).
 *
 * LAZY, in the same chunk as the `richtext` editor: `RichTextField` reaches
 * it only through `import()`, so the codec and the table extension stay off
 * the form's first load.
 *
 * Invariants the tests hold (`MarkdownEditor.test.tsx`):
 *   - Both modes edit, and switching carries the current value across. The
 *     choice is one per-browser preference ({@link MODE_STORAGE_KEY}).
 *   - Opening writes nothing, in either mode: Markdown is re-serialized only
 *     after a real change in visual mode, and an edit that returns the
 *     document to what was opened writes the stored bytes back.
 *   - A value the visual editor cannot keep (`readMarkdownValue`) opens in
 *     source mode with a one-line notice the textarea is described by; the
 *     visual mode then says why it is unavailable, and forcing it takes a
 *     confirmation that formatting will be rewritten.
 */

import React, { useEffect, useId, useRef, useState } from 'react';
import type { Content, Editor } from '@tiptap/react';
import { Bold, Code, Heading2, Heading3, Italic, List, ListOrdered, Minus, RemoveFormatting, SquareCode, Strikethrough, Table, TextQuote } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  cn,
} from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/react';
import { sanitizeHtml } from '../sanitizedHtml.js';
import { FormattedEditor, hasFiles, LinkButton, TOOLBAR_CLASS, ToolbarButton, type EditorFormat, type RichTextEditorProps, type ToolbarState } from './RichTextEditor.js';
import { MARKDOWN_EDITOR_EXTENSIONS, MARKDOWN_EDITOR_TABLE_CLASS } from './markdownExtensions.js';
import { parseMarkdown, pastedMarkdown, readMarkdownValue, serializeMarkdown, type MarkdownDocument } from './markdownCodec.js';

export type MarkdownEditorMode = 'visual' | 'source';

/** The one browser-wide key the mode choice is remembered under, for every markdown field. */
export const MODE_STORAGE_KEY = 'objectui:fields:markdown-editor-mode';

function storedMode(): MarkdownEditorMode {
  try {
    return globalThis.localStorage?.getItem(MODE_STORAGE_KEY) === 'source' ? 'source' : 'visual';
  } catch {
    return 'visual';
  }
}

function storeMode(mode: MarkdownEditorMode): void {
  try {
    globalThis.localStorage?.setItem(MODE_STORAGE_KEY, mode);
  } catch {
    // A browser that refuses storage keeps the choice for this mount only.
  }
}

/** A pasted H1 is a section heading here: the article's `#` is its title. */
function demoteH1(node: Content): Content {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return node;
  const json = node as { type?: string; attrs?: Record<string, unknown>; content?: Content[] };
  const attrs = json.type === 'heading' && json.attrs?.level === 1 ? { ...json.attrs, level: 2 } : json.attrs;
  return { ...json, ...(attrs ? { attrs } : {}), ...(json.content ? { content: json.content.map(demoteH1) } : {}) } as Content;
}

/** The markdown format for the shared editor; `onImageDropped` is told when a paste carried an image the editor left out. */
function markdownFormat(onImageDropped: () => void): EditorFormat {
  return {
    extensions: MARKDOWN_EDITOR_EXTENSIONS,
    write: (editor) => (editor.isEmpty ? '' : serializeMarkdown(editor.state.doc)),
    read: (value) => {
      const reading = readMarkdownValue(value);
      return reading.mode === 'visual' ? (reading.doc.toJSON() as Content) : null;
    },
    // Through the read sanitizer, then the editor's schema: styles go, structure stays.
    transformPastedHTML: (html) => {
      if (/<img\b/i.test(html)) onImageDropped();
      return sanitizeHtml(html).replace(/<(\/?)h1\b/gi, '<$1h2');
    },
    handlePaste: (_editor, event) => {
      const data = event.clipboardData;
      const html = data?.getData('text/html');
      const text = data?.getData('text/plain');
      if (hasFiles(data) && !html && !text) {
        onImageDropped();
        return true;
      }
      return false;
    },
    pastedText: (text) => pastedMarkdown(text)?.content?.map(demoteH1) ?? null,
    toolbar: (editor, state) => <MarkdownToolbar editor={editor} state={state} />,
    contentClass: MARKDOWN_EDITOR_TABLE_CLASS,
  };
}

function MarkdownToolbar({ editor, state }: { editor: Editor; state: ToolbarState }) {
  const { t } = useObjectTranslation();
  const off = !state.editable;
  const run = (command: (chain: ReturnType<Editor['chain']>) => ReturnType<Editor['chain']>) => () => {
    command(editor.chain().focus()).run();
  };
  return (
    <div
      role="toolbar"
      aria-label={t('fields.richText.editor.toolbar', { defaultValue: 'Formatting' })}
      className={TOOLBAR_CLASS}
      data-testid="richtext-toolbar"
    >
      <ToolbarButton label={t('fields.richText.editor.bold', { defaultValue: 'Bold' })} pressed={state.bold} disabled={off} testId="richtext-toolbar-bold" onRun={run((c) => c.toggleBold())}>
        <Bold />
      </ToolbarButton>
      <ToolbarButton label={t('fields.richText.editor.italic', { defaultValue: 'Italic' })} pressed={state.italic} disabled={off} testId="richtext-toolbar-italic" onRun={run((c) => c.toggleItalic())}>
        <Italic />
      </ToolbarButton>
      <ToolbarButton label={t('fields.richText.editor.strike', { defaultValue: 'Strikethrough' })} pressed={state.strike} disabled={off} testId="richtext-toolbar-strike" onRun={run((c) => c.toggleStrike())}>
        <Strikethrough />
      </ToolbarButton>
      <ToolbarButton label={t('fields.richText.editor.sectionHeading', { defaultValue: 'Section heading' })} pressed={state.h2} disabled={off} testId="richtext-toolbar-h2" onRun={run((c) => c.toggleHeading({ level: 2 }))}>
        <Heading2 />
      </ToolbarButton>
      <ToolbarButton label={t('fields.richText.editor.subsectionHeading', { defaultValue: 'Subsection heading' })} pressed={state.h3} disabled={off} testId="richtext-toolbar-h3" onRun={run((c) => c.toggleHeading({ level: 3 }))}>
        <Heading3 />
      </ToolbarButton>
      <ToolbarButton label={t('fields.richText.editor.bulletList', { defaultValue: 'Bulleted list' })} pressed={state.bulletList} disabled={off} testId="richtext-toolbar-bullet-list" onRun={run((c) => c.toggleBulletList())}>
        <List />
      </ToolbarButton>
      <ToolbarButton label={t('fields.richText.editor.orderedList', { defaultValue: 'Numbered list' })} pressed={state.orderedList} disabled={off} testId="richtext-toolbar-ordered-list" onRun={run((c) => c.toggleOrderedList())}>
        <ListOrdered />
      </ToolbarButton>
      <ToolbarButton label={t('fields.richText.editor.quote', { defaultValue: 'Quote' })} pressed={state.blockquote} disabled={off} testId="richtext-toolbar-quote" onRun={run((c) => c.toggleBlockquote())}>
        <TextQuote />
      </ToolbarButton>
      <ToolbarButton label={t('fields.richText.editor.code', { defaultValue: 'Inline code' })} pressed={state.code} disabled={off} testId="richtext-toolbar-code" onRun={run((c) => c.toggleCode())}>
        <Code />
      </ToolbarButton>
      <ToolbarButton label={t('fields.richText.editor.codeBlock', { defaultValue: 'Code block' })} pressed={state.codeBlock} disabled={off} testId="richtext-toolbar-code-block" onRun={run((c) => c.toggleCodeBlock())}>
        <SquareCode />
      </ToolbarButton>
      <LinkButton editor={editor} active={state.link} disabled={off} />
      <ToolbarButton label={t('fields.richText.editor.table', { defaultValue: 'Insert table' })} disabled={off} testId="richtext-toolbar-table" onRun={run((c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }))}>
        <Table />
      </ToolbarButton>
      <ToolbarButton label={t('fields.richText.editor.horizontalRule', { defaultValue: 'Divider' })} disabled={off} testId="richtext-toolbar-hr" onRun={run((c) => c.setHorizontalRule())}>
        <Minus />
      </ToolbarButton>
      <ToolbarButton label={t('fields.richText.editor.clearFormatting', { defaultValue: 'Clear formatting' })} disabled={off} testId="richtext-toolbar-clear" onRun={run((c) => c.unsetAllMarks().clearNodes())}>
        <RemoveFormatting />
      </ToolbarButton>
    </div>
  );
}

/** 「可视 | 源码」: a two-option radio group, the visual option possibly unavailable with a reason. */
function ModeSwitch({
  mode,
  visualUnavailable,
  onSelect,
}: {
  mode: MarkdownEditorMode;
  /** Why the visual option is unavailable (its tooltip), or `undefined`. */
  visualUnavailable?: string;
  /** `focusEditor`: a click hands focus to the editor; arrow keys keep it on the switch, as a radio group does. */
  onSelect: (mode: MarkdownEditorMode, focusEditor: boolean) => void;
}) {
  const { t } = useObjectTranslation();
  const options: Array<[MarkdownEditorMode, string]> = [
    ['visual', t('fields.richText.editor.modeVisual', { defaultValue: 'Visual' })],
    ['source', t('fields.richText.editor.modeSource', { defaultValue: 'Source' })],
  ];
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const move = (event: React.KeyboardEvent) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const next: MarkdownEditorMode = mode === 'visual' ? 'source' : 'visual';
    refs.current[next]?.focus();
    onSelect(next, false);
  };
  return (
    <div
      role="radiogroup"
      aria-label={t('fields.richText.editor.mode', { defaultValue: 'Editing mode' })}
      className="inline-flex shrink-0 rounded-md border border-input p-0.5 text-xs"
      data-testid="markdown-mode-switch"
      onKeyDown={move}
    >
      {options.map(([value, text]) => {
        const checked = mode === value;
        const unavailable = value === 'visual' ? visualUnavailable : undefined;
        return (
          <button
            key={value}
            ref={(element) => {
              refs.current[value] = element;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-disabled={unavailable ? true : undefined}
            title={unavailable}
            tabIndex={checked ? 0 : -1}
            className={cn(
              'rounded-sm px-2 py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring',
              checked ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-foreground',
              unavailable && 'opacity-60',
            )}
            data-testid={`markdown-mode-${value}`}
            onClick={() => onSelect(value, true)}
          >
            {text}
          </button>
        );
      })}
    </div>
  );
}

type Opened = { mode: 'visual'; content: Content } | { mode: 'source'; fallback: boolean };

const visual = (doc: MarkdownDocument): Opened => ({ mode: 'visual', content: doc.toJSON() as Content });

function open(value: string, preferred: MarkdownEditorMode): Opened {
  const reading = readMarkdownValue(value);
  if (reading.mode === 'source') return { mode: 'source', fallback: true };
  return preferred === 'source' ? { mode: 'source', fallback: false } : visual(reading.doc);
}

export function MarkdownEditor(props: RichTextEditorProps) {
  const { t } = useObjectTranslation();
  const { sourceEditor, value, fullHeight, cornerButton } = props;
  const noticeId = useId();
  const [opened, setOpened] = useState<Opened>(() => open(value, storedMode()));
  const [confirming, setConfirming] = useState(false);
  const [imageDropped, setImageDropped] = useState(false);
  // Focus follows a switch, never the first open.
  const [focusAfterSwitch, setFocusAfterSwitch] = useState(false);
  const [format] = useState(() => markdownFormat(() => setImageDropped(true)));
  const containerRef = useRef<HTMLDivElement>(null);

  const notice = t('fields.richText.editor.markdownSourceNotice', {
    defaultValue: 'This content has formatting the visual editor cannot keep, so it opened in source mode.',
  });
  const fallback = opened.mode === 'source' && opened.fallback;

  useEffect(() => {
    if (focusAfterSwitch && opened.mode === 'source') containerRef.current?.querySelector('textarea')?.focus();
  }, [focusAfterSwitch, opened]);

  const select = (mode: MarkdownEditorMode, focusEditor: boolean) => {
    if (mode === opened.mode) return;
    setImageDropped(false);
    setFocusAfterSwitch(focusEditor);
    if (mode === 'source') {
      storeMode('source');
      setOpened({ mode: 'source', fallback: false });
      return;
    }
    const reading = readMarkdownValue(value);
    if (reading.mode === 'source') {
      setOpened({ mode: 'source', fallback: true });
      setConfirming(true);
      return;
    }
    storeMode('visual');
    setOpened(visual(reading.doc));
  };

  const forceVisual = () => {
    setConfirming(false);
    try {
      setOpened(visual(parseMarkdown(value)));
    } catch {
      // Nothing the editor could show: stay in source mode.
    }
  };

  let body: React.ReactNode;
  if (opened.mode === 'visual') {
    const { sourceEditor: _source, autoFocus, ...rest } = props;
    body = (
      <FormattedEditor
        {...rest}
        autoFocus={autoFocus || focusAfterSwitch}
        format={format}
        content={opened.content}
        onUnrepresentable={() => setOpened({ mode: 'source', fallback: true })}
      />
    );
  } else {
    const described = React.isValidElement<{ 'aria-describedby'?: string }>(sourceEditor) && fallback
      ? React.cloneElement(sourceEditor, {
          'aria-describedby': [sourceEditor.props['aria-describedby'], noticeId].filter(Boolean).join(' '),
        })
      : sourceEditor;
    body = described;
  }

  return (
    <div ref={containerRef} className={cn(fullHeight && 'flex h-full flex-col')} data-testid={`markdown-editor-${opened.mode}`}>
      {/* The full-screen button takes the end of this row, beside the switch,
          and stays at its top when a notice runs over several lines. */}
      <div className={cn('mb-1 flex justify-end gap-2', cornerButton ? 'min-h-7 items-start pe-9 pt-px' : 'items-center')} data-testid="markdown-mode-row">
        {fallback && (
          <p id={noticeId} role="note" className="min-w-0 flex-1 self-center text-xs text-muted-foreground" data-testid="richtext-source-notice">
            {notice}
          </p>
        )}
        {imageDropped && (
          <p role="status" className="min-w-0 flex-1 self-center text-xs text-muted-foreground" data-testid="markdown-image-dropped">
            {t('fields.richText.editor.imageDropped', { defaultValue: 'Images are not supported here yet, so the pasted image was left out.' })}
          </p>
        )}
        <ModeSwitch mode={opened.mode} visualUnavailable={fallback ? notice : undefined} onSelect={select} />
      </div>
      <div className={cn(fullHeight && 'min-h-0 flex-1')}>{body}</div>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent data-testid="markdown-force-visual">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('fields.richText.editor.forceVisualTitle', { defaultValue: 'Open in the visual editor?' })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('fields.richText.editor.forceVisualBody', {
                defaultValue: 'The visual editor cannot keep some of this formatting. Your first edit there rewrites it, and what it cannot keep is removed.',
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('fields.richText.editor.forceVisualCancel', { defaultValue: 'Keep source' })}</AlertDialogCancel>
            <AlertDialogAction onClick={forceVisual} data-testid="markdown-force-visual-confirm">
              {t('fields.richText.editor.forceVisualConfirm', { defaultValue: 'Open visually' })}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default MarkdownEditor;
