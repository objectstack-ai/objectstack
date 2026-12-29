/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A refusal's next step is on screen without a click (objectstack#40210).
 *
 * Cloud's 「创建组织」 dialog is refused by the unpaid-organization cap with a
 * producer-marked `userMessage` of two sentences: the limit, then the next
 * step (upgrade one Free organization to Team, or the address to write to).
 * `RefusalMessage` folded everything after the first sentence behind 更多, so
 * the step the refusal exists to offer was hidden. A marked text is written
 * for the person in full and is now shown whole; an unmarked diagnostic still
 * leads with one sentence (objectui#13332).
 *
 * Same seam as `useConsoleActionRuntime.paramRefusal-13161`: a real
 * `ActionRunner`, the console runtime's param handler, the real dialog.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import React from 'react';
import { ActionRunner, type ActionResult } from '@object-ui/core';

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'User', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => vi.fn(),
}));
// Partial mock, the sibling suites' shape: `@object-ui/components` reaches for
// `createSafeTranslation` at import time, so a total double breaks the graph.
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/i18n')>()),
  useObjectLabel: () => ({
    fieldLabel: (_o: any, _n: any, l: any) => l,
    fieldOptionLabel: (_o: any, _f: any, _v: any, l: any) => l,
    actionParamText: (_o: any, _a: any, _p: any, _attr: any, fallback: any) => fallback,
    actionParamOptionLabel: (_o: any, _a: any, _p: any, _v: any, fallback: any) => fallback,
    actionDescription: (_o: any, _a: any, fallback: any) => fallback,
    actionSubmitText: (_o: any, _a: any, fallback: any) => fallback,
    actionCancelText: (_o: any, _a: any, fallback: any) => fallback,
  }),
  useObjectTranslation: () => ({
    t: (key: string, options?: any) => String(options?.defaultValue ?? key),
  }),
}));
vi.mock('../useActionModal', () => ({
  useActionModal: () => ({
    modalHandler: vi.fn(async () => ({ success: true })),
    modalElement: null,
    closeModal: () => {},
    resolveModalTarget: vi.fn(async () => null),
  }),
}));
vi.mock('sonner', () => {
  const fn: any = vi.fn();
  fn.error = vi.fn();
  fn.success = vi.fn();
  return { toast: fn };
});

// Paid during collection, not inside a clocked case: the runtime reaches the
// permissions evaluator through a dynamic import (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import { useConsoleActionRuntime } from '../useConsoleActionRuntime';

import { apiActionRefusalResult } from '../../utils/flowResponse';
import { RefusalMessage } from '../../components/RefusalMessage';

const LIMIT = 'You already own 1 unpaid organization, the most an account can own.';
const STEP = 'Upgrade one of your Free organizations to Team to create another, or write to sales@example.com.';
const MARKED = `${LIMIT} ${STEP}`;

function Harness({ onReady }: { onReady: (fn: any) => void }) {
  const runtime = useConsoleActionRuntime({ dataSource: {}, objects: [] });
  const ready = React.useRef(false);
  if (!ready.current) {
    ready.current = true;
    onReady(runtime.paramCollectionHandler);
  }
  return <>{runtime.dialogs}</>;
}

async function refusedRun(answer: ActionResult) {
  let collect: any;
  render(<Harness onReady={(fn) => { collect = fn; }} />);
  const runner = new ActionRunner({});
  runner.setParamCollectionHandler(collect);
  runner.setToastHandler(vi.fn());
  runner.registerHandler('api', async (): Promise<ActionResult> => answer);
  await act(async () => {
    void runner.execute({
      type: 'api',
      target: '/api/v1/auth/organization/create',
      label: 'Create organization',
      params: [{ name: 'name', label: 'Organization name', type: 'text', required: true }],
    } as any);
  });
  fireEvent.change(await screen.findByLabelText(/Organization name/), { target: { value: 'Acme' } });
  fireEvent.click(screen.getByText('actionDialog.confirm'));
  return screen.findByTestId('action-param-refusal');
}

describe('a refusal\'s next step is shown without expanding (objectstack#40210)', () => {
  it('a producer-marked refusal is shown whole: the next step is on screen, no 更多', async () => {
    const alert = await refusedRun({ success: false, error: MARKED, userMessage: MARKED });
    expect(alert).toHaveTextContent(LIMIT);
    expect(alert).toHaveTextContent(STEP);
    expect(screen.queryByTestId('refusal-more')).toBeNull();
    // Still the dialog, still the typed name.
    expect(screen.getByLabelText(/Organization name/)).toHaveValue('Acme');
  });

  it('a mark beside a different diagnostic: the mark is shown, the diagnostic is not (objectstack#44049)', async () => {
    const alert = await refusedRun({ success: false, error: 'dep app.starter absent', userMessage: MARKED });
    expect(alert).toHaveTextContent(STEP);
    expect(alert).not.toHaveTextContent('dep app.starter absent');
    expect(screen.queryByTestId('refusal-more')).toBeNull();
  });

  it('an unmarked diagnostic of the same text still leads with one sentence (objectui#13332 unchanged)', async () => {
    const alert = await refusedRun({ success: false, error: MARKED });
    expect(alert).toHaveTextContent(LIMIT);
    expect(alert).not.toHaveTextContent(STEP);
    expect(screen.getByTestId('refusal-more')).toBeInTheDocument();
  });

  it('an authored errorMessage over a marked refusal is not the mark: it leads with one sentence', async () => {
    // The refusal as the endpoint answers it: a flow's authored `errorMessage`
    // beside a producer mark. The author's words win, and carry no mark.
    const answer = apiActionRefusalResult({ status: 400 }, {
      success: false,
      error: { code: 'FLOW_FAILED', message: 'diag', userMessage: MARKED, details: { errorMessage: `Could not create. ${STEP}` } },
    }, 'HTTP 400', 'en');
    const alert = await refusedRun(answer);
    expect(alert).toHaveTextContent('Could not create.');
    expect(screen.getByTestId('refusal-more')).toBeInTheDocument();
  });
});

describe('apiActionRefusalResult carries the mark beside the text', () => {
  it('a flat 403 body with `userMessage` (the unpaid-organization cap\'s shape)', () => {
    const r = apiActionRefusalResult({ status: 403 }, { code: 'UNPAID_ORGANIZATION_LIMIT_REACHED', message: MARKED, userMessage: MARKED, details: { next_step: 'upgrade_to_team' } }, 'HTTP 403', 'en');
    expect(r.error).toBe(MARKED);
    expect(r.userMessage).toBe(MARKED);
  });

  it('the ADR-0112 envelope with `error.userMessage`', () => {
    const r = apiActionRefusalResult({ status: 403 }, { success: false, error: { code: 'X', message: 'diag', userMessage: MARKED } }, 'HTTP 403', 'en');
    expect(r.userMessage).toBe(MARKED);
  });

  it('an unmarked body carries no mark', () => {
    const r = apiActionRefusalResult({ status: 400 }, { success: false, error: { code: 'X', message: 'diag. More diag.' } }, 'HTTP 400', 'en');
    expect('userMessage' in r).toBe(false);
  });
});

describe('RefusalMessage marked', () => {
  it('keeps the producer\'s line breaks and draws no disclosure', () => {
    render(<RefusalMessage text={`${LIMIT}\n${STEP}`} marked />);
    const el = screen.getByTestId('refusal-marked');
    expect(el.textContent).toBe(`${LIMIT}\n${STEP}`);
    expect(el.className).toContain('whitespace-pre-line');
    expect(screen.queryByTestId('refusal-more')).toBeNull();
  });
});
