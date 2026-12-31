// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What Studio designs and Setup administers, and the Setup page that does it
 * (objectstack#47493, ADR-0146: Studio designs, Setup administers):
 *
 * - a public form is one item with two sides: designed here, switched on and
 *   off in Setup → Public forms;
 * - an approval flow has no row in Setup, which keeps the requests and the
 *   history the flows made;
 * - an assignment rule of a package is not a rule of Setup's list, which holds
 *   the organization's own.
 *
 * So only a public form's link stands for the same item on both sides; the
 * other two say what the Setup page holds.
 *
 * Each direction carries its way back. To Setup, in the address
 * (`withStudioReturn`): the Setup page draws 「Back to App Studio」 from it. To
 * Studio, in the navigation's state ({@link setupArrival}), which a reload
 * keeps: Studio's own back button leads to the open package's app whatever
 * page the author came from (objectstack#36890 decision 5), so the area draws
 * 「Back to Setup」 from this.
 *
 * This module holds no import of the designer's `t()`: the `form` list's
 * columns, which are read at boot, name it.
 *
 * @module
 */

import { isSetupAppSegment } from '../../console/setupApp.js';
import { publicFormsPagePath } from '../setup/publicFormsRef.js';
import { withStudioReturn } from './studioAddress.js';

/** The Studio types with a counterpart page in Setup. */
export type SetupCounterpartType = 'form' | 'flow' | 'assignment_rule';

/**
 * What a reader needs to see any of these links. `setup.access` opens Setup;
 * `manage_platform_settings` is the `requiredPermissions` of the menu entries
 * of public forms and assignment rules. The two approval entries ask for no
 * permission of their own; their link asks the same as the others.
 */
export const SETUP_COUNTERPART_CAPABILITIES: readonly string[] = ['setup.access', 'manage_platform_settings'];

interface SetupCounterpart {
  path: string;
  /** The object the page lists; a deployment that does not serve it has no such page. */
  object?: string;
}

const COUNTERPARTS: Readonly<Record<SetupCounterpartType, SetupCounterpart>> = {
  form: { path: publicFormsPagePath() },
  // The view the menu entry names (`nav_approval_requests`): every request, not the reader's own.
  flow: { path: '/apps/setup/sys_approval_request/view/all_requests', object: 'sys_approval_request' },
  assignment_rule: { path: '/apps/setup/sys_assignment_rule', object: 'sys_assignment_rule' },
};

/** Whether `type` has a counterpart page in Setup. */
export function isSetupCounterpartType(type: string | null | undefined): type is SetupCounterpartType {
  return !!type && Object.prototype.hasOwnProperty.call(COUNTERPARTS, type);
}

/** The object the Setup page of `type` lists, or `undefined` when it lists no object. */
export function setupCounterpartObject(type: SetupCounterpartType): string | undefined {
  return COUNTERPARTS[type].object;
}

/**
 * The Setup page of `type`, returning to the Studio address `from`; `null` for
 * a reader who may not open it. `systemPermissions` `undefined` (no answer
 * reported) holds nothing.
 */
export function setupCounterpartPath(
  type: SetupCounterpartType,
  systemPermissions: readonly string[] | undefined,
  from: string,
): string | null {
  if (!SETUP_COUNTERPART_CAPABILITIES.every((c) => systemPermissions?.includes(c))) return null;
  return withStudioReturn(COUNTERPARTS[type].path, from);
}

/** The state of a link from a Setup page to Studio: the page, to come back to. */
export function setupArrival(setupAddress: string): { setupReturn: string } {
  return { setupReturn: setupAddress };
}

/** The Setup page a navigation's state names, or `null` when it names none: a page of the Setup app and nothing else. */
export function readSetupArrival(state: unknown): string | null {
  const value = (state as { setupReturn?: unknown } | null | undefined)?.setupReturn;
  if (typeof value !== 'string') return null;
  const app = /^\/apps\/([^/?#]+)(?=[/?#]|$)/.exec(value)?.[1];
  return isSetupAppSegment(app) ? value : null;
}
