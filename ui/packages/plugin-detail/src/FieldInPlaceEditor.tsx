/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * One field of the record page edited in place (objectstack#36475): a click on
 * an editable value turns that value alone into an editor, drawn on a layer
 * over it, so no other field changes and the page does not move.
 *
 * - The editor is the list cell's (`FieldEditWidget` with `inCell`): a typed
 *   value is an input, a single select, a date, a record or a person opens its
 *   panel at once, a multi-select its check list.
 * - Enter or a click elsewhere saves; in a multi-line text Enter is a new line
 *   and Ctrl/Cmd+Enter saves. Esc discards and writes nothing. A pick that ends
 *   a choice saves at once, as in the list cell.
 * - A two-state value (`toggle`) flips and saves on the click itself; its
 *   layer is drawn only to say why a save was refused.
 * - An unchanged value writes nothing.
 * - While a file uploads, a save is refused: the editor stays open and says so.
 * - A `markdown`, `html` or `richtext` value is edited in the long-content
 *   panel (`LongContentEditorPanel`, objectstack#40011): its own size, the
 *   type's editor (for `markdown`, the record form's visual / source editor,
 *   objectstack#40590), Save and Cancel in a footer, and an Expand to the
 *   fullscreen dialog. Esc over a changed value asks "Discard changes?" in the
 *   footer first.
 *
 * The write is `InlineEditSaveBar`'s (`face="field"`), in a session of this
 * field's own: the same guarded update, the server's refusal shown under the
 * field with the editor left open and the typed value kept, the 409 dialog and
 * the fill-in dialog. The record is read again after a save, so every
 * condition that depends on the field is judged anew.
 *
 * A record the page read again under the open editor (objectstack#44608) leaves
 * the typed value alone. When that read brought another value for THIS field,
 * the save goes out on the version the edit began on, so the server's 409 asks
 * before the newer value is replaced.
 */

import * as React from 'react';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  cn,
  isImeKey,
} from '@object-ui/components';
import {
  DISCRETE_EDIT_TYPES,
  FieldEditWidget,
  UploadInFlightNotice,
  hasFieldEditWidget,
  hasInCellPanelEditWidget,
} from '@object-ui/fields';
import { InlineEditProvider, useInlineEdit, useOpenRowEdit } from '@object-ui/react';
import type { FieldMetadata } from '@object-ui/types';
import { InlineEditSaveBar, type InlineEditSave } from './InlineEditSaveBar';
import { InlineFieldInput, fieldRowPartId } from './InlineFieldInput';
import { InlineEditUploadGateProvider, useInlineEditUploadGate } from './inlineEditUploadGate';
import {
  LONG_CONTENT_LAYER_CLASS,
  LongContentEditorPanel,
  LongContentFullscreen,
  isLongContentType,
  longContentText,
  type LongContentMode,
} from './LongContentEditorPanel';

/** Where the field's write goes: the record the page shows. */
export interface FieldInPlaceWriter {
  dataSource: unknown;
  objectName: string;
  recordId: string | number;
  refresh?: () => void | Promise<void>;
}

export interface FieldInPlaceEditorProps {
  /** The field's machine name. */
  name: string;
  /** The field as the row resolved it (type, options, reference, …). */
  field: Record<string, any>;
  /** The saved record: the value's starting point, the version a write is guarded by. */
  record: Record<string, any> | undefined;
  writer: FieldInPlaceWriter;
  /** A two-state value: flipped and saved on the click that opened this. */
  toggle?: boolean;
  /** The session ended: saved, discarded, or nothing to save. */
  onClose: () => void;
  /** The field's label, as the row shows it (the long-content panel's header). */
  label?: string;
  /**
   * The id of the label the row draws beside the value: the accessible name of
   * the editor and of its input, as in the whole-record edit
   * (`InlineFieldInputProps`, objectstack#44886).
   */
  'aria-labelledby'?: string;
  /** The field must have a value, as its object declares it. */
  'aria-required'?: boolean;
}

/** Types whose editor is multi-line: Enter is a new line there. */
const MULTI_LINE_TYPES = new Set(['textarea', 'markdown', 'html', 'richtext']);

/**
 * How wide the layer is. A face that takes the value's place covers the whole
 * value box: a typed input, which says so through its face marker
 * (`data-in-cell-face="input"`), and a multi-line text box. Every other face (a
 * calendar, an option list, a picker) has a width of its own and is drawn at
 * that width, so no empty band is left beside it. 12rem is the floor for both.
 */
const ANCHOR_WIDE = 'min-w-[max(var(--radix-popper-anchor-width),12rem)]';
// Written out whole, not composed: Tailwind finds a class only as literal text.
const CONTENT_WIDE = 'min-w-48 has-[[data-in-cell-face=input]]:min-w-[max(var(--radix-popper-anchor-width),12rem)]';

/**
 * An address is five inputs, two side by side. At the 12rem floor each half
 * shows about four characters, so the layer takes a width that shows a city
 * and a postal code whole, or all the room there is on a narrow screen.
 */
const ADDRESS_WIDE = 'min-w-[min(28rem,var(--radix-popper-available-width))]';

/** Whether a field type flips between two states on a click. */
export function isToggleFieldType(type: unknown): boolean {
  return type === 'boolean' || type === 'toggle';
}

function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  const empty = (v: unknown) => v === null || v === undefined || v === '';
  if (empty(a) && empty(b)) return true;
  if (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null) {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  }
  return false;
}

export const FieldInPlaceEditor: React.FC<FieldInPlaceEditorProps> = (props) => (
  <InlineEditProvider canEdit>
    <InlineEditUploadGateProvider>
      <FieldInPlaceSession {...props} />
    </InlineEditUploadGateProvider>
  </InlineEditProvider>
);

const FieldInPlaceSession: React.FC<FieldInPlaceEditorProps> = ({
  name,
  field,
  record,
  writer,
  toggle = false,
  onClose,
  label,
  'aria-labelledby': labelledBy,
  'aria-required': required,
}) => {
  const refusalId = fieldRowPartId(React.useId(), name, 'refusal');
  const session = useInlineEdit();
  const uploadGate = useInlineEditUploadGate();
  const uploading = !!uploadGate?.uploading;
  const saveRef = React.useRef<InlineEditSave | null>(null);
  // The record the edit began on: what the reader saw, and types over.
  const [startedOn] = React.useState(record);
  const savedValue = startedOn?.[name];
  // Only a change of this field is a question for the reader. A newer version
  // that left it alone, such as the reader's own save of the field before, is
  // the one to write over.
  const savedOver = sameValue(savedValue, record?.[name]) ? record : startedOn;
  const [value, setValue] = React.useState<unknown>(toggle ? savedValue !== true : savedValue);
  // The value last handed over, read by a save that runs before a re-render.
  const stagedRef = React.useRef<{ value: unknown } | null>(toggle ? { value: savedValue !== true } : null);
  const enteredRef = React.useRef(false);
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;

  const enter = session?.enter;
  React.useEffect(() => {
    enter?.(name);
  }, [enter, name]);

  const editing = !!session?.editing;
  // The session ends once its save has settled, every question on the way included.
  useOpenRowEdit(writer.recordId, editing);
  React.useEffect(() => {
    if (editing) {
      enteredRef.current = true;
      return;
    }
    if (enteredRef.current) onCloseRef.current();
  }, [editing]);

  const commit = React.useCallback(() => {
    // While a file uploads nothing is staged yet, so a save here would end the
    // edit and drop the file. The editor stays open and says why; Esc still
    // discards (objectstack#44729).
    if (!session || session.saving || uploading) return;
    const staged = stagedRef.current;
    if (!staged || sameValue(staged.value, savedValue)) {
      session.cancel();
      return;
    }
    void saveRef.current?.({ [name]: staged.value });
  }, [session, uploading, savedValue, name]);

  // A two-state value saves on the click that opened the session.
  const toggledRef = React.useRef(false);
  React.useEffect(() => {
    if (!toggle || !editing || toggledRef.current) return;
    toggledRef.current = true;
    commit();
  }, [toggle, editing, commit]);

  const stage = React.useCallback(
    (next: unknown) => {
      stagedRef.current = { value: next };
      setValue(next);
      session?.setField(name, next);
    },
    [session, name],
  );

  const type = typeof field.type === 'string' ? field.type : undefined;
  const discrete = !!type && DISCRETE_EDIT_TYPES.has(type) && !field.multiple;
  const multiLine = !!type && MULTI_LINE_TYPES.has(type);
  const longContent = isLongContentType(type);
  const reason = session?.fieldErrors?.[name] ?? session?.error ?? undefined;
  // The reason while it says "not submitted, the environment is starting"
  // (objectstack#43218): a warning, not a failure.
  const [notExecutedNotice, setNotExecutedNotice] = React.useState<string | null>(null);
  // The long-content panel's own state: its face, its discard question, and
  // whether the editing moved to the fullscreen dialog.
  const [mode, setMode] = React.useState<LongContentMode>('write');
  const [confirmingDiscard, setConfirmingDiscard] = React.useState(false);
  const [fullscreen, setFullscreen] = React.useState(false);
  const changed = !sameValue(value, savedValue);
  const discard = React.useCallback(() => {
    setConfirmingDiscard(false);
    if (!session?.saving) session?.cancel();
  }, [session]);
  // Esc on the panel: a changed value is asked about first; asked, Esc discards.
  const escapeLongContent = () => {
    if (changed && !confirmingDiscard) setConfirmingDiscard(true);
    else discard();
  };

  const saveBar = (
    <InlineEditSaveBar
      face="field"
      saveRef={saveRef}
      dataSource={writer.dataSource}
      objectName={writer.objectName}
      recordId={writer.recordId}
      data={savedOver}
      refresh={writer.refresh}
      onNotExecuted={setNotExecutedNotice}
    />
  );

  // A flip draws nothing until a refusal needs saying.
  const layerOpen = editing && (!toggle || !!reason);

  // The layer covers the value it edits: it is moved up by the value's height.
  const anchorRef = React.useRef<HTMLSpanElement | null>(null);
  const [anchorHeight, setAnchorHeight] = React.useState(0);
  React.useLayoutEffect(() => {
    if (layerOpen) setAnchorHeight(anchorRef.current?.getBoundingClientRect().height ?? 0);
  }, [layerOpen]);

  if (!layerOpen) return saveBar;

  // Expanded: the panel's text is edited in the fullscreen dialog. Its Save
  // writes once; its Cancel returns to the page with nothing written.
  if (longContent && fullscreen) {
    return (
      <>
        <LongContentFullscreen
          type={type as string}
          field={field}
          label={label ?? (typeof field.label === 'string' ? field.label : name)}
          value={longContentText(value)}
          mode={mode}
          onModeChange={setMode}
          error={reason}
          onSave={(next) => {
            setFullscreen(false);
            stage(next);
            commit();
          }}
          onDiscard={() => {
            setFullscreen(false);
            discard();
          }}
        />
        {saveBar}
      </>
    );
  }

  const aria = {
    'aria-labelledby': labelledBy,
    'aria-describedby': reason ? refusalId : undefined,
    'aria-required': required || undefined,
  };
  const onChange = (next: unknown) => {
    stage(next);
    if (discrete) commit();
  };
  const editor = longContent ? (
    <LongContentEditorPanel
      type={type as string}
      field={field}
      label={label ?? (typeof field.label === 'string' ? field.label : name)}
      value={longContentText(value)}
      onChange={(next) => {
        setConfirmingDiscard(false);
        stage(next);
      }}
      mode={mode}
      onModeChange={setMode}
      confirmingDiscard={confirmingDiscard}
      onKeepEditing={() => setConfirmingDiscard(false)}
      onDiscard={discard}
      onCancel={escapeLongContent}
      onSave={commit}
      onExpand={() => {
        setConfirmingDiscard(false);
        setFullscreen(true);
      }}
      saving={!!session?.saving}
      error={reason}
      aria={aria}
    />
  ) : type && (hasFieldEditWidget(type) || hasInCellPanelEditWidget(type)) ? (
      <FieldEditWidget
        field={field as unknown as FieldMetadata}
        value={value}
        onChange={onChange}
        inCell
        onCommit={commit}
        autoFocus
        error={reason}
        {...aria}
        // With an id a checkbox leaves out its own hidden label, as in `InlineFieldInput`.
        id={labelledBy ? `${labelledBy}-control` : undefined}
        dataSource={writer.dataSource}
        dependentValues={record}
      />
    ) : (
      <InlineFieldInput
        field={field}
        value={value}
        onChange={onChange}
        dataSource={writer.dataSource}
        autoFocus
        error={reason}
        {...aria}
        dependentValues={record}
      />
    );

  return (
    <Popover open>
      {/* The layer's anchor: the value box this editor covers. */}
      <PopoverTrigger asChild>
        <span ref={anchorRef} aria-hidden="true" tabIndex={-1} className="pointer-events-none absolute inset-0" />
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={-anchorHeight}
        // Wide enough to reach a phone's edges: keep the page's margin there.
        collisionPadding={type === 'address' ? 16 : undefined}
        aria-labelledby={labelledBy}
        data-field-in-place-editor={name}
        data-owns-escape=""
        className={cn(
          longContent
            ? cn(LONG_CONTENT_LAYER_CLASS, 'max-h-(--radix-popper-available-height) overflow-auto p-0 shadow-lg')
            : cn(
                'w-max max-w-[min(32rem,var(--radix-popper-available-width))]',
                type === 'address' ? ADDRESS_WIDE : multiLine ? ANCHOR_WIDE : CONTENT_WIDE,
                'max-h-(--radix-popper-available-height) overflow-auto shadow-lg',
                type === 'address' ? 'p-3' : 'p-1',
                'has-[[data-in-cell-face=input]]:p-0 has-[[data-in-cell-face=input]]:border-2 has-[[data-in-cell-face=input]]:border-primary',
              ),
        )}
        // Esc discards this edit only: an open panel inside the editor is a
        // layer above this one and closes first.
        onEscapeKeyDown={(e) => {
          e.preventDefault();
          if (longContent) escapeLongContent();
          else if (!session?.saving) session?.cancel();
        }}
        // A click elsewhere saves; a flip's refusal layer discards instead.
        onInteractOutside={(e) => {
          e.preventDefault();
          if (toggle) session?.cancel();
          else commit();
        }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.defaultPrevented || isImeKey(e) || e.shiftKey) return;
          if (multiLine && !(e.metaKey || e.ctrlKey)) return;
          // On a picker's closed button Enter opens its list; once a pick changed
          // the value, Enter saves it.
          if (!changed && (e.target as HTMLElement).closest('button[role="combobox"]')) return;
          e.preventDefault();
          if (toggle) session?.cancel();
          else commit();
        }}
      >
        {editor}
        {uploadGate?.uploading && (
          <div className="px-2 py-1" data-in-place-upload-notice="">
            <UploadInFlightNotice gate={uploadGate} />
          </div>
        )}
        {reason && (
          <p id={refusalId} role="alert" data-inline-field-hint={name} className={cn(
              'px-2 py-1 text-xs',
              reason === notExecutedNotice ? 'bg-warning-subtle text-warning-subtle-foreground' : 'text-destructive',
            )}>
            {reason}
          </p>
        )}
        {saveBar}
      </PopoverContent>
    </Popover>
  );
};

export default FieldInPlaceEditor;
