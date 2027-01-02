// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48326] The conditions of an action's params, for an action written inline
 * on a page: a component's `properties.action` (`InlineActionSchema`, what an
 * `element:button` carries). It never enters `stack.actions` or an object's
 * `actions`, so the pass over those did not see it, and a misspelt name in a
 * `visibleWhen` was published without a word.
 *
 * The verdict is {@link actionParamConditionIssues}', the one a declared
 * action gets: the button opens the same param dialog.
 */

import { actionParamConditionIssues, type ActionParamFieldTypes } from './action-param-conditions.js';
import { recordsOf } from './object-graph.js';
import { walkPageComponents } from './page-walk.js';
import type { ExprIssue } from './validate-expressions.js';

type AnyRec = Record<string, unknown>;

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Every finding about the param conditions of the actions written inline on
 * the stack's pages, each named by its page, its place there and, where it has
 * one, its name (`name` is optional on an inline action).
 *
 * A param that names a `field` takes its type from the page's own object: the
 * object the page is opened on is what the dialog resolves the field against,
 * whatever object the component around the button is bound to.
 */
export function pageActionParamConditionIssues(stack: AnyRec, fields: ActionParamFieldTypes): ExprIssue[] {
  const issues: ExprIssue[] = [];
  for (const [index, page] of recordsOf(stack.pages).entries()) {
    const pageName = typeof page.name === 'string' ? page.name : `#${index}`;
    const objectName = typeof page.object === 'string' ? page.object : undefined;
    for (const { component, path } of walkPageComponents(page, `page '${pageName}'`)) {
      const action = isRec(component.properties) ? component.properties.action : undefined;
      if (!isRec(action)) continue;
      const named = typeof action.name === 'string' ? ` '${action.name}'` : '';
      const where = `${path} (${String(component.type)}) · action${named}`;
      issues.push(...actionParamConditionIssues(where, action, objectName, fields));
    }
  }
  return issues;
}
