/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `row-table`'s row actions (objectstack#40180): the actions a page declares
 * on each row of the table, drawn in a trailing "⋮" menu per row.
 *
 * A page whose rows come from an API answer (not from an object) has no list
 * view to carry a row menu, so the generic block gains one. Nothing here is
 * a new action protocol:
 *
 *   - Each action runs through the page's own action runner (`useAction`),
 *     the one an `action:button` on the same page runs through, as a `url`
 *     or an `api` action with an optional confirmation. The row is stashed as
 *     `params._rowRecord`, the spelling every row surface uses, so the runner
 *     binds it as `${ctx.record.…}` in the target and the console's api
 *     handler fills `{field}` tokens from it. On success the page's runtime
 *     refreshes and the page's `api`-bound elements read again, this table's
 *     binding among them; a refusal is toasted with the server's sentence.
 *   - An action's `values` are the request body: each key takes the value at
 *     a dotted path of the row, read with the binding's own path reader.
 *   - An action's `visible` is the action family's row predicate, evaluated
 *     per row by `isCustomRowActionVisible` (`@object-ui/components`), the
 *     reader the list view's row menu uses: CEL over `record.<field>`, failing
 *     closed.
 *   - The menu is the list view row menu's (plugin-grid `RowActionMenu`):
 *     the same Radix dropdown primitives, the same ghost icon trigger with
 *     its `grid.openMenu` screen-reader name, so keyboard and screen-reader
 *     access match it.
 *
 * A declaration the block cannot read is refused by {@link readRowTableActions}
 * with one sentence naming the key, drawn as the block's read-error face.
 *
 * @module
 */
import * as React from 'react';
import { MoreVertical } from 'lucide-react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  isCustomRowActionVisible,
} from '@object-ui/components';
import { selectElementApiPath, useAction, usePredicateScope } from '@object-ui/react';
import { pickLocalized, useObjectTranslation } from '@object-ui/i18n';
import { navigationTargetRefusal } from '@objectstack/spec/browser-safe';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** The keys one row action reads, in the order its refusal names them. */
export const ROW_TABLE_ACTION_KEYS = ['name', 'label', 'visible', 'type', 'target', 'values', 'confirmText'] as const;

/** The action types a row action runs: the page button's `url` and `api`. */
const ROW_TABLE_ACTION_TYPES = new Set(['url', 'api']);

/** An action's `name`: a snake_case identifier. */
const ACTION_NAME_RE = /^[a-z_][a-z0-9_]*$/;

/**
 * An `api` target: a path on this origin, or an `http(s)://` address — the
 * `@object-ui/types` arm's rule. Anything else would reach the console's api
 * handler as a relative name and go down its data-source lane.
 */
const API_TARGET_RE = /^(?:\/(?![/\\])|https?:\/\/)/i;

/** The `values` keys the action runner keeps for itself: `_…` (the row stash among them) and `recordId`. */
const isReservedValuesKey = (key: string): boolean => key.startsWith('_') || key === 'recordId';

/** A dotted path into one row: the grammar of a column's `path`. */
const ROW_PATH_RE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;

/** One row action, read from the props bag. */
export interface RowTableAction {
  name: string;
  label: unknown;
  visible?: unknown;
  type: 'url' | 'api';
  target: string;
  values?: Record<string, string>;
  confirmText?: unknown;
}

/** A plain string or an inline translation map. */
const isLabel = (v: unknown): boolean => (typeof v === 'string' && v.trim() !== '') || isRecord(v);

/** A CEL predicate: a non-blank string, or the `{ dialect?, source }` envelope. */
const isPredicate = (v: unknown): boolean =>
  (typeof v === 'string' && v.trim() !== '')
  || (isRecord(v) && typeof v.source === 'string' && v.source.trim() !== '');

/**
 * The block's row actions and the fallback text, or the one sentence saying
 * why it cannot read them. `actions` is `undefined` when the page declares
 * none: the table then draws no actions column.
 */
export function readRowTableActions(
  props: Record<string, unknown>,
): { ok: true; actions?: RowTableAction[]; fallback?: unknown } | { ok: false; message: string } {
  const authored = props.rowActions;
  const fallback = props.rowActionsFallback;
  if (authored === undefined) {
    if (fallback !== undefined) {
      return { ok: false, message: 'row-table: rowActionsFallback is read only beside rowActions.' };
    }
    return { ok: true };
  }
  if (!Array.isArray(authored) || authored.length === 0) {
    return { ok: false, message: 'row-table: rowActions is not a list of at least one action.' };
  }
  if (fallback !== undefined && !isLabel(fallback)) {
    return { ok: false, message: 'row-table: rowActionsFallback is not a string or a translation map.' };
  }
  const actions: RowTableAction[] = [];
  const names = new Set<string>();
  for (const [index, action] of authored.entries()) {
    const at = `row-table: rowActions[${index}]`;
    if (!isRecord(action)) return { ok: false, message: `${at} is not an action.` };
    const unknown = Object.keys(action).find(
      (key) => !(ROW_TABLE_ACTION_KEYS as readonly string[]).includes(key),
    );
    if (unknown !== undefined) {
      return {
        ok: false,
        message: `${at}.${unknown} is not a key a row action reads: ${ROW_TABLE_ACTION_KEYS.join(', ')}.`,
      };
    }
    if (typeof action.name !== 'string' || !ACTION_NAME_RE.test(action.name)) {
      return { ok: false, message: `${at}.name is not a snake_case name.` };
    }
    if (names.has(action.name)) {
      return { ok: false, message: `${at}.name "${action.name}" names an earlier action too.` };
    }
    names.add(action.name);
    if (!isLabel(action.label)) {
      return { ok: false, message: `${at}.label is not a string or a translation map.` };
    }
    if (action.visible !== undefined && !isPredicate(action.visible)) {
      return { ok: false, message: `${at}.visible is not a CEL predicate over the row.` };
    }
    if (typeof action.type !== 'string' || !ROW_TABLE_ACTION_TYPES.has(action.type)) {
      return { ok: false, message: `${at}.type "${String(action.type)}" is not one of url, api.` };
    }
    if (typeof action.target !== 'string' || action.target.trim() === '') {
      return { ok: false, message: `${at}.target is not a URL or an API path.` };
    }
    if (action.type === 'url') {
      // The page button's url grammar, by reference (`@objectstack/spec`).
      const refusal = navigationTargetRefusal(action.target, `${at}.target`);
      if (refusal !== undefined) return { ok: false, message: refusal };
    } else if (!API_TARGET_RE.test(action.target)) {
      return { ok: false, message: `${at}.target is not an API path that starts with / or an http(s):// URL.` };
    }
    let values: Record<string, string> | undefined;
    if (action.values !== undefined) {
      if (action.type !== 'api') {
        return { ok: false, message: `${at}.values is read only by an action of type api.` };
      }
      if (!isRecord(action.values)) {
        return { ok: false, message: `${at}.values is not a map of request keys to row paths.` };
      }
      values = {};
      for (const [key, path] of Object.entries(action.values)) {
        if (isReservedValuesKey(key)) {
          return {
            ok: false,
            message: `${at}.values.${key} is a key the action runner keeps for itself (_… or recordId).`,
          };
        }
        if (typeof path !== 'string' || !ROW_PATH_RE.test(path)) {
          return { ok: false, message: `${at}.values.${key} is not a dotted path into the row.` };
        }
        values[key] = path;
      }
    }
    if (action.confirmText !== undefined && !isLabel(action.confirmText)) {
      return { ok: false, message: `${at}.confirmText is not a string or a translation map.` };
    }
    actions.push({
      name: action.name,
      label: action.label,
      visible: action.visible,
      type: action.type as RowTableAction['type'],
      target: action.target,
      values,
      confirmText: action.confirmText,
    });
  }
  return { ok: true, actions, fallback };
}

/** The request body an action sends for one row: each value read at its path. */
export function rowActionValues(action: RowTableAction, row: unknown): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const [key, path] of Object.entries(action.values ?? {})) {
    const selected = selectElementApiPath(row, path);
    if (selected.found) body[key] = selected.value;
  }
  return body;
}

/**
 * One row's actions cell: the "⋮" menu of the actions this row admits, the
 * fallback text when it admits none, or nothing.
 */
export function RowTableActionsCell({
  row,
  rowIndex,
  actions,
  fallback,
}: {
  row: unknown;
  rowIndex: number;
  actions: RowTableAction[];
  fallback?: unknown;
}) {
  const { t, language } = useObjectTranslation();
  const scope = usePredicateScope();
  const { execute } = useAction();
  const admitted = React.useMemo(
    () => actions.filter((action) => isCustomRowActionVisible(action, row, scope)),
    [actions, row, scope],
  );
  if (admitted.length === 0) {
    const text = fallback === undefined ? '' : pickLocalized(fallback, language);
    return text ? (
      // Wraps on a phone, where the column must stay narrow enough for the
      // table to fit; one line from `sm` up.
      <span className="text-sm text-muted-foreground sm:whitespace-nowrap" data-testid={`row-table-actions-fallback-${rowIndex}`}>
        {text}
      </span>
    ) : null;
  }
  const run = (action: RowTableAction) => {
    const confirmText = action.confirmText === undefined ? undefined : pickLocalized(action.confirmText, language);
    void execute({
      type: action.type,
      name: action.name,
      label: pickLocalized(action.label, language),
      target: action.target,
      params: { ...rowActionValues(action, row), _rowRecord: row },
      ...(confirmText ? { confirmText } : {}),
    });
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 text-muted-foreground data-[state=open]:text-foreground focus-visible:text-foreground hover:text-foreground"
          data-testid={`row-table-actions-trigger-${rowIndex}`}
        >
          <MoreVertical className="h-4 w-4" aria-hidden />
          <span className="sr-only">{t('grid.openMenu', { defaultValue: 'Open menu' })}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {admitted.map((action) => (
          <DropdownMenuItem
            key={action.name}
            data-testid={`row-table-action-${action.name}`}
            onSelect={() => run(action)}
          >
            {pickLocalized(action.label, language)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
