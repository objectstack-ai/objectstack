/**
 * SignUpApplicationPanel — the application a visitor came to the register page
 * to get (`features.signUpOffer.application`): its icon, the heading, a tagline
 * and the offer's lines, as the host worded them.
 *
 * It is the register card's left column from `lg` up and its top, centred,
 * below that. The heading is the page's `h1`, so the form beside it draws no
 * header of its own. Every word is the host's (ADR-0060: the renderer stays
 * product-neutral).
 */

import { useState } from 'react';
import { Check } from 'lucide-react';
import type { AuthPublicConfig } from '@object-ui/auth';

/** What the host says an account created here gets (`features.signUpOffer`). */
export type HostSignUpOffer = NonNullable<NonNullable<AuthPublicConfig['features']>['signUpOffer']>;
type OfferApplication = NonNullable<HostSignUpOffer['application']>;

const HEADING_ID = 'register-application-heading';

export function SignUpApplicationPanel({
  application,
  lines,
}: {
  application: OfferApplication;
  lines: HostSignUpOffer['lines'];
}) {
  // An icon that does not load leaves no broken image and no gap.
  const [iconFailed, setIconFailed] = useState(false);
  const { heading, tagline, iconUrl } = application;
  return (
    <section
      data-testid="register-application"
      aria-labelledby={HEADING_ID}
      className="flex flex-col items-center px-4 pt-7 text-center lg:items-start lg:justify-center lg:border-r lg:border-border/60 lg:bg-primary/5 lg:px-9 lg:py-10 lg:text-left"
    >
      {iconUrl && !iconFailed ? (
        <img
          data-testid="register-application-icon"
          src={iconUrl}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setIconFailed(true)}
          className="mb-3.5 size-16 object-contain lg:mb-5 lg:size-[72px]"
        />
      ) : null}
      <h1 id={HEADING_ID} className="text-balance text-2xl font-semibold tracking-tight text-foreground">
        {heading}
      </h1>
      {tagline ? (
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground max-lg:hidden">{tagline}</p>
      ) : null}
      {/* One list for both widths: a dotted line on a phone, ticked rows from `lg` up. */}
      <ul className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground lg:mt-7 lg:space-y-3 lg:text-sm lg:text-foreground">
        {lines.map((line, index) => (
          <li key={index} className="inline-block max-w-full lg:flex lg:items-start lg:gap-2.5">
            <Check aria-hidden="true" strokeWidth={2.5} className="mt-0.5 size-[18px] shrink-0 text-primary max-lg:hidden" />
            <span>{line}</span>
            {index < lines.length - 1 ? (
              <span aria-hidden="true" className="mx-1.5 lg:hidden">·</span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
