// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * InviteMemberDialog — scoped-invitation placement (framework ADR-0105 D8).
 *
 * The placement section NARROWS to what the issuer may actually delegate
 * (`security/my-delegable-scope`); the server still authorizes the placement
 * against the issuer's `adminScope`. So the behaviours worth pinning are the
 * ones a user would notice going wrong:
 *
 *   1. no delegated authority (or no runtime exposing it) ⇒ no placement UI at
 *      all — never a form the server would refuse;
 *   2. the options offered are exactly the delegable ones;
 *   3. a chosen placement reaches `inviteMember`, a unit alone included, and
 *      one taken back does not (objectstack#45315);
 *   4. a unit and a position are called by their names, not by the record id
 *      and the machine name the scope lists them by (objectstack#45396).
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
  }),
}));

const inviteMember = vi.fn();
const describeDelegableScope = vi.fn();
// Only `useAuth` is faked — the role vocabulary / narrowing helpers stay REAL,
// so a change to the cap surfaces here instead of being mocked away. These
// cases are about placement, so the caller is an owner (widest role list).
vi.mock('@object-ui/auth', async (importActual) => ({
  ...(await importActual<typeof import('@object-ui/auth')>()),
  useAuth: () => ({ inviteMember, describeDelegableScope, activeMember: { role: 'owner' } }),
}));

const find = vi.fn();
const adapter = { find };
const apiFetch = vi.fn();
vi.mock('@object-ui/react', async (importActual) => ({
  ...(await importActual<typeof import('@object-ui/react')>()),
  useAdapter: () => adapter,
}));

// Passthrough primitives — the Select is rendered as a native <select> so the
// test can drive it without Radix portal machinery.
vi.mock('@object-ui/components', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Dialog: ({ open, children }: any) => (open ? <div>{children}</div> : null),
  DialogContent: (p: any) => <div {...p} />,
  DialogDescription: (p: any) => <p {...p} />,
  DialogFooter: (p: any) => <div {...p} />,
  DialogHeader: (p: any) => <div {...p} />,
  DialogTitle: (p: any) => <h2 {...p} />,
  Button: ({ children, ...rest }: any) => <button {...rest}>{children}</button>,
  Input: (p: any) => <input {...p} />,
  Label: (p: any) => <label {...p} />,
  Select: ({ value, onValueChange, children }: any) => (
    <select data-testid="select" value={value} onChange={(e) => onValueChange(e.target.value)}>
      <option value="" />
      {children}
    </select>
  ),
  SelectContent: (p: any) => <>{p.children}</>,
  SelectItem: ({ value, children }: any) => <option value={value}>{children}</option>,
  SelectTrigger: (p: any) => <>{p.children}</>,
  SelectValue: () => null,
}));
vi.mock('lucide-react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Loader2: () => <span />,
  Copy: () => <span />,
  Check: () => <span />,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { SchemaRendererContext } from '@object-ui/react';
import { InviteMemberDialog } from '../manage/InviteMemberDialog';

const DELEGABLE = {
  isTenantAdmin: false,
  placeableBusinessUnitIds: ['bu_plant_a', 'bu_plant_a_qc'],
  assignablePositions: ['qc_inspector'],
  scopes: [],
};

const renderDialog = () =>
  render(
    <SchemaRendererContext.Provider value={{ apiFetch } as never}>
      <InviteMemberDialog organizationId="org-42" open onOpenChange={() => {}} />
    </SchemaRendererContext.Provider>,
  );

const fillEmail = () =>
  fireEvent.change(screen.getByTestId('invite-email-input'), {
    target: { value: 'p@x.test' },
  });

beforeEach(() => {
  vi.clearAllMocks();
  inviteMember.mockResolvedValue({ id: 'inv-1', email: 'p@x.test', role: 'member' });
  // Unless a case says otherwise, this caller may read neither name.
  find.mockRejectedValue(new Error('403'));
  apiFetch.mockResolvedValue(new Response('{}', { status: 403 }));
});

describe('InviteMemberDialog — placement (ADR-0105 D8)', () => {
  it('hides placement entirely when the caller may delegate nothing', async () => {
    describeDelegableScope.mockResolvedValue({
      isTenantAdmin: false,
      placeableBusinessUnitIds: [],
      assignablePositions: [],
      scopes: [],
    });
    renderDialog();
    await waitFor(() => expect(describeDelegableScope).toHaveBeenCalled());
    expect(screen.queryByTestId('invite-placement-section')).not.toBeInTheDocument();
  });

  it('hides placement when the deployment does not expose the surface at all', async () => {
    describeDelegableScope.mockResolvedValue(null);
    renderDialog();
    await waitFor(() => expect(describeDelegableScope).toHaveBeenCalled());
    expect(screen.queryByTestId('invite-placement-section')).not.toBeInTheDocument();
  });

  it('offers exactly the delegable units, and positions only once a unit is chosen', async () => {
    describeDelegableScope.mockResolvedValue(DELEGABLE);
    renderDialog();
    await screen.findByTestId('invite-placement-section');

    const unitSelect = within(screen.getByTestId('invite-placement-section')).getByTestId('select');
    expect(unitSelect).toHaveTextContent('bu_plant_a');
    expect(unitSelect).toHaveTextContent('bu_plant_a_qc');
    // Positions appear only after a unit is picked — an unanchored assignment
    // is refused by the gate, so offering it first would be misleading.
    expect(screen.queryByTestId('invite-positions')).not.toBeInTheDocument();

    fireEvent.change(unitSelect, { target: { value: 'bu_plant_a' } });
    await screen.findByTestId('invite-positions');
    expect(screen.getByTestId('invite-position-qc_inspector')).toBeInTheDocument();
  });

  it('calls units and positions by name, units in the order of their names, and sends their keys', async () => {
    describeDelegableScope.mockResolvedValue({
      ...DELEGABLE,
      assignablePositions: ['qc_inspector', 'line_lead'],
    });
    find.mockResolvedValue({
      data: [
        { id: 'bu_plant_a', name: 'Plant A' },
        { id: 'bu_plant_a_qc', name: 'Inspection' },
      ],
    });
    // `line_lead` has no label of its own, so its name is all there is to show.
    apiFetch.mockResolvedValue(
      new Response(JSON.stringify({ items: [{ name: 'qc_inspector', label: 'Quality Inspector' }, { name: 'line_lead' }] })),
    );
    const { container } = renderDialog();
    const section = await screen.findByTestId('invite-placement-section');

    expect(find).toHaveBeenCalledWith(
      'sys_business_unit',
      expect.objectContaining({ $filter: { id: { $in: ['bu_plant_a', 'bu_plant_a_qc'] } } }),
    );
    const unitSelect = within(section).getByTestId('select');
    expect([...unitSelect.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      '',
      'No placement',
      'Inspection',
      'Plant A',
    ]);

    fillEmail();
    fireEvent.change(unitSelect, { target: { value: 'bu_plant_a_qc' } });
    await waitFor(() =>
      expect(screen.getByTestId('invite-position-qc_inspector')).toHaveTextContent('Quality Inspector'),
    );
    expect(screen.getByTestId('invite-position-line_lead')).toHaveTextContent('line_lead');
    fireEvent.click(screen.getByTestId('invite-position-qc_inspector'));
    fireEvent.submit(container.querySelector('form')!);

    await waitFor(() => expect(inviteMember).toHaveBeenCalledTimes(1));
    expect(inviteMember).toHaveBeenCalledWith(
      expect.objectContaining({ businessUnitId: 'bu_plant_a_qc', positions: ['qc_inspector'] }),
    );
  });

  it('sends a complete placement with the invitation', async () => {
    describeDelegableScope.mockResolvedValue(DELEGABLE);
    const { container } = renderDialog();
    await screen.findByTestId('invite-placement-section');

    fillEmail();
    fireEvent.change(within(screen.getByTestId('invite-placement-section')).getByTestId('select'), {
      target: { value: 'bu_plant_a' },
    });
    fireEvent.click(await screen.findByTestId('invite-position-qc_inspector'));
    fireEvent.submit(container.querySelector('form')!);

    await waitFor(() => expect(inviteMember).toHaveBeenCalledTimes(1));
    expect(inviteMember).toHaveBeenCalledWith({
      organizationId: 'org-42',
      email: 'p@x.test',
      role: 'member',
      businessUnitId: 'bu_plant_a',
      positions: ['qc_inspector'],
    });
  });

  it.each([
    ['with positions left unchosen', DELEGABLE],
    ['when the issuer has no position to assign', { ...DELEGABLE, assignablePositions: [] }],
  ])('sends a unit alone, %s', async (_case, scope) => {
    describeDelegableScope.mockResolvedValue(scope);
    const { container } = renderDialog();
    await screen.findByTestId('invite-placement-section');

    fillEmail();
    fireEvent.change(within(screen.getByTestId('invite-placement-section')).getByTestId('select'), {
      target: { value: 'bu_plant_a' },
    });
    expect(screen.queryAllByTestId('invite-positions')).toHaveLength(scope.assignablePositions.length);
    fireEvent.submit(container.querySelector('form')!);

    await waitFor(() => expect(inviteMember).toHaveBeenCalledTimes(1));
    expect(inviteMember).toHaveBeenCalledWith({
      organizationId: 'org-42',
      email: 'p@x.test',
      role: 'member',
      businessUnitId: 'bu_plant_a',
    });
  });

  it('a placement taken back with "No placement" is not sent, positions included', async () => {
    describeDelegableScope.mockResolvedValue(DELEGABLE);
    const { container } = renderDialog();
    const section = await screen.findByTestId('invite-placement-section');

    fillEmail();
    const unitSelect = within(section).getByTestId('select');
    fireEvent.change(unitSelect, { target: { value: 'bu_plant_a' } });
    fireEvent.click(await screen.findByTestId('invite-position-qc_inspector'));
    fireEvent.change(unitSelect, { target: { value: '__none__' } });
    expect(screen.queryByTestId('invite-positions')).not.toBeInTheDocument();

    // Another unit starts with no position chosen.
    fireEvent.change(unitSelect, { target: { value: 'bu_plant_a_qc' } });
    await waitFor(() =>
      expect(screen.getByTestId('invite-position-qc_inspector')).toHaveAttribute('aria-pressed', 'false'),
    );
    fireEvent.change(unitSelect, { target: { value: '__none__' } });
    fireEvent.submit(container.querySelector('form')!);

    await waitFor(() => expect(inviteMember).toHaveBeenCalledTimes(1));
    expect(inviteMember).toHaveBeenCalledWith({
      organizationId: 'org-42',
      email: 'p@x.test',
      role: 'member',
    });
  });
});
