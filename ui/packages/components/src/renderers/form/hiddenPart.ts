/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What a refused save says about a value the form is not drawing
 * (objectstack#48364): a field, a group of fields or a child table hidden by a
 * rule keeps what was typed in it, so the save can be refused over a value that
 * is nowhere on the screen. The banner then names the hidden part and the
 * fields whose values hide it. The part itself stays hidden.
 */

import { recordFieldsRead } from '@object-ui/core';

/** A part of the form that a rule hides: its name on the form, and its rules. */
export interface HiddenPart {
  place: string;
  rules: readonly unknown[];
}

/**
 * What the form's host knows of a refusal over something IT draws into the
 * form (a master-detail form's child tables), put on the error under
 * {@link REFUSED_PARTS}. One entry per statement the banner makes.
 */
export interface RefusedPart {
  /** The hidden tables it is about; none: `text` is said as it stands. */
  hidden: readonly HiddenPart[];
  /** The reason, where the host has it; absent, the error's own. */
  text?: string;
  /** The names in the error's `fields[]` that belong to those tables, not to this form. */
  fields?: readonly string[];
}

/**
 * The key a host writes {@link RefusedPart}s under. `Symbol.for`, as
 * `SAVE_KEPT_EDITING` is: the two packages share it with no export.
 */
const REFUSED_PARTS = Symbol.for('objectui.form.refusedParts');

export function refusedPartsOf(error: unknown): readonly RefusedPart[] {
  const parts = (error as Record<symbol, unknown> | null | undefined)?.[REFUSED_PARTS];
  return Array.isArray(parts) ? (parts as RefusedPart[]) : [];
}

/** The record fields a rule reads; none for a rule that cannot be read. */
function fieldsReadBy(rule: unknown): readonly string[] {
  const source = typeof rule === 'string' ? rule : (rule as { source?: unknown } | null | undefined)?.source;
  return typeof source === 'string' ? recordFieldsRead(source) ?? [] : [];
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * One line of the banner: where the value is, the reasons, and which fields
 * bring the part back. `changeable` answers a field's label while the person
 * can change it on this form, else `undefined`; a rule that reads none of those
 * (the signed-in user, a field not on the form) leaves the last sentence out.
 */
export function hiddenPartLine(
  parts: readonly HiddenPart[],
  reasons: readonly string[],
  changeable: (field: string) => string | undefined,
  t: Translate,
): string {
  const joiner = t('validation.formInvalidJoiner');
  const labels = parts
    .flatMap((part) => part.rules.flatMap(fieldsReadBy))
    .map(changeable)
    .filter((label): label is string => !!label);
  const said = {
    place: [...new Set(parts.map((part) => part.place))].join(joiner),
    // The sentence goes on after the reasons, so their own last stop goes.
    reasons: reasons.map((reason) => reason.trim().replace(/[.。]$/, '')).join('; '),
  };
  return labels.length > 0
    ? t('form.hiddenPartToShow', { ...said, fields: [...new Set(labels)].join(joiner) })
    : t('form.hiddenPart', said);
}
