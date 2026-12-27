/**
 * The screen watermark: drawn exactly when the server puts it on the session,
 * with the text the server chose, out of the way of the page.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { AuthProvider } from '@object-ui/auth';
import type { AuthClient, AuthClientSession } from '@object-ui/auth';
import { ScreenWatermark } from '../ScreenWatermark';
import { screenWatermarkSvg, screenWatermarkTime } from '../screenWatermarkTile';

const USER = { id: 'usr_1', name: 'Dave', email: 'dave@example.com' };

function mount(session: Partial<AuthClientSession> | null) {
  const client = {
    getSession: vi.fn(async () => (session ? { user: USER, session: { token: 't', ...session } } : null)),
    listOrganizations: vi.fn(async () => []),
    getActiveOrganization: vi.fn(async () => null),
    getConfig: vi.fn(async () => ({})),
  } as unknown as AuthClient;
  const view = render(
    <AuthProvider authUrl="/api/v1/auth" client={client}>
      <ScreenWatermark />
      <p>page</p>
    </AuthProvider>,
  );
  return { client, view };
}

/** The SVG document the layer paints. */
const painted = (layer: HTMLElement) =>
  decodeURIComponent(layer.style.getPropertyValue('--screen-watermark').replace(/^url\("data:image\/svg\+xml,|"\)$/g, ''));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('ScreenWatermark', () => {
  it('draws nothing for a session without the server\'s mark, or without a session', async () => {
    for (const session of [{}, null]) {
      const { client } = mount(session);
      await waitFor(() => expect(client.getSession).toHaveBeenCalled());
      await act(async () => {});
      expect(screen.queryByTestId('screen-watermark')).toBeNull();
      cleanup();
    }
  });

  it('draws the server\'s name and account, not the signed-in user\'s', async () => {
    mount({ impersonatedBy: 'usr_admin', screenWatermark: { name: '李总', account: '139****1111' } });
    const svg = painted(await screen.findByTestId('screen-watermark'));
    expect(svg).toContain('李总  139****1111');
    expect(svg).not.toContain('Dave');
  });

  it('draws the account alone for a person without a name', async () => {
    mount({ screenWatermark: { account: '138****5678' } });
    expect(painted(await screen.findByTestId('screen-watermark'))).toContain('<text>138****5678</text>');
  });

  it('takes no clicks, is silent to screen readers, stays off paper and sits outside the page tree', async () => {
    const { view } = mount({ screenWatermark: { account: 'a@example.com' } });
    const layer = await screen.findByTestId('screen-watermark');
    expect(layer.className).toContain('pointer-events-none');
    expect(layer.getAttribute('aria-hidden')).toBe('true');
    expect(layer.hasAttribute('data-print-hide')).toBe(true);
    expect(layer.parentElement).toBe(document.body);
    expect(view.container.contains(layer)).toBe(false);
  });

  it('goes back on top when a native dialog opens', async () => {
    const show = vi.fn();
    Object.assign(HTMLElement.prototype, { showPopover: show, hidePopover: vi.fn() });
    const matches = vi.spyOn(HTMLElement.prototype, 'matches').mockReturnValue(false);
    const dialog = document.createElement('dialog');
    document.body.append(dialog);
    try {
      mount({ screenWatermark: { account: 'a@example.com' } });
      const layer = await screen.findByTestId('screen-watermark');
      await waitFor(() => expect(show).toHaveBeenCalledTimes(1));
      expect(layer.getAttribute('popover')).toBe('manual');
      await act(async () => { dialog.setAttribute('open', ''); });
      await waitFor(() => expect(show).toHaveBeenCalledTimes(2));
    } finally {
      dialog.remove();
      matches.mockRestore();
      Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
      Reflect.deleteProperty(HTMLElement.prototype, 'hidePopover');
    }
  });
});

describe('the watermark tile', () => {
  const when = '2026-12-27 09:41';
  const parse = (svg: string) => new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;

  it('is a 310 by 180 mark on a desktop and 240 by 150 on a phone, two staggered rows a tile', () => {
    const who = '王敏  wang@example.com';
    const desktop = parse(screenWatermarkSvg({ who, when }, false));
    expect([desktop.getAttribute('width'), desktop.getAttribute('height')]).toEqual(['310', '360']);
    const phone = parse(screenWatermarkSvg({ who, when }, true));
    expect([phone.getAttribute('width'), phone.getAttribute('height')]).toEqual(['240', '300']);
  });

  it('gives a long account a larger cell and prints it whole', () => {
    const who = 'Maximiliane Oberhuber  maximiliane.oberhuber-lindqvist@subsidiary.example.com';
    const svg = screenWatermarkSvg({ who, when }, false);
    expect(Number(parse(svg).getAttribute('width'))).toBeGreaterThan(600);
    expect(svg).toContain(who);
  });

  it('prints markup and control characters in a name as text', () => {
    const svg = screenWatermarkSvg({ who: `</text><script>"A&B"\u0007 \ud800`, when }, false);
    expect(svg).toContain('&lt;/text&gt;&lt;script&gt;&quot;A&amp;B&quot;');
    for (const raw of ['<script', '\u0007', '\ud800']) expect(svg).not.toContain(raw);
    expect(() => encodeURIComponent(svg)).not.toThrow();
  });

  it('writes the time as digits', () => {
    expect(screenWatermarkTime(new Date(2026, 0, 5, 9, 4))).toBe('2026-01-05 09:04');
  });
});
