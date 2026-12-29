/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';
import React from 'react';
import { t } from '../metadata-admin/i18n';
import { ObjectSettingsPanel } from './ObjectSettingsPanel';
import { StudioEntryPermissionsProvider } from './studioEntryPermissions';
import { MemoryRouter } from 'react-router-dom';

const baseDraft = {
  fields: {
    name: { type: 'text', label: 'Name' },
    status: { type: 'select', label: 'Status' },
  },
};

function renderPanel(draft: Record<string, unknown>, onPatch = vi.fn()) {
  render(
    <ObjectSettingsPanel name="leave_request" draft={draft} onPatch={onPatch} locale="en-US" />,
  );
  return onPatch;
}

/**
 * The OWD dials are the shared `Select` (objectui#11865): its options exist
 * only while it is open, so open it from the keyboard and return its list.
 */
async function openDial(testId: string) {
  fireEvent.keyDown(screen.getByTestId(testId), { key: 'ArrowDown' });
  return within(await screen.findByRole('listbox'));
}

describe('ObjectSettingsPanel — record sharing (OWD)', () => {
  it('sends whoever may open Setup to its sharing rules, and writes none itself', () => {
    const panel = (held: string[]) => (
      <MemoryRouter>
        <StudioEntryPermissionsProvider value={held}>
          <ObjectSettingsPanel name="leave_request" draft={baseDraft} onPatch={vi.fn()} locale="en-US" />
        </StudioEntryPermissionsProvider>
      </MemoryRouter>
    );
    const { rerender } = render(panel(['studio.access']));
    expect(screen.queryByTestId('object-sharing-rules-link')).toBeNull();
    rerender(panel(['studio.access', 'setup.access']));
    expect(screen.getByRole('link', { name: 'Open sharing rules in Setup' })).toHaveAttribute('href', '/apps/setup/sys_sharing_rule');
  });

  it('asks who can see its records, owner first and everyone last, and "own company" only where records name one', async () => {
    renderPanel(baseDraft);
    expect(screen.getByText('Who can see its records')).toBeTruthy();
    const see = (await openDial('owd-internal-select')).getAllByRole('option').map((o) => o.textContent);
    expect(see).toEqual([t('engine.studio.settings.sharingUnset', 'en-US'), 'Only the owner', 'Own company', 'Everyone', 'Follows its parent record']);
    // Not set answers neither question, so who can edit is not asked.
    expect(screen.queryByTestId('owd-edit-select')).toBeNull();
    expect(screen.queryByTestId('owd-company-note')).toBeNull();
    cleanup();

    renderPanel({ ...baseDraft, ownership: 'org', sharingModel: 'public_read' });
    expect((await openDial('owd-internal-select')).queryByRole('option', { name: 'Own company' })).toBeNull();
    expect(screen.queryByTestId('owd-company-note')).toBeNull();
  });

  it('who can edit offers nothing wider than who can see, and comes down with it', async () => {
    const onPatch = renderPanel({ ...baseDraft, sharingModel: 'company_read' });
    expect(screen.getByTestId('owd-internal-desc')).toHaveTextContent('Every user of the record’s company can see it; only the owner can edit.');
    expect(screen.getByTestId('owd-company-note')).toHaveTextContent('Only one company? You can ignore “Own company”');
    const edit = await openDial('owd-edit-select');
    expect(edit.getAllByRole('option').map((o) => o.textContent)).toEqual(['Only the owner', 'Own company']);
    fireEvent.click(edit.getByRole('option', { name: 'Own company' }));
    expect(onPatch).toHaveBeenLastCalledWith({ sharingModel: 'company_read_write' });
    cleanup();

    const wide = renderPanel({ ...baseDraft, sharingModel: 'public_read_write' });
    fireEvent.click((await openDial('owd-internal-select')).getByRole('option', { name: 'Own company' }));
    expect(wide).toHaveBeenLastCalledWith({ sharingModel: 'company_read_write' });
    cleanup();

    renderPanel({ ...baseDraft, sharingModel: 'private' });
    expect(screen.getByTestId('owd-edit-select')).toBeDisabled();
  });

  /**
   * REPLACED, not re-spelled (objectui#5418). This case used to assert the
   * panel told the author an unset model "defaults to Private" and left it
   * there — true about the RUNTIME (ADR-0090 D1 fail-closed) and misleading
   * about the only question being asked at this control, which is whether the
   * object can ship. It cannot: the publish door refuses an object that
   * declares no OWD (`security-owd-unset`). The old assertion passed for as
   * long as the console reassured the author about a state that blocked them.
   */
  it('warns that an unset sharing model is REFUSED at publish, not merely defaulted', () => {
    renderPanel(baseDraft);
    const desc = screen.getByTestId('owd-internal-desc');
    expect(desc.textContent).toMatch(/refused/i);
    // objectstack#36512 — the warning speaks the author's language: no rule
    // code or ADR number on the page.
    expect(desc.textContent).not.toMatch(/security-owd-unset|ADR-/);
    // The runtime fallback is still stated — it is what makes `private` the
    // safe pick — but as context, not as an all-clear.
    expect(desc.textContent).toMatch(/“Only the owner”/);
    // Styled as a problem.
    expect(desc.className).toMatch(/amber/);
  });

  it('drops the warning styling once a baseline is authored', () => {
    renderPanel({ ...baseDraft, sharingModel: 'private' });
    const desc = screen.getByTestId('owd-internal-desc');
    expect(desc.className).not.toMatch(/amber/);
    expect(desc.textContent).not.toMatch(/refused/i);
  });

  it('patches sharingModel when a model is picked', async () => {
    const onPatch = renderPanel(baseDraft);
    fireEvent.click((await openDial('owd-internal-select')).getByRole('option', { name: 'Only the owner' }));
    expect(onPatch).toHaveBeenCalledWith({ sharingModel: 'private' });
  });

  it('clears sharingModel back to unset', async () => {
    const onPatch = renderPanel({ ...baseDraft, sharingModel: 'private' });
    expect(screen.getByTestId('owd-internal-select').textContent).toBe('Only the owner');
    fireEvent.click(
      (await openDial('owd-internal-select')).getByRole('option', { name: t('engine.studio.settings.sharingUnset', 'en-US') }),
    );
    expect(onPatch).toHaveBeenCalledWith({ sharingModel: undefined });
  });
});

/**
 * objectui#12353 — `externalSharingModel` is retired by `@objectstack/spec`
 * (objectstack#23268, ruling A): an author who sets it is refused with "delete
 * the key". Studio no longer offers the external dial, nor the D11
 * "external wider than internal" warning, and no pick on this panel writes the
 * key — even on an object that still stores it.
 */
describe('ObjectSettingsPanel — no external OWD dial (objectui#12353)', () => {
  it('renders no external dial or D11 warning, and a sharing-model pick patches sharingModel alone', async () => {
    const onPatch = renderPanel({
      ...baseDraft,
      sharingModel: 'public_read',
      externalSharingModel: 'public_read_write',
    });
    expect(screen.queryByTestId('owd-external-select')).toBeNull();
    expect(screen.queryByTestId('owd-external-desc')).toBeNull();
    expect(document.body.textContent).not.toMatch(/externalSharingModel/);
    fireEvent.click((await openDial('owd-internal-select')).getByRole('option', { name: 'Only the owner' }));
    expect(onPatch.mock.calls).toEqual([[{ sharingModel: 'private' }]]);
  });
});

describe('ObjectSettingsPanel — capabilities (enable.*, framework#2707/#2727)', () => {
  it('renders only the LIVE flags with effective defaults (opt-in unchecked, opt-out checked)', () => {
    renderPanel(baseDraft);
    expect(screen.getByTestId('capabilities-section')).toBeTruthy();
    // Opt-in flags default OFF…
    expect((screen.getByTestId('cap-trackHistory') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByTestId('cap-files') as HTMLInputElement).checked).toBe(false);
    // …opt-out flags default ON.
    expect((screen.getByTestId('cap-feeds') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId('cap-activities') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId('cap-searchable') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId('cap-clone') as HTMLInputElement).checked).toBe(true);
    // trash/mru no longer exist in the spec (removed, framework#2377 — a
    // rendered toggle would author a key the strict schema rejects).
    expect(screen.queryByTestId('cap-trash')).toBeNull();
    expect(screen.queryByTestId('cap-mru')).toBeNull();
  });

  it('reflects authored values (explicit false on an opt-out, true on an opt-in)', () => {
    renderPanel({ ...baseDraft, enable: { feeds: false, files: true, searchable: false } });
    expect((screen.getByTestId('cap-feeds') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByTestId('cap-files') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId('cap-searchable') as HTMLInputElement).checked).toBe(false);
    // Untouched flags keep their effective defaults.
    expect((screen.getByTestId('cap-activities') as HTMLInputElement).checked).toBe(true);
  });

  it('toggling writes an explicit boolean into enable, preserving sibling keys', () => {
    const onPatch = renderPanel({ ...baseDraft, enable: { files: true } });
    fireEvent.click(screen.getByTestId('cap-feeds'));
    expect(onPatch).toHaveBeenCalledWith({ enable: { files: true, feeds: false } });
  });

  it('enabling an opt-in flag patches enable.trackHistory: true', () => {
    const onPatch = renderPanel(baseDraft);
    fireEvent.click(screen.getByTestId('cap-trackHistory'));
    expect(onPatch).toHaveBeenCalledWith({ enable: { trackHistory: true } });
  });
});

/**
 * objectstack-ai/objectstack#36290 (ruling 7076513167 point 1) — field change
 * values show by default and an object can turn them off. `enable.fieldHistory`
 * has no default: unset is on, so the switch writes `false` to turn values off
 * and removes the key to turn them back on.
 */
describe('ObjectSettingsPanel — field change values (enable.fieldHistory, #36290)', () => {
  const box = () => screen.getByTestId('cap-fieldHistory') as HTMLInputElement;

  it('is on when the key is unset or true, off only on a literal false', () => {
    renderPanel(baseDraft);
    expect(box().checked).toBe(true);
    cleanup();
    renderPanel({ ...baseDraft, enable: { fieldHistory: true } });
    expect(box().checked).toBe(true);
    cleanup();
    renderPanel({ ...baseDraft, enable: { fieldHistory: false } });
    expect(box().checked).toBe(false);
  });

  it('turning it off writes enable.fieldHistory: false, preserving sibling keys', () => {
    const onPatch = renderPanel({ ...baseDraft, enable: { trackHistory: true, files: true } });
    fireEvent.click(box());
    expect(onPatch.mock.calls).toEqual([[{ enable: { trackHistory: true, files: true, fieldHistory: false } }]]);
  });

  it('turning it back on removes the key rather than writing true, preserving sibling keys', () => {
    const onPatch = renderPanel({ ...baseDraft, enable: { fieldHistory: false, feeds: false } });
    fireEvent.click(box());
    expect(onPatch.mock.calls).toEqual([[{ enable: { feeds: false } }]]);
  });

  it('is labelled by its title, separate from Field change history', () => {
    renderPanel(baseDraft);
    expect(screen.getByLabelText(t('engine.studio.settings.capFieldHistory', 'en-US'))).toBe(box());
    expect(t('engine.studio.settings.capFieldHistory', 'en-US')).not.toBe(t('engine.studio.settings.capTrackHistory', 'en-US'));
  });
});
