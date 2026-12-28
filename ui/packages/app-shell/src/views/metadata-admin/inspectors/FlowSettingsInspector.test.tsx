// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45022 — the flow's Run as setting. It was a read-only item in the
 * flow's header, and a builder changed it only by typing `runAs` in Source.
 *
 * Save and reload through Studio are pinned on the pillar's own harness,
 * `AutomationsPillar.saveCancel-36511`, and where it shows on
 * `AutomationsPillar.nodeAside-12488`.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { FlowSchema } from '@objectstack/spec/automation';

import { FlowSettingsInspector } from './FlowSettingsInspector';
import { DraftVerdictContext, type ServerDiagnostics } from '../draftVerdict';
import { t } from '../i18n';

afterEach(cleanup);

const FLOW = {
  name: 'purchase_approval',
  label: 'Purchase approval',
  type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'end' }],
};

function mount(
  draft: Record<string, unknown>,
  { locale = 'en', readOnly = false, readOnlyReason, verdict }: {
    locale?: 'en' | 'zh';
    readOnly?: boolean;
    readOnlyReason?: string;
    verdict?: ServerDiagnostics;
  } = {},
) {
  const onPatch = vi.fn();
  render(
    <DraftVerdictContext.Provider value={verdict}>
      <FlowSettingsInspector
        draft={draft}
        onPatch={onPatch}
        label={FLOW.label}
        readOnly={readOnly}
        readOnlyReason={readOnlyReason}
        locale={locale}
      />
    </DraftVerdictContext.Provider>,
  );
  return onPatch;
}

const control = (locale: 'en' | 'zh' = 'en') =>
  screen.getByRole('combobox', { name: t('engine.flowPreview.pill.runAs', locale) });

function optionNames(locale: 'en' | 'zh' = 'en'): string[] {
  fireEvent.keyDown(control(locale), { key: 'ArrowDown' });
  return screen.getAllByRole('option').map((o) => o.textContent ?? '');
}

describe('the flow’s Run as setting (objectstack#45022)', () => {
  it('offers exactly the values the schema accepts, and picking one patches `runAs` alone', () => {
    // Every offered value parses, and the roster is as long as the schema's own.
    const accepted = ['user', 'system', 'owner', 'automation'].filter(
      (runAs) => FlowSchema.safeParse({ ...FLOW, runAs }).success,
    );
    expect(accepted).toEqual(['user', 'system']);

    const onPatch = mount(FLOW);
    expect(optionNames()).toEqual(['User', 'System']);
    fireEvent.click(screen.getByRole('option', { name: 'System' }));
    expect(onPatch.mock.calls).toEqual([[{ runAs: 'system' }]]);
  });

  it('switches back to User', () => {
    const onPatch = mount({ ...FLOW, runAs: 'system' });
    optionNames();
    fireEvent.click(screen.getByRole('option', { name: 'User' }));
    expect(onPatch.mock.calls).toEqual([[{ runAs: 'user' }]]);
  });

  it('a flow that names none shows the schema’s default', () => {
    expect((FlowSchema.parse(FLOW) as { runAs?: string }).runAs).toBe('user');
    mount(FLOW);
    expect(control()).toHaveTextContent('User');
  });

  it.each(['en', 'zh'] as const)('says what the chosen value means (%s)', (locale) => {
    mount(FLOW, { locale });
    expect(screen.getByTestId('flow-run-as-help')).toHaveTextContent(t('engine.inspector.flow.runAs.userHelp', locale));
    cleanup();
    mount({ ...FLOW, runAs: 'system' }, { locale });
    expect(control(locale)).toHaveTextContent(t('engine.inspector.flow.runAs.system', locale));
    expect(screen.getByTestId('flow-run-as-help')).toHaveTextContent(t('engine.inspector.flow.runAs.systemHelp', locale));
  });

  it('a stored value the schema does not know is shown, flagged, with no meaning claimed for it', () => {
    mount({ ...FLOW, runAs: 'owner' });
    expect(control()).toHaveTextContent('owner (not found)');
    expect(screen.queryByTestId('flow-run-as-help')).toBeNull();
  });

  it('shows the server’s refusal of the value under the control', () => {
    const message = 'An anonymous endpoint triggers this flow.';
    mount({ ...FLOW, runAs: 'system' }, { verdict: { valid: false, errors: [{ path: 'runAs', message }] } });
    expect(within(screen.getByTestId('flow-run-as')).getByRole('alert')).toHaveTextContent(message);
  });

  it('is disabled with the host’s reason on a read-only flow', () => {
    mount(FLOW, { readOnly: true, readOnlyReason: 'Read-only package' });
    expect(control()).toBeDisabled();
    expect(screen.getByTestId('flow-settings-readonly')).toHaveAccessibleDescription('Read-only package');
  });
});

describe('a flow saved with the former “Continue” (objectstack#45767)', () => {
  const STORED = { ...FLOW, errorHandling: { strategy: 'continue', maxRetries: 0 } };
  const answer = (key: 'goOn' | 'stop', locale: 'en' | 'zh' = 'en') =>
    screen.getByRole('button', { name: t(`engine.inspector.flow.formerContinue.${key}`, locale) });

  it('is told that it has been stopping, and picks one of two values the schema accepts', () => {
    expect(FlowSchema.safeParse(STORED).success).toBe(false);
    for (const locale of ['en', 'zh'] as const) {
      for (const [key, strategy] of [['goOn', 'continue_on_error'], ['stop', 'fail']] as const) {
        const onPatch = mount(STORED, { locale });
        expect(screen.getByTestId('flow-former-continue')).toHaveTextContent(t('engine.inspector.flow.formerContinue.notice', locale));
        fireEvent.click(answer(key, locale));
        const patch = { errorHandling: { strategy, maxRetries: 0 } };
        expect(onPatch.mock.calls).toEqual([[patch]]);
        expect(FlowSchema.safeParse({ ...FLOW, ...patch }).success).toBe(true);
        cleanup();
      }
    }
  });

  it('cannot pick on a read-only flow', () => {
    mount(STORED, { readOnly: true, readOnlyReason: 'Read-only package' });
    expect(answer('goOn')).toBeDisabled();
    expect(answer('stop')).toBeDisabled();
  });

  it.each([undefined, { strategy: 'fail' }, { strategy: 'retry', maxRetries: 1 }, { strategy: 'continue_on_error' }])(
    'no notice on any other setting (%o)',
    (errorHandling) => {
      mount({ ...FLOW, errorHandling });
      expect(screen.queryByTestId('flow-former-continue')).toBeNull();
    },
  );
});
