/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Placement params in the action param dialog (framework ADR-0105 D8,
 * objectstack#39629).
 *
 * Setup's Invite User — on its four mirrors — declares two optional params the
 * invite door already takes: the business unit the invitee lands in and the
 * positions they hold once they accept. Each carries a widget hint naming what
 * it picks from the caller's delegable scope:
 *
 * - {@link PLACEMENT_UNIT_WIDGET} on a `lookup` param of `sys_business_unit`:
 *   the picker is narrowed to the units the caller may place people into;
 * - {@link PLACEMENT_POSITIONS_WIDGET} on a `multiselect` param: the options
 *   are the positions the caller may assign.
 *
 * The scope is read once per opening through the auth client's
 * `describeDelegableScope()` (`GET …/security/my-delegable-scope`), the read
 * the Members page dialog uses, and judged by the same `canPlaceFrom`. While it
 * is unread, or when the caller holds no unit or no position to delegate, both
 * params are left out of the dialog: a form the server would refuse is not
 * offered. Both or neither: {@link halfPlacementParam} names the half that is
 * missing so the dialog marks it instead of submitting an invitation whose
 * placement the server would drop. The server still authorizes every pair
 * against the issuer's adminScope; this narrowing is convenience, not the
 * boundary.
 *
 * The hint is consumed here and dropped from the param handed on, so the
 * dialog draws the param's own `type` widget (lookup / multiselect) with the
 * narrowed config.
 */

import { useContext, useEffect, useMemo, useState } from 'react';
import { createAuthenticatedFetch, useAuth } from '@object-ui/auth';
import { SchemaRendererContext } from '@object-ui/react';
import type { ApiFetch } from '@object-ui/react';
import type { DelegableScope } from '@object-ui/auth';
import type { ActionParamDef } from '@object-ui/core';
import { canPlaceFrom } from './delegablePlacement.js';

/** Widget hint: a business unit the caller may place people into. */
export const PLACEMENT_UNIT_WIDGET = 'delegable-business-unit';
/** Widget hint: positions the caller may assign. */
export const PLACEMENT_POSITIONS_WIDGET = 'delegable-positions';

function isPlacementParam(param: ActionParamDef): boolean {
  return param.widget === PLACEMENT_UNIT_WIDGET || param.widget === PLACEMENT_POSITIONS_WIDGET;
}

/** Whether any param of this dialog asks for the delegable scope. */
export function hasPlacementParams(params: readonly ActionParamDef[]): boolean {
  return params.some(isPlacementParam);
}

/**
 * The params as the dialog draws them for this scope. Pure. Params without a
 * placement hint pass through untouched (and the same array is returned when
 * there are none).
 */
export function applyDelegableScope(
  params: ActionParamDef[],
  scope: DelegableScope | null | undefined,
  positionLabels: Readonly<Record<string, string>> = {},
): ActionParamDef[] {
  if (!hasPlacementParams(params)) return params;
  if (!canPlaceFrom(scope)) return params.filter((p) => !isPlacementParam(p));
  return params.map((param) => {
    if (param.widget === PLACEMENT_UNIT_WIDGET) {
      const { widget: _hint, ...rest } = param;
      // A tenant admin's scope enumerates every unit (ADR-0066 superuser
      // wildcard), so the picker needs no narrowing and keeps its search over
      // the whole table; anyone else sees exactly their placeable subtree.
      if (scope.isTenantAdmin) return rest;
      return {
        ...rest,
        lookupFilters: [
          ...(Array.isArray(rest.lookupFilters) ? rest.lookupFilters : []),
          { field: 'id', operator: 'in', value: [...scope.placeableBusinessUnitIds] },
        ],
      };
    }
    if (param.widget === PLACEMENT_POSITIONS_WIDGET) {
      const { widget: _hint, ...rest } = param;
      return {
        ...rest,
        options: scope.assignablePositions.map((name) => ({ label: positionLabels[name] || name, value: name })),
      };
    }
    return param;
  });
}

function isFilled(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  return typeof value === 'string' ? value.trim() !== '' : value !== undefined && value !== null;
}

/**
 * Both or neither: the name of the placement param that is still empty while
 * its partner holds a value, or `null` when the placement is whole or absent.
 * Reads the DECLARED params (hints intact), so it finds the pair by its hints
 * rather than by name.
 */
export function halfPlacementParam(
  declared: readonly ActionParamDef[],
  values: Record<string, unknown>,
): string | null {
  const unit = declared.find((p) => p.widget === PLACEMENT_UNIT_WIDGET);
  const positions = declared.find((p) => p.widget === PLACEMENT_POSITIONS_WIDGET);
  if (!unit || !positions) return null;
  const hasUnit = isFilled(values[unit.name]);
  const hasPositions = isFilled(values[positions.name]);
  if (hasUnit === hasPositions) return null;
  return hasUnit ? positions.name : unit.name;
}

/**
 * The dialog's params with the placement pair narrowed to the caller's
 * delegable scope (or left out). Reads the scope once per opening, and only
 * when a param asks for it.
 */
export function useDelegablePlacement(open: boolean, params: ActionParamDef[]): ActionParamDef[] {
  const { describeDelegableScope } = useAuth();
  // The host's fetch, else the console's authenticated one: the stored bearer
  // token beside the session cookie, never the bare global fetch.
  const doFetch: ApiFetch = useContext(SchemaRendererContext)?.apiFetch ?? authFetch;
  const wanted = open && hasPlacementParams(params);
  const [scope, setScope] = useState<DelegableScope | null>(null);
  const [positionLabels, setPositionLabels] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!wanted) {
      setScope(null);
      return;
    }
    let cancelled = false;
    describeDelegableScope()
      .then((answer) => {
        if (!cancelled) setScope(answer);
      })
      .catch(() => {
        // An absent surface: placement stays hidden.
        if (!cancelled) setScope(null);
      });
    // The positions' display labels, from the position registry the
    // `position-ref` picker lists. A failed read leaves the machine names.
    readPositionLabels(doFetch).then((labels) => {
      if (!cancelled) setPositionLabels(labels);
    });
    return () => {
      cancelled = true;
    };
    // Keyed on the boolean question, not on the auth client's or fetch's identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);

  return useMemo(() => applyDelegableScope(params, scope, positionLabels), [params, scope, positionLabels]);
}

/** The console's authenticated fetch: the stored bearer token beside the session cookie. */
function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return createAuthenticatedFetch()(input, init);
}

/** `GET /api/v1/meta/position` → name → label; `{}` on any failure. */
export async function readPositionLabels(doFetch: ApiFetch): Promise<Record<string, string>> {
  try {
    const response = await doFetch('/api/v1/meta/position', { method: 'GET', credentials: 'include' });
    if (!response.ok) return {};
    const body = (await response.json()) as { items?: unknown };
    const items = Array.isArray(body?.items) ? body.items : [];
    const labels: Record<string, string> = {};
    for (const item of items as Array<{ name?: unknown; label?: unknown }>) {
      if (typeof item?.name === 'string' && typeof item.label === 'string' && item.label.trim() !== '') {
        labels[item.name] = item.label;
      }
    }
    return labels;
  } catch {
    return {};
  }
}
