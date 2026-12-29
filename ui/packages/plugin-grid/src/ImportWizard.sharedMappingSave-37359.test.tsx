/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/**
 * "Save as shared mapping" and "Manage" in the import wizard (objectstack#37359).
 *
 * An administrator who has just mapped a real file saves the column mapping,
 * the write mode and the match fields as a shared `mapping` item, through the
 * host's door, from the preview step where all three are known. These pins
 * drive the real wizard:
 *   - no host door: no save control (a host offers it only to someone its
 *     metadata door lets write one);
 *   - the saved draft: header → field, the write mode, the match fields;
 *   - a mapped column whose header is shared with another column is refused
 *     before anything is sent;
 *   - a refused save keeps the form and shows the reason; a host that wrote
 *     nothing adds nothing;
 *   - a saved mapping joins the Saved mapping list; while a saved mapping is
 *     in use there is nothing to save;
 *   - "Manage" sits beside the Saved mapping list only when the host passes it.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ImportWizard } from './ImportWizard';
import type { SavedMapping } from './savedMapping';
import type { SharedMappingDraft } from './sharedMappingDraft';

beforeAll(() => {
  // Radix Select reads these on open; happy-dom lacks them.
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = vi.fn(() => false);
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }
});

type WizardProps = React.ComponentProps<typeof ImportWizard>;

const FIELDS: WizardProps['fields'] = [
  { name: 'company', label: 'Company', type: 'text', required: true },
  { name: 'email', label: 'Email', type: 'email' },
];

const PASTED = 'Company\tEmail\nAcme\ta@acme.test\nGlobex\tg@globex.test';

/** Paste TSV into the upload step via the wizard's window-level handler. */
function pasteRows(text: string) {
  const evt = new Event('paste', { bubbles: true, cancelable: true }) as Event & {
    clipboardData: { getData: (type: string) => string };
  };
  evt.clipboardData = { getData: (type: string) => (type === 'text/plain' ? text : '') };
  act(() => { window.dispatchEvent(evt); });
}

function wizard(props: Partial<WizardProps>) {
  return (
    <ImportWizard
      objectName="crm_lead"
      objectLabel="Lead"
      fields={FIELDS}
      dataSource={{} as never}
      open
      onOpenChange={() => {}}
      templateStorage={null}
      {...props}
    />
  );
}

/** Paste the rows and move on to the preview step. */
async function toPreview(text = PASTED) {
  pasteRows(text);
  const next = await screen.findByTestId('import-next-btn');
  await waitFor(() => expect(next).toBeEnabled());
  fireEvent.click(next);
  await screen.findByTestId('import-options');
}

async function chooseOption(triggerTestId: string, name: string) {
  fireEvent.pointerDown(screen.getByTestId(triggerTestId), { button: 0, ctrlKey: false, pointerType: 'mouse' });
  const listbox = await screen.findByRole('listbox');
  fireEvent.click(within(listbox).getByRole('option', { name }));
}

/** Open the save form, type a label and press Save. */
async function saveAs(label: string) {
  fireEvent.click(screen.getByTestId('import-shared-mapping-open'));
  fireEvent.change(await screen.findByTestId('import-shared-mapping-label'), { target: { value: label } });
  fireEvent.click(screen.getByTestId('import-shared-mapping-confirm'));
}

/** What a host's door answers: the draft, as the server would serve it back. */
const echo = (draft: SharedMappingDraft): SavedMapping => ({ ...draft });

describe('ImportWizard: save as shared mapping (objectstack#37359)', () => {
  it('no host door: the preview step offers no save', async () => {
    render(wizard({}));
    await toPreview();
    expect(screen.queryByTestId('import-shared-mapping-save')).not.toBeInTheDocument();
  });

  it('an insert saves header → field for every mapped column, the mode, and no key', async () => {
    const onSave = vi.fn(async (d: SharedMappingDraft) => echo(d));
    render(wizard({ onSaveSharedMapping: onSave }));
    await toPreview();
    await saveAs('Supplier list');
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toEqual({
      name: 'supplier_list',
      label: 'Supplier list',
      targetObject: 'crm_lead',
      sourceFormat: 'csv',
      fieldMapping: [{ source: 'Company', target: 'company' }, { source: 'Email', target: 'email' }],
      mode: 'insert',
    });
    expect(await screen.findByTestId('import-shared-mapping-saved')).toHaveTextContent('Supplier list');
  });

  it('an upsert saves its match fields as upsertKey', async () => {
    const onSave = vi.fn(async (d: SharedMappingDraft) => echo(d));
    render(wizard({ onSaveSharedMapping: onSave }));
    await toPreview();
    await chooseOption('import-writemode-select', 'Update if matched, else create');
    // No match field yet: the save says why it is off.
    expect(screen.getByTestId('import-shared-mapping-open')).toBeDisabled();
    expect(screen.getByTestId('import-shared-mapping-refusal')).toHaveTextContent('Choose the match fields');
    fireEvent.click(within(screen.getByTestId('import-matchfield-email')).getByRole('checkbox'));
    await saveAs('Lead upsert');
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toMatchObject({ mode: 'upsert', upsertKey: ['email'] });
  });

  it('a mapped column whose header another column shares is refused before anything is sent', async () => {
    const onSave = vi.fn(async (d: SharedMappingDraft) => echo(d));
    render(wizard({ onSaveSharedMapping: onSave }));
    await toPreview('Company\tEmail\tCompany\nAcme\ta@acme.test\tx\nGlobex\tg@globex.test\ty');
    const open = screen.getByTestId('import-shared-mapping-open');
    expect(open).toBeDisabled();
    expect(screen.getByTestId('import-shared-mapping-refusal')).toHaveTextContent('“Company”');
    fireEvent.click(open);
    expect(screen.queryByTestId('import-shared-mapping-label')).not.toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('a name that breaks the identifier grammar cannot be sent', async () => {
    const onSave = vi.fn(async (d: SharedMappingDraft) => echo(d));
    render(wizard({ onSaveSharedMapping: onSave }));
    await toPreview();
    fireEvent.click(screen.getByTestId('import-shared-mapping-open'));
    fireEvent.change(await screen.findByTestId('import-shared-mapping-label'), { target: { value: 'Leads' } });
    fireEvent.change(screen.getByTestId('import-shared-mapping-name'), { target: { value: 'Leads Feed' } });
    expect(screen.getByTestId('import-shared-mapping-confirm')).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('a refused save keeps the form open and shows the reason', async () => {
    const onSave = vi.fn(async () => { throw new Error('A mapping named supplier_list already exists.'); });
    render(wizard({ onSaveSharedMapping: onSave }));
    await toPreview();
    await saveAs('Supplier list');
    expect(await screen.findByTestId('import-shared-mapping-failure')).toHaveTextContent('already exists');
    expect(screen.getByTestId('import-shared-mapping-label')).toHaveValue('Supplier list');
  });

  it('a saved mapping joins the Saved mapping list; one in use leaves nothing to save', async () => {
    const onSave = vi.fn(async (d: SharedMappingDraft) => echo(d));
    render(wizard({ onSaveSharedMapping: onSave }));
    await toPreview();
    expect(screen.queryByTestId('import-saved-mapping-bar')).not.toBeInTheDocument();
    await saveAs('Supplier list');
    await screen.findByTestId('import-shared-mapping-saved');
    fireEvent.click(screen.getByRole('button', { name: /back/i }));
    await screen.findByTestId('import-saved-mapping-bar');
    fireEvent.pointerDown(screen.getByTestId('import-saved-mapping-select'), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    const listbox = await screen.findByRole('listbox');
    fireEvent.click(within(listbox).getByTestId('import-saved-mapping-option-supplier_list'));
    await screen.findByTestId('import-saved-mapping-summary');
    fireEvent.click(screen.getByTestId('import-next-btn'));
    await screen.findByTestId('import-saved-mapping-preview-note');
    expect(screen.queryByTestId('import-shared-mapping-save')).not.toBeInTheDocument();
  });

  it('a host that wrote nothing adds nothing to the list', async () => {
    const onSave = vi.fn(async () => null);
    render(wizard({ onSaveSharedMapping: onSave }));
    await toPreview();
    await saveAs('Supplier list');
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('import-shared-mapping-saved')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /back/i }));
    await screen.findByTestId('import-next-btn');
    expect(screen.queryByTestId('import-saved-mapping-bar')).not.toBeInTheDocument();
  });
});

describe('ImportWizard: Manage beside Saved mapping (objectstack#37359)', () => {
  const MAPPINGS: SavedMapping[] = [
    { name: 'lead_a', label: 'Lead A', targetObject: 'crm_lead', fieldMapping: [{ source: 'Company', target: 'company' }] },
    { name: 'lead_b', label: 'Lead B', targetObject: 'crm_lead', fieldMapping: [{ source: 'Company', target: 'company' }] },
  ];

  it('opens the host door when it is passed', async () => {
    const onManage = vi.fn();
    render(wizard({ savedMappings: MAPPINGS, onManageMappings: onManage }));
    pasteRows(PASTED);
    fireEvent.click(await screen.findByTestId('import-saved-mapping-manage'));
    expect(onManage).toHaveBeenCalledTimes(1);
  });

  it('is absent without the door', async () => {
    render(wizard({ savedMappings: MAPPINGS }));
    pasteRows(PASTED);
    await screen.findByTestId('import-saved-mapping-bar');
    expect(screen.queryByTestId('import-saved-mapping-manage')).not.toBeInTheDocument();
  });
});
