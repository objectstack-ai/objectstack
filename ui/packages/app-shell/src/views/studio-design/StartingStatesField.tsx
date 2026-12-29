/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { t, tFormat } from '../metadata-admin/i18n.js';

/**
 * A State machine rule's "Starting states" (`initialStates`): the states a
 * record may be created in, or set to once its field was emptied.
 *
 * - A status field that declares its options offers them as checkboxes. A
 *   stored state that is not one of them has a box of its own, marked, and
 *   leaves the rule only when the author unticks it.
 * - Any other field takes the comma-separated text its transitions take. The
 *   box keeps its own text while it is being edited, so a typed `,` survives
 *   until the next key.
 *
 * No state is picked for the author: which one a record starts in is the
 * process's own fact, and a guess would be enforced on every create.
 */
export function StartingStatesField({
  states,
  options,
  onCommit,
  disabled,
  locale,
  children,
}: {
  states: unknown;
  options?: ReadonlyArray<{ value: string; label: string }>;
  /** `undefined` when no state is left: an empty list means the same as none. */
  onCommit: (next: string[] | undefined) => void;
  disabled?: boolean;
  locale: string;
  /** What the rule waits on, under the control. */
  children?: React.ReactNode;
}) {
  const captionId = React.useId();
  const [text, setText] = React.useState<string | null>(null);
  const chosen = Array.isArray(states) ? states.filter((s): s is string => typeof s === 'string') : [];
  const write = (next: string[]) => onCommit(next.length > 0 ? next : undefined);
  // The states the rule held when it was opened keep their boxes, so an untick can be taken back.
  const [opened] = React.useState(chosen);
  const outside = [...new Set([...opened, ...chosen])].filter((s) => !options?.some((o) => o.value === s));
  const box = (value: string, label: React.ReactNode) => (
    <label key={value} className="flex items-center gap-1 text-xs">
      <input
        type="checkbox"
        checked={chosen.includes(value)}
        disabled={disabled}
        onChange={(e) => write(e.target.checked ? [...chosen, value] : chosen.filter((s) => s !== value))}
      />
      {label}
    </label>
  );
  return (
    <div role="group" aria-labelledby={captionId} data-testid="rule-starting-states">
      <span id={captionId} className="mb-1 block text-2xs text-muted-foreground">
        {t('engine.studio.rules.startingStates', locale)}
      </span>
      {options ? (
        <div className="flex flex-wrap gap-2 rounded border p-2">
          {options.map((o) => box(o.value, o.label !== o.value ? `${o.label} (${o.value})` : o.value))}
          {outside.map((s) => box(s, tFormat('engine.studio.rules.startingStateNotOption', locale, { value: s })))}
        </div>
      ) : (
        <input
          value={text ?? chosen.join(', ')}
          disabled={disabled}
          aria-labelledby={captionId}
          placeholder={t('engine.studio.rules.startingStatesPlaceholder', locale)}
          onChange={(e) => {
            setText(e.target.value);
            write([...new Set(e.target.value.split(',').map((s) => s.trim()).filter(Boolean))]);
          }}
          onBlur={() => setText(null)}
          className="w-full rounded border bg-background px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50"
        />
      )}
      <span className="mt-1 block text-2xs text-muted-foreground">
        {t('engine.studio.rules.startingStatesHint', locale)}
      </span>
      {children}
    </div>
  );
}
