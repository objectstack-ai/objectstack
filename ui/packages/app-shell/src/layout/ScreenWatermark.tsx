/**
 * The screen watermark: the name and account of the person at the keyboard,
 * and the time, repeated faintly over every signed-in page.
 *
 * The server decides. `session.screenWatermark` is on the
 * `GET /auth/get-session` answer only where the edition offers the feature and
 * the organization switched it on; without it this draws nothing. Whom it
 * names is the server's answer too, so it stays the administrator's name while
 * they impersonate someone.
 *
 * It lets a screenshot or a photo be traced. It is no protection against
 * someone who edits the page, and nothing may treat it as one.
 */

import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '@object-ui/auth';
import { usePhoneViewport } from '../hooks/usePhoneViewport.js';
import { screenWatermarkImage, screenWatermarkTime } from './screenWatermarkTile.js';

const MINUTE_MS = 60_000;

/** The current minute, as the mark prints it. */
function useCurrentMinute(): string {
  const [minute, setMinute] = useState(() => screenWatermarkTime(new Date()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setMinute(screenWatermarkTime(new Date()));
      timer = setTimeout(tick, MINUTE_MS - (Date.now() % MINUTE_MS));
    };
    tick();
    // A laptop that slept wakes with a stale minute on the page.
    const onVisible = () => {
      if (document.visibilityState === 'visible') setMinute(screenWatermarkTime(new Date()));
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return minute;
}

/**
 * Keep the layer above everything. Fullscreen elements and native modal
 * dialogs draw in the browser's top layer, over any z-index, and the last one
 * in is on top. A manual popover is in that layer too, so it goes in again
 * whenever one of them arrives. A browser without popovers keeps the z-index.
 */
function useTopLayer(ref: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const layer = ref.current;
    if (!layer || typeof layer.showPopover !== 'function') return;
    layer.setAttribute('popover', 'manual');
    const raise = () => {
      if (!layer.isConnected) return;
      if (layer.matches(':popover-open')) layer.hidePopover();
      layer.showPopover();
    };
    raise();
    document.addEventListener('fullscreenchange', raise);
    const dialogs = new MutationObserver((changes) => {
      const opened = ({ target }: MutationRecord) => target instanceof HTMLDialogElement && target.open;
      if (changes.some(opened)) raise();
    });
    dialogs.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['open'] });
    return () => {
      document.removeEventListener('fullscreenchange', raise);
      dialogs.disconnect();
    };
  }, [ref]);
}

function ScreenWatermarkLayer({ name, account }: { name?: string; account: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const phone = usePhoneViewport();
  const when = useCurrentMinute();
  useTopLayer(ref);

  const image = screenWatermarkImage({ who: name ? `${name}  ${account}` : account, when }, phone);
  return createPortal(
    <div
      ref={ref}
      aria-hidden="true"
      data-testid="screen-watermark"
      // The print stylesheet takes it off paper.
      data-print-hide=""
      style={{ '--screen-watermark': image } as CSSProperties}
      // The size, margin, border and background undo the browser's own popover box.
      className="pointer-events-none fixed inset-0 z-[2147483647] m-0 h-full max-h-none w-full max-w-none overflow-hidden border-0 bg-transparent bg-[image:var(--screen-watermark)] p-0"
    />,
    document.body,
  );
}

export function ScreenWatermark() {
  const { user, session } = useAuth();
  const mark = session?.screenWatermark;
  if (!user || !mark?.account) return null;
  return <ScreenWatermarkLayer name={mark.name} account={mark.account} />;
}
