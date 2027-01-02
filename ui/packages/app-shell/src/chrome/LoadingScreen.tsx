
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Spinner, Button } from '@object-ui/components';
import { Loader2, AlertCircle, RefreshCw } from 'lucide-react';
import { useAuth } from '@object-ui/auth';
import { getProductName, getLogoUrl } from '../runtime-config.js';
import { ObjectOsMark } from './ObjectOsMark.js';
import { bootFailureText, useBootConnection } from '../providers/bootConnection.js';
import { en as enLocale, getLoadedBuiltInLocales, resolveBuiltInLanguage, useObjectTranslation } from '@object-ui/i18n';

interface LoadingScreenProps {
  /** Optional message override */
  message?: string;
  /**
   * When set, renders an error block instead of the progress bar. Without it
   * the screen still says so when the console's first connection has failed.
   */
  error?: string | null;
  /** Optional retry callback; renders a Retry button when provided alongside `error` */
  onRetry?: () => void;
  /** When true, disables the retry button and shows a spinner */
  retrying?: boolean;
}

// Bootstrap-critical UI: drawn on every full page load before the app's data
// arrives, and on the server-down boot where nothing else loads.
//
// THE COLD-START FRAME (objectstack#39928). The product's mark, centred, 40 px:
// the deployment's `branding.logoUrl` when one is configured, else the
// ObjectOS mark. 18 px below it a short progress
// bar (100 x 3 px, round ends, a faint track) that shows only once the frame
// has been on screen 300 ms (the pre-React frame's clock carries over), so a
// fast boot never draws it, and that moves only when a real
// boot step lands (`BOOT_STEP`): the session read, the organization wave, and
// the gate that decides where the boot goes, which fills it in the commit
// before the destination draws. No step is invented on a timer. The
// pre-React frame in `apps/console/index.html` draws the same pixels from the
// same progress slot, so React taking over changes nothing on screen.
//
// THE WAKING LINE (objectstack#42717). A boot that is still at step 0 when the
// frame has been up 5 s is most likely waiting for a sleeping environment, so
// one muted line says so, 16 px under the bar. A boot that has moved by then
// never shows it, so a fast boot shows no text; once shown it stays until the
// destination draws, whatever step lands. It takes no height, so the mark and
// the bar do not move. Both frames count from the slot's `shownAt` and share
// its `waking`, so the line neither restarts nor jumps when React takes over.
// Apart from it, only the error and `message` states draw text.
//
// ONE LINE, NO STEPS (objectui#12187). This screen used to walk three steps on
// a 1200 ms timer that tracked no real work, under a line about "setting up a
// new environment" that was never one. Both are gone. The product name and the
// one line (`console.initializing`) are still in the tree for a screen reader,
// out of sight (objectstack#39928).
//
// WHICH LANGUAGE. The I18nProvider's, read through `useObjectTranslation()`.
// This used to read `document.documentElement.lang`, which the provider writes
// in a passive effect — after its children's first render. So the first paint
// read the document's static `lang="en"` on every browser, and the screen
// stayed English until something re-rendered it: the step timer's first tick,
// 1200 ms in. The provider's own state holds the resolved language on its first
// render, and the hook re-renders this screen when the language changes or a
// catalogue lands. `LoadingScreen.bootCopy-12187.test.tsx` pins the first
// commit against a `zh-CN` browser with `<html lang="en">`.
//
// The hook does not suspend here: the provider's instance comes from
// `createI18n`, which sets `react.useSuspense: false` for exactly the boot
// suspension an earlier note on this file warned about, and the `Spinner`
// below calls the same hook. Outside any provider it reports `en`, as it does
// for every other renderer.
//
// NO ENGLISH BEFORE THE LOCALE. The copy is not read through `t()`: `t()`
// answers a pack still in flight through `fallbackLng: 'en'`, which is the
// English this screen must not show. It is read off the RESIDENT built-in
// catalogue for the active language, as plain properties, and the line is
// absent — not English — while that catalogue is not resident. The console
// awaits the active catalogue before its first render (`preloadBootstrapLocale`,
// objectui#7479), so there the line is present from the first paint; a host
// that does not await shows the product name and the spinner until the
// catalogue's store write re-renders this screen. ⛔ Do not "fix" that wait by
// importing the ten packs back in — that is the eager payload objectui#7479
// removed, and `check:eager-locale-catalogues` fails on it.
//
// The error block alone still degrades to `en` field by field: an error must
// say something, and a pack behind on a `console.*` key must render English
// there rather than `undefined` (objectui#2872 part (a)).
//
// THE FAILED FIRST CONNECTION (objectstack#42717). This screen is the boot frame
// wherever the route skeleton is not (`/` and `/home` with no landing kept, a
// phone), so it reads the first connection too (`BootConnectionCtx`) and draws
// the error block, with a Retry that starts that connection again, once it has
// failed for good. While it is being retried the frame does not change.
//
// THE SESSION NOBODY ANSWERED FOR (objectstack#48244). The page load's session
// read says why it has no answer (`useAuth().sessionReadFailure`): no network, or
// a server that stayed silent for the whole wait. The same block says it here,
// with a Retry that asks again; the page opens by itself once the server answers.
//
// THE MARKER. The root carries `data-boot-splash` in every state — loading,
// `message` and error. (The pre-JS splash in `apps/console/index.html` is a
// different element, `#boot-splash`, removed once React first commits.) It is this
// screen's one language-independent hook: a readiness wait or a smoke test
// that needs to know whether the splash is still up asks for that attribute,
// never for the line, which is language-dependent by design and absent until
// the active catalogue lands. A wait keyed on the copy passes at once while
// the splash is still up (objectui#12187, round 2).
type ConsoleStrings = typeof enLocale.console;

interface StartupStrings {
  /** The one status line, or `null` while the active language's pack is not resident. */
  line: string | null;
  /** The waking line, `null` under the same rule. */
  waking: string | null;
  error: ConsoleStrings['error'];
  actions: ConsoleStrings['actions'];
}

export function getStartupStrings(language: string): StartupStrings {
  // The snapshot is keyed by table tag, so the language is read as the tag it
  // means first — the registry's own resolution (`zh-CN` and `zh` → `zh-Hans`,
  // `zh-TW` → `zh-Hant`, `fr-CA` → `fr`). An empty language has resolved
  // nothing, so it has no catalogue and no line.
  // `as unknown as` because a catalogue is typed by SHAPE here while
  // `enLocale` carries `en`'s literal VALUES — the same cast `createI18n` makes.
  const tag = language ? resolveBuiltInLanguage(language) : null;
  const catalogue = (tag ? getLoadedBuiltInLocales()[tag] : undefined) as unknown as
    | { console?: Partial<ConsoleStrings> }
    | undefined;
  const pack = catalogue?.console;
  return {
    line: pack?.initializing ?? null,
    waking: pack?.wakingEnvironment ?? null,
    error: { ...enLocale.console.error, ...pack?.error },
    actions: { ...enLocale.console.actions, ...pack?.actions },
  };
}

/**
 * objectstack#39928 — the boot's progress, shared with the pre-React frame in
 * `apps/console/index.html` through one global slot, so the bar React draws
 * continues from where the static one stood. The slot's shape is spelled again
 * in that file (a classic inline script cannot import); whichever runs first
 * creates it.
 */
export const BOOT_PROGRESS_SLOT = Symbol.for('objectui.bootProgress');

/** The boot steps the bar moves on, in order. */
export const BOOT_STEP = {
  /** The page load's session read answered. */
  session: 1,
  /** The organization list and the member row are known. */
  organizations: 2,
  /** A boot gate decided where the boot goes; the destination draws next. */
  done: 3,
} as const;

interface BootProgressSlot {
  step: number;
  /** When the pre-React frame first painted (`performance.now()`), set by `index.html`. */
  shownAt?: number;
  /** The waking line is on screen: kept here so the next frame draws it at once. */
  waking?: boolean;
  mark: (step: number) => void;
  subscribe: (listener: () => void) => () => void;
}

/** The page's progress slot, created with the shape `index.html` gives it when that script has not run. */
export function bootProgressSlot(): BootProgressSlot {
  const scope = globalThis as unknown as Record<symbol, BootProgressSlot | undefined>;
  const existing = scope[BOOT_PROGRESS_SLOT];
  if (existing) return existing;
  const listeners = new Set<() => void>();
  const slot: BootProgressSlot = {
    step: 0,
    mark(step) {
      if (!(step > slot.step)) return;
      slot.step = step;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  scope[BOOT_PROGRESS_SLOT] = slot;
  return slot;
}

/** Record that a boot step landed. A step never moves the bar back. */
export function markBootProgress(step: number): void {
  bootProgressSlot().mark(step);
}

/** The bar's fill at each step: literal classes, so Tailwind finds them. */
const PROGRESS_FILL = ['w-[12%]', 'w-[40%]', 'w-[72%]', 'w-full'] as const;

/** How long the frame is on screen, in ms, before the bar is drawn. */
export const BOOT_PROGRESS_REVEAL_MS = 300;

/** How long the frame is on screen, in ms, before a boot still at step 0 says the environment is waking. */
export const BOOT_WAKING_LINE_MS = 5_000;

function now(): number {
  return typeof performance === 'undefined' ? 0 : performance.now();
}

/** How many boot bars are mounted now: the boot frame's clock lives while one is. */
let barsMounted = 0;

/**
 * When this frame went up. The boot's frame is one frame however many times
 * it is drawn: the pre-React frame's first paint (`index.html` records it)
 * while that frame is still on screen, which React's first commit replaces,
 * and a bar's clock while another bar is still mounted, which a re-mount under
 * a new parent replaces in the same commit. A frame drawn when neither is up
 * (later in the session) starts its own clock, with no waking line yet.
 */
function frameShownAt(slot: BootProgressSlot): number {
  const staticFrameUp = typeof document !== 'undefined' && document.getElementById('boot-splash') !== null;
  if ((staticFrameUp || barsMounted > 0) && slot.shownAt !== undefined) return slot.shownAt;
  slot.shownAt = now();
  slot.waking = false;
  return slot.shownAt;
}

/**
 * The bar, absent until the frame has been up {@link BOOT_PROGRESS_REVEAL_MS},
 * then at the step reached; and under it the waking line, once a boot is still
 * at step 0 after {@link BOOT_WAKING_LINE_MS}.
 */
function BootProgress({ wakingLine }: { wakingLine: string | null }) {
  const slot = bootProgressSlot();
  const step = useSyncExternalStore(slot.subscribe, () => slot.step, () => slot.step);
  const [shownAt] = useState(() => frameShownAt(slot));
  const revealAt = shownAt + BOOT_PROGRESS_REVEAL_MS;
  const wakingAt = shownAt + BOOT_WAKING_LINE_MS;
  const [shown, setShown] = useState(() => now() >= revealAt);
  const [waking, setWaking] = useState(() => slot.waking === true || (slot.step === 0 && now() >= wakingAt));
  useEffect(() => {
    barsMounted += 1;
    return () => {
      barsMounted -= 1;
    };
  }, []);
  useEffect(() => {
    if (shown) return undefined;
    const timer = setTimeout(() => setShown(true), Math.max(0, revealAt - now()));
    return () => clearTimeout(timer);
  }, [shown, revealAt]);
  useEffect(() => {
    if (waking) {
      slot.waking = true;
      return undefined;
    }
    const timer = setTimeout(() => {
      if (slot.step === 0) setWaking(true);
    }, Math.max(0, wakingAt - now()));
    return () => clearTimeout(timer);
  }, [slot, waking, wakingAt]);
  const fill = PROGRESS_FILL[Math.min(Math.max(step, 0), PROGRESS_FILL.length - 1)];
  return (
    <>
      <div
        data-boot-progress={step}
        className={`mt-[18px] h-[3px] w-[100px] overflow-hidden rounded-full bg-muted ${shown ? 'opacity-100' : 'opacity-0'}`}
      >
        <div className={`h-full rounded-full bg-primary transition-[width] duration-300 ease-out ${fill}`} />
      </div>
      {/* No height of its own: the line appearing moves neither the mark nor the bar. */}
      <div className="h-0">
        <p
          role="status"
          data-boot-waking={waking}
          className={`mt-4 text-balance px-6 text-center text-sm text-muted-foreground transition-opacity duration-300 ease-out ${waking ? 'opacity-100' : 'opacity-0'}`}
        >
          {waking ? wakingLine : null}
        </p>
      </div>
    </>
  );
}

/** Marks the boot steps this screen can see land: the session read and the organization wave. */
function useBootStepsFromAuth() {
  const { user, isLoading, isMembershipResolved } = useAuth();
  const signedIn = !!user && !isLoading;
  useEffect(() => {
    if (signedIn) markBootProgress(BOOT_STEP.session);
    if (signedIn && isMembershipResolved) markBootProgress(BOOT_STEP.organizations);
  }, [signedIn, isMembershipResolved]);
}

export function LoadingScreen({ message, error: ownError, onRetry: ownRetry, retrying }: LoadingScreenProps) {
  const connection = useBootConnection();
  const { language } = useObjectTranslation();
  const strings = getStartupStrings(language);
  const { sessionReadFailure, retrySessionRead } = useAuth();
  const offline = !ownError && sessionReadFailure?.kind === 'offline';
  const unanswered = sessionReadFailure?.kind === 'notAnswering' ? sessionReadFailure : connection?.error;
  const error = ownError || (offline ? strings.error.offlineHint : unanswered && bootFailureText(unanswered, strings));
  const onRetry = ownError ? ownRetry : sessionReadFailure ? retrySessionRead : connection?.retry;
  // The network is back: nobody has to press Retry. Here and not in the auth
  // provider, because only the screen that shows the notice may start the read
  // again; the sign-in page goes on with what is being typed.
  const sessionUnanswered = !!sessionReadFailure;
  useEffect(() => {
    if (!sessionUnanswered) return;
    window.addEventListener('online', retrySessionRead);
    return () => window.removeEventListener('online', retrySessionRead);
  }, [sessionUnanswered, retrySessionRead]);
  useBootStepsFromAuth();
  const logoUrl = getLogoUrl();
  const productName = getProductName();

  return (
    <div data-boot-splash="" className="flex flex-col items-center justify-center h-screen bg-background">
      {/* For a screen reader only: the frame draws neither. */}
      <h1 className="sr-only">{productName}</h1>
      <p role="status" className="sr-only">{strings.line}</p>
      <div className="flex flex-col items-center">
        {logoUrl ? (
          <img src={logoUrl} alt="" data-boot-mark="branding" className="size-10 object-contain" />
        ) : (
          <span data-boot-mark="objectos" className="flex">
            <ObjectOsMark variant="full" className="size-10" />
          </span>
        )}

        {/* Error block */}
        {error ? (
          <div className="mt-6 flex flex-col items-center gap-4 max-w-md w-full px-6">
            <div className="flex flex-col items-center gap-3 p-5 rounded-lg border border-destructive/30 bg-destructive/5 w-full">
              <div className="flex items-center gap-2 text-destructive">
                <AlertCircle className="h-5 w-5 shrink-0" />
                <span className="text-sm font-medium">
                  {offline ? strings.error.offline : strings.error.connectionFailed}
                </span>
              </div>
              <p className="text-xs text-muted-foreground text-center break-words">
                {error}
              </p>
              {!offline && (
                <p className="text-xs text-muted-foreground text-center">
                  {strings.error.checkServer}
                </p>
              )}
            </div>
            {onRetry && (
              <Button
                onClick={onRetry}
                disabled={retrying}
                variant="default"
                size="sm"
                className="gap-2"
              >
                {retrying ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {strings.actions.retrying}
                  </>
                ) : (
                  <>
                    <RefreshCw className="h-4 w-4" />
                    {strings.actions.retry}
                  </>
                )}
              </Button>
            )}
          </div>
        ) : message ? (
          <div className="mt-6 flex items-center gap-3 px-4 py-2 bg-muted/50 rounded-full">
            <Spinner className="h-4 w-4 text-primary" />
            <span className="text-sm text-muted-foreground">{message}</span>
          </div>
        ) : (
          <BootProgress wakingLine={strings.waking} />
        )}
      </div>
    </div>
  );
}
