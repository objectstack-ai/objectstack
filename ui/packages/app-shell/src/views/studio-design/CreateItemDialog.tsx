// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * CreateItemDialog — the ONE standard "create a draft metadata item" form for
 * Studio.
 *
 * Studio used to scatter five bespoke two-input mini-forms (package / app /
 * object / flow / permission), each an `absolute` dropdown or a cramped rail
 * inline block — inconsistent, and the top-bar ones were clipped by the
 * header's `overflow`. This is the shared, standard `Dialog` they all now use:
 * a display-name field that auto-slugs the identifier, the identifier field,
 * an optional `extra` slot (e.g. app's "scaffold nav" checkbox), inline error,
 * and a busy-aware submit.
 *
 * It owns the two input fields and derives the identifier exactly the way the
 * old inline forms did (`toFieldNameLoose` while typing, `toFieldName` on
 * submit — the latter emits the `field` fallback for input that derives
 * nothing, which we treat as "needs an explicit identifier"). A Chinese display
 * name derives through its pinyin first (`romanizeHan`: `维修中心` →
 * `weixiu_zhongxin`), shown in the identifier box and editable there; until
 * the author types into that box it follows the display name, so the pinyin
 * dictionary landing a moment after the first keystroke fills it in.
 * Persistence stays with the caller: `onSubmit({ label, name })` runs the
 * type-specific skeleton + draft save.
 */

import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Button,
  Input,
  Label,
} from '@object-ui/components';
import { t, type SupportedLocale } from '../metadata-admin/i18n.js';
import { DisabledControlReason } from '../metadata-admin/inspectors/_shared.js';
import { toFieldName, toFieldNameLoose } from '../metadata-admin/previews/object-fields-io.js';
import { romanizeHan, romanizerPending, useHanRomanizer } from '../metadata-admin/romanizeHan.js';

export interface CreateItemDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  /** Label for the display-name field (e.g. "Object name"). */
  labelFieldLabel: string;
  labelPlaceholder?: string;
  /** Label for the identifier field (e.g. "Identifier"). */
  idFieldLabel: string;
  idPlaceholder?: string;
  submitLabel: string;
  /** Shown on the submit button while `busy`. Falls back to `submitLabel`. */
  submittingLabel?: string;
  busy?: boolean;
  error?: string | null;
  locale: SupportedLocale;
  /** Rendered above the display-name field. */
  lead?: React.ReactNode;
  /** Extra fields rendered between the identifier field and the footer. */
  extra?: React.ReactNode;
  /**
   * The name the item is actually saved under, given the identifier the dialog
   * derived (objectui#11792). When set, it is previewed under the identifier
   * field, so a caller that rewrites the name on save — the Data pillar
   * prefixes an object with its package namespace — shows that name before
   * the author commits to it. Pass the SAME function the caller's save path
   * applies, so the preview cannot describe a different rule. Omitted → no
   * preview.
   */
  storedName?: (identifier: string) => string;
  /** Persist. Receives the trimmed display label and the derived identifier. */
  onSubmit: (values: { label: string; name: string }) => void;
}

export function CreateItemDialog({
  open,
  onOpenChange,
  title,
  description,
  labelFieldLabel,
  labelPlaceholder,
  idFieldLabel,
  idPlaceholder,
  submitLabel,
  submittingLabel,
  busy = false,
  error,
  locale,
  lead,
  extra,
  storedName,
  onSubmit,
}: CreateItemDialogProps): React.ReactElement {
  const [label, setLabel] = React.useState('');
  // What the author typed into the identifier box; until they do, the box
  // shows the identifier the display name derives (`name` below).
  const [typedName, setTypedName] = React.useState('');
  const [nameTouched, setNameTouched] = React.useState(false);
  useHanRomanizer(label);
  // objectui#13128 — each label names its input (`htmlFor` + `id`), unique
  // per mount, so a screen reader and `getByLabelText` reach both fields.
  const labelInputId = React.useId();
  const nameInputId = React.useId();
  const notDerivedId = React.useId();

  // Reset the transient inputs each time the dialog opens.
  React.useEffect(() => {
    if (open) {
      setLabel('');
      setTypedName('');
      setNameTouched(false);
    }
  }, [open]);

  const name = nameTouched ? typedName : toFieldNameLoose(romanizeHan(label));

  // Same identifier rule the inline forms enforced: need a label and a usable
  // identifier that isn't the `field` fallback `toFieldName` emits for
  // CJK-only input (the user must then type an explicit identifier).
  const finalName = toFieldName((name.trim() || romanizeHan(label)).trim());
  const valid = !!label.trim() && !!finalName && finalName !== 'field';
  // objectui#13389 — a display name that derives no identifier (a Japanese
  // one, say) leaves the box empty; it says why instead of staying silent.
  // Not while the pinyin dictionary is still loading for a Chinese one.
  const notDerived =
    !!label.trim() && !name.trim() && !toFieldNameLoose(romanizeHan(label)) && !romanizerPending(label);

  // Why the submit button is off, while it is off for the input: a display
  // name first, then an identifier. A submit in flight gives none — its label
  // already says so.
  const submitReason = busy || valid
    ? undefined
    : !label.trim()
      ? t('engine.studio.createItem.needLabel', locale)
      : t('engine.studio.createItem.needName', locale);

  const submit = () => {
    if (!valid || busy) return;
    onSubmit({ label: label.trim(), name: finalName });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <div className="space-y-4 py-2">
          {lead}
          <div className="space-y-1.5">
            <Label htmlFor={labelInputId}>{labelFieldLabel}</Label>
            <Input
              id={labelInputId}
              autoFocus
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submit();
              }}
              placeholder={labelPlaceholder}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={nameInputId}>{idFieldLabel}</Label>
            <Input
              id={nameInputId}
              className="font-mono"
              value={name}
              onChange={(e) => {
                setNameTouched(true);
                setTypedName(toFieldNameLoose(e.target.value));
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submit();
              }}
              placeholder={idPlaceholder}
              aria-describedby={notDerived ? notDerivedId : undefined}
            />
            {notDerived && (
              <p id={notDerivedId} className="text-xs text-destructive" data-testid="create-item-id-not-derived">
                {t('engine.studio.createItem.notDerived', locale)}
              </p>
            )}
          </div>
          {storedName && valid && (
            <p className="text-xs text-muted-foreground" data-testid="create-item-stored-name">
              {t('engine.studio.createItem.savedAs', locale)}{' '}
              <span className="font-mono text-foreground">{storedName(finalName)}</span>
            </p>
          )}
          {extra}
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('engine.studio.cancel', locale)}
          </Button>
          {/* The footer stacks its buttons full-width on a narrow screen. */}
          <DisabledControlReason
            reason={submitReason}
            testId="create-item-submit-reason"
            className="[&>button]:w-full sm:[&>button]:w-auto"
          >
            {(describedBy) => (
              <Button onClick={submit} disabled={!valid || busy} aria-describedby={describedBy}>
                {busy ? (submittingLabel ?? submitLabel) : submitLabel}
              </Button>
            )}
          </DisabledControlReason>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
