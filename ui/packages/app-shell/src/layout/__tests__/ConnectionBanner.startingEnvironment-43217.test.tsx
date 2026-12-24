/**
 * objectstack#43217 — the one place that says an open page is waiting for its
 * environment. Rendered with the real English pack and a stand-in adapter that
 * has the two members the banner reads.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { AdapterCtx, subscribeDataChanges } from '@object-ui/react';
import type { ConnectionState } from '@object-ui/data-objectstack';
import { subscribeMetadataRefresh } from '../../assistant/assistantBus';
import { ROUTE_SLOW_LOAD_MS } from '../../skeletons/RouteSlowLoadLine';
import { ConnectionBanner } from '../ConnectionBanner';

const WAKING = /Waking up your system/;
const UNREACHABLE = 'The system cannot be reached right now';

function banner(state: ConnectionState, adapter: object | null = null, startingOnly = false, offlineInBar = false) {
  return (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <AdapterCtx.Provider value={adapter as never}>
        <ConnectionBanner state={state} startingOnly={startingOnly} offlineInBar={offlineInBar} />
      </AdapterCtx.Provider>
    </I18nProvider>
  );
}

const notice = () => screen.queryByTestId('console-connection-banner');
const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe('ConnectionBanner over a starting environment (objectstack#43217)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('says the environment is waking once the wait passes the slow-load threshold, not before', () => {
    const { rerender } = render(banner('waking'));
    pass(ROUTE_SLOW_LOAD_MS - 1);
    expect(notice()).toBeNull();
    pass(1);
    expect(notice()).toHaveTextContent(WAKING);

    rerender(banner('connected'));
    expect(notice()).toBeNull();
    // A second wait is counted from its own start.
    rerender(banner('waking'));
    expect(notice()).toBeNull();
  });

  it('past the budget says it cannot be reached, with Retry and the code behind Details', () => {
    render(banner('error', { getEnvironmentStartFailure: () => ({ code: 'SERVICE_UNAVAILABLE' }) }));
    expect(notice()).toHaveTextContent(UNREACHABLE);
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    const details = screen.getByTestId('console-connection-banner-details');
    expect(details).not.toHaveAttribute('open');
    expect(details).toHaveTextContent('SERVICE_UNAVAILABLE');
  });

  it('a server that named no code gets no Details', () => {
    render(banner('error', { getEnvironmentStartFailure: () => ({}) }));
    expect(notice()).toHaveTextContent(UNREACHABLE);
    expect(screen.queryByTestId('console-connection-banner-details')).toBeNull();
  });

  it.each([
    [true, 1],
    [false, 0],
  ])('Retry says at once that it waits; views and metadata are read again only when the environment answered (%s)', async (answered, reads) => {
    let settle: (answered: boolean) => void = () => {};
    const adapter = {
      getEnvironmentStartFailure: () => ({ code: 'SERVICE_UNAVAILABLE' }),
      retryEnvironment: vi.fn(() => new Promise<boolean>((resolve) => (settle = resolve))),
    };
    const changed = vi.fn();
    const unsubscribe = subscribeDataChanges(changed);
    // objectstack#44285 — what reads metadata follows this pulse, not a data change.
    const refreshed = vi.fn();
    const unsubscribeRefresh = subscribeMetadataRefresh(refreshed);
    const { rerender } = render(banner('error', adapter));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    rerender(banner('waking', adapter));
    expect(notice()).toHaveTextContent(WAKING);
    expect(changed).not.toHaveBeenCalled();
    expect(refreshed).not.toHaveBeenCalled();

    await act(async () => settle(answered));
    expect(adapter.retryEnvironment).toHaveBeenCalledTimes(1);
    expect(changed.mock.calls).toEqual(Array(reads).fill([{ objectName: '*' }]));
    expect(refreshed).toHaveBeenCalledTimes(reads);
    unsubscribe();
    unsubscribeRefresh();
  });

  it('control: any other error keeps its label', () => {
    render(banner('error', { getEnvironmentStartFailure: () => undefined }));
    expect(notice()).toHaveTextContent('Connection Error');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('on a phone it speaks for the starting environment only', () => {
    const { rerender } = render(banner('reconnecting', null, true));
    expect(notice()).toBeNull();
    rerender(banner('error', null, true));
    expect(notice()).toBeNull();
    rerender(banner('error', { getEnvironmentStartFailure: () => ({}) }, true));
    expect(notice()).toHaveTextContent(UNREACHABLE);
    rerender(banner('waking', null, true));
    pass(ROUTE_SLOW_LOAD_MS);
    expect(notice()).toHaveTextContent(WAKING);
  });

  it('offline is named once: not here where the host\'s bar has the chip (objectstack#44284)', () => {
    const online = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    const { rerender } = render(banner('reconnecting'));
    expect(notice()).toHaveTextContent('Offline');
    rerender(banner('reconnecting', null, false, true));
    expect(notice()).toBeNull();
    online.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event('online')));
    expect(notice()).toHaveTextContent('Reconnecting…');
  });
});
