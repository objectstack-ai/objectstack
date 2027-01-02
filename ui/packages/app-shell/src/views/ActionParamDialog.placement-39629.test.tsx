/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Setup's Invite User offers business unit and positions, narrowed to the
 * issuer's delegable scope (objectstack#39629, framework ADR-0105 D8).
 *
 * The two params carry widget hints (`delegable-business-unit`,
 * `delegable-positions`); `actionParamPlacement.ts` reads the caller's
 * delegable scope through the auth client and narrows the pair, leaves it out
 * when there is no unit to delegate, and refuses positions without a unit; a
 * unit alone is sent as it is (objectstack#45315). The field
 * widget is a stand-in that records the field bag it is drawn with, so each
 * assertion reads what the real widget would be handed.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { ActionParamDef } from '@object-ui/core';
import type { DelegableScope } from '@object-ui/auth';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/i18n')>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key),
    language: 'en',
  }),
}));

vi.mock('@object-ui/fields', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/fields')>()),
  getLazyFieldWidget: () => ({ id, value, onChange, field }: any) => (
    <input
      id={id}
      data-testid={`widget-${id}`}
      data-field-meta={JSON.stringify(field)}
      value={Array.isArray(value) ? value.join(',') : (value ?? '')}
      onChange={(e) => onChange(id === 'positions' ? e.target.value.split(',').filter(Boolean) : e.target.value)}
    />
  ),
}));

let describeDelegableScope: ReturnType<typeof vi.fn>;
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/auth')>()),
  useAuth: () => ({ describeDelegableScope }),
}));

import { SchemaRendererContext } from '@object-ui/react';
import { ActionParamDialog } from './ActionParamDialog';
import {
  applyDelegableScope,
  missingPlacementUnitParam,
  PLACEMENT_POSITIONS_WIDGET,
  PLACEMENT_UNIT_WIDGET,
} from './actionParamPlacement';
import { canPlaceFrom } from './delegablePlacement';

const PARAMS: ActionParamDef[] = [
  { name: 'email', label: 'Email', type: 'email', required: true },
  {
    name: 'businessUnitId',
    label: 'Business Unit',
    type: 'lookup',
    referenceTo: 'sys_business_unit',
    widget: PLACEMENT_UNIT_WIDGET,
  },
  { name: 'positions', label: 'Positions', type: 'multiselect', widget: PLACEMENT_POSITIONS_WIDGET },
];

const PLANT_ADMIN: DelegableScope = {
  isTenantAdmin: false,
  scopes: [],
  placeableBusinessUnitIds: ['bu_plant_a', 'bu_plant_a_line_1'],
  assignablePositions: ['line_operator', 'shift_lead'],
};

// The host fetch: the position registry answers one label, so the other
// position falls back to its machine name.
const apiFetch = vi.fn(async (input: RequestInfo | URL) =>
  String(input) === '/api/v1/meta/position'
    ? new Response(JSON.stringify({ type: 'position', items: [{ name: 'shift_lead', label: 'Shift Lead' }] }), { status: 200 })
    : new Response('{}', { status: 404 }));

function mount(run = vi.fn(async (_values: Record<string, unknown>) => ({ success: true })), params = PARAMS) {
  const resolve = vi.fn();
  render(
    <SchemaRendererContext.Provider value={{ apiFetch } as any}>
      <ActionParamDialog
        state={{ open: true, params, title: 'Invite User', resolve, run }}
        onOpenChange={() => {}}
      />
    </SchemaRendererContext.Provider>,
  );
  return { run, resolve };
}

const confirm = () => screen.getByRole('button', { name: 'actionDialog.confirm' });
const meta = (id: string) => JSON.parse(screen.getByTestId(`widget-${id}`).getAttribute('data-field-meta')!);

beforeEach(() => {
  describeDelegableScope = vi.fn(async () => PLANT_ADMIN);
});

describe('Invite User placement params (objectstack#39629)', () => {
  it('narrows the unit picker to the placeable units and offers only assignable positions', async () => {
    mount();
    await screen.findByTestId('widget-businessUnitId');
    expect(describeDelegableScope).toHaveBeenCalledTimes(1);
    const unit = meta('businessUnitId');
    expect(unit.type).toBe('lookup');
    expect(unit.reference).toBe('sys_business_unit');
    expect(unit.lookupFilters).toEqual([{ field: 'id', operator: 'in', value: ['bu_plant_a', 'bu_plant_a_line_1'] }]);
    // Each position reads its registry label; one without a label keeps its name.
    await waitFor(() => expect(meta('positions').options).toEqual([
      { label: 'line_operator', value: 'line_operator' },
      { label: 'Shift Lead', value: 'shift_lead' },
    ]));
  });

  it('a tenant admin gets the whole unit table, unnarrowed', async () => {
    describeDelegableScope = vi.fn(async () => ({ ...PLANT_ADMIN, isTenantAdmin: true }));
    mount();
    await screen.findByTestId('widget-businessUnitId');
    expect(meta('businessUnitId').lookupFilters).toBeUndefined();
  });

  it.each([
    ['no delegated-administration runtime', null],
    ['no unit to place into', { ...PLANT_ADMIN, placeableBusinessUnitIds: [] }],
  ])('hides both params when the issuer has %s', async (_case, scope) => {
    describeDelegableScope = vi.fn(async () => scope);
    mount();
    await waitFor(() => expect(describeDelegableScope).toHaveBeenCalled());
    await screen.findByTestId('widget-email');
    expect(screen.queryByTestId('widget-businessUnitId')).toBeNull();
    expect(screen.queryByTestId('widget-positions')).toBeNull();
  });

  it('offers the unit alone when the issuer has no position to assign', async () => {
    describeDelegableScope = vi.fn(async () => ({ ...PLANT_ADMIN, assignablePositions: [] }));
    mount();
    await screen.findByTestId('widget-businessUnitId');
    expect(screen.queryByTestId('widget-positions')).toBeNull();
  });

  it('refuses positions without a unit, naming the unit, and does not run', async () => {
    const { run } = mount();
    // The stand-in widget is a new component per render, so type only once the
    // scope's answer has drawn the pair (a real lazy widget is cached).
    await screen.findByTestId('widget-businessUnitId');
    fireEvent.change(screen.getByTestId('widget-email'), { target: { value: 'lee@example.com' } });
    fireEvent.change(screen.getByTestId('widget-positions'), { target: { value: 'line_operator' } });
    fireEvent.click(confirm());
    expect(await screen.findByText('actionDialog.placementIncomplete {"label":"Business Unit","field":"Business Unit"}')).toBeTruthy();
    expect(run).not.toHaveBeenCalled();
  });

  it('does not mark a unit that its own `visibleWhen` leaves out (objectstack#47671)', async () => {
    const { run } = mount(undefined, PARAMS.map((p) => (
      p.name === 'businessUnitId' ? { ...p, visibleWhen: "record.email != 'lee@example.com'" } : p)));
    await screen.findByTestId('widget-businessUnitId');
    fireEvent.change(screen.getByTestId('widget-positions'), { target: { value: 'line_operator' } });
    fireEvent.change(screen.getByTestId('widget-email'), { target: { value: 'lee@example.com' } });
    await waitFor(() => expect(screen.queryByTestId('widget-businessUnitId')).toBeNull());
    fireEvent.click(confirm());
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/placementIncomplete/)).toBeNull();
  });

  it('submits a unit without positions', async () => {
    const { run } = mount();
    // The stand-in widget is a new component per render, so type only once the
    // scope's answer has drawn the pair (a real lazy widget is cached).
    await screen.findByTestId('widget-businessUnitId');
    fireEvent.change(screen.getByTestId('widget-email'), { target: { value: 'lee@example.com' } });
    fireEvent.change(screen.getByTestId('widget-businessUnitId'), { target: { value: 'bu_plant_a' } });
    fireEvent.click(confirm());
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0][0]).toMatchObject({ email: 'lee@example.com', businessUnitId: 'bu_plant_a' });
    expect(run.mock.calls[0][0].positions).toBeUndefined();
  });

  it('submits unit + positions together under the invite door\'s body keys', async () => {
    const { run } = mount();
    // The stand-in widget is a new component per render, so type only once the
    // scope's answer has drawn the pair (a real lazy widget is cached).
    await screen.findByTestId('widget-businessUnitId');
    fireEvent.change(screen.getByTestId('widget-email'), { target: { value: 'lee@example.com' } });
    fireEvent.change(screen.getByTestId('widget-businessUnitId'), { target: { value: 'bu_plant_a' } });
    fireEvent.change(screen.getByTestId('widget-positions'), { target: { value: 'line_operator,shift_lead' } });
    fireEvent.click(confirm());
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0][0]).toMatchObject({
      email: 'lee@example.com',
      businessUnitId: 'bu_plant_a',
      positions: ['line_operator', 'shift_lead'],
    });
  });

  it('submits an invitation with no placement at all', async () => {
    const { run } = mount();
    await screen.findByTestId('widget-businessUnitId');
    fireEvent.change(screen.getByTestId('widget-email'), { target: { value: 'lee@example.com' } });
    fireEvent.click(confirm());
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0]?.[0]?.businessUnitId).toBeUndefined();
  });
});

describe('placement helpers', () => {
  it('canPlaceFrom needs a unit and no position', () => {
    expect(canPlaceFrom(null)).toBe(false);
    expect(canPlaceFrom(PLANT_ADMIN)).toBe(true);
    expect(canPlaceFrom({ ...PLANT_ADMIN, assignablePositions: [] })).toBe(true);
    expect(canPlaceFrom({ ...PLANT_ADMIN, placeableBusinessUnitIds: [] })).toBe(false);
  });

  it('applyDelegableScope leaves a dialog without placement params untouched', () => {
    const plain: ActionParamDef[] = [{ name: 'email', label: 'Email', type: 'email' }];
    expect(applyDelegableScope(plain, null)).toBe(plain);
  });

  it('missingPlacementUnitParam asks for a unit only when positions are chosen', () => {
    expect(missingPlacementUnitParam(PARAMS, {})).toBeNull();
    expect(missingPlacementUnitParam(PARAMS, { businessUnitId: 'bu', positions: ['p'] })).toBeNull();
    expect(missingPlacementUnitParam(PARAMS, { businessUnitId: 'bu', positions: [] })).toBeNull();
    expect(missingPlacementUnitParam(PARAMS, { positions: ['p'] })).toBe('businessUnitId');
  });
});
