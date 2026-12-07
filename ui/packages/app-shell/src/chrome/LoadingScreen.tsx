
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Spinner, Button } from '@object-ui/components';
import { Loader2, AlertCircle, RefreshCw } from 'lucide-react';
import { useAuth } from '@object-ui/auth';
import { getProductName, getLogoUrl } from '../runtime-config.js';
// One line on purpose: `scripts/check-i18n-dead-keys.mjs` derives its pack-object importers line by line.
import { DEFAULT_BUILT_IN_LANGUAGE, getLoadedBuiltInLocales, resolveBuiltInLanguage, useObjectTranslation, type TranslationKeys } from '@object-ui/i18n';

interface LoadingScreenProps {
  /** Optional message override */
  message?: string;
  /** When set, renders an error block instead of the spinner */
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
// ObjectOS mark. Nothing is written under it. 18 px below it a short progress
// bar (100 x 3 px, round ends, a faint track) that shows only once the frame
// has been on screen 300 ms (the pre-React frame's clock carries over), so a
// fast boot never draws it, and that moves only when a real
// boot step lands (`BOOT_STEP`): the session read, the organization wave, and
// the gate that decides where the boot goes, which fills it in the commit
// before the destination draws. No step is invented on a timer. The
// pre-React frame in `apps/console/index.html` draws the same pixels from the
// same progress slot, so React taking over changes nothing on screen. Only the
// error and `message` states draw text.
//
// ONE LINE, NO STEPS (objectui#12187). This screen used to walk three steps on
// a 1200 ms timer that tracked no real work, under a line about "setting up a
// new environment" that was never one. Both are gone. The product name and the
// one line are still in the tree for a screen reader, out of sight
// (objectstack#39928 draws no text under the mark).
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
// there rather than `undefined` (objectui#2872 part (a)). It reads the `en`
// catalogue the same way, off the registry, and only when it is resident: a
// static import of `en` would put the whole English catalogue in every
// member's first load (objectstack#39937). The console boots with it resident
// exactly when it is the language the interface renders in
// (`preloadBootstrapLocale`); every pack carries every `console.*` key, so for
// any other member the pack alone answers. And when NEITHER is resident (the
// error screen is the path where fetches fail: `preloadBootstrapLocale` never
// rejects, so a catalogue chunk that did not download boots on without it), the
// four lines read {@link STARTUP_ERROR_COPY_EN}, the `en` pack's strings written
// out, so an error never renders an empty title or an unlabelled button.
//
// THE MARKER. The root carries `data-boot-splash` in every state — loading,
// `message` and error. (The pre-JS splash in `apps/console/index.html` is a
// different element, `#boot-splash`, removed once React first commits.) It is this
// screen's one language-independent hook: a readiness wait or a smoke test
// that needs to know whether the splash is still up asks for that attribute,
// never for the line, which is language-dependent by design and absent until
// the active catalogue lands. A wait keyed on the copy passes at once while
// the splash is still up (objectui#12187, round 2).
type ConsoleStrings = TranslationKeys['console'];

/** A group of startup copy, read off whichever catalogues are resident. */
type StartupCopy<Group> = { readonly [Key in keyof Group]?: string };

interface StartupStrings {
  /** The one status line, or `null` while the active language's pack is not resident. */
  line: string | null;
  error: StartupCopy<ConsoleStrings['error']>;
  actions: StartupCopy<ConsoleStrings['actions']>;
}

/**
 * The `en` pack's error and action copy, written out: the last resort when no
 * catalogue is resident (see "NO ENGLISH BEFORE THE LOCALE" above). Exported
 * for `LoadingScreen.bootCopy-12187.test.tsx`, which pins it equal to the pack;
 * not re-exported from the package entry.
 */
export const STARTUP_ERROR_COPY_EN = {
  error: {
    connectionFailed: 'Cannot connect to server',
    checkServer: 'Please check your network connection or that the backend is running.',
  },
  actions: {
    retry: 'Retry',
    retrying: 'Retrying…',
  },
} as const;

/** The one subtree of a resident catalogue this screen reads. */
type ConsolePack = { console?: Partial<ConsoleStrings> } | undefined;

function getStartupStrings(language: string): StartupStrings {
  // The snapshot is keyed by table tag, so the language is read as the tag it
  // means first — the registry's own resolution (`zh-CN` and `zh` → `zh-Hans`,
  // `zh-TW` → `zh-Hant`, `fr-CA` → `fr`). An empty language has resolved
  // nothing, so it has no catalogue and no line.
  // `as unknown as` because a catalogue is typed by SHAPE in the registry while
  // `TranslationKeys` carries `en`'s literal VALUES — the cast `createI18n` makes.
  const tag = language ? resolveBuiltInLanguage(language) : null;
  const resident = getLoadedBuiltInLocales();
  const pack = ((tag ? resident[tag] : undefined) as unknown as ConsolePack)?.console;
  const fallback = (resident[DEFAULT_BUILT_IN_LANGUAGE] as unknown as ConsolePack)?.console;
  return {
    line: pack?.initializing ?? null,
    error: { ...STARTUP_ERROR_COPY_EN.error, ...fallback?.error, ...pack?.error },
    actions: { ...STARTUP_ERROR_COPY_EN.actions, ...fallback?.actions, ...pack?.actions },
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
 * (later in the session) starts its own clock.
 */
function frameShownAt(slot: BootProgressSlot): number {
  const staticFrameUp = typeof document !== 'undefined' && document.getElementById('boot-splash') !== null;
  if ((staticFrameUp || barsMounted > 0) && slot.shownAt !== undefined) return slot.shownAt;
  slot.shownAt = now();
  return slot.shownAt;
}

/** The bar: absent until the frame has been up {@link BOOT_PROGRESS_REVEAL_MS}, then the step reached. */
function BootProgressBar() {
  const slot = bootProgressSlot();
  const step = useSyncExternalStore(slot.subscribe, () => slot.step, () => slot.step);
  const [revealAt] = useState(() => frameShownAt(slot) + BOOT_PROGRESS_REVEAL_MS);
  const [shown, setShown] = useState(() => now() >= revealAt);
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
  const fill = PROGRESS_FILL[Math.min(Math.max(step, 0), PROGRESS_FILL.length - 1)];
  return (
    <div
      data-boot-progress={step}
      className={`mt-[18px] h-[3px] w-[100px] overflow-hidden rounded-full bg-muted ${shown ? 'opacity-100' : 'opacity-0'}`}
    >
      <div className={`h-full rounded-full bg-primary transition-[width] duration-300 ease-out ${fill}`} />
    </div>
  );
}

/**
 * The ObjectOS mark: the indigo tile and the layered glyph of
 * `apps/console/public/favicon.svg` and the sign-in page's mark, at 40 px.
 * A brand asset, so its colours are its own in both themes.
 */
function ObjectOsMark() {
  return (
    <svg data-boot-mark="objectos" viewBox="0 0 44 44" fill="none" aria-hidden="true" className="size-10">
      <rect width="44" height="44" rx="12" fill="#4F46E5" />
      <g
        transform="translate(10 10)"
        stroke="#FFFFFF"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 2 2 7l10 5 10-5-10-5Z" />
        <path d="m2 17 10 5 10-5" />
        <path d="m2 12 10 5 10-5" />
      </g>
    </svg>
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

export function LoadingScreen({ message, error, onRetry, retrying }: LoadingScreenProps) {
  const { language } = useObjectTranslation();
  const strings = getStartupStrings(language);
  useBootStepsFromAuth();
  const logoUrl = getLogoUrl();
  const productName = getProductName();

  return (
    <div data-boot-splash="" className="flex flex-col items-center justify-center h-screen bg-background">
      {/* For a screen reader only: the frame draws no text under the mark. */}
      <h1 className="sr-only">{productName}</h1>
      <p role="status" className="sr-only">{strings.line}</p>
      <div className="flex flex-col items-center">
        {logoUrl ? (
          <img src={logoUrl} alt="" data-boot-mark="branding" className="size-10 object-contain" />
        ) : (
          <ObjectOsMark />
        )}

        {/* Error block */}
        {error ? (
          <div className="mt-6 flex flex-col items-center gap-4 max-w-md w-full px-6">
            <div className="flex flex-col items-center gap-3 p-5 rounded-lg border border-destructive/30 bg-destructive/5 w-full">
              <div className="flex items-center gap-2 text-destructive">
                <AlertCircle className="h-5 w-5 shrink-0" />
                <span className="text-sm font-medium">
                  {strings.error.connectionFailed}
                </span>
              </div>
              <p className="text-xs text-muted-foreground text-center break-words">
                {error}
              </p>
              <p className="text-xs text-muted-foreground text-center">
                {strings.error.checkServer}
              </p>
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
          <BootProgressBar />
        )}
      </div>
    </div>
  );
}
