/**
 * AuthFooter — the row under the auth card on `/login` and `/register`: the
 * locale switch at the left; at the right the privacy and terms links, each
 * only when the server's auth config serves its URL.
 *
 * Lifted out of `LoginPage` unchanged (objectui#12600) so the sign-up page,
 * where a visitor accepts the terms, draws the same links from the same reader
 * instead of a copy (#25885).
 *
 * With `showPoweredBy` it also names the product in the middle, for a page that
 * draws no brand row above its card.
 *
 * No version or environment pill: the runtime config the preview badge reads
 * (`GET /api/v1/runtime/config`) carries the platform stage and no product
 * version or environment label, so there is nothing to print (objectui#12600).
 */

import type { AuthPublicConfig } from '@object-ui/auth';
import { useObjectTranslation } from '@object-ui/i18n';
import { cn } from '@object-ui/components';
import { LocaleSwitcher, getProductName } from '@object-ui/app-shell';

/**
 * Accept a legal-link URL from the server only as an absolute http(s) URL or a
 * same-origin path. Anything else (a `javascript:` URL, a protocol-relative
 * `//host`, a non-string) renders no link.
 */
function legalHref(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const href = value.trim();
  if (/^https?:\/\//i.test(href)) return href;
  if (href.startsWith('/') && !href.startsWith('//')) return href;
  return undefined;
}

/**
 * The legal links the server's public auth config serves: `features.termsUrl`
 * and `features.privacyUrl`, which the spec lists among its non-flag keys
 * (`PUBLIC_AUTH_CONFIG_NON_FLAG_KEYS`) and the runtime defaults to its own
 * public pages, or omits when an operator blanks them. `AuthPublicConfig` does
 * not declare the two keys, so they are read here by name; nothing is
 * rendered for a key the server did not send.
 */
export function readLegalLinks(cfg: AuthPublicConfig | null): { privacyUrl?: string; termsUrl?: string } {
  const features = cfg?.features as { privacyUrl?: unknown; termsUrl?: unknown } | undefined;
  return { privacyUrl: legalHref(features?.privacyUrl), termsUrl: legalHref(features?.termsUrl) };
}

export function AuthFooter({
  privacyUrl,
  termsUrl,
  showPoweredBy = false,
}: {
  privacyUrl?: string;
  termsUrl?: string;
  showPoweredBy?: boolean;
}) {
  const { t } = useObjectTranslation();
  // On a phone (below `sm`) each control here is a 44 px touch target.
  const linkClass =
    'inline-flex min-h-[44px] min-w-[44px] items-center justify-center underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:underline sm:min-h-0 sm:min-w-0';
  return (
    <div
      data-testid="auth-footer"
      className={cn(
        'min-h-8 items-center gap-3 px-1 text-xs text-muted-foreground',
        // Equal outer columns keep the product name centred under the card.
        showPoweredBy ? 'grid grid-cols-[1fr_auto_1fr]' : 'flex justify-between',
      )}
    >
      {/* LocaleSwitcher draws a 32 px icon button; grow it to 44 px on a phone. */}
      <div className="flex items-center max-sm:[&_button]:size-11">
        <LocaleSwitcher />
      </div>
      {showPoweredBy ? (
        <span data-testid="auth-footer-powered-by" className="text-center">
          {t('auth.shell.poweredByProduct', {
            product: getProductName(),
            defaultValue: 'Powered by {{product}}',
          })}
        </span>
      ) : null}
      {privacyUrl || termsUrl ? (
        <span className="inline-flex items-center gap-2.5 justify-self-end">
          {privacyUrl ? (
            <a href={privacyUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
              {t('auth.login.footer.privacy', { defaultValue: 'Privacy' })}
            </a>
          ) : null}
          {termsUrl ? (
            <a href={termsUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
              {t('auth.login.footer.terms', { defaultValue: 'Terms' })}
            </a>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

/** Stand-ins for the two links inside the translated consent sentence. */
const TERMS_SLOT = '\uE000terms\uE000';
const PRIVACY_SLOT = '\uE000privacy\uE000';


/**
 * The sign-up's consent line, drawn under its submit button (objectstack#39869
 * item 1): one translated sentence naming what creating the account agrees to,
 * with the terms and the privacy policy as links, from the same served URLs
 * the footer reads. The sentence is translated whole (`auth.register.consent.*`),
 * one per set of links served, so each language orders its own words; the
 * links are put in where the sentence names them. No link served, no line.
 */
export function RegisterConsent({ privacyUrl, termsUrl }: { privacyUrl?: string; termsUrl?: string }) {
  const { t } = useObjectTranslation();
  if (!privacyUrl && !termsUrl) return null;
  // Each sentence by its own literal key, passed only the holes its en value has.
  const sentence = privacyUrl && termsUrl
    ? t('auth.register.consent.both', {
        terms: TERMS_SLOT,
        privacy: PRIVACY_SLOT,
        interpolation: { escapeValue: false },
        defaultValue: 'By creating an account, you agree to the {{terms}} and the {{privacy}}.',
      })
    : termsUrl
      ? t('auth.register.consent.termsOnly', {
          terms: TERMS_SLOT,
          interpolation: { escapeValue: false },
          defaultValue: 'By creating an account, you agree to the {{terms}}.',
        })
      : t('auth.register.consent.privacyOnly', {
          privacy: PRIVACY_SLOT,
          interpolation: { escapeValue: false },
          defaultValue: 'By creating an account, you acknowledge the {{privacy}}.',
        });
  const linkClass = 'underline underline-offset-4 hover:text-foreground';
  const parts = sentence.split(/(\uE000terms\uE000|\uE000privacy\uE000)/);
  return (
    <span data-testid="register-consent-sentence">
      {parts.map((part, i) => {
        if (part === TERMS_SLOT && termsUrl) {
          return (
            <a key={i} href={termsUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
              {t('auth.register.consent.terms', { defaultValue: 'Terms of Service' })}
            </a>
          );
        }
        if (part === PRIVACY_SLOT && privacyUrl) {
          return (
            <a key={i} href={privacyUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
              {t('auth.register.consent.privacy', { defaultValue: 'Privacy Policy' })}
            </a>
          );
        }
        return part;
      })}
    </span>
  );
}
