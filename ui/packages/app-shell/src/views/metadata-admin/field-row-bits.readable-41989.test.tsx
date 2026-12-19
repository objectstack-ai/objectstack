// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41989 — every console surface that draws a stored field row
 * reads it the way the runtime's field merge reads it (`readFieldRow`,
 * `field-row-bits.ts`), in two arms:
 *
 *  - a row `FieldPermissionSchema` accepts takes the schema default for a bit
 *    it omits, so `{ editable: false }` is drawn with Read on;
 *  - a row the schema refuses counts only a bit spelled `true`, so
 *    `{ hidden: true }` is drawn with Read off.
 *
 * The surfaces: Studio's Access matrix (`fieldRuleCell`), Setup's permission-set
 * editor (`fieldRowsOf`) and `PermissionPreview`. And a click in the matrix
 * writes the row back with both bits spelled out, never still omitting one.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FieldPermissionSchema } from '@objectstack/spec/security';
import { readFieldRow } from './field-row-bits';
import { fieldRuleCell, fieldRuleSeed, type FieldPerm } from './permission-slice';
import { fieldRowsOf, restrictedFieldCount, type SetDefinition } from '../setup/permission-sets/permissionSetsModel';
import { PermissionPreview } from './previews/PermissionPreview';
// The matrix reaches these through dynamic imports (`customizeOverride.ts`,
// `celAuthoring.ts`): their first load is paid at collection, never inside a
// clocked case (`check:test-source-alias`).
import '@objectstack/spec/kernel';
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';

type FakeClient = Record<string, (...args: never[]) => unknown>;

let clientImpl: FakeClient;
let saved: Array<{ fields?: Record<string, unknown> }> = [];

vi.mock('./useMetadata', () => ({
  useMetadataClient: () => clientImpl,
  useMetadataTypes: () => ({
    loading: false,
    error: null,
    entries: [{ type: 'permission', label: 'Permission', allowEnvironmentOverlay: true }],
  }),
}));

vi.mock('./AssignedUsersSection', () => ({ AssignedUsersSection: () => null }));

import { PermissionMatrixEditPage } from './PermissionMatrixEditor';

afterEach(() => {
  cleanup();
  saved = [];
});

const EDIT_ON = { allowRead: true, allowCreate: true, allowEdit: true };

/** The stored rows the card names, and the reading each must get. */
const ROWS: Array<{ name: string; row: unknown; accepted: boolean; readable: boolean; editable: boolean }> = [
  { name: 'omits readable', row: { editable: false }, accepted: true, readable: true, editable: false },
  { name: 'omits readable, grants edit', row: { editable: true }, accepted: true, readable: true, editable: true },
  { name: 'omits both', row: {}, accepted: true, readable: true, editable: false },
  { name: 'omits editable, hides', row: { readable: false }, accepted: true, readable: false, editable: false },
  { name: 'a key the schema does not declare', row: { hidden: true }, accepted: false, readable: false, editable: false },
  { name: 'a bit that is not a boolean', row: { readable: 'yes' }, accepted: false, readable: false, editable: false },
  { name: 'an alias the schema refuses', row: { write: true }, accepted: false, readable: false, editable: false },
  { name: 'a value that is not an object', row: 'read', accepted: false, readable: false, editable: false },
  // Both bits spelled: read as spelled, without a parse, as the runtime reads it.
  { name: 'spells both beside an unknown key', row: { hidden: true, readable: true, editable: true }, accepted: false, readable: true, editable: true },
];

describe('readFieldRow — the runtime two-armed reading of a stored field row', () => {
  for (const c of ROWS) {
    it(`${c.name}: readable=${c.readable}, editable=${c.editable}`, () => {
      // The arm is the spec's own verdict, not this table's claim.
      expect(FieldPermissionSchema.safeParse(c.row).success).toBe(c.accepted);
      expect(readFieldRow(c.row)).toEqual({ readable: c.readable, editable: c.editable });
    });
  }
});

describe('Studio matrix: fieldRuleCell and the seed a click starts from', () => {
  it('{ editable: false } is drawn with Read checked; { hidden: true } with Read unchecked', () => {
    expect(fieldRuleCell({ editable: false }, EDIT_ON)).toMatchObject({ inherited: false, readable: true, editable: false });
    expect(fieldRuleCell({ hidden: true } as FieldPerm, EDIT_ON)).toMatchObject({ inherited: false, readable: false, editable: false });
  });

  it('the seed spells both bits as drawn and keeps the row condition', () => {
    expect(fieldRuleSeed({ editable: false, when: "status == 'draft'" }, EDIT_ON)).toEqual({
      readable: true,
      editable: false,
      when: "status == 'draft'",
    });
  });
});

describe('Setup: fieldRowsOf', () => {
  it('reads each row by the two arms', () => {
    const def: SetDefinition = {
      name: 'project_editor',
      fields: {
        'project.notes': { editable: false },
        'project.budget': { hidden: true },
      },
    };
    const rows = fieldRowsOf(def, 'project');
    expect(rows.get('notes')).toEqual({ readable: true, editable: false });
    expect(rows.get('budget')).toEqual({ readable: false, editable: false });
    expect(restrictedFieldCount(def, 'project')).toBe(2);
  });
});

describe('PermissionPreview: the field chip', () => {
  it('tags { editable: false } read-only and { hidden: true } hidden', () => {
    render(
      <PermissionPreview
        type="permission"
        name="project_editor"
        locale="en-US"
        draft={{
          name: 'project_editor',
          objects: { project: EDIT_ON },
          fields: { 'project.notes': { editable: false }, 'project.budget': { hidden: true } },
        }}
      />,
    );
    const chip = (field: string) => screen.getByText(field).closest('li');
    expect(chip('notes')).toHaveTextContent(/read-only/);
    expect(chip('notes')).toHaveAttribute('title', 'readable=true, editable=false');
    expect(chip('budget')).toHaveTextContent(/hidden/);
    expect(chip('budget')).toHaveAttribute('title', 'readable=false, editable=false');
  });
});

const FIELDS = ['budget', 'notes', 'name'];

function makeClient(storedFields: Record<string, unknown>): FakeClient {
  return {
    layered: async () => ({
      effective: {
        name: 'project_editor',
        label: 'Project editor',
        objects: { a_project: EDIT_ON },
        fields: storedFields,
      },
      code: null,
      overlay: null,
      overlayScope: null,
    }),
    getDraft: async () => null,
    withPreviewDrafts() { return this; },
    list: async (type: string) => (type === 'object' ? [{ item: { name: 'a_project' } }] : []),
    get: async (type: string) => (type === 'object' ? { fields: FIELDS.map((name) => ({ name })) } : null),
    save: async (_type: string, _name: string, payload: Record<string, unknown>) => {
      saved.push(JSON.parse(JSON.stringify(payload)) as { fields?: Record<string, unknown> });
      return payload;
    },
  };
}

async function renderMatrix(storedFields: Record<string, unknown>) {
  clientImpl = makeClient(storedFields);
  render(
    <MemoryRouter>
      <PermissionMatrixEditPage type="permission" name="project_editor" packageId="app.a" />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('button', { name: /a_project/ }));
  await screen.findByLabelText('a_project.notes readable');
}

const box = (field: string, bit: 'readable' | 'editable') => screen.getByLabelText(`a_project.${field} ${bit}`);

describe('Studio matrix, rendered', () => {
  it('draws { editable: false } with Read checked and { hidden: true } with Read unchecked and no condition', async () => {
    await renderMatrix({ 'a_project.notes': { editable: false }, 'a_project.budget': { hidden: true } });
    expect(box('notes', 'readable')).toBeChecked();
    expect(box('notes', 'editable')).not.toBeChecked();
    expect(box('budget', 'readable')).not.toBeChecked();
    expect(box('budget', 'editable')).not.toBeChecked();
    // Read drawn off offers no row condition, as on a row that spells `readable: false`.
    const budgetRow = screen.getByTestId('perm-field-name-a_project-budget').closest('tr')!;
    expect(within(budgetRow).queryByRole('button', { name: 'a_project.budget when' })).toBeNull();
    expect(within(screen.getByTestId('perm-field-name-a_project-notes').closest('tr')!)
      .getByRole('button', { name: 'a_project.notes when' })).toBeInTheDocument();
  });

  it('a click on a row that omits readable writes the row back with both bits spelled', async () => {
    await renderMatrix({ 'a_project.notes': { editable: true } });
    expect(box('notes', 'readable')).toBeChecked();
    expect(box('notes', 'editable')).toBeChecked();
    fireEvent.click(box('notes', 'editable'));
    await waitFor(() => expect(saved.length).toBeGreaterThan(0), { timeout: 4000 });
    expect(saved[saved.length - 1].fields?.['a_project.notes']).toEqual({ readable: true, editable: false });
  });
});
