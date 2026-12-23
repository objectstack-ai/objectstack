import React from 'react';
import { Badge, Input, EmptyValue, cn } from '@object-ui/components';
import { optionDisplayLabel } from '@object-ui/core';
import { FieldWidgetComponentProps } from './types.js';
import { toDomProps } from './toDomProps.js';
import { useFieldTranslation } from './useFieldTranslation.js';
import { PHONE_TOUCH_HEIGHT } from './touchTarget.js';
import { isImeKey } from './imeKey.js';
import { InCellOptionList } from './InCellOptionList.js';

/**
 * The draft input's face. Below `sm` it is a 44 px touch target
 * (objectstack#42817) that covers the box's 6 px padding, so a box with one
 * line of tags stays about as tall as the other phone inputs.
 */
const DRAFT_INPUT_CLASS =
  'h-7 flex-1 border-0 bg-transparent p-0 px-1 shadow-none focus-visible:ring-0 min-w-[8ch] max-sm:-my-1.5';

/**
 * TagsField - free-form list of string tags. Type a value and press Enter (or
 * comma) to add it; click a tag's × to remove it. The stored value is a
 * string[]. Used for the `tags` field type.
 */
export function TagsField({ value, onChange, field, readonly, className, error, inCell, onCommit: _onCommit, ...props }: FieldWidgetComponentProps<string[]>) {
  const tags: string[] = Array.isArray(value) ? value : value == null ? [] : [value as unknown as string];
  const [draft, setDraft] = React.useState('');
  // Unconditional hook call (rules-of-hooks): before the readonly early return.
  const { t } = useFieldTranslation();
  // The in-cell list's rows (see the `inCell` branch): every tag the field has
  // held since the editor opened, so an unchecked tag stays on offer.
  // Adjusted while rendering, as React's "storing information from previous
  // renders" does, rather than in an effect.
  const [offered, setOffered] = React.useState<string[]>(tags);
  const unseen = tags.filter((v) => !offered.includes(v));
  if (unseen.length > 0) setOffered([...offered, ...unseen]);

  if (readonly) {
    if (tags.length === 0) return <EmptyValue />;
    return (
      <div className="flex flex-wrap gap-1">
        {tags.map((t) => <Badge key={t} variant="secondary">{t}</Badge>)}
      </div>
    );
  }

  const addTag = (raw: string) => {
    const t = raw.trim();
    if (!t || tags.includes(t)) return;
    onChange([...tags, t]);
    setDraft('');
  };

  const removeTag = (t: string) => onChange(tags.filter((x) => x !== t));

  const domProps = toDomProps(props);

  // The grid's cell editor (objectstack#35688): the field's tags as a
  // searchable check list; unchecking removes a tag, and text that matches
  // none is added from the list's "Add" row. Every change stages; the grid
  // commits when the user moves on.
  if (inCell && !props.disabled) {
    // A tag the field declares as an option draws that option's badge, as the
    // read face does (objectstack#40007); any other tag is a neutral badge.
    const declared = field && 'options' in field && Array.isArray(field.options) ? field.options : [];
    return (
      <InCellOptionList
        options={offered.map((v) => {
          const option = declared.find((o) => String(o.value) === v);
          return { value: v, label: option ? optionDisplayLabel(option) : v, color: option?.color };
        })}
        selected={tags}
        multiple
        onPick={(v) => (tags.includes(v) ? removeTag(v) : onChange([...tags, v]))}
        onAdd={addTag}
        placeholder={field?.placeholder || t('fields.tags.placeholder')}
        inputProps={{ id: domProps.id, 'aria-describedby': domProps['aria-describedby'], 'aria-invalid': !!error }}
      />
    );
  }

  /**
   * Commit the typed draft as a tag on blur — and then hand the event on to the
   * host (objectui#6802).
   *
   * ⚠️ `onBlur` is a DECLARED DOM pass-through key (`FieldWidgetDomProps`,
   * `SDUI_DOM_PASS_THROUGH_KEYS`) that `toDomProps` already delivers onto this
   * control, so the bare `onBlur={() => addTag(draft)}` this used to be —
   * written AFTER the spread — silently overrode it: this package's
   * DECLARED-BUT-NOT-DELIVERED class (objectui#3290 / objectui#3222).
   *
   * ⛔ NOT a no-op. The form renderer hosts every field through
   * react-hook-form's `Controller` and spreads the controller field —
   * `{ name, value, onChange, onBlur, ref, disabled }` — into the widget's
   * props (`components/src/renderers/form/form.tsx`), so the dropped handler is
   * the one that marks the field touched and runs blur-mode validation. The
   * reproduction through the real renderer is
   * `__tests__/hostOnBlurDelivery-e2e.test.tsx`.
   *
   * Order matters: `addTag` runs FIRST so a host validating on blur reads the
   * committed list rather than the one the user had before typing the tag.
   */
  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    addTag(draft);
    domProps.onBlur?.(e);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // The input method owns a key pressed while it composes (an Enter or a
    // comma that picks a candidate): the draft is not a tag yet.
    if (isImeKey(e)) return;
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTag(draft);
    } else if (e.key === 'Backspace' && draft === '' && tags.length > 0) {
      removeTag(tags[tags.length - 1]);
    }
  };

  return (
    <div className={cn('flex flex-wrap items-center gap-1.5 rounded-md border border-input bg-background p-1.5', className)}>
      {tags.map((t) => (
        <Badge key={t} variant="secondary" className="gap-1">
          {t}
          <button
            type="button"
            onClick={() => removeTag(t)}
            className="ml-0.5 rounded-full text-muted-foreground hover:text-foreground"
            aria-label={`Remove ${t}`}
          >
            ×
          </button>
        </Badge>
      ))}
      <Input
        // DOM pass-through onto the real focusable control (objectui#3318):
        // the whitelist spread carries the form renderer's id /
        // aria-describedby to the input the user actually types in.
        {...domProps}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={handleBlur}
        disabled={props.disabled}
        // Placeholder chain (objectui#3342): the author-declared
        // `field.placeholder` wins; otherwise the widget's own copy arrives
        // via `useFieldTranslation()` — `fields.tags.placeholder` in the
        // locale packs, English default from FIELD_DEFAULTS when no
        // I18nProvider is mounted. This used to be a hardcoded Chinese
        // literal (Commandment #-1); Chinese now lives in the zh pack only.
        // Shown only while the list is empty — once a tag exists the input is
        // a small continuation strip and the hint would be noise.
        placeholder={tags.length === 0 ? field?.placeholder || t('fields.tags.placeholder') : ''}
        className={cn(DRAFT_INPUT_CLASS, PHONE_TOUCH_HEIGHT)}
        // AFTER the spread so this widget's own computation wins (the #3222
        // discipline): `error` is the published validation slot, and
        // `!!undefined` yields an explicit "false" — a valid field SAYS it is
        // valid rather than staying mute.
        aria-invalid={!!error}
      />
    </div>
  );
}
