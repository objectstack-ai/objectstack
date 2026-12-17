/**
 * element:button — action onClick.
 *
 * A standalone-page button was inert: the renderer ignored its action/events,
 * so a metadata-defined "Upgrade" CTA could not navigate or invoke a route.
 * These tests cover the new `properties.action` wiring (executed via the shared
 * ActionRunner) plus the back-compat path (no action → inert, no crash).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import type { ActionDef, ActionResult, ParamCollectionHandler } from '@object-ui/core';
import { ActionProvider } from '@object-ui/react';
import '../renderers/basic/elements';

function ElementButton({ schema }: { schema: any }) {
  const C = ComponentRegistry.get('element:button');
  if (!C) throw new Error('element:button not registered');
  // eslint-disable-next-line react-hooks/static-components -- ComponentRegistry.get returns a registered component (stable), not one created during render
  return <C schema={schema} />;
}

describe('element:button — action onClick', () => {
  it('executes a navigation action on click (drives the navigation handler)', async () => {
    const onNavigate = vi.fn();
    render(
      <ActionProvider onNavigate={onNavigate}>
        <ElementButton
          schema={{
            type: 'element:button',
            properties: {
              label: 'Upgrade',
              action: { type: 'navigation', to: '/apps/cloud_control/sys_environment' },
            },
          }}
        />
      </ActionProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Upgrade/i }));
    await waitFor(() =>
      expect(onNavigate).toHaveBeenCalledWith(
        '/apps/cloud_control/sys_environment',
        expect.anything(),
      ),
    );
  });

  it('renders inert without an action — no onClick, no crash (back-compat)', () => {
    render(
      <ElementButton schema={{ type: 'element:button', properties: { label: 'Static' } }} />,
    );
    const btn = screen.getByRole('button', { name: /Static/i });
    expect(btn).toBeTruthy();
    // Must not throw even with no ActionProvider mounted.
    fireEvent.click(btn);
  });

  it('renders as type=button so it never submits a surrounding form', () => {
    render(
      <ElementButton schema={{ type: 'element:button', properties: { label: 'Safe' } }} />,
    );
    expect(screen.getByRole('button', { name: /Safe/i }).getAttribute('type')).toBe('button');
  });
});

// The button's busy face (disabled) is drawn only while its request is out,
// not while a param dialog waits on the person before anything is sent. A
// second press while the run is in flight still dispatches nothing (the shape
// `action:button` has; see
// `renderers/action/__tests__/action-result-dialog-loading.test.tsx`). An
// inline action declares no `resultDialog` (the spec's `InlineActionSchema`
// does not pick it, and this button does not forward it), so no result
// dialog can open behind this face: the face ends when the run settles.
describe('element:button — the busy face is drawn only while the request is out', () => {
  const PARAMS = [{ name: 'name', label: 'Name', type: 'text', required: true }];

  let close: (values: Record<string, unknown> | null) => void;
  let paramDialog: ReturnType<typeof vi.fn<ParamCollectionHandler>>;
  let script: ReturnType<typeof vi.fn<(action: ActionDef) => Promise<ActionResult>>>;
  beforeEach(() => {
    paramDialog = vi.fn<ParamCollectionHandler>(
      () => new Promise<Record<string, any> | null>((resolve) => { close = resolve; }),
    );
    script = vi.fn(async () => ({ success: true }));
  });

  function mountAndPress(action: Record<string, unknown>) {
    render(
      <ActionProvider handlers={{ script }} onParamCollection={paramDialog} onToast={vi.fn()}>
        <ElementButton
          schema={{
            type: 'element:button',
            properties: { label: 'Create key', action: { type: 'script', name: 'create_api_key', ...action } },
          }}
        />
      </ActionProvider>,
    );
    const button = screen.getByRole('button', { name: 'Create key' }) as HTMLButtonElement;
    fireEvent.click(button);
    return button;
  }

  it('control: busy while a request is pending', async () => {
    let answer!: (result: ActionResult) => void;
    script.mockImplementation(() => new Promise<ActionResult>((resolve) => { answer = resolve; }));
    const button = mountAndPress({});
    await waitFor(() => expect(script).toHaveBeenCalledTimes(1));
    expect(button.disabled, 'not busy while its request is pending').toBe(true);
    await act(async () => { answer({ success: true }); });
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it('is not busy while the param dialog is open', async () => {
    const button = mountAndPress({ params: PARAMS });
    await waitFor(() => expect(paramDialog).toHaveBeenCalledTimes(1));
    expect(script).not.toHaveBeenCalled();
    await waitFor(() => expect(button.disabled, 'busy behind the open param dialog').toBe(false));
    await act(async () => { close(null); });
  });

  it('is busy once the collected values go out, and idle again at the answer', async () => {
    let answer!: (result: ActionResult) => void;
    script.mockImplementation(() => new Promise<ActionResult>((resolve) => { answer = resolve; }));
    const button = mountAndPress({ params: PARAMS });
    await waitFor(() => expect(paramDialog).toHaveBeenCalledTimes(1));

    await act(async () => { close({ name: 'ci' }); });
    await waitFor(() => expect(script).toHaveBeenCalledTimes(1));
    expect(script.mock.calls[0][0].params).toEqual(expect.objectContaining({ name: 'ci' }));
    expect(button.disabled, 'not busy while the collected values are in flight').toBe(true);

    await act(async () => { answer({ success: true }); });
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it('a cancelled param dialog leaves the face idle', async () => {
    const button = mountAndPress({ params: PARAMS });
    await waitFor(() => expect(paramDialog).toHaveBeenCalledTimes(1));
    await act(async () => { close(null); });
    expect(script).not.toHaveBeenCalled();
    expect(button.disabled).toBe(false);
  });

  it('a second press while the param dialog is open does not dispatch again', async () => {
    const button = mountAndPress({ params: PARAMS });
    await waitFor(() => expect(paramDialog).toHaveBeenCalledTimes(1));

    fireEvent.click(button);
    await act(async () => {});
    expect(paramDialog, 'a second param dialog opened while the first was open').toHaveBeenCalledTimes(1);

    // Released once the dialog is cancelled: a press opens it again.
    await act(async () => { close(null); });
    fireEvent.click(button);
    await waitFor(() => expect(paramDialog).toHaveBeenCalledTimes(2));
    await act(async () => { close(null); });
  });
});
