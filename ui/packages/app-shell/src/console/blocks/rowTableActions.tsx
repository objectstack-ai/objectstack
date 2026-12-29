/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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
 *     the one an `action:button` on the same page runs through: a `url` or
 *     an `api` action the entry writes out, with an optional confirmation, or
 *     an action an object declares (below). For the first two the row is stashed as
 *     `params._rowRecord`, the spelling every row surface uses, so the runner
 *     binds it as `${ctx.record.…}` in the target and the console's api
 *     handler fills `{field}` tokens from it. On success the page's runtime
 *     refreshes and the page's `api`-bound elements read again, this table's
 *     binding among them; a refusal is toasted with the server's sentence.
 *   - An action's `values` are the request body: each key takes the value at
 *     a dotted path of the row, read with the binding's own path reader.
 *   - An `api` action's `bodyExtra` (objectstack#41479) is the object
 *     action's constant body fields, handed to the runner as the action's
 *     `bodyExtra`: the console's api handler sends them beside `values`. A
 *     key two of `values`, `bodyExtra` and the inputs name is
 *     refused, never decided by merge order.
 *   - An `api` action's `params` are inputs the person fills in before it
 *     runs (objectstack#41731): the runner's own param dialog
 *     (`ActionParamDialog`, through the page's `ParamCollectionHandler`)
 *     draws them, holds Confirm on an empty required one with its translated
 *     sentence, and merges what was typed into the body beside `values`. The
 *     action's `confirmText` is then that dialog's question, so the person
 *     meets one dialog, never a yes/no followed by a form. Inputs are a
 *     closed set of three kinds — one-line `text`, multi-line `textarea`
 *     and a `tags` list (sent as a list of strings) — because a page whose
 *     rows come from an API answer has no object a field-backed or lookup
 *     input could resolve against. An input's `defaultFrom` is a dotted
 *     path into the row the input starts from (an AI's current grants, say).
 *     Under a host with no `ParamCollectionHandler` the runner would skip the
 *     dialog and send the action without its inputs, so the block refuses to
 *     run it there and says so in the row instead.
 *   - An `api` action's `successMessage` (objectstack#41403) is the object
 *     action's success toast, handed to the runner as the action's
 *     `successMessage`: the runner fills its `{{ record.… }}` holes from the
 *     row stash and its `{{ result.… }}` holes from the answer. Without one
 *     the toast names the action's label; a refusal's toast never reads it.
 *   - An `api` action's `resultMessage` (objectstack#41478) is a dotted path
 *     into the answer, handed to the runner as `toast.answerPath`: a string
 *     there is the success toast's text, shown as it came, ahead of
 *     `successMessage`. It is data, so it is never localized or filled here.
 *   - An `object_action` entry (objectstack#41401) runs an action an object
 *     declares, on the record of that object whose id the row holds at
 *     `recordId`. The object's metadata is the whole declaration: the entry
 *     holds none of the keys above but `name`, `label` and `visible`. How it is
 *     offered and run is in `./rowTableObjectAction.ts`.
 *   - Every copy slot (`label`, `confirmText`, `successMessage`, an input's
 *     `label`, `placeholder` and `helpText`) is a string or an inline locale map,
 *     resolved to the viewer's language here, before the runner sees it.
 *   - An action's `visible` is the action family's row predicate, evaluated
 *     per row by `isCustomRowActionVisible` (`@object-ui/components`), the
 *     reader the list view's row menu uses: CEL over `record.<field>`, failing
 *     closed.
 *   - An action's `variant: 'danger'` (objectstack#41480) is the object
 *     action's destructive mark, handed to the runner as the action's
 *     `variant`: its yes/no confirmation asks with the destructive confirm
 *     button the record delete asks with, and its menu entry is drawn in the
 *     destructive colour, as the list view row menu draws a danger action.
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
import type { ActionParamDef } from '@object-ui/core';
import { pickLocalized, useObjectTranslation } from '@object-ui/i18n';
import { navigationTargetRefusal } from '@objectstack/spec/browser-safe';
import {
  rowObjectActionRecordId,
  useRunRowTableObjectAction,
  type RowTableObjectActionDefs,
} from './rowTableObjectAction.js';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** The keys one `url` or `api` row action reads, in the order its refusal names them. */
export const ROW_TABLE_ACTION_KEYS = ['name', 'label', 'visible', 'type', 'target', 'values', 'bodyExtra', 'confirmText', 'successMessage', 'resultMessage', 'variant', 'params'] as const;

/**
 * The keys one `object_action` row action reads. Everything else a row action
 * may hold comes from the object's own action, so none of it is taken here.
 */
export const ROW_TABLE_OBJECT_ACTION_KEYS = ['name', 'type', 'object', 'action', 'recordId', 'label', 'visible'] as const;

/**
 * The values of the object action's `variant` (`@objectstack/spec`
 * `ActionSchema.variant`) a row action takes: `danger` alone. Every row
 * action is a menu entry, so `primary`, `secondary`, `ghost` and `link`
 * (button styles) would be accepted and drawn no differently.
 */
const ROW_TABLE_ACTION_VARIANTS = ['danger'] as const;

/** The keys one input of a row action reads, in the order its refusal names them. */
export const ROW_TABLE_ACTION_PARAM_KEYS = ['name', 'label', 'type', 'required', 'placeholder', 'helpText', 'defaultFrom'] as const;

/**
 * The inputs a row action collects: one line of text, several lines, and a
 * list of short strings. The names are the action param's `type` vocabulary
 * (`@objectstack/spec` `FieldType`), drawn by the dialog's own field widgets.
 */
export const ROW_TABLE_ACTION_PARAM_TYPES = ['text', 'textarea', 'tags'] as const;

/** An input's `name`: the request body key it fills. */
const PARAM_NAME_RE = /^[A-Za-z][A-Za-z0-9_]*$/;

/** The action types a row action runs: the page button's `url` and `api`, and an object's own action. */
const ROW_TABLE_ACTION_TYPES = new Set(['url', 'api', 'object_action']);

/** An action's `name`: a snake_case identifier. */
const ACTION_NAME_RE = /^[a-z_][a-z0-9_]*$/;

/**
 * An `api` target: a path on this origin, or an `http(s)://` address — the
 * `@object-ui/types` arm's rule. Anything else would reach the console's api
 * handler as a relative name and go down its data-source lane.
 */
const API_TARGET_RE = /^(?:\/(?![/\\])|https?:\/\/)/i;

/** The request keys (`values`, `bodyExtra`, an input's `name`) the action runner keeps for itself: `_…` (the row stash among them) and `recordId`. */
const isReservedBodyKey = (key: string): boolean => key.startsWith('_') || key === 'recordId';

/** A dotted path into one row, or into an answer (`resultMessage`): the grammar of a column's `path`. */
const ROW_PATH_RE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;

/** One input of a row action, read from the props bag. Copy slots stay as authored (string or locale map). */
export interface RowTableActionParam {
  name: string;
  label: unknown;
  type: (typeof ROW_TABLE_ACTION_PARAM_TYPES)[number];
  required?: boolean;
  placeholder?: unknown;
  helpText?: unknown;
  /** A dotted path into the row whose value the input starts with (a `tags` input: the row's list). */
  defaultFrom?: string;
}

/** One `object_action` row action (objectstack#41401), read from the props bag. */
export interface RowTableObjectAction {
  name: string;
  type: 'object_action';
  /** The object that declares the action. */
  object: string;
  /** The declared action's `name`. */
  action: string;
  /** A dotted path into the row: the id of the `object` record the action runs on. */
  recordId: string;
  /** The menu entry's text, in place of the declared action's label. */
  label?: unknown;
  visible?: unknown;
}

/** One row action, read from the props bag. */
export type RowTableAction = RowTableRequestAction | RowTableObjectAction;

/** One `url` or `api` row action, read from the props bag. */
export interface RowTableRequestAction {
  name: string;
  label: unknown;
  visible?: unknown;
  type: 'url' | 'api';
  target: string;
  values?: Record<string, string>;
  /** For `api`: constant body fields, sent beside `values`. */
  bodyExtra?: Record<string, unknown>;
  confirmText?: unknown;
  /** For `api`: the success toast's text, its `{{ }}` holes filled by the runner from the row and the answer. */
  successMessage?: unknown;
  /** For `api`: a dotted path into the answer; a string there is the success toast's text, shown as it came. */
  resultMessage?: string;
  /** `danger`: a destructive menu entry, confirmed with a destructive confirm button. */
  variant?: (typeof ROW_TABLE_ACTION_VARIANTS)[number];
  params?: RowTableActionParam[];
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
    const runsObjectAction = action.type === 'object_action';
    const keys: readonly string[] = runsObjectAction ? ROW_TABLE_OBJECT_ACTION_KEYS : ROW_TABLE_ACTION_KEYS;
    const unknown = Object.keys(action).find((key) => !keys.includes(key));
    if (unknown !== undefined) {
      return {
        ok: false,
        message: `${at}.${unknown} is not a key ${runsObjectAction ? 'an object_action' : 'a'} row action reads: ${keys.join(', ')}.`,
      };
    }
    if (typeof action.name !== 'string' || !ACTION_NAME_RE.test(action.name)) {
      return { ok: false, message: `${at}.name is not a snake_case name.` };
    }
    if (names.has(action.name)) {
      return { ok: false, message: `${at}.name "${action.name}" names an earlier action too.` };
    }
    names.add(action.name);
    if (!isLabel(action.label) && !(runsObjectAction && action.label === undefined)) {
      return { ok: false, message: `${at}.label is not a string or a translation map.` };
    }
    if (action.visible !== undefined && !isPredicate(action.visible)) {
      return { ok: false, message: `${at}.visible is not a CEL predicate over the row.` };
    }
    if (typeof action.type !== 'string' || !ROW_TABLE_ACTION_TYPES.has(action.type)) {
      return { ok: false, message: `${at}.type "${String(action.type)}" is not one of url, api, object_action.` };
    }
    if (runsObjectAction) {
      for (const key of ['object', 'action'] as const) {
        if (typeof action[key] !== 'string' || !ACTION_NAME_RE.test(action[key])) {
          return { ok: false, message: `${at}.${key} is not a snake_case name.` };
        }
      }
      if (typeof action.recordId !== 'string' || !ROW_PATH_RE.test(action.recordId)) {
        return { ok: false, message: `${at}.recordId is not a dotted path into the row.` };
      }
      actions.push({
        name: action.name,
        type: 'object_action',
        object: action.object as string,
        action: action.action as string,
        recordId: action.recordId,
        ...(action.label !== undefined ? { label: action.label } : {}),
        ...(action.visible !== undefined ? { visible: action.visible } : {}),
      });
      continue;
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
        if (isReservedBodyKey(key)) {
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
    if (action.successMessage !== undefined) {
      if (action.type !== 'api') {
        return { ok: false, message: `${at}.successMessage is read only by an action of type api.` };
      }
      if (!isLabel(action.successMessage)) {
        return { ok: false, message: `${at}.successMessage is not a string or a translation map.` };
      }
      // `target`'s token spelling: the runner shows it as written in this copy.
      const sentences = isRecord(action.successMessage) ? Object.values(action.successMessage) : [action.successMessage];
      if (sentences.some((sentence) => typeof sentence === 'string' && sentence.includes('${'))) {
        return {
          ok: false,
          message: `${at}.successMessage holds a \${…} token, which is shown as written there: write {{ record.FIELD }}.`,
        };
      }
    }
    if (action.resultMessage !== undefined) {
      if (action.type !== 'api') {
        return { ok: false, message: `${at}.resultMessage is read only by an action of type api.` };
      }
      if (typeof action.resultMessage !== 'string' || !ROW_PATH_RE.test(action.resultMessage)) {
        return { ok: false, message: `${at}.resultMessage is not a dotted path into the answer.` };
      }
    }
    if (
      action.variant !== undefined
      && !(ROW_TABLE_ACTION_VARIANTS as readonly unknown[]).includes(action.variant)
    ) {
      return {
        ok: false,
        message: `${at}.variant "${String(action.variant)}" is not ${ROW_TABLE_ACTION_VARIANTS.join(', ')}: `
          + 'the one variant a row action\'s menu entry draws.',
      };
    }
    let params: RowTableActionParam[] | undefined;
    if (action.params !== undefined) {
      const read = readRowTableActionParams(action.params, at, action.type, values);
      if (!read.ok) return read;
      params = read.params;
    }
    if (action.bodyExtra !== undefined) {
      const message = rowTableBodyExtraRefusal(action.bodyExtra, at, action.type, values, params);
      if (message !== undefined) return { ok: false, message };
    }
    actions.push({
      name: action.name,
      label: action.label,
      visible: action.visible,
      type: action.type as RowTableRequestAction['type'],
      target: action.target,
      values,
      ...(action.bodyExtra !== undefined ? { bodyExtra: action.bodyExtra as Record<string, unknown> } : {}),
      confirmText: action.confirmText,
      ...(action.successMessage !== undefined ? { successMessage: action.successMessage } : {}),
      ...(action.resultMessage !== undefined ? { resultMessage: action.resultMessage as string } : {}),
      ...(action.variant !== undefined ? { variant: action.variant as RowTableRequestAction['variant'] } : {}),
      ...(params ? { params } : {}),
    });
  }
  return { ok: true, actions, fallback };
}

/**
 * Why the block cannot send an action's constant body fields, or `undefined`
 * when it can. A key a row value or an input fills too is refused, or one of
 * the two would be lost without a word; so is a `${…}` token, which is sent
 * as written: a row value is a `values` path.
 */
function rowTableBodyExtraRefusal(
  authored: unknown,
  at: string,
  type: unknown,
  values: Record<string, string> | undefined,
  params: RowTableActionParam[] | undefined,
): string | undefined {
  if (type !== 'api') return `${at}.bodyExtra is read only by an action of type api.`;
  if (!isRecord(authored)) return `${at}.bodyExtra is not a map of request keys to constants.`;
  for (const [key, value] of Object.entries(authored)) {
    const where = `${at}.bodyExtra.${key}`;
    if (isReservedBodyKey(key)) {
      return `${where} is a key the action runner keeps for itself (_… or recordId).`;
    }
    if (values && Object.prototype.hasOwnProperty.call(values, key)) {
      return `${where} is a values key too: the body would hold one of them.`;
    }
    if (params?.some((param) => param.name === key)) {
      return `${where} is an input's name too: the body would hold one of them.`;
    }
    if (JSON.stringify(value)?.includes('${')) {
      return `${where} holds a \${…} token, which is sent as written there: put a row value in values, as a dotted path.`;
    }
  }
  return undefined;
}

/**
 * One action's inputs, or the one sentence saying why it cannot read them.
 * `values` is the action's own body map: an input may not fill a key a row
 * value already fills, or one of the two would be lost without a word.
 */
function readRowTableActionParams(
  authored: unknown,
  at: string,
  type: unknown,
  values: Record<string, string> | undefined,
): { ok: true; params: RowTableActionParam[] } | { ok: false; message: string } {
  if (type !== 'api') {
    return { ok: false, message: `${at}.params is read only by an action of type api.` };
  }
  if (!Array.isArray(authored) || authored.length === 0) {
    return { ok: false, message: `${at}.params is not a list of at least one input.` };
  }
  const params: RowTableActionParam[] = [];
  const names = new Set<string>();
  for (const [index, param] of authored.entries()) {
    const where = `${at}.params[${index}]`;
    if (!isRecord(param)) return { ok: false, message: `${where} is not an input.` };
    const unknown = Object.keys(param).find(
      (key) => !(ROW_TABLE_ACTION_PARAM_KEYS as readonly string[]).includes(key),
    );
    if (unknown !== undefined) {
      return {
        ok: false,
        message: `${where}.${unknown} is not a key an input reads: ${ROW_TABLE_ACTION_PARAM_KEYS.join(', ')}.`,
      };
    }
    if (typeof param.name !== 'string' || !PARAM_NAME_RE.test(param.name) || isReservedBodyKey(param.name)) {
      return {
        ok: false,
        message: `${where}.name is not a request key: letters, digits and _, starting with a letter, and not recordId.`,
      };
    }
    if (names.has(param.name)) {
      return { ok: false, message: `${where}.name "${param.name}" names an earlier input too.` };
    }
    if (values && Object.prototype.hasOwnProperty.call(values, param.name)) {
      return { ok: false, message: `${where}.name "${param.name}" is a values key too: the body would hold one of them.` };
    }
    names.add(param.name);
    if (!isLabel(param.label)) {
      return { ok: false, message: `${where}.label is not a string or a translation map.` };
    }
    if (typeof param.type !== 'string' || !(ROW_TABLE_ACTION_PARAM_TYPES as readonly string[]).includes(param.type)) {
      return {
        ok: false,
        message: `${where}.type "${String(param.type)}" is not one of ${ROW_TABLE_ACTION_PARAM_TYPES.join(', ')}.`,
      };
    }
    if (param.required !== undefined && typeof param.required !== 'boolean') {
      return { ok: false, message: `${where}.required is not true or false.` };
    }
    for (const slot of ['placeholder', 'helpText'] as const) {
      if (param[slot] !== undefined && !isLabel(param[slot])) {
        return { ok: false, message: `${where}.${slot} is not a string or a translation map.` };
      }
    }
    if (param.defaultFrom !== undefined && (typeof param.defaultFrom !== 'string' || !ROW_PATH_RE.test(param.defaultFrom))) {
      return { ok: false, message: `${where}.defaultFrom is not a dotted path into the row.` };
    }
    params.push({
      name: param.name,
      label: param.label,
      type: param.type as RowTableActionParam['type'],
      ...(param.required === true ? { required: true } : {}),
      ...(param.placeholder !== undefined ? { placeholder: param.placeholder } : {}),
      ...(param.helpText !== undefined ? { helpText: param.helpText } : {}),
      ...(param.defaultFrom !== undefined ? { defaultFrom: param.defaultFrom } : {}),
    });
  }
  return { ok: true, params };
}

/**
 * The value an input starts with, read from the row at its `defaultFrom`: a
 * `tags` input takes the strings of a list, a text input a string or a number
 * written out. Anything else, or nothing at the path, starts the input empty.
 */
function rowParamDefault(param: RowTableActionParam, row: unknown): unknown {
  if (param.defaultFrom === undefined) return undefined;
  const selected = selectElementApiPath(row, param.defaultFrom);
  if (!selected.found) return undefined;
  const value = selected.value;
  if (param.type === 'tags') {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : undefined;
  }
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

/**
 * The runner's input list for one action, every copy slot resolved to
 * `language`: the dialog draws the text it is handed, each input starting
 * from the row's value at its `defaultFrom`.
 */
export function rowActionParamDefs(action: RowTableRequestAction, language: string, row?: unknown): ActionParamDef[] | undefined {
  if (!action.params) return undefined;
  return action.params.map((param) => {
    const placeholder = param.placeholder === undefined ? '' : pickLocalized(param.placeholder, language);
    const helpText = param.helpText === undefined ? '' : pickLocalized(param.helpText, language);
    const defaultValue = rowParamDefault(param, row);
    return {
      name: param.name,
      label: pickLocalized(param.label, language),
      type: param.type,
      ...(param.required ? { required: true } : {}),
      ...(placeholder ? { placeholder } : {}),
      ...(helpText ? { helpText } : {}),
      ...(defaultValue !== undefined ? { defaultValue } : {}),
    };
  });
}

/** The request body an action sends for one row: each value read at its path. */
export function rowActionValues(action: RowTableRequestAction, row: unknown): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const [key, path] of Object.entries(action.values ?? {})) {
    const selected = selectElementApiPath(row, path);
    if (selected.found) body[key] = selected.value;
  }
  return body;
}

/**
 * One row's actions cell: the "⋮" menu of the actions this row admits, the
 * fallback text when it admits none, or nothing. `face` names the face that
 * draws it — the table's trailing cell, or the phone card (objectstack#41731)
 * — so each face's controls keep their own test ids. The card draws its two
 * parts apart: `part="menu"` the "⋮" in the card's corner, `part="fallback"`
 * the fallback sentence on its own line under the title, so a long sentence
 * never takes the title's width (a corner box sized for the 44 px button left
 * the title 0 px wide at 360 px).
 */
export function RowTableActionsCell({
  row,
  rowIndex,
  actions,
  objectActions,
  fallback,
  face = 'table',
  part,
}: {
  row: unknown;
  rowIndex: number;
  actions: RowTableAction[];
  /** The declared actions the `object_action` entries run (`useRowTableObjectActions`). */
  objectActions: RowTableObjectActionDefs;
  fallback?: unknown;
  face?: 'table' | 'card';
  /** On the card face, the one part to draw; the table cell draws whichever applies. */
  part?: 'menu' | 'fallback';
}) {
  const prefix = face === 'card' ? 'row-table-card' : 'row-table';
  const { t, language } = useObjectTranslation();
  const scope = usePredicateScope();
  const { execute, runner } = useAction();
  const runObjectAction = useRunRowTableObjectAction();
  // Set when an action with inputs was chosen under a runner that cannot ask
  // for them (objectstack#41731): the action is not run, and the cell says so.
  const [refused, setRefused] = React.useState(false);
  const admitted = React.useMemo(
    () => actions.filter((action) => isCustomRowActionVisible(action, row, scope)
      && (action.type !== 'object_action'
        || (objectActions.defs.has(action.name) && rowObjectActionRecordId(action, row) !== undefined))),
    [actions, objectActions, row, scope],
  );
  if (admitted.length === 0) {
    if (part === 'menu') return null;
    // An object's metadata is still on its way: the row may yet offer its
    // action, so it does not say that it offers none.
    if (objectActions.pending) return null;
    const text = fallback === undefined ? '' : pickLocalized(fallback, language);
    if (!text) return null;
    if (face === 'card') {
      return (
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]" data-testid={`${prefix}-actions-fallback-${rowIndex}`}>
          {text}
        </p>
      );
    }
    return (
      // Wraps on a phone, where the column must stay narrow enough for the
      // table to fit; one line from `sm` up.
      <span className="text-sm text-muted-foreground sm:whitespace-nowrap" data-testid={`${prefix}-actions-fallback-${rowIndex}`}>
        {text}
      </span>
    );
  }
  if (part === 'fallback') return null;
  const run = (action: RowTableAction) => {
    if (action.type === 'object_action') {
      const declared = objectActions.defs.get(action.name);
      if (declared) void runObjectAction(action, declared, row).then((ran) => setRefused(!ran));
      return;
    }
    const question = action.confirmText === undefined ? undefined : pickLocalized(action.confirmText, language);
    const actionParams = rowActionParamDefs(action, language, row);
    // Fail closed: without a param-collection handler the runner skips the
    // input dialog and dispatches at once, so a required input would be sent
    // absent and the question never asked. Every console host wires one; a
    // host that does not gets a visible refusal instead of a silent request.
    if (actionParams && runner?.hasParamCollectionHandler?.() !== true) {
      setRefused(true);
      if (process.env.NODE_ENV !== 'production') {
        console.warn(
          `[object-ui] row-table action "${action.name}" declares inputs, and this page's action runner has no ` +
            'param-collection handler to ask for them; it was not run.',
        );
      }
      return;
    }
    setRefused(false);
    const successMessage = action.successMessage === undefined ? '' : pickLocalized(action.successMessage, language);
    void execute({
      type: action.type,
      name: action.name,
      label: pickLocalized(action.label, language),
      target: action.target,
      params: { ...rowActionValues(action, row), _rowRecord: row },
      ...(action.bodyExtra ? { bodyExtra: action.bodyExtra } : {}),
      ...(successMessage ? { successMessage } : {}),
      ...(action.resultMessage ? { toast: { answerPath: action.resultMessage } } : {}),
      // The runner's confirmation reads the object action's `variant`: a
      // `danger` one asks with a destructive confirm button (`confirmOptions`).
      ...(action.variant ? { variant: action.variant } : {}),
      // With inputs, the question heads the input dialog (its `description`);
      // without, it is the runner's yes/no confirmation.
      ...(actionParams
        ? { actionParams, ...(question ? { description: question } : {}) }
        : question ? { confirmText: question } : {}),
    });
  };
  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          // The card face is drawn only at phone width, so its trigger keeps
          // the 44px touch floor at every width it is drawn at.
          className={face === 'card'
            ? 'h-11 w-11 text-muted-foreground data-[state=open]:text-foreground focus-visible:text-foreground hover:text-foreground'
            : 'h-6 w-6 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 text-muted-foreground data-[state=open]:text-foreground focus-visible:text-foreground hover:text-foreground'}
          data-testid={`${prefix}-actions-trigger-${rowIndex}`}
        >
          <MoreVertical className="h-4 w-4" aria-hidden />
          <span className="sr-only">{t('grid.openMenu', { defaultValue: 'Open menu' })}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {admitted.map((action) => {
          const declared = action.type === 'object_action' ? objectActions.defs.get(action.name)?.action : undefined;
          const variant = action.type === 'object_action' ? declared?.variant : action.variant;
          return (
          <DropdownMenuItem
            key={action.name}
            data-testid={`row-table-action-${action.name}`}
            // A danger entry reads destructive, as the list view row menu draws one.
            className={variant === 'danger' ? 'text-destructive focus:text-destructive' : undefined}
            onSelect={() => run(action)}
          >
            {pickLocalized(action.label ?? declared?.label, language)}
          </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  if (!refused) return menu;
  return (
    <div className="flex items-center justify-end gap-2">
      <span role="alert" className="text-xs text-destructive" data-testid={`${prefix}-actions-refused-${rowIndex}`}>
        {t('actions.failed', { defaultValue: 'Action failed' })}
      </span>
      {menu}
    </div>
  );
}
