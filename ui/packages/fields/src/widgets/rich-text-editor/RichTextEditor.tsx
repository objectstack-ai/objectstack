/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The `richtext` editor: formatted text with one toolbar row, no tags in
 * sight (objectstack#40012).
 *
 * LAZY. `RichTextField` reaches this module only through `import()`, and the
 * console's `fields-rich-editor` chunk group holds this directory (and TipTap
 * with it) off the first page load.
 *
 * Three invariants the tests hold:
 *   - What goes IN is the read sanitizer's output (`sanitizeHtml`), so the
 *     editor never holds what the read face would not show.
 *   - A value with markup the editor cannot keep opens in the SOURCE editor
 *     the field hands in, with a one-line notice ({@link readEditorValue}),
 *     so opening and saving drops nothing.
 *   - Opening writes nothing: `onChange` fires only on an edit.
 */

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { EditorContent, generateHTML, generateJSON, useEditor, useEditorState, type Editor } from '@tiptap/react';
import {
  Bold,
  Code,
  Heading2,
  Heading3,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  RemoveFormatting,
  Strikethrough,
  TextQuote,
} from 'lucide-react';
import { Button, cn, Input, isImeKey, Popover, PopoverContent, PopoverTrigger } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/react';
import { sanitizeHtml } from '../sanitizedHtml.js';
import { RICH_TEXT_DOCUMENT_CLASS } from '../richTextDisplay.js';
import { RICH_TEXT_EXTENSIONS } from './extensions.js';
import { isKeptHref, markupSignature, unrepresentableMarkup } from './editorMarkup.js';

export type EditorValueReading =
  | { mode: 'rich'; content: string }
  | { mode: 'source'; reason: string };

/**
 * Where a stored value opens: in the editor (with the sanitized markup it is
 * seeded with), or in the source editor (with the first thing the editor
 * would have dropped). Two checks, both needed:
 *   1. every element and attribute is one the editor keeps (`editorMarkup`);
 *   2. the editor's own parse-and-write keeps what a reader sees
 *      (`markupSignature`): a schema rule such as "inline code takes no other
 *      mark" can still drop a kept element in a combination check 1 admits.
 */
export function readEditorValue(html: string): EditorValueReading {
  if (!html) return { mode: 'rich', content: '' };
  const unkept = unrepresentableMarkup(html);
  if (unkept) return { mode: 'source', reason: unkept };
  const content = sanitizeHtml(html);
  const written = generateHTML(generateJSON(content, RICH_TEXT_EXTENSIONS), RICH_TEXT_EXTENSIONS);
  if (markupSignature(written) !== markupSignature(content)) {
    return { mode: 'source', reason: 'the editor would change it on load' };
  }
  return { mode: 'rich', content };
}

/** What the editor stores: `''` for an empty document, never a lone `<p></p>`. */
export function editorValue(editor: Editor): string {
  return editor.isEmpty ? '' : editor.getHTML();
}

/** A typed address as the `href` the link mark writes, or `null` when the sanitizer would strip it. */
export function linkHref(typed: string): string | null {
  const value = typed.trim();
  if (value === '') return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(value);
  const relative = /^[/#?.]/.test(value);
  const href = hasScheme || relative ? value : `https://${value}`;
  return isKeptHref(href) ? href : null;
}

/**
 * `rows` as a minimum height: a line of `prose-sm` body text (1.5rem) per row
 * plus the editable element's padding. Literal classes, so the stylesheet
 * build sees each one; past the last entry the last one holds.
 */
const MIN_HEIGHT_BY_ROWS = [
  'min-h-[2.5rem]', 'min-h-[4rem]', 'min-h-[5.5rem]', 'min-h-[7rem]', 'min-h-[8.5rem]',
  'min-h-[10rem]', 'min-h-[11.5rem]', 'min-h-[13rem]', 'min-h-[14.5rem]', 'min-h-[16rem]',
  'min-h-[17.5rem]', 'min-h-[19rem]', 'min-h-[20.5rem]', 'min-h-[22rem]', 'min-h-[23.5rem]',
  'min-h-[25rem]', 'min-h-[26.5rem]', 'min-h-[28rem]', 'min-h-[29.5rem]', 'min-h-[31rem]',
] as const;

export function minHeightClassForRows(rows: number | undefined): string {
  const count = Math.min(Math.max(Math.trunc(rows ?? 8), 1), MIN_HEIGHT_BY_ROWS.length);
  return MIN_HEIGHT_BY_ROWS[count - 1];
}

export interface RichTextEditorProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Fill the parent's height (the fullscreen dialog) instead of a fixed minimum. */
  fullHeight?: boolean;
  /** The field's declared `rows`: the inline editor's minimum height, as the source textarea's. */
  rows?: number;
  /**
   * The authored ceiling on the STORED value's length (the same quantity the
   * counter shows and submit validation checks). Typing that would pass it is
   * stopped, as the source textarea's native `maxLength` stops it.
   */
  maxLength?: number;
  className?: string;
  /**
   * Attributes for the editable element itself: the host's `id`, the
   * `aria-describedby` / `aria-invalid` / `aria-label` wiring. The editable
   * element is the control, so this is where they land.
   */
  editableAttributes?: Record<string, string | undefined>;
  testId?: string;
  /** The host's focus handlers (a form marks the field touched on blur); focus events bubble from the editable element. */
  onFocus?: React.FocusEventHandler<HTMLElement>;
  onBlur?: React.FocusEventHandler<HTMLElement>;
  /** Drawn instead of the editor when the value holds markup the editor cannot keep. */
  sourceEditor: React.ReactNode;
}

type ToolbarState = {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  h2: boolean;
  h3: boolean;
  bulletList: boolean;
  orderedList: boolean;
  blockquote: boolean;
  code: boolean;
  link: boolean;
  empty: boolean;
  editable: boolean;
};

function readToolbarState(editor: Editor | null): ToolbarState {
  return {
    bold: !!editor?.isActive('bold'),
    italic: !!editor?.isActive('italic'),
    strike: !!editor?.isActive('strike'),
    h2: !!editor?.isActive('heading', { level: 2 }),
    h3: !!editor?.isActive('heading', { level: 3 }),
    bulletList: !!editor?.isActive('bulletList'),
    orderedList: !!editor?.isActive('orderedList'),
    blockquote: !!editor?.isActive('blockquote'),
    code: !!editor?.isActive('code'),
    link: !!editor?.isActive('link'),
    empty: editor ? editor.isEmpty : true,
    editable: !!editor?.isEditable,
  };
}

function ToolbarButton({
  label,
  pressed,
  disabled,
  onRun,
  testId,
  children,
}: {
  label: string;
  pressed?: boolean;
  disabled: boolean;
  onRun: () => void;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn('size-7 rounded-sm', pressed && 'bg-accent text-accent-foreground')}
      aria-label={label}
      title={label}
      aria-pressed={pressed === undefined ? undefined : pressed}
      disabled={disabled}
      data-testid={testId}
      // Keep the selection in the editor: a toolbar button never takes focus
      // from the text it formats.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onRun}
    >
      {children}
    </Button>
  );
}

function LinkButton({ editor, active, disabled }: { editor: Editor; active: boolean; disabled: boolean }) {
  const { t } = useObjectTranslation();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const href = linkHref(typed);
  const label = t('fields.richText.editor.link', { defaultValue: 'Link' });

  const apply = () => {
    if (!href) return;
    editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    setOpen(false);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setTyped((editor.getAttributes('link').href as string | undefined) ?? '');
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn('size-7 rounded-sm', active && 'bg-accent text-accent-foreground')}
          aria-label={label}
          title={label}
          aria-pressed={active}
          disabled={disabled}
          data-testid="richtext-toolbar-link"
          onMouseDown={(event) => event.preventDefault()}
        >
          <LinkIcon />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-2">
        {/* No <form> here: the popover portals out of the DOM, but React's
            synthetic events follow the component tree, so a submit (or an
            Enter) would reach the record form hosting this field and save it. */}
        <div className="flex items-center gap-1">
          <Input
            autoFocus
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || isImeKey(event)) return;
              event.preventDefault();
              event.stopPropagation();
              apply();
            }}
            placeholder="https://"
            aria-label={t('fields.richText.editor.linkAddress', { defaultValue: 'Link address' })}
            className="h-8 text-sm"
            data-testid="richtext-link-input"
          />
          <Button type="button" size="sm" className="h-8" disabled={!href} data-testid="richtext-link-apply" onClick={apply}>
            {t('fields.richText.editor.linkApply', { defaultValue: 'Apply' })}
          </Button>
          {active && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8"
              data-testid="richtext-link-remove"
              onClick={() => {
                editor.chain().focus().extendMarkRange('link').unsetLink().run();
                setOpen(false);
              }}
            >
              {t('fields.richText.editor.linkRemove', { defaultValue: 'Remove' })}
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Toolbar({ editor, state }: { editor: Editor; state: ToolbarState }) {
  const { t } = useObjectTranslation();
  const off = !state.editable;
  const run = (command: (chain: ReturnType<Editor['chain']>) => ReturnType<Editor['chain']>) => () => {
    command(editor.chain().focus()).run();
  };
  return (
    <div
      role="toolbar"
      aria-label={t('fields.richText.editor.toolbar', { defaultValue: 'Formatting' })}
      className="flex h-8 items-center gap-0.5 border-b border-input px-1"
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
      <ToolbarButton label={t('fields.richText.editor.heading2', { defaultValue: 'Heading 2' })} pressed={state.h2} disabled={off} testId="richtext-toolbar-h2" onRun={run((c) => c.toggleHeading({ level: 2 }))}>
        <Heading2 />
      </ToolbarButton>
      <ToolbarButton label={t('fields.richText.editor.heading3', { defaultValue: 'Heading 3' })} pressed={state.h3} disabled={off} testId="richtext-toolbar-h3" onRun={run((c) => c.toggleHeading({ level: 3 }))}>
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
      <LinkButton editor={editor} active={state.link} disabled={off} />
      <ToolbarButton label={t('fields.richText.editor.clearFormatting', { defaultValue: 'Clear formatting' })} disabled={off} testId="richtext-toolbar-clear" onRun={run((c) => c.unsetAllMarks().clearNodes())}>
        <RemoveFormatting />
      </ToolbarButton>
    </div>
  );
}

function hasFiles(transfer: DataTransfer | null | undefined): boolean {
  return !!transfer && transfer.files.length > 0;
}

function FormattedEditor({
  content,
  onChange,
  onUnrepresentable,
  value,
  placeholder,
  disabled,
  autoFocus,
  fullHeight,
  rows,
  maxLength,
  className,
  editableAttributes,
  testId,
  onFocus,
  onBlur,
}: Omit<RichTextEditorProps, 'sourceEditor'> & { content: string; onUnrepresentable: () => void }) {
  // The last value this editor handed out: a `value` prop equal to it is the
  // echo of an edit, anything else came from outside (a form reset).
  const lastEmitted = useRef(value);
  const onChangeRef = useRef(onChange);
  const maxLengthRef = useRef(maxLength);
  useLayoutEffect(() => {
    onChangeRef.current = onChange;
    maxLengthRef.current = maxLength;
  });
  const editorRef = useRef<Editor | null>(null);

  const attributes: Record<string, string> = {
    role: 'textbox',
    'aria-multiline': 'true',
    class: cn(
      RICH_TEXT_DOCUMENT_CLASS,
      'px-3 py-2 outline-none',
      fullHeight ? 'h-full min-h-full' : minHeightClassForRows(rows),
    ),
  };
  if (testId) attributes['data-testid'] = testId;
  // The drawn placeholder is decoration (`aria-hidden`); this is its text for
  // assistive technology, as a textarea's `placeholder` would be.
  if (placeholder) attributes['aria-placeholder'] = placeholder;
  for (const [name, attributeValue] of Object.entries(editableAttributes ?? {})) {
    if (attributeValue !== undefined) attributes[name] = attributeValue;
  }

  const editor = useEditor({
    extensions: RICH_TEXT_EXTENSIONS,
    content,
    editable: !disabled,
    autofocus: autoFocus ? 'end' : false,
    editorProps: {
      attributes,
      transformPastedHTML: (html) => sanitizeHtml(html),
      // A pasted or dropped file (an image) has nowhere to go: there is no
      // upload path here, so it is dropped rather than inlined.
      handlePaste: (_view, event) =>
        hasFiles(event.clipboardData) &&
        !event.clipboardData?.getData('text/html') &&
        !event.clipboardData?.getData('text/plain'),
      handleDrop: (_view, event) => hasFiles((event as DragEvent).dataTransfer),
      // Ctrl/Cmd+Enter belongs to the host (the record page's editor panel
      // saves on it): the editor does not turn it into a line break. A DOM
      // handler that returns true makes ProseMirror skip the event WITHOUT
      // `preventDefault`; a `handleKeyDown` returning true would prevent it,
      // and a host that ignores prevented keys would never see the save.
      handleDOMEvents: {
        keydown: (_view, event) => event.key === 'Enter' && (event.metaKey || event.ctrlKey),
      },
      handleTextInput: (_view, from, to, text) => {
        const cap = maxLengthRef.current;
        const current = editorRef.current;
        if (!cap || !current) return false;
        return editorValue(current).length + text.length - (to - from) > cap;
      },
    },
    onUpdate: ({ editor: updated }) => {
      const next = editorValue(updated);
      lastEmitted.current = next;
      onChangeRef.current(next);
    },
  });

  useLayoutEffect(() => {
    editorRef.current = editor;
  }, [editor]);
  const state = useEditorState({ editor, selector: ({ editor: current }) => readToolbarState(current) }) ?? readToolbarState(editor);

  useEffect(() => {
    if (editor && editor.isEditable === !!disabled) editor.setEditable(!disabled, false);
  }, [editor, disabled]);

  // The editable element is not labelable: a `<label for>` naming it forwards
  // no click, so the editor takes its label's click and focuses itself.
  const hostId = editableAttributes?.id;
  useEffect(() => {
    if (!editor || !hostId) return undefined;
    const labels = Array.from(document.querySelectorAll<HTMLLabelElement>('label[for]')).filter(
      (label) => label.htmlFor === hostId,
    );
    const focus = () => {
      if (editor.isEditable) editor.commands.focus('end');
    };
    for (const label of labels) label.addEventListener('click', focus);
    return () => {
      for (const label of labels) label.removeEventListener('click', focus);
    };
  }, [editor, hostId]);

  useEffect(() => {
    if (!editor || value === lastEmitted.current) return;
    const reading = readEditorValue(value);
    if (reading.mode === 'source') {
      onUnrepresentable();
      return;
    }
    lastEmitted.current = value;
    editor.commands.setContent(reading.content, { emitUpdate: false });
  }, [editor, value, onUnrepresentable]);

  return (
    <div
      className={cn(
        'rounded-md border border-input bg-background ring-offset-background focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2',
        disabled && 'cursor-not-allowed opacity-50',
        fullHeight && 'flex h-full flex-col',
        className,
      )}
      data-testid="richtext-editor"
      onFocus={onFocus}
      onBlur={onBlur}
    >
      {editor && <Toolbar editor={editor} state={state} />}
      <div className={cn('relative', fullHeight && 'min-h-0 flex-1 overflow-auto')}>
        {state.empty && placeholder && (
          <p aria-hidden="true" className="pointer-events-none absolute left-3 top-2 text-sm text-muted-foreground">
            {placeholder}
          </p>
        )}
        <EditorContent editor={editor} className={cn(fullHeight && 'h-full')} />
      </div>
    </div>
  );
}

/**
 * The editor, or the source editor with a notice when the stored value holds
 * markup the editor cannot keep. The choice is made once per mount: a value
 * that opened as source stays there while it is being typed, even once it
 * becomes representable.
 */
export function RichTextEditor(props: RichTextEditorProps) {
  const { t } = useObjectTranslation();
  const [initial] = useState(() => readEditorValue(props.value));
  const [mode, setMode] = useState(initial.mode);
  const toSource = React.useCallback(() => setMode('source'), []);

  if (mode === 'source') {
    return (
      <div className={cn(props.fullHeight && 'flex h-full flex-col')} data-testid="richtext-source-mode">
        <p role="note" className="mb-1 text-xs text-muted-foreground" data-testid="richtext-source-notice">
          {t('fields.richText.editor.sourceNotice', {
            defaultValue: 'This text has formatting the editor cannot show, so it opens as HTML. Nothing is removed when you save.',
          })}
        </p>
        <div className={cn(props.fullHeight && 'min-h-0 flex-1')}>{props.sourceEditor}</div>
      </div>
    );
  }

  const { sourceEditor: _sourceEditor, ...rest } = props;
  return <FormattedEditor {...rest} content={initial.mode === 'rich' ? initial.content : ''} onUnrepresentable={toSource} />;
}

export default RichTextEditor;
