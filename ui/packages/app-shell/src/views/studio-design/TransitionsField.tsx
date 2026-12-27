// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import * as React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  OptionLiteralNotice,
  OptionValueSelect,
  OptionValuesSelect,
  choiceOptionsOf,
  optionLiteralMessage,
  optionLiteralVerdict,
  type ChoiceField,
} from '../metadata-admin/inspectors/OptionValueField.js';
import { t } from '../metadata-admin/i18n.js';
import {
  newRow,
  rowTargets,
  rowsFor,
  transitionsKey,
  transitionsOf,
  type TransitionRow,
  type Transitions,
} from './transitionRowsModel.js';

const TEXT_BOX = 'rounded border bg-background px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50';
const PICKER = 'h-7 px-2 py-1 text-xs';

const named = (to: readonly string[]) => to.filter((s) => s !== '');

/**
 * A State machine rule's `transitions`: one row per source state, with the
 * states a record may move to from it.
 *
 * - The author edits rows (`transitionRowsModel.ts`); the map is derived from
 *   them on each change. A row with no source state stays here and is not
 *   stored. A source state with no next state IS stored: `[]` says a record in
 *   that state may not move, which is how a final state is written.
 * - A status field that declares options has both ends picked from them by
 *   label. A stored state no option carries stays as it is, with a notice,
 *   until the author changes it. So picking another status field rewrites no
 *   row: each state the new field lacks is pointed out.
 * - Any other field takes typed states, the next ones separated by commas. That
 *   box keeps its own text while it is being edited (a typed `,` survives until
 *   the next key) and shows the targets again once it loses focus.
 * - The `''` target, which lets a user clear the field, is the row's "May be
 *   cleared" checkbox.
 */
export function TransitionsField({
  transitions,
  field,
  onCommit,
  disabled,
  locale,
}: {
  transitions: Transitions;
  /** The rule's status field, for its options. */
  field?: ChoiceField;
  onCommit: (next: Transitions) => void;
  disabled?: boolean;
  locale: string;
}) {
  const incoming = transitionsKey(transitions);
  const [state, setState] = React.useState(() => ({ rows: rowsFor(transitions), seen: incoming }));
  let rows = state.rows;
  if (incoming !== state.seen) {
    // The rule changed. What these rows stand for is this editor's own write
    // coming back, and keeps them as typed; anything else came from outside.
    if (incoming !== transitionsKey(transitionsOf(rows))) rows = rowsFor(transitions, rows);
    setState({ rows, seen: incoming });
  }

  const write = (next: TransitionRow[]) => {
    setState({ rows: next, seen: incoming });
    const map = transitionsOf(next);
    if (transitionsKey(map) !== incoming) onCommit(map);
  };
  const patchRow = (row: TransitionRow, patch: Partial<TransitionRow>) =>
    write(rows.map((r) => (r.id === row.id ? { ...r, ...patch } : r)));

  const options = choiceOptionsOf(field);
  const fromLabel = t('engine.studio.rules.transitionFrom', locale);
  const caption = t('engine.studio.rules.transitions', locale);

  /** The notice under a row for one state no option carries. */
  const notice = (state: string, key: string, onUseValue: (value: string) => void) => {
    const verdict = options && optionLiteralVerdict(state, options);
    return verdict ? (
      <OptionLiteralNotice
        key={key}
        testId="transition-state-notice"
        verdict={verdict}
        message={optionLiteralMessage(verdict, state, locale)}
        onUseValue={onUseValue}
        disabled={disabled}
      />
    ) : null;
  };

  return (
    <div className="space-y-2" data-testid="rule-transitions">
      <span className="block text-2xs text-muted-foreground">{caption}</span>
      {rows.map((row) => {
        const targets = named(row.to);
        const clearable = row.to.includes('');
        const setTargets = (next: string[], text?: string) => patchRow(row, { to: rowTargets(next, clearable), text });
        return (
          <div key={row.id} data-testid="transition-row" className="space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {options ? (
                <OptionValueSelect
                  value={row.from}
                  options={options}
                  onChange={(from) => patchRow(row, { from, storedBlank: undefined })}
                  disabled={disabled}
                  ariaLabel={fromLabel}
                  className={`w-56 max-w-full text-start ${PICKER}`}
                  testId="transition-from"
                />
              ) : (
                <input
                  value={row.from}
                  disabled={disabled}
                  placeholder={fromLabel}
                  onChange={(e) => patchRow(row, { from: e.target.value, storedBlank: undefined })}
                  className={`w-32 ${TEXT_BOX}`}
                />
              )}
              <span className="text-muted-foreground rtl:-scale-x-100">→</span>
              {options ? (
                <OptionValuesSelect
                  values={targets}
                  options={options}
                  onChange={setTargets}
                  disabled={disabled}
                  ariaLabel={caption}
                  className={`min-w-32 flex-1 ${PICKER}`}
                  testId="transition-to"
                />
              ) : (
                <input
                  value={row.text ?? targets.join(', ')}
                  disabled={disabled}
                  placeholder={t('engine.studio.rules.transitionTo', locale)}
                  onChange={(e) =>
                    setTargets(e.target.value.split(',').map((s) => s.trim()).filter(Boolean), e.target.value)
                  }
                  onBlur={() => patchRow(row, { text: undefined })}
                  className={`min-w-32 flex-1 ${TEXT_BOX}`}
                />
              )}
              <label
                title={t('engine.studio.rules.transitionClearableHint', locale)}
                className="flex shrink-0 items-center gap-1 text-2xs text-muted-foreground"
              >
                <input
                  type="checkbox"
                  checked={clearable}
                  disabled={disabled}
                  onChange={(e) => patchRow(row, { to: rowTargets(targets, e.target.checked) })}
                />
                {t('engine.studio.rules.transitionClearable', locale)}
              </label>
              {!disabled && (
                <button
                  type="button"
                  aria-label={t('engine.studio.rules.delete', locale)}
                  onClick={() => write(rows.filter((r) => r.id !== row.id))}
                  className="rounded border border-destructive/40 p-1 text-destructive hover:bg-destructive/10"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
            {notice(row.from, 'from', (from) => patchRow(row, { from }))}
            {[...new Set(targets)].map((s) =>
              notice(s, `to:${s}`, (value) => setTargets([...new Set(targets.map((v) => (v === s ? value : v)))])),
            )}
          </div>
        );
      })}
      {!disabled && (
        <button
          type="button"
          onClick={() => write([...rows, newRow()])}
          className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-2xs hover:bg-muted"
        >
          <Plus className="h-3 w-3" /> {t('engine.studio.rules.addTransition', locale)}
        </button>
      )}
    </div>
  );
}
