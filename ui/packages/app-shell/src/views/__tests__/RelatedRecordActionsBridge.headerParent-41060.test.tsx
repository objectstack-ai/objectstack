// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41060 — a child object's header (`list`) action, run from a
 * related list, runs with the parent record in scope.
 *
 * On an account's related tab for `crm_customer_indicator` (master-detail
 * `crm_account`), a flow placed at `list` used to run with no context at all:
 * `params: { _rowRecord: undefined }`, so a flow acting on "this account"
 * could not sit beside + New, and a lookup param to the account asked the user
 * to pick the account whose page they were on.
 *
 * Now, with a parent in scope:
 *   - a `flow` / `script` action that declares no params carries the parent in
 *     its params bag: the relationship field with its value, plus
 *     `parentObjectName` / `parentRecordId`;
 *   - a param whose picker targets the parent object is prefilled with the
 *     parent's id, read through the one resolver both param dialogs call;
 *   - an action that declares params gets no free keys in its bag, because
 *     the server refuses an undeclared key on such an action (ADR-0104 D2):
 *     the parent reaches it through the prefilled param instead.
 * With no parent in scope (a mount without one, as the child's own list page
 * has none) the run is what it was.
 *
 * Mounted for real: the `ActionProvider` and its runner, the bridge, and a
 * probe that resolves the related list's handlers the way `RelatedList` does.
 * The registered `flow` / `api` handlers and the param-collection handler are
 * the observation points.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ActionProvider, useRelatedRecordActions, type RelatedRecordHandlers } from '@object-ui/react';
import { resolveActionParams } from '@object-ui/fields';
import type { ActionDef, ActionResult } from '@object-ui/core';

import { RelatedRecordActionsBridge } from '../RelatedRecordActionsBridge';

const PARENT = 'crm_account';
const CHILD = 'crm_customer_indicator';
const FK = 'crm_account';
const PARENT_ID = 'A-1';

const ADD_GRADE = { name: 'add_grade_indicators', label: 'Add Grade Indicators', type: 'flow', target: 'add_grade_indicators', locations: ['list'] };
const COPY_FROM = {
  name: 'copy_indicators_from_customer',
  label: 'Copy Indicators From Customer',
  type: 'flow',
  target: 'copy_indicators',
  locations: ['list'],
  params: [
    { name: 'target_account', label: 'Account', type: 'lookup', reference: PARENT },
    { field: FK },
    { name: 'source_account', label: 'From', type: 'lookup', reference: PARENT, defaultValue: 'A-9' },
    { name: 'grade', label: 'Grade', type: 'lookup', reference: 'crm_grade' },
  ],
};
const NOTIFY = { name: 'notify', label: 'Notify', type: 'api', target: '/api/notify', locations: ['list'] };

const CHILD_DEF = {
  name: CHILD,
  managedBy: 'platform',
  fields: {
    [FK]: { type: 'master_detail', reference: PARENT, label: 'Account' },
    name: { type: 'text', label: 'Name' },
  },
  actions: [ADD_GRADE, COPY_FROM, NOTIFY],
};
const OBJECTS = [CHILD_DEF, { name: PARENT, fields: { name: { type: 'text' } } }];

const flowHandler = vi.fn(async (_action: ActionDef): Promise<ActionResult> => ({ success: true }));
const apiHandler = vi.fn(async (_action: ActionDef): Promise<ActionResult> => ({ success: true }));
/** What the dialog would show: the runner's param defs through the dialogs' one resolver. */
let dialogParams: Array<{ name: string; defaultValue?: unknown }> = [];
const onParamCollection = vi.fn(async (params: unknown[]) => {
  dialogParams = resolveActionParams(params as never, {
    objectName: CHILD,
    objects: OBJECTS as never,
    fieldLabel: (_o, _f, fallback) => fallback,
  });
  return Object.fromEntries(dialogParams.map((p) => [p.name, p.defaultValue]));
});

afterEach(() => {
  cleanup();
  flowHandler.mockClear();
  apiHandler.mockClear();
  onParamCollection.mockClear();
  dialogParams = [];
});

function Probe({ onResolve, parentId }: { onResolve: (h: RelatedRecordHandlers) => void; parentId?: string }) {
  const api = useRelatedRecordActions();
  onResolve(api?.resolve({ objectName: CHILD, relationshipField: FK, parentId }) ?? {});
  return null;
}

/** Mount the bridge (with or without a parent) and hand back the list's handlers. */
function mount(bridgeProps: Record<string, unknown>, listParentId?: string): RelatedRecordHandlers {
  let handlers: RelatedRecordHandlers = {};
  render(
    <MemoryRouter>
      <ActionProvider handlers={{ flow: flowHandler, api: apiHandler }} onParamCollection={onParamCollection as never}>
        <RelatedRecordActionsBridge appName="crm" objects={OBJECTS} dataSource={{ delete: vi.fn() }} {...bridgeProps}>
          <Probe onResolve={(h) => { handlers = h; }} parentId={listParentId} />
        </RelatedRecordActionsBridge>
      </ActionProvider>
    </MemoryRouter>,
  );
  return handlers;
}

const onRecordPage = () =>
  mount({ parentObjectName: PARENT, parentRecordId: PARENT_ID, parentRecord: { id: PARENT_ID } }, PARENT_ID);

function toolbarAction(handlers: RelatedRecordHandlers, name: string) {
  const action = handlers.toolbarActions?.find((a) => a.name === name);
  if (!action || !handlers.onToolbarAction) throw new Error(`no header action ${name}`);
  return action;
}

const lastParams = (spy: typeof flowHandler) => spy.mock.calls.at(-1)![0].params as Record<string, unknown>;

describe('RelatedRecordActionsBridge — a header action runs with the parent in scope (#41060)', () => {
  it('a param-less flow carries the parent id under the relationship field, and parentObjectName / parentRecordId', async () => {
    const handlers = onRecordPage();
    await handlers.onToolbarAction!(toolbarAction(handlers, ADD_GRADE.name));

    expect(flowHandler).toHaveBeenCalledTimes(1);
    const action = flowHandler.mock.calls[0][0];
    expect(action.params).toEqual({
      _rowRecord: undefined,
      [FK]: PARENT_ID,
      parentObjectName: PARENT,
      parentRecordId: PARENT_ID,
    });
    // Object-level still: the parent is context, never the child record's id.
    expect((action as { recordId?: unknown }).recordId).toBeUndefined();
    expect(onParamCollection).not.toHaveBeenCalled();
  });

  it('a lookup param to the parent object is prefilled with the parent id; an authored default and another target are left alone', async () => {
    const handlers = onRecordPage();
    await handlers.onToolbarAction!(toolbarAction(handlers, COPY_FROM.name));

    expect(onParamCollection).toHaveBeenCalledTimes(1);
    const byName = Object.fromEntries(dialogParams.map((p) => [p.name, p.defaultValue]));
    expect(byName).toEqual({
      target_account: PARENT_ID, // inline lookup to the parent
      [FK]: PARENT_ID, // field-backed: the child's master_detail to the parent
      source_account: 'A-9', // the author's own default wins
      grade: undefined, // a picker to another object is still asked
    });
    // The author's definition is not mutated: the prefill is per dispatch.
    expect(COPY_FROM.params[0]).not.toHaveProperty('defaultValue');
  });

  it('an action that declares params gets no undeclared keys in its bag (ADR-0104 D2 refuses them)', async () => {
    const handlers = onRecordPage();
    await handlers.onToolbarAction!(toolbarAction(handlers, COPY_FROM.name));

    const params = lastParams(flowHandler);
    expect(params).not.toHaveProperty('parentObjectName');
    expect(params).not.toHaveProperty('parentRecordId');
    // The parent arrives through the declared params the dialog prefilled.
    expect(params).toMatchObject({ target_account: PARENT_ID, [FK]: PARENT_ID });
  });

  it('an api action keeps its bag: its body is its target request, not the place for keys its author never wrote', async () => {
    const handlers = onRecordPage();
    await handlers.onToolbarAction!(toolbarAction(handlers, NOTIFY.name));

    expect(apiHandler).toHaveBeenCalledTimes(1);
    expect(lastParams(apiHandler as typeof flowHandler)).toEqual({ _rowRecord: undefined });
  });

  it('a custom page list (parentFromList) names its own parent: the relationship target and the list parentId', async () => {
    const handlers = mount({ parentFromList: true, parentObjectName: 'some_page_object', parentRecordId: 'PAGE-1' }, 'A-7');
    await handlers.onToolbarAction!(toolbarAction(handlers, ADD_GRADE.name));

    expect(lastParams(flowHandler)).toEqual({
      _rowRecord: undefined,
      [FK]: 'A-7',
      parentObjectName: PARENT,
      parentRecordId: 'A-7',
    });
  });
});

describe('RelatedRecordActionsBridge — with no parent in scope, a header action runs as before (#41060)', () => {
  it('CONTROL: a flow carries no parent keys', async () => {
    const handlers = mount({});
    await handlers.onToolbarAction!(toolbarAction(handlers, ADD_GRADE.name));

    expect(lastParams(flowHandler)).toEqual({ _rowRecord: undefined });
  });

  it('CONTROL: the lookup param to the parent object is asked, not prefilled', async () => {
    const handlers = mount({});
    await handlers.onToolbarAction!(toolbarAction(handlers, COPY_FROM.name));

    const byName = Object.fromEntries(dialogParams.map((p) => [p.name, p.defaultValue]));
    expect(byName.target_account).toBeUndefined();
    expect(byName[FK]).toBeUndefined();
    expect(byName.source_account).toBe('A-9');
  });
});
