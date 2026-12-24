// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A flow run paused with no screen to answer (a `wait`, an approval, a call
 * answered later) is told as waiting, never as completed (objectstack#44726).
 *
 * Both doors are driven from the wire body: the launch through
 * `launchConsoleFlow`, on the trigger route and on the action door, and the
 * resume through `FlowRunner`. The words are asked of the i18next instance, so
 * no pin holds the sentence itself.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createI18n, I18nProvider, transformSpecTranslations } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import type { TranslationData } from '@objectstack/spec/system';
// The source loads this on first use; its transform is paid here, not inside a case's window.
import '@objectstack/formula/eval-permissions';
import { FlowRunner, type ScreenFlowState } from '../FlowRunner';
import { launchConsoleFlow } from '../../utils/flowLaunch';

const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));
const dataChanged = vi.hoisted(() => vi.fn());
vi.mock('@object-ui/react', async (original) => ({
  ...(await original<typeof import('@object-ui/react')>()),
  notifyDataChanged: dataChanged,
}));

const FLOW = 'contract_renewal';
const SERVED_LABEL = 'Contract Renewal';
const ZH_CN: TranslationData = { flows: { [FLOW]: { label: '合同续签' } } };

/** The answer of a run parked on a `wait` node; a flow's own copy is never on it, and must not be read if it were. */
const WAITING = {
  success: true,
  data: { success: true, status: 'paused', runId: 'run-1', flowLabel: SERVED_LABEL, successMessage: 'Renewal finished' },
};

function i18nZh() {
  const instance = createI18n({ defaultLanguage: 'zh-CN', detectBrowserLanguage: false });
  instance.addResourceBundle('zh-CN', 'translation', transformSpecTranslations(ZH_CN as Record<string, unknown>), true, true);
  return instance;
}

const answering = (body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));

beforeEach(() => {
  for (const spy of [toasts.error, toasts.success, toasts.info, dataChanged]) spy.mockClear();
});

describe('a LAUNCH that waits before any screen (objectstack#44726)', () => {
  function launch(instance: ReturnType<typeof createI18n>, over: { objects?: unknown[]; refreshAfter?: boolean } = {}) {
    return launchConsoleFlow({
      fetch: answering(WAITING),
      baseUrl: '',
      action: {
        name: 'start_renewal', type: 'flow', target: FLOW,
        successMessage: 'Contract renewed', refreshAfter: over.refreshAfter,
      },
      objectName: 'crm_contract',
      recordId: 'c1',
      triggerParams: {},
      objects: over.objects ?? [],
      language: 'zh-CN',
      droppedFields: { t: instance.t as never, fieldLabel: (_o, _f, fallback) => fallback, dataSource: null },
    });
  }
  const DECLARED = [{ name: 'crm_contract', actions: [{ name: 'start_renewal', type: 'flow', target: FLOW }] }];

  it.each([['trigger', []], ['action', DECLARED]] as const)(
    'on the %s door: one information toast naming the flow in the user\'s language, no success copy',
    async (door, objects) => {
      const instance = i18nZh();
      const out = await launch(instance, { objects: [...objects] });
      expect(out.door).toBe(door);
      expect(toasts.info).toHaveBeenCalledTimes(1);
      expect(toasts.info.mock.calls[0][0]).toBe(instance.t('flowRunner.waiting', { flow: '合同续签' }));
      expect(toasts.success).not.toHaveBeenCalled();
      expect(toasts.error).not.toHaveBeenCalled();
    },
  );

  it('hands the runner a silent hand-off, opens nothing, and refreshes the host', async () => {
    const { judged } = await launch(i18nZh());
    expect(judged.result).toEqual({ success: true, silent: true, handedOff: true, reload: true });
    expect(judged.followUp).toBeUndefined();
    expect(judged.refresh).toBe(true);
  });

  it('keeps the action\'s `refreshAfter: false`', async () => {
    const { judged } = await launch(i18nZh(), { refreshAfter: false });
    expect(judged.refresh).toBe(false);
  });
});

describe('a RESUME that goes on into a wait (objectstack#44726)', () => {
  const PAUSED: ScreenFlowState = {
    flowName: FLOW,
    flowLabel: SERVED_LABEL,
    runId: 'run-1',
    screen: { nodeId: 'notice', title: 'Renewal started', fields: [{ name: 'note', label: 'Note', type: 'text' }] },
    actionSuccessMessage: 'Contract renewed',
  };

  it('closes through onComplete, refreshes, and says the flow is waiting', async () => {
    const instance = i18nZh();
    const onComplete = vi.fn();
    render(
      <I18nProvider instance={instance} persistLanguage={false}>
        <FlowRunner state={PAUSED} authFetch={answering(WAITING)} baseUrl="" onClose={vi.fn()} onComplete={onComplete} />
      </I18nProvider>,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: instance.t('common.submit') }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(toasts.info.mock.calls.map(([text]) => text)).toEqual([instance.t('flowRunner.waiting', { flow: '合同续签' })]);
    expect(toasts.success).not.toHaveBeenCalled();
    expect(dataChanged).toHaveBeenCalledWith({ objectName: '*' });
  });
});

describe('the waiting sentence in every language pack (objectstack#44726)', () => {
  const packs = Object.entries(builtInLocales) as [string, { flowRunner: { waiting?: string } }][];
  it.each(packs)('%s names the flow, in its own words', (code, pack) => {
    expect(pack.flowRunner.waiting).toContain('{{flow}}');
    if (code !== 'en') expect(pack.flowRunner.waiting).not.toBe(builtInLocales.en.flowRunner.waiting);
  });
});
