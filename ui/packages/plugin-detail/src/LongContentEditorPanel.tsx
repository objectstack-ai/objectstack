/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record page's editor for long content: a `markdown`, `html` or
 * `richtext` value edited in place (objectstack#40011).
 *
 * `FieldInPlaceEditor` draws it on the same layer it draws every other field's
 * editor on, at this panel's own size (`LONG_CONTENT_LAYER_CLASS`); the shared
 * width rule of the other faces is not touched. The panel has:
 *
 * - a header: the field's label, the type's mode toggle and an "Expand" button
 *   that opens the same editing in the fullscreen dialog. `html` toggles
 *   "Write | Preview"; `richtext` is written in its formatted editor and
 *   toggles "Source" for its raw HTML (objectstack#40012); `markdown` is
 *   written in the form's own visual / source editor (objectstack#40474),
 *   which carries its own "Visual | Source" switch, so the header adds none
 *   (objectstack#40590);
 * - Write: the type's editor ({@link LONG_CONTENT_FACES});
 * - Preview: the type's READ renderer (`getCellRenderer`, which serves the
 *   rich-text types from `RICH_TEXT_CELL_RENDERERS`), so what the person
 *   previews is what the page will show, and HTML goes through the same
 *   sanitizer as the read face;
 * - a footer: the keyboard hint on the left, Cancel and Save on the right; when
 *   Esc is pressed over a changed value, the footer asks "Discard changes?"
 *   before anything is thrown away.
 *
 * The save rules are `FieldInPlaceEditor`'s: a click outside saves,
 * Ctrl/Cmd+Enter saves, Enter is a new line, Esc discards, and an unchanged
 * value writes nothing.
 *
 * The faces are looked up per type in {@link LONG_CONTENT_FACES}: a type's row
 * names its Write face and whether it offers Preview or a Source face beside it.
 */

import * as React from 'react';
import { Button, FullscreenEditor, cn } from '@object-ui/components';
import { getCellRenderer, RichTextField, RichTextSourceField } from '@object-ui/fields';
import type { FieldMetadata } from '@object-ui/types';
import { Maximize2 } from 'lucide-react';
import { useDetailTranslation } from './useDetailTranslation';

/** The field types edited in this panel on the record page. */
export const LONG_CONTENT_TYPES = new Set<string>(['markdown', 'html', 'richtext']);

/** Is this a type the record page edits in the long-content panel? */
export function isLongContentType(type: unknown): boolean {
  return typeof type === 'string' && LONG_CONTENT_TYPES.has(type);
}

/**
 * The layer's size class for the panel: its own, beside the shared width rule
 * the other faces use (objectstack#40001), not a change to it.
 */
export const LONG_CONTENT_LAYER_CLASS = 'w-[min(40rem,var(--radix-popper-available-width))]';

/** The content area's height bounds. */
const CONTENT_AREA_CLASS = 'min-h-48 max-h-[60vh] overflow-auto';

export type LongContentMode = 'write' | 'preview' | 'source';

/** What a Write face is handed. */
export interface LongContentWriteFaceProps {
  field: Record<string, any>;
  value: string;
  onChange: (next: string) => void;
  autoFocus?: boolean;
  /** Drawn in the fullscreen dialog: fill its height. */
  fill?: boolean;
  /** The server's reason for refusing the value: the editor is marked invalid. */
  error?: string;
  /** The editor's accessible name and refusal text: the row's, or the dialog's own in the dialog. */
  aria?: React.AriaAttributes;
}

const toText = (next: unknown) => (typeof next === 'string' ? next : String(next ?? ''));

/**
 * The source editor: the fields package's `RichTextSourceField`, a text box
 * over the stored markdown or HTML. In the fullscreen dialog it fills the
 * dialog's body down to its footer (`fill`).
 */
function SourceWriteFace({ field, value, onChange, autoFocus, fill, error, aria }: LongContentWriteFaceProps) {
  return (
    <RichTextSourceField
      field={field as unknown as FieldMetadata}
      value={value}
      onChange={(next: unknown) => onChange(toText(next))}
      autoFocus={autoFocus}
      fill={fill}
      error={error}
      className={fill ? undefined : 'min-h-44 resize-y'}
      {...(aria ?? {})}
    />
  );
}

/**
 * The formatted editor: the fields package's `RichTextField`, the record
 * form's own widget, which picks the editor by the field's type and loads it
 * lazily: `richtext` with a toolbar (objectstack#40012), `markdown` in the
 * visual / source editor with its pre-check and source fallback
 * (objectstack#40474). Mounting that widget, never a copy of it, is what keeps
 * the page and the form on one editor.
 */
function FormattedWriteFace({ field, value, onChange, autoFocus, fill, error, aria }: LongContentWriteFaceProps) {
  return (
    <RichTextField
      field={field as unknown as FieldMetadata}
      value={value}
      onChange={(next: unknown) => onChange(toText(next))}
      autoFocus={autoFocus}
      fill={fill}
      error={error}
      {...(aria ?? {})}
    />
  );
}

/**
 * One row per type: its Write face, whether a Preview is offered beside it,
 * and the Source face its "Source" toggle shows, if it has one.
 */
export interface LongContentFace {
  Write: React.ComponentType<LongContentWriteFaceProps>;
  preview: boolean;
  Source?: React.ComponentType<LongContentWriteFaceProps>;
}

export const LONG_CONTENT_FACES: Readonly<Record<string, LongContentFace>> = {
  // The form's visual / source editor: visual mode is its own preview, and its
  // "Visual | Source" switch is the editor's, inside the face (objectstack#40590).
  markdown: { Write: FormattedWriteFace, preview: false },
  html: { Write: SourceWriteFace, preview: true },
  // The formatted editor is its own preview; the raw HTML is one toggle away.
  richtext: { Write: FormattedWriteFace, preview: false, Source: SourceWriteFace },
};

function faceFor(type: string): LongContentFace {
  return LONG_CONTENT_FACES[type] ?? LONG_CONTENT_FACES.html;
}

/** The value as the source editor holds it: a string. */
export function longContentText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? value : String(value);
}

function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent || '');
}

/** The Write | Preview toggle. */
function ModeToggle({ mode, onModeChange }: { mode: LongContentMode; onModeChange: (mode: LongContentMode) => void }) {
  const { t } = useDetailTranslation();
  const segment = (value: LongContentMode, label: string) => (
    <button
      type="button"
      aria-pressed={mode === value}
      data-long-content-mode={value}
      onClick={() => onModeChange(value)}
      className={cn(
        'rounded-sm px-2 py-0.5 text-xs font-medium transition-colors',
        mode === value ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
      )}
    >
      {label}
    </button>
  );
  return (
    <div role="group" aria-label={t('detail.longContentMode')} className="inline-flex shrink-0 items-center rounded-md bg-muted p-0.5">
      {segment('write', t('detail.longContentWrite'))}
      {segment('preview', t('detail.longContentPreview'))}
    </div>
  );
}

/** `richtext`'s "Source" toggle: on, the raw HTML; off, the formatted editor. */
function SourceToggle({ mode, onModeChange }: { mode: LongContentMode; onModeChange: (mode: LongContentMode) => void }) {
  const { t } = useDetailTranslation();
  const on = mode === 'source';
  return (
    <button
      type="button"
      aria-pressed={on}
      data-long-content-mode="source"
      onClick={() => onModeChange(on ? 'write' : 'source')}
      className={cn(
        'shrink-0 rounded-md px-2 py-0.5 text-xs font-medium transition-colors',
        on ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
      )}
    >
      {t('detail.longContentSource')}
    </button>
  );
}

/** The type's toggle: "Write | Preview", or "Source", or none. */
function FaceToggle({ face, mode, onModeChange }: { face: LongContentFace; mode: LongContentMode; onModeChange: (mode: LongContentMode) => void }) {
  if (face.preview) return <ModeToggle mode={mode} onModeChange={onModeChange} />;
  if (face.Source) return <SourceToggle mode={mode} onModeChange={onModeChange} />;
  return null;
}

/** The Write, Preview or Source face for the current mode. */
function LongContentBody({
  type,
  field,
  value,
  onChange,
  mode,
  fill,
  error,
  aria,
}: {
  type: string;
  field: Record<string, any>;
  value: string;
  onChange: (next: string) => void;
  mode: LongContentMode;
  fill?: boolean;
  error?: string;
  aria?: React.AriaAttributes;
}) {
  const face = faceFor(type);
  if (face.preview && mode === 'preview') {
    // `getCellRenderer` hands back a module-scope renderer (the same one the
    // read row resolves for this type); it is not created during render.
    return (
      <div data-long-content-preview={type} className="px-1 py-1">
        {React.createElement(getCellRenderer(type), { value, field: field as unknown as FieldMetadata })}
      </div>
    );
  }
  const Write = face.Source && mode === 'source' ? face.Source : face.Write;
  return <Write field={field} value={value} onChange={onChange} autoFocus fill={fill} error={error} aria={aria} />;
}

export interface LongContentEditorPanelProps {
  /** One of {@link LONG_CONTENT_TYPES}. */
  type: string;
  field: Record<string, any>;
  /** The field's label, as the row shows it. */
  label: string;
  /** The value being edited. */
  value: string;
  onChange: (next: string) => void;
  /** Write or Preview. */
  mode: LongContentMode;
  onModeChange: (mode: LongContentMode) => void;
  /** The footer is asking "Discard changes?". */
  confirmingDiscard: boolean;
  /** Keep editing: the footer stops asking. */
  onKeepEditing: () => void;
  /** Throw the edit away. */
  onDiscard: () => void;
  /** Cancel: asks first when the value changed, else discards. */
  onCancel: () => void;
  onSave: () => void;
  onExpand: () => void;
  saving?: boolean;
  /** The server's reason for refusing the value; its text is drawn by the host. */
  error?: string;
  /** The row's label and refusal text, for the editor (`LongContentWriteFaceProps`). */
  aria?: React.AriaAttributes;
}

export function LongContentEditorPanel({
  type,
  field,
  label,
  value,
  onChange,
  mode,
  onModeChange,
  confirmingDiscard,
  onKeepEditing,
  onDiscard,
  onCancel,
  onSave,
  onExpand,
  saving = false,
  error,
  aria,
}: LongContentEditorPanelProps) {
  const { t } = useDetailTranslation();
  const face = faceFor(type);
  return (
    <div data-long-content-editor={type} className="flex flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-1.5">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{label}</span>
        <FaceToggle face={face} mode={mode} onModeChange={onModeChange} />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7"
          aria-label={t('detail.longContentExpand')}
          title={t('detail.longContentExpand')}
          data-long-content-expand=""
          onClick={onExpand}
        >
          <Maximize2 className="size-3.5" />
        </Button>
      </div>
      <div className={cn(CONTENT_AREA_CLASS, 'p-2')}>
        <LongContentBody type={type} field={field} value={value} onChange={onChange} mode={mode} error={error} aria={aria} />
      </div>
      <div className="flex items-center justify-between gap-2 border-t px-3 py-1.5">
        {confirmingDiscard ? (
          <>
            <span role="alert" className="text-xs font-medium" data-long-content-discard-prompt="">
              {t('detail.longContentDiscardPrompt')}
            </span>
            <div className="flex shrink-0 gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={onKeepEditing}>
                {t('detail.longContentKeepEditing')}
              </Button>
              <Button type="button" variant="destructive" size="sm" onClick={onDiscard}>
                {t('detail.longContentDiscard')}
              </Button>
            </div>
          </>
        ) : (
          <>
            <span className="truncate text-xs text-muted-foreground">
              {t('detail.longContentHint', { modifier: isApplePlatform() ? '⌘' : 'Ctrl+' })}
            </span>
            <div className="flex shrink-0 gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={saving}>
                {t('detail.cancel')}
              </Button>
              <Button type="button" size="sm" onClick={onSave} disabled={saving} data-long-content-save="">
                {saving ? t('detail.saving') : t('detail.save')}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export interface LongContentFullscreenProps {
  type: string;
  field: Record<string, any>;
  label: string;
  value: string;
  mode: LongContentMode;
  onModeChange: (mode: LongContentMode) => void;
  /** Save in the dialog: the dialog's text, written once. */
  onSave: (next: string) => void;
  /** Cancel, Esc or the close button: back to the page, nothing written. */
  onDiscard: () => void;
  error?: string;
}

/**
 * The panel's Expand: the fields package's fullscreen editor dialog
 * (`FullscreenEditor`, the one `RichTextField` opens for `mobile_fullscreen`),
 * opened at once on the panel's text, with the same toggle, and Save / Cancel.
 */
export function LongContentFullscreen({
  type,
  field,
  label,
  value,
  mode,
  onModeChange,
  onSave,
  onDiscard,
  error,
}: LongContentFullscreenProps) {
  const { t } = useDetailTranslation();
  const face = faceFor(type);
  // Save closes the dialog too; that close is the save's, not a discard.
  const savedRef = React.useRef(false);
  return (
    <FullscreenEditor
      open
      onOpenChange={(open) => {
        if (open) return;
        if (savedRef.current) return;
        onDiscard();
      }}
      value={value}
      onCommit={(next) => {
        savedRef.current = true;
        onSave(next);
      }}
      label={label}
      testIdPrefix="long-content"
      error={error}
      commitLabel={t('detail.save')}
    >
      {(draft, setDraft, _disabled, aria) => (
        <div className="flex h-full flex-col gap-2">
          {(face.preview || face.Source) && (
            <div className="flex justify-end">
              <FaceToggle face={face} mode={mode} onModeChange={onModeChange} />
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-auto">
            <LongContentBody type={type} field={field} value={draft} onChange={setDraft} mode={mode} fill error={error} aria={aria} />
          </div>
        </div>
      )}
    </FullscreenEditor>
  );
}
