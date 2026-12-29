/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40960 (ruling B) — an outcome the author toned is drawn in that
 * tone by the console, end to end: the real `ConsoleActionRuntimeProvider`,
 * its `ActionRunner` and its toast sink, with only the network, the router and
 * the toast library stubbed. The tone is style only, so an `error` outcome
 * keeps what a success toast carries (its duration), and an undeclared
 * outcome stays a success toast.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));

const authFetchSpy = vi.fn();
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'User', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => authFetchSpy,
}));

vi.mock('sonner', () => {
  const fn: any = vi.fn();
  fn.error = vi.fn();
  fn.success = vi.fn();
  fn.info = vi.fn();
  fn.warning = vi.fn();
  return { toast: fn };
});

import { toast } from 'sonner';
import { ConsoleActionRuntimeProvider } from '../useConsoleActionRuntime';
import { I18nProvider, useAction } from '@object-ui/react';

const OBJECT = 'sys_webhook';
const DECLARED = {
  name: 'send_test',
  label: 'Send Test',
  type: 'script',
  target: 'send_test',
  toast: { duration: 9000 },
  outcomeMessages: {
    delivered: 'Test delivered.',
    not_delivered: 'Test not delivered. Reason: {{ result.error }}',
    sending: 'Test sent, no answer yet.',
  },
  outcomeSeverity: { not_delivered: 'error', sending: 'info' },
};

function answered(data: Record<string, unknown>) {
  return { ok: true, status: 200, json: async () => ({ success: true, data }) };
}

beforeEach(() => {
  authFetchSpy.mockReset();
  for (const k of ['error', 'success', 'info', 'warning']) (toast as any)[k].mockClear();
});

async function click(declared: Record<string, unknown>) {
  const objects = [{ name: OBJECT, label: 'Webhook', fields: {}, actions: [declared] }];
  let result: any;
  function Probe() {
    const { execute } = useAction();
    return (
      <button onClick={() => {
        void execute({ ...declared, params: { _rowRecord: { id: 'wh-1' } } } as any).then((r) => { result = r; });
      }}>
        run
      </button>
    );
  }
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <ConsoleActionRuntimeProvider dataSource={{}} objects={objects} objectName={OBJECT}>
        <Probe />
      </ConsoleActionRuntimeProvider>
    </I18nProvider>,
  );
  fireEvent.click(screen.getByText('run'));
  await waitFor(() => expect(result).toBeDefined());
  return result;
}

describe('objectstack#40960 — the console draws the tone declared per outcome', () => {
  it('a `not_delivered` answer is an error toast with its own sentence, and the run is still a success', async () => {
    authFetchSpy.mockResolvedValueOnce(answered({ outcome: 'not_delivered', error: 'HTTP 500' }));
    const result = await click(DECLARED);
    expect(result.success).toBe(true);
    expect((toast as any).success).not.toHaveBeenCalled();
    expect((toast as any).error).toHaveBeenCalledTimes(1);
    const [message, options] = (toast as any).error.mock.calls[0];
    expect(message).toBe('Test not delivered. Reason: HTTP 500');
    // Style only: what the success toast carries (here its duration) is kept.
    expect(options?.duration).toBe(9000);
  });

  it('a `sending` answer is an info toast', async () => {
    authFetchSpy.mockResolvedValueOnce(answered({ outcome: 'sending' }));
    await click(DECLARED);
    expect((toast as any).info).toHaveBeenCalledTimes(1);
    expect((toast as any).info.mock.calls[0][0]).toBe('Test sent, no answer yet.');
    expect((toast as any).success).not.toHaveBeenCalled();
  });

  it('an outcome the map leaves out stays a success toast', async () => {
    authFetchSpy.mockResolvedValueOnce(answered({ outcome: 'delivered' }));
    await click(DECLARED);
    expect((toast as any).success).toHaveBeenCalledTimes(1);
    expect((toast as any).success.mock.calls[0][0]).toBe('Test delivered.');
    expect((toast as any).error).not.toHaveBeenCalled();
  });
});
