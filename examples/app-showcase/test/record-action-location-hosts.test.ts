// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { PageHeaderProps, RecordQuickActionsProps, RecordRelatedListProps } from '@objectstack/spec/ui';

import stack from '../objectstack.config.js';
import { Project } from '../src/data/objects/project.object.js';
import { Task } from '../src/data/objects/task.object.js';

/**
 * Fixture gate: the showcase hosts the three record action locations for
 * `showcase_task` (objectstack#22030).
 *
 * `records-forms.action-location-matrix` reads actions at `record_page`
 * (inline and folded into the ⋯, `component: 'action:menu'`) and
 * `record_related` on `showcase_task`. A location needs a
 * surface on a page the console actually renders, and the showcase had none:
 *
 *  - Task Detail is `kind: 'full'`. Such a page renders exactly the nodes it
 *    declares, and it declared no `page:header`, so there was no title bar for
 *    `record_page` actions and no ⋯ overflow for folded ones.
 *  - Project Detail authors its own tab strip with a `record:line_items` grid
 *    (a `kind: 'full'` page; until #27053 a slotted page's `tabs` slot). An
 *    authored strip replaces the synthesized one, so the synthesized Tasks
 *    related list went with it, and `record_related` actions render only on
 *    the rows of a related list inside a parent record.
 *
 * The assertions pin each host on the page the console picks for the object,
 * and hold the authored lists equal to the declarations they copy, so a new
 * action or a changed FK cannot leave a host silently stale.
 */

type AnyComponent = {
  type?: unknown;
  properties?: Record<string, unknown>;
  [k: string]: unknown;
};
type AnyPage = Record<string, unknown> & { name?: unknown; type?: unknown; object?: unknown };
type AnyAction = { name?: unknown; type?: unknown; objectName?: unknown; locations?: unknown; component?: unknown };

/** Every component on a page — regions and slots alike, tab panels and children included. */
function allComponents(page: AnyPage): AnyComponent[] {
  const out: AnyComponent[] = [];
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return;
    const component = node as AnyComponent;
    out.push(component);
    const props = component.properties;
    if (!props) return;
    for (const item of Array.isArray(props.items) ? props.items : []) {
      const children = (item as { children?: unknown })?.children;
      for (const child of Array.isArray(children) ? children : []) visit(child);
    }
    for (const child of Array.isArray(props.children) ? props.children : []) visit(child);
  };
  for (const region of (page.regions as { components?: unknown[] }[] | undefined) ?? []) {
    for (const c of region.components ?? []) visit(c);
  }
  for (const slot of Object.values((page.slots as Record<string, unknown>) ?? {})) {
    for (const c of Array.isArray(slot) ? slot : [slot]) visit(c);
  }
  return out;
}

const pages = (stack.pages ?? []) as AnyPage[];

/**
 * The record page the console renders for an object: the FIRST `type: 'record'`
 * page bound to it, in declaration order (objectui `usePageAssignment`). A
 * second page for the same object would never be reached, so the hosts must sit
 * on this one.
 */
const recordPageFor = (object: string): AnyPage | undefined =>
  pages.find((p) => p.type === 'record' && p.object === object);

const taskActions = ((stack.actions ?? []) as AnyAction[]).filter((a) => a.objectName === Task.name);
const locationsOf = (a: AnyAction): string[] =>
  Array.isArray(a.locations) ? (a.locations as string[]) : [];
const declares = (location: string) => (a: AnyAction): boolean => locationsOf(a).includes(location);
/** `declares`, plus `record` covering `record_page` and `record_row` (objectstack#36495, `actionRendersAt`). */
const places = (location: string) => (a: AnyAction): boolean =>
  declares(location)(a) || ((location === 'record_page' || location === 'record_row') && declares('record')(a));
/** Folded into the record header's ⋯ (`component: 'action:menu'`, formerly `record_more`). */
const folded = (a: AnyAction): boolean => a.component === 'action:menu';
const actionNamed = (name: string): AnyAction | undefined => taskActions.find((a) => a.name === name);

describe('showcase_task record action locations have a stock host (#22030)', () => {
  const taskPage = recordPageFor(Task.name);
  const projectPage = recordPageFor('showcase_project');

  it('the console picks Task Detail for a task and Project Detail for a project', () => {
    expect(taskPage?.name).toBe('showcase_task_detail');
    expect(projectPage?.name).toBe('showcase_project_detail');
  });

  describe('record / record_page — the Task Detail title bar', () => {
    const headers = taskPage ? allComponents(taskPage).filter((c) => c.type === 'page:header') : [];
    const ids = (headers[0]?.properties?.actions ?? []) as unknown[];

    it('composes exactly one page:header, first in the page', () => {
      expect(headers).toHaveLength(1);
      const firstRegion = (taskPage?.regions as { components?: unknown[] }[] | undefined)?.[0];
      expect(firstRegion?.components?.[0]).toBe(headers[0]);
    });

    it('parses against the spec\'s `page:header` row, with its action ids intact', () => {
      const result = PageHeaderProps.safeParse(headers[0]?.properties);
      expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
      expect(result.data?.actions).toEqual(ids);
    });

    it('lists the task\'s whole record / record_page set — what the synthesized header carries — less the actions its section bar draws', () => {
      expect(ids.every((id) => typeof id === 'string')).toBe(true);
      expect(new Set(ids).size, 'no id is listed twice').toBe(ids.length);
      // An action placed at record_section AND a folded record_page is drawn
      // on this page by the quick-actions bar; the folded `record_page` is its
      // place on the standard page a phone or the drawer draws
      // (objectstack#36150), so the authored header leaves it out (see the
      // record_section block below).
      const headerSet = taskActions
        .filter(places('record_page'))
        .filter((a) => !declares('record_section')(a))
        .map((a) => a.name as string);
      expect([...ids].sort()).toEqual([...headerSet].sort());
    });

    it('hosts at least one action at each location, and a url and an api action under the ⋯ overflow', () => {
      const listed = ids.map((id) => actionNamed(id as string)).filter((a): a is AnyAction => !!a);
      expect(listed).toHaveLength(ids.length);
      expect(listed.filter((a) => places('record_page')(a) && !folded(a)).length).toBeGreaterThan(0);
      // The overflow takes every record_page action folded with
      // `component: 'action:menu'`, whatever the inline budget.
      const overflowOnly = listed.filter((a) => places('record_page')(a) && folded(a));
      expect(overflowOnly.map((a) => a.type)).toEqual(expect.arrayContaining(['url', 'api']));
    });
  });

  describe('record_related — the Tasks related list on a project', () => {
    const relatedLists = projectPage
      ? allComponents(projectPage).filter(
          (c) => c.type === 'record:related_list' && c.properties?.objectName === Task.name,
        )
      : [];
    const props = relatedLists[0]?.properties ?? {};
    const fk = (Task.fields as Record<string, Record<string, unknown>>)[props.relationshipField as string];

    it('carries one Tasks related list, bound through the task\'s master-detail FK to the project', () => {
      expect(relatedLists).toHaveLength(1);
      expect(props.relationshipField).toBe('project');
      expect(fk?.type).toBe('master_detail');
      expect(fk?.reference).toBe('showcase_project');
    });

    it('authors no `actions`, so its rows carry the host\'s record_row + record_related actions', () => {
      expect(relatedLists).toHaveLength(1);
      expect(props).not.toHaveProperty('actions');
      expect(taskActions.filter(declares('record_related')).length).toBeGreaterThan(0);
    });

    it('repeats the synthesized list\'s title (the child\'s plural label) and the project\'s relatedLists entry columns verbatim', () => {
      // Both sides must exist: two absent values would compare equal.
      // [#41414] The FK's `relatedListTitle` retired in 19.1: a list no
      // `relatedLists` entry titles is headed by the child's plural label.
      // [#41415] The FK's `relatedListColumns` retired in 19.1 too: the list's
      // columns are the project's `relatedLists` entry for `showcase_task`.
      const entry = (Project.relatedLists ?? []).find(
        (e): e is { list: string; columns?: string[] } => typeof e === 'object' && e !== null && e.list === 'showcase_task',
      );
      expect(typeof Task.pluralLabel).toBe('string');
      expect(Array.isArray(entry?.columns)).toBe(true);
      expect(fk).not.toHaveProperty('relatedListColumns');
      expect(props.title).toBe(Task.pluralLabel);
      expect(props.columns).toEqual(entry?.columns);
    });

    it('parses against the spec\'s `record:related_list` row', () => {
      const result = RecordRelatedListProps.safeParse(props);
      expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    });
  });

  describe('record_section — the Task Detail quick-actions bar (objectstack#27520 row 9)', () => {
    const bars = taskPage ? allComponents(taskPage).filter((c) => c.type === 'record:quick_actions') : [];
    const names = (bars[0]?.properties?.actionNames ?? []) as unknown[];
    const headerIds = (taskPage
      ? (allComponents(taskPage).find((c) => c.type === 'page:header')?.properties?.actions ?? [])
      : []) as unknown[];

    it('composes one quick-actions bar at record_section that parses against the spec row', () => {
      expect(bars).toHaveLength(1);
      expect(bars[0]?.properties?.location).toBe('record_section');
      const result = RecordQuickActionsProps.safeParse(bars[0]?.properties);
      expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    });

    it('names the task\'s whole record_section set, each declaring record_section', () => {
      expect(names.length).toBeGreaterThan(0);
      const sectionSet = taskActions.filter(declares('record_section')).map((a) => a.name as string);
      expect([...names].sort()).toEqual([...sectionSet].sort());
    });

    it('draws each action once: nothing the bar names is also drawn by the header', () => {
      // Control: both lists are populated, so an empty overlap is a reading.
      expect(names.length).toBeGreaterThan(0);
      expect(headerIds.length).toBeGreaterThan(0);
      expect(names.filter((n) => headerIds.includes(n))).toEqual([]);
      // By declaration: no task action is placed both in the bar's location and
      // INLINE in a header, so neither page draws one twice in view.
      const inlineToo = taskActions
        .filter(declares('record_section'))
        .filter((a) => places('record_page')(a) && !folded(a))
        .map((a) => a.name);
      expect(inlineToo).toEqual([]);
    });

    it('reaches every record_section action on the standard page too, under the ⋯ overflow (objectstack#36150)', () => {
      // A phone and the side drawer draw the standard page, which has no
      // section bar: an action the bar hosts is found there through its
      // folded `record_page` location, which the synthesized header reads.
      const sectionSet = taskActions.filter(declares('record_section'));
      expect(sectionSet.length).toBeGreaterThan(0);
      expect(sectionSet.filter((a) => !(places('record_page')(a) && folded(a))).map((a) => a.name)).toEqual([]);
    });
  });

  it('every record location keeps a stock host for a task action', () => {
    for (const location of ['record_page', 'record_related', 'record_section']) {
      expect(taskActions.filter(places(location)).length, location).toBeGreaterThan(0);
    }
    expect(taskActions.filter((a) => places('record_page')(a) && folded(a)).length, 'record_page folded').toBeGreaterThan(0);
  });
});
