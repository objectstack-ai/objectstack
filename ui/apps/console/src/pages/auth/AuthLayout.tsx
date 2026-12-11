/**
 * AuthLayout — shared shell for every unauthenticated Console surface
 * (login, register, forgot-password, reset-password, verify-email, setup,
 * oauth/consent, auth/device, accept-invitation).
 *
 *   ┌─────────────────────────────────────────┐
 *   │               ◇ ObjectOS                 │
 *   │          ┌─────────────────┐             │
 *   │          │  centred form   │             │
 *   │          └─────────────────┘             │
 *   │     (faint dot-grid + soft brand glow)    │
 *   └─────────────────────────────────────────┘
 *
 * Content-first, refined-centred layout: a near-neutral canvas with a faint
 * dot-grid and a single soft brand glow for depth, a restrained product
 * wordmark above the card (server-driven product name, default "ObjectOS",
 * so operators can rebrand), and the form itself rendered by each page.
 *
 * One accent (objectui#12600): the brand tile and the glow take the theme's
 * `--primary`, the same token the form's button and links use, so the page
 * never shows a second hue beside the console's own. Tailwind utilities and
 * theme tokens only — no palette colour is named here.
 *
 * A small host pill is still shown when the page renders on what looks like a
 * tenant subdomain so a user bouncing through an SSO redirect can tell which
 * workspace they're signing in to. It is suppressed on local/loopback hosts,
 * which carry no tenant meaning.
 *
 * Mirrors `framework/apps/account/src/components/auth/auth-shell.tsx` so the
 * Console-hosted auth pages stay visually aligned with the legacy Account SPA.
 */

import { useEffect, type CSSProperties, type ReactNode } from 'react';
import { useObjectTranslation } from '@object-ui/i18n';
import { cn } from '@object-ui/components';
import { contrastRatio, hexToHSL } from '@object-ui/core';
import { getProductName, getLogoUrl, getServedBrandColor, isDefaultProductName } from '@object-ui/app-shell';

/**
 * The developer site the Community Console's "Powered by ObjectStack" mark
 * links to. ObjectStack is the protocol, SDK and framework the product is built
 * on; the product itself is ObjectOS, in its three editions.
 */
const OBJECTSTACK_SITE_URL = 'https://objectstack.ai';

export interface AuthLayoutProps {
  children: ReactNode;
  /**
   * Optional max-width on the form column (default `sm`, 384 px): `base` is
   * the 400 px column the login page draws, `md` is 448 px.
   */
  formWidth?: 'sm' | 'base' | 'md';
}

const FORM_WIDTH_CLASS: Record<NonNullable<AuthLayoutProps['formWidth']>, string> = {
  sm: 'max-w-sm',
  base: 'max-w-[400px]',
  md: 'max-w-md',
};

/** The two foregrounds the console pairs with a brand colour, as `AppShell` does. */
const ON_BRAND_LIGHT = '#ffffff';
const ON_BRAND_DARK = '#0f172a';
const ON_BRAND_LIGHT_HSL = '0 0% 100%';
const ON_BRAND_DARK_HSL = '222 47% 11%';

/**
 * objectstack#40330 — the sign-in, sign-up and password pages belong to no
 * app, so they take the deployment's brand colour (Setup › Branding, served as
 * `branding.brandColor`) as their primary: the button, the links, the brand
 * tile and the glow all read `--primary`. Only this shell's subtree is
 * re-coloured; the console's own accent is untouched.
 *
 * Light theme: the colour itself, with whichever brand foreground contrasts
 * more. Dark theme: the same hue lifted to a 65 % lightness floor (a very
 * saturated colour eased back) with the near-black foreground — the rule the
 * app tiles use for a declared colour on dark surfaces (`appTileColors`).
 * The colour reaches the page only as custom properties, so `dark:` stays a
 * real variant (AGENTS.md section 2, the author-declared colour carve-out).
 *
 * `undefined` when the runtime served no brand colour, or not a hex one: the
 * theme's own `--primary` then applies, in both themes, as before.
 */
export function authBrandPrimary(brandColor: string | undefined): CSSProperties | undefined {
  const hex = brandColor?.trim();
  if (!hex || !hex.startsWith('#')) return undefined;
  const parts = /^(\d+) (\d+)% (\d+)%$/.exec(hexToHSL(hex) ?? '');
  if (!parts) return undefined;
  const [h, sat, l] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  const onLight = contrastRatio(hex, ON_BRAND_LIGHT) ?? 0;
  const onDark = contrastRatio(hex, ON_BRAND_DARK) ?? 0;
  const darkSat = sat > 80 ? Math.max(sat - 10, 70) : sat;
  return {
    '--os-auth-primary': `${h} ${sat}% ${l}%`,
    '--os-auth-primary-fg': onLight >= onDark ? ON_BRAND_LIGHT_HSL : ON_BRAND_DARK_HSL,
    '--os-auth-primary-dark': `${h} ${darkSat}% ${Math.max(l, 65)}%`,
    '--os-auth-primary-fg-dark': ON_BRAND_DARK_HSL,
  } as CSSProperties;
}

/**
 * Literal utilities so Tailwind emits them; the values arrive as custom
 * properties. Both layers are set: the theme's `--primary` triplet, and the
 * `--color-*` tokens the utilities (`bg-primary`, `ring-ring`) read, which the
 * theme resolves once at the root and so do not follow a `--primary` set lower.
 */
const AUTH_BRAND_PRIMARY_CLASSES = [
  '[--primary:var(--os-auth-primary)] [--primary-foreground:var(--os-auth-primary-fg)] [--ring:var(--os-auth-primary)]',
  '[--color-primary:hsl(var(--os-auth-primary))] [--color-primary-foreground:hsl(var(--os-auth-primary-fg))] [--color-ring:hsl(var(--os-auth-primary))]',
  'dark:[--primary:var(--os-auth-primary-dark)] dark:[--primary-foreground:var(--os-auth-primary-fg-dark)] dark:[--ring:var(--os-auth-primary-dark)]',
  'dark:[--color-primary:hsl(var(--os-auth-primary-dark))] dark:[--color-primary-foreground:hsl(var(--os-auth-primary-fg-dark))] dark:[--color-ring:hsl(var(--os-auth-primary-dark))]',
].join(' ');

function isCanonicalCloudHost(host: string): boolean {
  const bare = host.split(':')[0]!.toLowerCase();
  return /^cloud\./.test(bare);
}

/**
 * Local dev / loopback hosts carry no tenant meaning, so the host pill
 * (which exists to disambiguate the SSO workspace) is just noise there.
 */
function isLocalHost(host: string): boolean {
  const bare = host.split(':')[0]!.toLowerCase();
  return bare === 'localhost' || bare === '127.0.0.1' || bare === '[::1]' || bare.endsWith('.local');
}

function currentHost(): string | null {
  if (typeof window === 'undefined') return null;
  return window.location.host || null;
}

/**
 * Restrained brand mark shown above the auth card — a layered "stack" glyph
 * on a 36 px `--primary` tile plus the product wordmark (18 px / 600).
 *
 * An uploaded logo replaces the glyph tile and is drawn at the same 36 px
 * height with its width following its own aspect ratio, up to 160 px: a square
 * logo stays a 36 px square, a 4:1 wordmark comes out 144 × 36 instead of a
 * thin strip squeezed into the square. The logo brings its own colours, so it
 * sits on no `--primary` chip and carries no padding.
 *
 * The product name is server-driven (runtime-config `branding.productName`,
 * default "ObjectOS") so downstream operators can rebrand the auth surface
 * without code changes. We never hard-code a vendor name here.
 */
function BrandMark() {
  const productName = getProductName();
  const logoUrl = getLogoUrl();
  return (
    <div className="flex items-center justify-center gap-2.5 select-none">
      {logoUrl ? (
        <span data-testid="auth-brand-tile" className="inline-flex h-9 shrink-0 items-center">
          <img
            data-testid="auth-brand-logo"
            src={logoUrl}
            alt={productName}
            className="h-9 w-auto max-w-40 rounded-xl object-contain"
          />
        </span>
      ) : (
        <span
          data-testid="auth-brand-tile"
          className="inline-flex h-9 w-9 items-center justify-center overflow-hidden rounded-xl bg-primary text-primary-foreground shadow-sm shadow-primary/30"
        >
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 2 2 7l10 5 10-5-10-5Z" />
            <path d="m2 17 10 5 10-5" />
            <path d="m2 12 10 5 10-5" />
          </svg>
        </span>
      )}
      <span data-testid="auth-brand-name" className="text-lg font-semibold tracking-tight text-foreground">
        {productName}
      </span>
    </div>
  );
}

export function AuthLayout({ children, formWidth = 'sm' }: AuthLayoutProps) {
  const { t } = useObjectTranslation();
  const widthCls = FORM_WIDTH_CLASS[formWidth];

  const host = currentHost();
  const showHostPill = !!host && !isCanonicalCloudHost(host) && !isLocalHost(host);
  // The Community edition carries the default wordmark and says what it is
  // built on; a runtime that pushed its own `branding.productName` (Cloud,
  // Enterprise, a cloud-connected workspace) keeps its single brand line.
  const showPoweredBy = isDefaultProductName();
  const brandPrimary = authBrandPrimary(getServedBrandColor());

  useEffect(() => {
    if (typeof document === 'undefined' || !host) return;
    const original = document.title;
    if (showHostPill) document.title = host;
    return () => {
      document.title = original;
    };
  }, [host, showHostPill]);

  return (
    // `isolate` makes this root a stacking context, so the `-z-10` depth layer
    // below paints above the root's own `bg-background` and under the form.
    // Without it the layer sank beneath that background and neither the dot
    // grid nor the glow ever showed (objectui#12600).
    <div
      data-testid="auth-layout"
      data-brand-primary={brandPrimary ? '' : undefined}
      style={brandPrimary}
      className={cn(
        'relative isolate flex min-h-svh w-full items-center justify-center overflow-hidden bg-background p-6',
        brandPrimary && AUTH_BRAND_PRIMARY_CLASSES,
      )}
    >
      {/* Refined depth: a faint dot-grid fading toward the edges, plus a single
          soft glow behind the card, tinted from `--primary` at 10 % in both
          themes. Kept very low-opacity so the canvas reads as calm and
          neutral, not a marketing wash. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute inset-0 bg-[radial-gradient(hsl(var(--border))_1px,transparent_1px)] bg-[length:22px_22px] opacity-[0.35] dark:opacity-[0.25] [mask-image:radial-gradient(ellipse_at_center,black,transparent_72%)] [-webkit-mask-image:radial-gradient(ellipse_at_center,black,transparent_72%)]" />
        <div
          data-testid="auth-glow"
          className="absolute left-1/2 top-1/2 h-[34rem] w-[34rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/10 blur-3xl"
        />
      </div>

      <div className={cn('flex w-full flex-col gap-5', widthCls)}>
        <BrandMark />
        {showHostPill ? (
          <div className="flex justify-center">
            <span
              className="rounded-full border border-border/60 bg-background/60 px-2 py-0.5 font-mono text-xs uppercase tracking-wide text-muted-foreground"
              title={t('auth.shell.tenantHostHint', {
                defaultValue: 'You are signing in to this system',
              })}
            >
              {host}
            </span>
          </div>
        ) : null}
        {children}
        {showPoweredBy ? (
          <p className="text-center text-xs text-muted-foreground">
            <a
              data-testid="auth-powered-by"
              href={OBJECTSTACK_SITE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center underline-offset-4 hover:text-foreground hover:underline sm:min-h-0"
            >
              {t('auth.shell.poweredBy', { defaultValue: 'Powered by ObjectStack' })}
            </a>
          </p>
        ) : null}
      </div>
    </div>
  );
}
