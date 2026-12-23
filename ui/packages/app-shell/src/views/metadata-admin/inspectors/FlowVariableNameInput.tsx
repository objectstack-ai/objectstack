// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The box a flow names a variable in, and the line under it (objectstack#43647).
 *
 * A name a `{{ }}` hole cannot read (`金额`, `a b`) used to be stored from here and
 * fail later, in the text that read it. The box takes only the characters of a
 * plain name: a blank becomes `_`, any other character does not enter, leading
 * digits do not either, and the case is kept. A step may write into a value the
 * run holds (`cfg.mode`), so with `dotted` a dot enters too. Both rules are the template
 * engine's own (`toTemplateReadableName`, `isTemplateReadableName` of
 * `@objectstack/formula`), the ones `os validate` and the save judge by; no
 * pattern is written here.
 *
 * - An input method composes freely: its text is filtered when the composition
 *   ends, and nothing is reported before that.
 * - A name already stored is shown as it is, with the refusal in the note, and
 *   is never rewritten until the author edits it. The note blocks nothing.
 *
 * Every place the designer names a variable uses the pair: the flow's
 * variables, a step's {@link isFlowVariableNameField} keys, a screen's field
 * names, and an assignment's keys.
 */

import * as React from 'react';
import { exampleTemplateReadableName, isTemplateReadableName, toTemplateReadableName } from '@objectstack/formula';
import { Input, cn } from '@object-ui/components';
import { t, tFormat } from '../i18n.js';

/** The step keys whose value names a variable the run binds. */
const VARIABLE_NAME_KEYS: ReadonlySet<string> = new Set([
  'outputVariable', 'errorVariable', 'iteratorVariable', 'indexVariable', 'idVariable',
]);

/** Whether the step field at `path` names a variable. */
export function isFlowVariableNameField(path: readonly string[]): boolean {
  return path.length === 2 && path[0] === 'config' && VARIABLE_NAME_KEYS.has(path[1]!);
}

/** Whether `colKey` of a `screen` step's `fields` list is the name its value binds to. */
export function isScreenFieldNameColumn(nodeType: unknown, fieldId: string | undefined, colKey: string): boolean {
  return nodeType === 'screen' && fieldId === 'fields' && colKey === 'name';
}

/** Why a text cannot read `name`, or null. A blank name binds nothing and is not judged. */
export function flowVariableNameIssue(name: string, locale?: string, dotted?: boolean): string | null {
  if (!name.trim() || isTemplateReadableName(name)) return null;
  return tFormat('engine.flowVariableName.unreadable', locale, {
    name,
    example: exampleTemplateReadableName(name, { dotted }),
  });
}

export interface FlowVariableNameInputProps
  extends Omit<React.ComponentProps<typeof Input>, 'value' | 'onChange' | 'defaultValue'> {
  value: string;
  onValueChange: (name: string) => void;
  /** The place takes a dotted name: every one a step writes, and not a declared variable's. */
  dotted?: boolean;
}

/**
 * What the box shows for `raw`. A dot stays while the author is still writing
 * the part beside it (`cfg.`, `.mode`); the name reported never holds such a dot.
 * Only the first part may not start with a digit (`items.0.name`).
 */
function boxText(raw: string, dotted?: boolean): string {
  if (!dotted) return toTemplateReadableName(raw);
  return raw.split('.').map((part, i) => (i === 0 ? toTemplateReadableName(part) : toTemplateReadableName(`_${part}`).slice(1))).join('.');
}

export function FlowVariableNameInput({ value, onValueChange, dotted, onBlur, onKeyDown, className, ...rest }: FlowVariableNameInputProps) {
  // The input method's text while it composes; null otherwise.
  const [composing, setComposing] = React.useState<string | null>(null);
  // The box's text while it holds a dot the reported name does not.
  const [draft, setDraft] = React.useState<{ text: string; name: string } | null>(null);
  const shown = draft?.name === value ? draft.text : value;
  const bad = flowVariableNameIssue(value) !== null;

  // Written to the box before the state moves, so the box already holds the
  // value React is about to set and the caret stays where the author left it.
  const take = (box: HTMLInputElement) => {
    const text = boxText(box.value, dotted);
    if (text !== box.value) {
      const caret = boxText(box.value.slice(0, box.selectionStart ?? box.value.length), dotted).length;
      box.value = text;
      box.setSelectionRange(caret, caret);
    }
    const name = toTemplateReadableName(text, { dotted });
    setDraft(text === name ? null : { text, name });
    if (name !== value) onValueChange(name);
  };

  return (
    <Input
      autoCapitalize="none"
      autoComplete="off"
      spellCheck={false}
      {...rest}
      aria-invalid={rest['aria-invalid'] ?? (bad ? true : undefined)}
      className={cn(className, bad && 'border-destructive')}
      value={composing ?? shown}
      onChange={(e) => {
        if ((e.nativeEvent as InputEvent).isComposing) setComposing(e.target.value);
        else take(e.target);
      }}
      onCompositionStart={(e) => setComposing(e.currentTarget.value)}
      onCompositionEnd={(e) => {
        setComposing(null);
        // A composition over a stored name that changed nothing leaves it as it is.
        if (e.currentTarget.value !== shown) take(e.currentTarget);
      }}
      onBlur={(e) => {
        setDraft(null);
        onBlur?.(e);
      }}
      onKeyDown={(e) => {
        // Enter picks the input method's candidate here; it does not commit the box.
        if (composing === null && !e.nativeEvent.isComposing) onKeyDown?.(e);
      }}
    />
  );
}

/** The line under the box: what a name may hold, or why the stored one cannot be read. */
export function FlowVariableNameNote({ id, name, dotted, locale, className }: { id?: string; name: string; dotted?: boolean; locale?: string; className?: string }) {
  const issue = flowVariableNameIssue(name, locale, dotted);
  return (
    <p
      id={id}
      role={issue ? 'alert' : undefined}
      data-testid={issue ? 'flow-variable-name-issue' : 'flow-variable-name-hint'}
      className={cn('text-[11px] leading-snug', issue ? 'text-destructive' : 'text-muted-foreground', className)}
    >
      {issue ?? t(dotted ? 'engine.flowVariableName.hintDotted' : 'engine.flowVariableName.hint', locale)}
    </p>
  );
}
