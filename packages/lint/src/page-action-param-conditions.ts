// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48326] The conditions of an action's params, for an action written on a
 * page: a component's inline `properties.action` (`InlineActionSchema`, what an
 * `element:button` carries), and an action row, which is the `properties` of an
 * `action:button` / `action:icon` and each `properties.actions[]` member of an
 * `action:group` / `action:menu`. None of them enters `stack.actions` or an
 * object's `actions`, so the pass over those did not see them, and a misspelt
 * name in a `visibleWhen` was published without a word.
 *
 * The verdict is {@link actionParamConditionIssues}', the one a declared action
 * gets, because the button opens the same param dialog. An array `params` is
 * the list of inputs that dialog collects; an object is static values and holds
 * no condition.
 */

import {
  ACTION_PARAM_CONDITION_COSTS,
  actionParamConditionIssues,
  type ActionParamConditionCosts,
  type ActionParamFieldTypes,
} from './action-param-conditions.js';
import { recordsOf } from './object-graph.js';
import { walkPageComponents } from './page-walk.js';
import type { ExprIssue } from './validate-expressions.js';

type AnyRec = Record<string, unknown>;

/**
 * Only the dialog judges the params written on a page; the server never sees
 * that list. The dialog draws no mark for a `requiredWhen` it cannot evaluate
 * and lets the submit through, where the server refuses a declared action.
 */
const COSTS: ActionParamConditionCosts = {
  ...ACTION_PARAM_CONDITION_COSTS,
  requiredWhen: 'The condition cannot be evaluated, so the dialog would never require the param.',
};

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** An action on a component: where it stands there, and the object it names itself. */
interface PlacedAction {
  at: string;
  action: AnyRec;
  objectName?: string;
}

/**
 * The actions one component carries, each with where it stands on it. Matched as
 * the copy pass matches them (`validate-action-copy-templates.ts`).
 */
function actionsOf(type: unknown, props: AnyRec): PlacedAction[] {
  const found: PlacedAction[] = [];
  const row = (at: string, action: AnyRec) => found.push({
    at, action, objectName: typeof action.objectName === 'string' ? action.objectName : undefined,
  });
  if (type === 'action:button' || type === 'action:icon') row('action', props);
  if ((type === 'action:group' || type === 'action:menu') && Array.isArray(props.actions)) {
    props.actions.forEach((action: unknown, i: number) => {
      if (isRec(action)) row(`actions[${i}]`, action);
    });
  }
  if (isRec(props.action)) found.push({ at: 'action', action: props.action });
  return found;
}

/**
 * Every finding about the param conditions of the actions written on the
 * stack's pages, each named by its page, its place there and, where it has
 * one, its name (`name` is optional on an inline action).
 *
 * A param that names a `field` takes its type from the object the dialog
 * resolves the field against: an action row's own `objectName`, else the
 * object the page is opened on, whatever object the component around the
 * button is bound to. An inline `action` has no `objectName` of its own.
 */
export function pageActionParamConditionIssues(stack: AnyRec, fields: ActionParamFieldTypes): ExprIssue[] {
  const issues: ExprIssue[] = [];
  for (const [index, page] of recordsOf(stack.pages).entries()) {
    const pageName = typeof page.name === 'string' ? page.name : `#${index}`;
    const pageObject = typeof page.object === 'string' ? page.object : undefined;
    for (const { component, path } of walkPageComponents(page, `page '${pageName}'`)) {
      if (!isRec(component.properties)) continue;
      for (const { at, action, objectName } of actionsOf(component.type, component.properties)) {
        const named = typeof action.name === 'string' ? ` '${action.name}'` : '';
        const where = `${path} (${String(component.type)}) · ${at}${named}`;
        issues.push(...actionParamConditionIssues(where, action, objectName ?? pageObject, fields, COSTS));
      }
    }
  }
  return issues;
}
