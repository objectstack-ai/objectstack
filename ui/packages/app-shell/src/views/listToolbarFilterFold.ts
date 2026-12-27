// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43728 — what a save keeps of the list that neither the address
 * nor the Filter panel says: the toolbar's quick filters (the chips, the "In a
 * queue" toggle) and a grouping the reader removed.
 *
 * The toolbar reports them (`ListView`'s `onToolbarFiltersChange`) in the
 * query's own form. A view stores spec rules, and the Filter panel of the
 * saved view is where the reader sees and removes a condition, so
 * {@link foldToolbarConditions} writes each one as the rule the panel draws
 * for it, never in a second place.
 */

import { useCallback, useRef } from 'react';
import type { GroupingConfig, ViewFilterElement, ViewFilterRule } from '@objectstack/spec/ui';
import { isViewFilterOrGroup } from '@objectstack/spec/browser-safe';
import type { ListViewProps } from '@object-ui/plugin-list';
import { toFilterGroup } from '@object-ui/plugin-view/core';
import { foldFilterGroupToSpecRules } from './viewFilterFold.js';
import type { ListStatePatch, ListUrlState } from './userFilterUrlState.js';

/** What the list reports of its toolbar's quick filters (`ListView`'s vocabulary). */
export type ListToolbarFilters = Parameters<NonNullable<ListViewProps['onToolbarFiltersChange']>>[0];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const isRule = (element: ViewFilterElement): element is ViewFilterRule => !isViewFilterOrGroup(element);

/** One comparison as the rule the Filter panel draws for it, or `null` when no rule says it. */
function foldComparison(node: unknown): ViewFilterRule | null {
  const row = toFilterGroup([node]).conditions[0];
  if (!row) return null;
  const raw = Array.isArray(node) ? node[2] : (node as { value?: unknown }).value;
  let { operator } = row;
  if (raw === null && (operator === 'equals' || operator === 'not_equals')) {
    operator = operator === 'equals' ? 'is_null' : 'is_not_null';
  }
  const folded = foldFilterGroupToSpecRules({ logic: 'and', conditions: [{ ...row, operator }] });
  const rule = folded.ok ? folded.rules[0] : undefined;
  return rule && isRule(rule) ? rule : null;
}

function foldNode(node: unknown): ViewFilterElement[] | null {
  if (Array.isArray(node) && (node[0] === 'and' || node[0] === 'or') && node.slice(1).every((m) => Array.isArray(m) || isRecord(m))) {
    const members = node.slice(1).map(foldNode);
    if (members.some((m) => m === null)) return null;
    if (node[0] === 'and') return (members as ViewFilterElement[][]).flat();
    // An any-of group holds flat rules, one per alternative.
    const rules = (members as ViewFilterElement[][]).map((m) => (m.length === 1 && isRule(m[0]) ? m[0] : null));
    if (rules.some((r) => r === null)) return null;
    return rules.length === 1 ? (rules as ViewFilterRule[]) : [{ or: rules as ViewFilterRule[] }];
  }
  if (Array.isArray(node) && node[1] === 'in' && Array.isArray(node[2]) && node[2].some((v) => typeof v === 'boolean')) {
    // A rule's list holds strings and numbers only, and the panel asks a
    // yes/no field one question: is it, or is it not.
    return foldNode(['or', ...node[2].map((v) => [node[0], '=', v])]);
  }
  const rule = foldComparison(node);
  return rule ? [rule] : null;
}

/**
 * The toolbar's conditions as spec rules, all of them ANDed like the list
 * applies them, or `null` when one has no lossless rule: the save is then
 * refused, never written without it.
 *
 * A date range's two bounds become the panel's own `between`, which selects
 * the same records (both ends included, a date-time's last day whole). Every
 * value is kept as the chip holds it, so a relative bound (`{today}`) stays
 * relative.
 */
export function foldToolbarConditions(conditions: ReadonlyArray<unknown>): ViewFilterElement[] | null {
  const out: ViewFilterElement[] = [];
  for (const node of conditions) {
    const folded = foldNode(node);
    if (!folded) return null;
    for (const element of folded) {
      const last = out[out.length - 1];
      if (
        last && isRule(last) && isRule(element) && last.field === element.field
        && last.operator === 'greater_than_or_equal' && element.operator === 'less_than_or_equal'
        && typeof last.value === 'string' && typeof element.value === 'string'
      ) {
        out[out.length - 1] = { field: last.field, operator: 'between', value: [last.value, element.value] };
      } else {
        out.push(element);
      }
    }
  }
  return out;
}

/**
 * A view's quick filters without the values its author turned on. Once the
 * chips on screen are the saved view's own conditions, an authored default
 * would narrow it a second time, or bring back the one the reader cleared.
 *
 * The retired `toggle` bar filters by those same values, so a toggle that has
 * them leaves the bar instead.
 */
export function withoutUserFilterDefaults(userFilters: unknown): unknown {
  if (!isRecord(userFilters) || !Array.isArray(userFilters.fields)) return userFilters;
  const hasDefault = (f: unknown) => isRecord(f) && Array.isArray(f.defaultValues) && f.defaultValues.length > 0;
  if (!userFilters.fields.some(hasDefault)) return userFilters;
  if (userFilters.element === 'toggle') {
    const fields = userFilters.fields.filter((f) => !hasDefault(f));
    return fields.length > 0 ? { ...userFilters, fields } : undefined;
  }
  return {
    ...userFilters,
    fields: userFilters.fields.map((f) => {
      if (!hasDefault(f)) return f;
      const { defaultValues: _dropped, ...rest } = f as Record<string, unknown>;
      return rest;
    }),
  };
}

/**
 * What a save reads of the list on screen that the address does not say. The
 * page stays mounted while the reader moves between views and a view keeps its
 * identity each time it is opened, so every note here belongs to ONE opening
 * of a list and is forgotten when another list opens: a view left with its
 * changes unsaved opens again as it is declared, and is saved as that.
 *
 * `writeListUrlState` is the page's writer with two things noted on their way:
 * a removed grouping, which the address has no form for (`userFilterUrlState`)
 * and which reads there as one the reader never touched; and that the filter
 * panel reported, without which the panel's last report is another opening's
 * and the filters the list opened with (`listSeedRef`) are the ones it shows.
 */
export function useSavedListState({ listIdentityKey, listSeedRef, writeUrl, readReportedPanelFilters }: {
  listIdentityKey: string | undefined;
  listSeedRef: { readonly current: { key: string; state: ListUrlState } | undefined };
  writeUrl: (patch: ListStatePatch) => void;
  readReportedPanelFilters: () => ListUrlState['filters'];
}) {
  const openingRef = useRef<{
    key: string | undefined;
    toolbarFilters?: ListToolbarFilters;
    groupingRemoved?: boolean;
    panelReported?: boolean;
  }>({ key: listIdentityKey });
  if (openingRef.current.key !== listIdentityKey) openingRef.current = { key: listIdentityKey };

  const handleToolbarFiltersChange = useCallback((key: string, report: ListToolbarFilters) => {
    if (openingRef.current.key === key) openingRef.current.toolbarFilters = report;
  }, []);
  const writeListUrlState = useCallback((patch: ListStatePatch) => {
    if ('grouping' in patch) openingRef.current.groupingRemoved = !patch.grouping;
    if ('filters' in patch) openingRef.current.panelReported = true;
    writeUrl(patch);
  }, [writeUrl]);
  const readToolbarFilters = useCallback(() => openingRef.current.toolbarFilters, []);
  /** The grouping a save keeps: `null` once the reader removed it, else the one the address carries. */
  const readGrouping = useCallback(
    (carried: GroupingConfig | undefined): GroupingConfig | null | undefined =>
      openingRef.current.groupingRemoved ? null : carried,
    [],
  );
  const readPanelFilters = useCallback((): ListUrlState['filters'] => {
    if (openingRef.current.panelReported) return readReportedPanelFilters();
    const seed = listSeedRef.current;
    return seed && seed.key === openingRef.current.key ? seed.state.filters : undefined;
  }, [listSeedRef, readReportedPanelFilters]);
  return { handleToolbarFiltersChange, writeListUrlState, readToolbarFilters, readGrouping, readPanelFilters };
}
