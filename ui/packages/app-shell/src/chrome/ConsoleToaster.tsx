/**
 * ConsoleToaster
 *
 * Sonner Toaster configured for the console app. Uses the local ThemeProvider
 * instead of next-themes to resolve the current color scheme.
 * @module
 */

import { useEffect, useState } from 'react';
import { Toaster as Sonner } from 'sonner';
import { CircleCheck, Info, LoaderCircle, OctagonX, TriangleAlert } from 'lucide-react';
import { useTheme } from './ThemeProvider.js';
import { useObjectTranslation } from '@object-ui/i18n';

type ToasterProps = React.ComponentProps<typeof Sonner>;

/**
 * objectui#13340 — with no drawer open, the toaster sits top-centre, just
 * below the console's top bar.
 *
 * The top-right corner was not free: every page header puts its actions there
 * (a list's New and Import, a record's Edit and its header actions, a
 * dashboard's controls). At 1440×900 a toast at sonner's default top-right
 * offset covered New and Import for its whole 4s life, so the button the user
 * needed next could not be clicked. Bottom-right stays out (objectui#7482: the
 * assistant's FAB and composer). Top-centre is the strip nothing interactive
 * uses: page headers put their title on the left and their actions on the
 * right. The offset clears the top bar (`AppShell`'s `h-12` header), whose
 * centre holds the global search. One anchor for every page, so no page needs
 * to know where the toaster is.
 */
const APP_HEADER_HEIGHT = 48; // `AppShell`'s sticky `<header>`, `h-12`
const APP_HEADER_GAP = 8;
const DEFAULT_OFFSET: ToasterProps['offset'] = { top: APP_HEADER_HEIGHT + APP_HEADER_GAP };

/**
 * objectstack#42236 — on a phone, with no drawer open, the toaster sits at the
 * bottom, just above the phone's bottom bar.
 *
 * Below sonner's 600px breakpoint a toast spans the screen, and its top-centre
 * anchor sat 16px from the top: over the phone's top bar and the page's title
 * right under it, so a refusal raised on a record hid the record's name for its
 * whole life. The bottom is the phone's own place for a message: the bar there
 * holds the actions a refusal answers (a record's action bar, `pt-3` + a 44px
 * button + `pb-[max(env(safe-area-inset-bottom),0.75rem)]` + its border, 69px
 * with no inset; the app's nav bar, 3.5rem plus the inset), and the offset
 * clears the taller of them with 11px to spare, so the toast lands above the
 * button that raised it and never on it. There is no hover on a touch screen,
 * so objectui#7482's paused timer does not apply. From 600px up nothing
 * changes: top-centre under the top bar.
 */
const PHONE_TOASTER_QUERY = '(max-width: 600px)'; // sonner's mobile breakpoint
const PHONE_OFFSET: ToasterProps['mobileOffset'] = { bottom: 'calc(5rem + env(safe-area-inset-bottom))' };

/** Is the window inside sonner's phone layout right now? Read synchronously, so the first toast is placed right. */
function usePhoneToaster(): boolean {
  const query = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(PHONE_TOASTER_QUERY).matches;
  const [phone, setPhone] = useState<boolean>(query);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(PHONE_TOASTER_QUERY);
    const onChange = () => setPhone(mql.matches);
    mql.addEventListener('change', onChange);
    onChange();
    return () => mql.removeEventListener('change', onChange);
  }, []);
  return phone;
}

/**
 * objectui#11685 — the toaster steps clear of an open right-edge drawer.
 *
 * While a right-side drawer is open the toaster goes back to the `top-right`
 * corner and is offset from there, because that corner is also where every
 * right-side drawer puts its chrome: the record drawer's expand and close
 * buttons and its title, the record's own header with its Approve-style
 * actions under it. A success toast raised while one is open, which is exactly
 * what creating a record or running a record action does, would otherwise land
 * on top of all of them. The offset:
 *
 * - When the strip of page left of the drawer is wide enough for a toast, the
 *   toaster moves into that strip, to the drawer's left edge. The strip is
 *   under the drawer's modal overlay, so nothing interactive lives there, and
 *   no part of the drawer is covered.
 * - Otherwise (a phone, or a drawer nearly as wide as the window) it drops
 *   below the drawer's header, the block that carries the dialog's title and
 *   its controls, and below the first row of controls under that header
 *   (objectstack#26418). In the record drawer that row is the record's own
 *   header: Edit, the header actions and the ⋯ menu. Clearing only the
 *   drawer's header put a 1024px window's toast straight onto Edit, the button
 *   a user reaches for right after creating a record.
 *
 * The row is measured, not assumed: the drawer's topmost visible control
 * outside its header, widened by every control that overlaps it vertically
 * (a title's star and copy buttons beside a taller Edit). Measuring keeps the
 * offset right for any drawer content, without a pixel taken from one page.
 * A first control in the drawer's lower half is body or footer content, not a
 * header row, and dropping below it would push the toast off the window, so
 * then only the header counts. Not the drawer's bottom-right corner instead:
 * that is where the record's inline-edit Save / Cancel bar sticks
 * (`InlineEditSaveBar`), and a failed save raises its toast exactly while that
 * bar is up.
 *
 * "A right-edge drawer" is read off the DOM, not off a prop: an open Radix
 * dialog (`role="dialog"`, `data-state="open"`) laid out fixed against the
 * top, right and bottom edges, or floating up to 16px off them. Every `side="right"` sheet in the console
 * matches, the record drawer included; popovers, centred dialogs, left and
 * bottom sheets do not. In a right-to-left page those sheets open from the left,
 * and everything here is mirrored (objectstack#45420). Its header is the dialog's top-level block that holds
 * its `aria-labelledby` title. Sizes are layout sizes (`offsetWidth`,
 * `offsetTop`), so the drawer's slide-in transform does not skew them, and a
 * control's `offsetTop` is where it sits with the drawer scrolled to the top:
 * a toast raised mid-scroll still clears the row once the user scrolls back.
 */
const VIEWPORT_GAP = 24; // sonner's VIEWPORT_OFFSET
const MOBILE_VIEWPORT_GAP = 16; // sonner's MOBILE_VIEWPORT_OFFSET
const TOAST_WIDTH = 356; // sonner's TOAST_WIDTH

interface DialogClearance {
  position: ToasterProps['position'];
  offset: ToasterProps['offset'];
  mobileOffset: ToasterProps['mobileOffset'];
}

/** The side a drawer opens from by default: the end of the page, left in a right-to-left one. */
const endSide = (): 'left' | 'right' => (document.documentElement.dir === 'rtl' ? 'left' : 'right');

/** The open dialogs laid out against the window, in the order they were opened (Radix appends each to `<body>`). */
function openDialogs(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]'),
  ).filter((el) => window.getComputedStyle(el).position === 'fixed');
}

function isEndDrawer(el: HTMLElement): boolean {
  const end = endSide();
  const style = window.getComputedStyle(el);
  return [style.top, style[end], style.bottom].every((edge) => parseFloat(edge) <= 16);
}

function headerOf(drawer: HTMLElement): HTMLElement | null {
  const titleId = drawer.getAttribute('aria-labelledby');
  const title = titleId ? document.getElementById(titleId) : null;
  if (!title || !drawer.contains(title) || title === drawer) return null;
  let block = title;
  while (block.parentElement && block.parentElement !== drawer) block = block.parentElement;
  return block;
}

/** What counts as a control when finding the first row of them. */
const CONTROLS =
  'button, a[href], input, select, textarea, [role="button"], [role="link"], [role="menuitem"], [role="tab"]';

/**
 * `el`'s layout top inside `drawer`, summed up its `offsetParent` chain; null
 * when it is not laid out (`display: none` has no `offsetParent`) or its chain
 * leaves the drawer (a nested fixed layer).
 */
function topWithin(drawer: HTMLElement, el: HTMLElement): number | null {
  let top = 0;
  for (let node = el; node !== drawer; ) {
    top += node.offsetTop;
    const parent = node.offsetParent;
    if (!(parent instanceof HTMLElement) || !drawer.contains(parent)) return null;
    node = parent;
  }
  return top;
}

/** The bottom of the drawer's first row of controls below its header, or 0 when there is none. */
function firstControlRowBottom(drawer: HTMLElement, header: HTMLElement | null): number {
  const boxes: { top: number; bottom: number }[] = [];
  for (const el of Array.from(drawer.querySelectorAll<HTMLElement>(CONTROLS))) {
    if (header?.contains(el) || el.offsetHeight === 0) continue;
    const top = topWithin(drawer, el);
    if (top !== null) boxes.push({ top, bottom: top + el.offsetHeight });
  }
  boxes.sort((a, b) => a.top - b.top);
  const first = boxes[0];
  if (!first || first.top > drawer.offsetHeight / 2) return 0;
  let bottom = first.bottom;
  for (const box of boxes) {
    if (box.top >= bottom) break;
    bottom = Math.max(bottom, box.bottom);
  }
  return bottom;
}

/** The bottom of `dialog`'s header, or of its first row of controls when that is lower; from the dialog's top. */
function chromeBottom(dialog: HTMLElement): number {
  const header = headerOf(dialog);
  return Math.max(header ? header.offsetTop + header.offsetHeight : 0, firstControlRowBottom(dialog, header));
}

/**
 * objectstack#45490 — on a phone the toaster also steps clear of an open
 * dialog that is not a right-edge drawer.
 *
 * Its phone place, above the bottom bar (`PHONE_OFFSET`), is where a tall
 * dialog has its footer: the message of the action before lay over Confirm for
 * its 4 seconds, and a press there reached the toast. So while such a dialog is
 * the topmost one, the toaster stands at the top: in the strip of page above
 * the dialog when a toast fits there, otherwise below the dialog's header and
 * its close button, as with a drawer. The footer is free either way.
 *
 * Layout sizes, as for a drawer. A centred dialog is placed by its middle
 * (`top: 50%` with a `translate` of -50%), which `offsetTop` does not include.
 */
const PHONE_TOAST_ROOM = 80 + 2 * MOBILE_VIEWPORT_GAP; // a toast of two lines, and its gaps

function phoneDialogClearance(dialog: HTMLElement): DialogClearance {
  const byItsMiddle = window.getComputedStyle(dialog).translate?.split(' ')[1] === '-50%';
  const top = dialog.offsetTop - (byItsMiddle ? dialog.offsetHeight / 2 : 0);
  return {
    position: `top-${endSide()}`,
    offset: DEFAULT_OFFSET,
    mobileOffset: { top: top >= PHONE_TOAST_ROOM ? MOBILE_VIEWPORT_GAP : top + chromeBottom(dialog) + MOBILE_VIEWPORT_GAP },
  };
}

function clearanceFor(drawers: HTMLElement[]): DialogClearance | null {
  if (drawers.length === 0) return null;
  const end = endSide();
  let width = 0;
  let clearBelow = 0;
  for (const drawer of drawers) {
    width = Math.max(width, drawer.offsetWidth + parseFloat(window.getComputedStyle(drawer)[end]));
    clearBelow = Math.max(clearBelow, drawer.offsetTop + chromeBottom(drawer));
  }
  const fitsBeside = window.innerWidth - width >= TOAST_WIDTH + 2 * VIEWPORT_GAP;
  return {
    position: `top-${end}`,
    offset: fitsBeside ? { [end]: width + VIEWPORT_GAP } : { top: clearBelow + VIEWPORT_GAP },
    // Below 600px sonner spans the toaster across the viewport, so there is
    // never a strip beside the drawer: always drop below its header and its
    // first row of controls.
    mobileOffset: { top: clearBelow + MOBILE_VIEWPORT_GAP },
  };
}

function useDialogClearance(phone: boolean): DialogClearance | null {
  const [clearance, setClearance] = useState<DialogClearance | null>(null);

  useEffect(() => {
    let frame = 0;
    let observed: (HTMLElement | null)[] = [];
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => schedule());
    const contents = new MutationObserver(() => schedule());
    const measure = () => {
      frame = 0;
      const dialogs = openDialogs();
      const topmost = dialogs[dialogs.length - 1];
      const phoneDialog = phone && topmost && !isEndDrawer(topmost) ? topmost : undefined;
      const cleared = phoneDialog ? [phoneDialog] : dialogs.filter(isEndDrawer);
      // Observed again only when the drawers or their headers are other
      // elements: a ResizeObserver reports every element it starts to observe,
      // so observing here each time asked for the next measure on every frame
      // for as long as a drawer stood open (objectstack#44856).
      const targets = cleared.flatMap((dialog) => [dialog, headerOf(dialog)]);
      if (targets.length !== observed.length || targets.some((el, i) => el !== observed[i])) {
        observed = targets;
        sizes?.disconnect();
        contents.disconnect();
        for (const el of targets) if (el) sizes?.observe(el);
        // The record renders after the drawer opens (its header and actions
        // arrive with the data), so the first control row can appear late.
        for (const dialog of cleared) contents.observe(dialog, { childList: true, subtree: true });
      }
      const clear = phoneDialog ? phoneDialogClearance(phoneDialog) : clearanceFor(cleared);
      // Compared by value: a fresh-but-equal object would re-render the
      // toaster on every DOM mutation the observers below report.
      setClearance((prev) => (JSON.stringify(prev) === JSON.stringify(clear) ? prev : clear));
    };
    function schedule() {
      if (!frame) frame = window.requestAnimationFrame(measure);
    }
    // Radix portals each dialog straight into <body>, so its mount and
    // unmount are child-list changes of <body> itself; opening or closing one
    // that stays mounted flips `data-state` somewhere below it.
    const portals = new MutationObserver(schedule);
    portals.observe(document.body, { childList: true });
    const states = new MutationObserver(schedule);
    states.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-state'] });
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      portals.disconnect();
      states.disconnect();
      contents.disconnect();
      sizes?.disconnect();
      window.removeEventListener('resize', schedule);
    };
  }, [phone]);

  return clearance;
}

/**
 * objectui#11723 — a toast stays clickable, and its click stays its own, while
 * a Radix modal (the record drawer, a dialog) is open.
 *
 * Two mechanisms made Undo and × dead under a modal; each needs its own answer.
 *
 * - A modal sets `pointer-events: none` on `<body>` and turns pointer events
 *   back on for its own layer only. The toaster inherited the `none`, so the
 *   hit test skipped every toast and the click landed on whatever lay under
 *   it: the overlay, which closes the drawer, or a drawer control. Each toast
 *   now carries `pointer-events-auto` (`toastOptions.classNames.toast` below).
 *   The toast only, not the toaster: a pointer resting beside a toast is still
 *   not inside the toaster, so objectui#7482's dismiss timer keeps running. A
 *   toast hidden beyond `visibleToasts` keeps sonner's own
 *   `pointer-events: none`, which is unlayered CSS and so outranks the utility.
 * - A toast that takes the click is still outside the modal's content, and
 *   Radix closes a modal on a `pointerdown` outside it, heard by a listener on
 *   `document`. The `pointerdown` now stops at the toaster, so no
 *   document-level outside-click handler hears it: not the drawer's, not a
 *   dialog's, not an open popover's. React delegates at its root, so the stop
 *   runs after sonner's own handlers (swipe, and the timer pause while a toast
 *   is pressed) and before the event can reach `document`.
 *
 * Not Radix's `DismissableLayerBranch`, the answer Radix's own Toast uses: a
 * branch registers in the module state of `@radix-ui/react-dismissable-layer`,
 * which `@radix-ui/react-dialog` pins to an exact version. A copy imported here
 * registers in a different module whenever the two resolve differently, and
 * the branch then silently does nothing. Not each modal's `onInteractOutside`
 * either: every modal host would have to know about the toaster, and one that
 * forgot would close on Undo.
 */
const stopAtToaster = (event: React.PointerEvent) => event.stopPropagation();

export function ConsoleToaster(props: ToasterProps) {
  const { theme = 'system' } = useTheme();
  const { t } = useObjectTranslation();
  const phone = usePhoneToaster();
  const clearance = useDialogClearance(phone);

  return (
    // objectui#11723 — `contents`: the wrapper draws no box, it only bounds
    // where a toast's `pointerdown` stops (see `stopAtToaster`).
    <div className="contents" onPointerDown={stopAtToaster}>
      <Sonner
        theme={theme as ToasterProps['theme']}
        className="toaster group"
        // UX defaults chosen for an enterprise console — match the Linear /
        // Notion pattern users expect. Callers can still override any of
        // these via the spread `{...props}` below.
        //
        // objectui#7482 — a TOP anchor is load-bearing, not cosmetic. The
        // bottom-right corner belongs to the ChatDock's composer and the FAB
        // that launches it (ADR-0057 P3a/P3b), and a toaster anchored there does
        // more than overlap them: sonner pauses a toast's dismiss timer while
        // the pointer is inside the toaster region (`expanded || interacting ||
        // isDocumentHidden` in its Toast effect), so a pointer resting on the
        // composer underneath keeps the toast on screen until the user clicks ×.
        // Override the position only onto a corner nothing interactive occupies.
        //
        // objectui#13340 — top-centre below the top bar, not top-right: the
        // page header's actions live in the top-right corner (see
        // `DEFAULT_OFFSET`). objectui#11685 — while a right-edge drawer is
        // open, top-right shifted clear of the drawer's chrome (see
        // `useDialogClearance`). objectstack#42236 — on a phone, bottom-centre
        // above the bottom bar (see `PHONE_OFFSET`) until a drawer or a
        // dialog needs clearing (objectstack#45490).
        position={clearance ? clearance.position : phone ? 'bottom-center' : 'top-center'}
        offset={clearance?.offset ?? DEFAULT_OFFSET}
        mobileOffset={clearance?.mobileOffset ?? (phone ? PHONE_OFFSET : undefined)}
        closeButton
        richColors
        expand
        visibleToasts={4}
        containerAriaLabel={t('notifications.regionLabel', { defaultValue: 'Notifications' })}
        icons={{
          success: <CircleCheck className="h-4 w-4" />,
          info: <Info className="h-4 w-4" />,
          warning: <TriangleAlert className="h-4 w-4" />,
          error: <OctagonX className="h-4 w-4" />,
          loading: <LoaderCircle className="h-4 w-4 animate-spin" />,
        }}
        toastOptions={{
          // 4s default keeps actionable toasts visible long enough to
          // click an Undo button without feeling sticky. objectui#7482 asked for
          // 3–5s on success toasts and this already sits in that band; it is
          // pinned in `__tests__/ConsoleToaster.autoDismiss-7482` because
          // nothing checked it, and a success toast that outlives its own
          // information is what that card was reported as.
          //
          // NOT split per intent ("errors may persist"): sonner has no per-type
          // duration on `Toaster`, so the only way to say it is a `duration` at
          // each of the ~100 `toast.error(...)` call sites. The refusals
          // that are split are an action's (objectstack#46050) and those of a
          // delete, a restore and a screen-flow step (objectstack#46108):
          // `ActionRunner` and `refusalToast` send them with
          // `duration: Infinity`, so they stay until the person closes them.
          // `closeButton` gives every toast a manual exit.
          duration: 4000,
          // objectstack#39802 — the close button's accessible name, in the
          // reader's language: sonner's own default is the English "Close
          // toast", which a screen reader announced in every locale.
          closeButtonAriaLabel: t('notifications.closeLabel', { defaultValue: 'Close notification' }),
          classNames: {
            // objectui#11723 — `pointer-events-auto`: a toast takes its own
            // clicks under an open Radix modal (see `stopAtToaster`). A plain
            // utility on purpose: a `group-[…]:` form would outrank sonner's
            // `pointer-events: none` on a hidden toast and make it clickable.
            // objectstack#45490 — a leaving toast takes no presses: sonner
            // stretches its `::before` to twice its height while it goes, over
            // the buttons beside it.
            toast:
              'group toast pointer-events-auto data-[removed=true]:pointer-events-none group-[.toaster]:bg-background group-[.toaster]:text-foreground group-[.toaster]:border-border group-[.toaster]:shadow-lg',
            // objectstack#44824 — a refusal that names several reasons arrives
            // as one title with a line break after each sentence; keep them.
            title: 'whitespace-pre-line',
            // The icon stays by the first line. Sonner centres it on the whole
            // text, so in a list of reasons it marked the middle one. Its box
            // now fills the row up to 24px (a toast's button is that high),
            // so a one-line toast, with or without a button, looks as before.
            // `!`: sonner's own icon styles are unlayered CSS.
            icon: 'h-auto! max-h-6 self-stretch',
            description: 'group-[.toast]:text-muted-foreground',
            // objectstack#46050 — an action's refusal waits to be closed, and
            // sonner's button is 20px: on a phone it takes a finger's 44px.
            closeButton: 'max-sm:after:absolute max-sm:after:-inset-3 max-sm:after:content-[""]',
            actionButton:
              'group-[.toast]:bg-primary group-[.toast]:text-primary-foreground',
            cancelButton:
              'group-[.toast]:bg-muted group-[.toast]:text-muted-foreground',
          },
        }}
        {...props}
      />
    </div>
  );
}
