// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46635: on a read-only package the object's Settings and Actions
 * tabs say why their controls are disabled, on hover and to a keyboard or
 * screen-reader user, as the Validations tab does.
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { t } from '../metadata-admin/i18n';
import { registerMetadataDefaultInspector } from '../metadata-admin/default-inspector-registry';
import { ObjectActionsPanel } from './ObjectActionsPanel';
import { ObjectSettingsPanel } from './ObjectSettingsPanel';

const REASON = t('engine.studio.pkg.readonlyHint', 'en-US');

registerMetadataDefaultInspector('action', ({ name, readOnly }: { name: string; readOnly?: boolean }) => (
  <input aria-label="Action name" defaultValue={name} disabled={readOnly} />
));

const DRAFT = {
  name: 'task',
  fields: { name: { type: 'text', label: 'Name' } },
  actions: [{ name: 'close_task', label: 'Close task', type: 'script' }],
};

const PANELS = {
  Settings: (disabled: boolean) => (
    <ObjectSettingsPanel name="task" draft={DRAFT} onPatch={vi.fn()} locale="en-US" disabled={disabled} />
  ),
  Actions: (disabled: boolean) => <ObjectActionsPanel draft={DRAFT} onPatch={vi.fn()} disabled={disabled} />,
};

const show = (panel: keyof typeof PANELS, disabled: boolean) =>
  render(<MemoryRouter>{PANELS[panel](disabled)}</MemoryRouter>).container;

const disabledControls = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>('input, select, textarea, button, [role="combobox"]')).filter(
    (el) => (el as HTMLInputElement).disabled,
  );

afterEach(cleanup);

describe.each([
  ['Settings', 'Settings'],
  ['Actions', 'Close task'],
] as const)('the %s tab of a read-only package (objectstack#46635)', (panel, label) => {
  it('every disabled control sits in a body described by the reason', () => {
    const root = show(panel, true);
    const body = screen.getByRole('group', { name: label });
    expect(body).toHaveAccessibleDescription(REASON);
    const controls = disabledControls(root);
    expect(controls.length).toBeGreaterThan(0);
    for (const control of controls) expect(body).toContainElement(control);
  });

  it('the tooltip gives the reason on hover, and Tab reaches the body', async () => {
    const user = userEvent.setup();
    show(panel, true);
    const body = screen.getByRole('group', { name: label });
    await user.hover(body);
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(REASON));
    expect(body).toHaveAttribute('tabindex', '0');
  });

  it('a writable package gives no reason', () => {
    const root = show(panel, false);
    expect(root.querySelector('[data-disabled-reason]')).toBeNull();
    expect(within(root).queryByText(REASON)).toBeNull();
  });
});
