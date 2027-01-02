/**
 * RegisterPage — Console-hosted sign-up surface.
 *
 * Ported from `framework/apps/account/src/routes/register.tsx`. Wraps
 * `<RegisterForm>` from `@object-ui/auth` and layers Console-specific
 * concerns:
 *
 *  - Bounces to `/login` if `emailPassword.disableSignUp === true`
 *    (defense-in-depth; the server-side gate is the source of truth).
 *  - Under an audience posture closed to strangers (`invite_only`), shows
 *    the form only to an invitation redirect or on a deployment with no
 *    owner yet, and otherwise explains that registration is by invitation
 *    BEFORE the form — see `decideSignUpOffer` in `@object-ui/app-shell`, the
 *    one decision this page shares with the package's exported
 *    `DefaultRegisterPage` (objectui#11691, objectui#11705).
 *  - Offers nothing until the config read ANSWERS (objectui#11806): while it
 *    is pending the page shows its spinner, and when it fails it shows the
 *    same "Cannot connect to server" panel with Retry as `/login`, in place
 *    of the form. The sign-up request goes to the same server, so a
 *    live-looking form would only have deferred that news to the submit.
 *  - Routes to `/verify-email-prompt` when the server requires email
 *    verification before sign-in, and carries `?redirect=` into the
 *    verification mail's link so it survives the inbox (objectui#10893).
 *  - Replays an `/oauth2/authorize` query string when the user landed
 *    here mid-SSO so the IdP can continue the flow post-signup.
 *  - Forwards to the mobile sign-in hand-off when `?redirect=` names it,
 *    exactly as `/login` does (#29971, `./handoffRedirect`).
 *  - Draws `/login`'s footer under the form — the locale switch and the
 *    privacy / terms links the server's auth config serves, from the same
 *    reader (#25885): sign-up is where a visitor accepts the terms.
 *  - Opened from an invitation the server no longer knows, draws app-shell's
 *    `InvitationGoneNotice` in place of the form; a sign-up refused with
 *    `SELF_REGISTRATION_CLOSED` re-reads the preview, so an invitation that
 *    went away meanwhile ends the same way and a live one names the address
 *    it was sent to (#27509).
 *  - Registered from an invitation link, accepts THAT invitation as the new
 *    account and enters its organization, instead of stopping on the accept
 *    page and then on "Invitation accepted" (#30125, app-shell's
 *    `useInvitationSignUpJoin`). An address the server refuses goes on to the
 *    accept page as before, which shows the refusal.
 *  - A language picked in the footer's menu before signing up is saved as the
 *    new person's own (app-shell's `saveSignInLanguagePick`), awaited before
 *    every exit of the post-signup step, as `/login` does (#30338). *  - On a deployment with no account yet (the server's `hasOwner: false`), the
 *    card says the account being created owns the deployment, the way `/login`
 *    leads that visitor here.
 *  - For an ordinary sign-up, draws the host's sign-up offer
 *    (`features.signUpOffer`: what the account gets) under the card's
 *    description; never for an invitation sign-up or the first owner
 *    (objectstack#40020). An offer that names the application the visitor
 *    came to get is drawn as a two-column card instead
 *    (`./SignUpApplicationPanel`, objectstack#48488): the application on the
 *    left, the form on the right, no brand row, and the product named in the
 *    footer.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth, RegisterForm, AuthFormHeader, AUTH_LINK_CLASS, isInAppPath } from '@object-ui/auth';
import type { AuthPublicConfig } from '@object-ui/auth';
import { useObjectTranslation } from '@object-ui/i18n';
import { Card } from '@object-ui/components';
import {
  signUpCaptchaFailedMessage,
  signUpRefusalMessages,
  decideSignUpOffer,
  isInvitationRedirect,
  needsOwnerProbe,
  useBootstrapProbe,
  postureHasOrgWall,
  InvitationGoneNotice,
  invitationArrivalCopy,
  invitationIdOf,
  useInvitationArrival,
  useInvitationSignUpJoin,
  hasSignInLanguagePick,
  saveSignInLanguagePick,
} from '@object-ui/app-shell';
import { AuthLayout } from './AuthLayout';
import { followOauthAuthorize } from './followAuthorize';
import { handoffMarkQuery, useHandoffRedirect, verificationCallbackURL } from './handoffRedirect';
import { VERIFICATION_SENT_PARAM } from './verifyEmailPromptQuery';
// Was a second module-private copy of LoginPage's helper; both now share one
// implementation — objectui#4181. Behaviour here is unchanged.
import { withConsoleBase } from '../../utils/consoleBase';
import { ServerUnreachable } from './LoginPage';
import { AuthFooter, RegisterConsent, readLegalLinks } from './AuthFooter';
import { SignUpApplicationPanel, type HostSignUpOffer } from './SignUpApplicationPanel';

function RouterLink(props: { href: string; className?: string; children: React.ReactNode }) {
  return (
    <Link to={props.href} className={props.className}>
      {props.children}
    </Link>
  );
}

/**
 * objectstack#40020 — the host's sign-up offer, drawn as given as ONE line of
 * small text under the card's description (maintainer ruling, option A: no
 * panel, no check list, so the form keeps its place on a phone). The title
 * comes first in medium weight; each item follows after a middle dot. The
 * items are a real list (named by the title) laid out inline; each item is
 * an inline block, so the line breaks between items, never inside a short
 * one (an item wider than the card still wraps within itself). The host
 * resolved every word in the
 * request language; the page adds none of its own (ADR-0060: the renderer
 * stays product-neutral), the dot being punctuation.
 */
function SignUpOfferNote({ offer }: { offer: HostSignUpOffer }) {
  return (
    <div
      data-testid="register-sign-up-offer"
      className="text-center text-[13px] leading-relaxed text-muted-foreground"
    >
      <span id="register-sign-up-offer-title" className="font-medium text-foreground">
        {offer.title}
      </span>
      <ul aria-labelledby="register-sign-up-offer-title" className="inline">
        {offer.lines.map((line, index) => (
          <li key={index} className="inline-block max-w-full">
            <span aria-hidden="true" className="mx-1.5">·</span>
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function RegisterPage() {
  const { t } = useObjectTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const redirect = params.get('redirect');
  const {
    user,
    session,
    isLoading,
    organizations,
    isOrganizationsLoading,
    activeOrganization,
    switchOrganization,
    getAuthConfig,
  } = useAuth();
  // #29971 — the mobile sign-in hand-off, as on `/login`: a sign-up from the
  // system auth session ends there too, and a session too old for it keeps
  // the form up (see `./handoffRedirect`).
  const handoff = useHandoffRedirect(redirect, { user, session, isLoading });
  const signUpNeeded = !user || handoff.holdForSignIn;

  // The public auth config and where its read stands (objectui#11806), as on
  // `/login`: `loading` until `getAuthConfig()` settles, `failed` once it
  // rejected — the auth client has already retried by then — and `known` once
  // the server answered. `authConfig` stays `null` until `known`, and the
  // offer is consulted only once the read is `known`. `configReadAttempt`
  // counts Retry presses, and re-runs the read below.
  const [authConfig, setAuthConfig] = useState<AuthPublicConfig | null>(null);
  const [configRead, setConfigRead] = useState<'loading' | 'failed' | 'known'>('loading');
  const [configReadAttempt, setConfigReadAttempt] = useState(0);
  const retryConfigRead = () => {
    setConfigRead('loading');
    setConfigReadAttempt((n) => n + 1);
  };
  // A retry in flight keeps the unreachable state up (its button reads
  // "Retrying…") rather than flashing the form before the server has answered.
  const serverUnreachable =
    configRead === 'failed' || (configRead === 'loading' && configReadAttempt > 0);
  const [autoSelectingOrg, setAutoSelectingOrg] = useState(false);
  // Fire the OAuth hand-off fetch at most once (see LoginPage).
  const ssoHandoffStartedRef = useRef(false);
  // And the mobile sign-in hand-off navigation.
  const mobileHandoffStartedRef = useRef(false);
  // And the entry into the organization an invitation sign-up joined (#30125).
  const invitationEntryStartedRef = useRef(false);
  // #30338 — a language picked on this page, saved as the new person's own
  // before any exit below navigates away (as on `/login`). The ref is the
  // once-only latch; the state re-runs the post-signup effect when the save
  // has settled.
  const signInPickSaveRef = useRef<'idle' | 'saving' | 'settled'>('idle');
  const [signInPickSaved, setSignInPickSaved] = useState(false);

  // See LoginPage: `isLoading` is overloaded (initial session check + every
  // in-flight signUp). Latch once the first check resolves so a failed
  // registration does not unmount <RegisterForm> and discard the error banner
  // it holds in local state.
  const [hasBootstrapped, setHasBootstrapped] = useState(false);
  useLayoutEffect(() => {
    if (!isLoading) setHasBootstrapped(true);
  }, [isLoading]);

  // Probe public auth config — what this visitor is offered follows from it.
  // Once on mount, and again on each Retry after a failed read.
  useEffect(() => {
    let cancelled = false;
    getAuthConfig()
      .then((cfg) => {
        if (cancelled) return;
        setAuthConfig(cfg ?? null);
        setConfigRead('known');
      })
      .catch(() => {
        // The server did not answer (the auth client retried first): say so
        // instead of drawing a form whose submit goes to the same server.
        if (!cancelled) setConfigRead('failed');
      });
    return () => {
      cancelled = true;
    };
  }, [getAuthConfig, configReadAttempt]);

  // objectui#11691 — the offer reads `disableSignUp` AND the audience posture;
  // see app-shell's `decideSignUpOffer`, which consults the bootstrap probe
  // only for a posture closed to strangers. The probe runs for every posture
  // that offers a form to a visitor not invited (`needsOwnerProbe`), so the
  // deployment's first visitor is told the account they create is the owner.
  const invitationRedirect = isInvitationRedirect(redirect);
  const ownerProbe = useBootstrapProbe(
    configRead === 'known' &&
      hasBootstrapped &&
      signUpNeeded &&
      needsOwnerProbe(authConfig, invitationRedirect),
  );
  const bootstrap = ownerProbe.status;
  const signUpOffer = decideSignUpOffer(authConfig, { invitationRedirect, bootstrap });
  // The server answered that nobody has an account here yet: this sign-up
  // creates the deployment's owner. objectstack#40859 — never under a walled
  // tenancy posture (`group`, `isolated`), where the first registrant is not
  // promoted (ruling 7618467217 item 12); there the card keeps its ordinary
  // sign-up copy.
  const firstOwner =
    ownerProbe.noOwner
    && !invitationRedirect
    && !postureHasOrgWall(authConfig?.features?.tenancyPosture);
  // #26473 — who invited this visitor, and to what; `null` keeps the generic
  // copy. #27509 — `gone` when the server no longer knows the invitation.
  const invitationArrival = useInvitationArrival(redirect);
  const invitationCopy = invitationRedirect
    ? invitationArrivalCopy('register', invitationArrival.preview, t)
    : null;
  // #30125 — the sign-up made on this page from an invitation link accepts it.
  const invitationJoin = useInvitationSignUpJoin(redirect);

  // Sign-up switched off — bounce to /login.
  useEffect(() => {
    if (signUpOffer !== 'closed') return;
    const search = redirect ? `?redirect=${encodeURIComponent(redirect)}${handoffMarkQuery(redirect)}` : '';
    navigate(`/login${search}`, { replace: true });
  }, [signUpOffer, navigate, redirect]);

  // Post-signup orchestration mirrors LoginPage exactly.
  useEffect(() => {
    if (!user) return;

    // 0. A language picked on this page while signed out (#30338): saved as
    //    this person's own when they have none, and AWAITED before every exit
    //    below — each leaves by a full navigation, which ends the page-load
    //    that knows the pick was made here, and a write sent beside it races
    //    the unload. Without a pick nothing is sent and nothing waits. A failed
    //    save does not hold the sign-up: the pick still applies on this device.
    //    A session the hand-off would refuse is not a sign-in yet: skipped.
    if (signInPickSaveRef.current === 'saving') return;
    if (
      signInPickSaveRef.current === 'idle' &&
      !handoff.holdForSignIn &&
      hasSignInLanguagePick()
    ) {
      signInPickSaveRef.current = 'saving';
      void saveSignInLanguagePick(String(user.id)).finally(() => {
        signInPickSaveRef.current = 'settled';
        setSignInPickSaved(true);
      });
      return;
    }

    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (sp.has('client_id') && sp.has('redirect_uri')) {
        if (!ssoHandoffStartedRef.current) {
          ssoHandoffStartedRef.current = true;
          followOauthAuthorize(window.location.search);
        }
        return;
      }
    }

    // #29971 — the mobile sign-in hand-off, before the organization steps,
    // by script from this page (see LoginPage).
    if (handoff.target) {
      if (handoff.holdForSignIn) return;
      if (!mobileHandoffStartedRef.current) {
        mobileHandoffStartedRef.current = true;
        window.location.assign(handoff.target);
      }
      return;
    }

    // #30125 — registered from an invitation link: hold while the acceptance
    // is in flight, then enter the organization it joined. A refusal falls
    // through to the steps below, which open the accept page as before.
    if (invitationJoin === 'joining') return;
    if (invitationJoin === 'joined') {
      if (!invitationEntryStartedRef.current) {
        invitationEntryStartedRef.current = true;
        window.location.assign(withConsoleBase('/'));
      }
      return;
    }

    if (!activeOrganization) {
      if (isOrganizationsLoading || autoSelectingOrg) return;
      if (organizations.length === 1) {
        setAutoSelectingOrg(true);
        switchOrganization(organizations[0].id)
          .catch(() => undefined)
          .finally(() => setAutoSelectingOrg(false));
        return;
      }
      if (organizations.length === 0) {
        window.location.assign(withConsoleBase(isInAppPath(redirect) ? redirect : '/'));
        return;
      }
      window.location.assign(withConsoleBase('/organizations'));
      return;
    }

    if (autoSelectingOrg) return;
    window.location.assign(withConsoleBase(isInAppPath(redirect) ? redirect : '/'));
  }, [
    user,
    activeOrganization,
    organizations,
    isOrganizationsLoading,
    autoSelectingOrg,
    redirect,
    switchOrganization,
    handoff.target,
    handoff.holdForSignIn,
    invitationJoin,
    signInPickSaved,
  ]);

  // The first session check has answered and nobody is signed in: the page is
  // talking to a visitor, so a failed config read is theirs to see.
  const awaitingSession = (isLoading && !hasBootstrapped) || !signUpNeeded;
  if (!awaitingSession && serverUnreachable) {
    return (
      <AuthLayout formWidth="md">
        <Card className="border-border/60 px-4 py-8 shadow-sm shadow-primary/5 backdrop-blur supports-[backdrop-filter]:bg-card/95">
          <ServerUnreachable retrying={configRead === 'loading'} onRetry={retryConfigRead} />
        </Card>
      </AuthLayout>
    );
  }

  if (
    awaitingSession ||
    configRead !== 'known' ||
    signUpOffer === 'closed' ||
    signUpOffer === 'pending'
  ) {
    return (
      <AuthLayout>
        <div className="flex flex-col items-center gap-3 py-10 text-sm text-muted-foreground">
          <div className="size-6 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent" />
        </div>
      </AuthLayout>
    );
  }

  const loginUrl = redirect ? `/login?redirect=${encodeURIComponent(redirect)}${handoffMarkQuery(redirect)}` : '/login';
  const legalLinks = readLegalLinks(authConfig);
  // objectui#10893 — when the server gates sign-in on email verification, the
  // mail's link is the only road back, so it must carry `?redirect=` (e.g. the
  // invitation the user registered from). Only a safe in-app target is
  // forwarded; anything else would be refused by the server and fail sign-up.
  // A hand-off `redirect` returns to the "go back to the app" landing instead
  // (#30157, `./handoffRedirect` rule 6).
  const mailCallbackURL = verificationCallbackURL(redirect);
  // objectstack#40020 — what the host says the account gets, for an ordinary
  // sign-up only: an invitee joins an organization that exists, and the first
  // owner creates the deployment; neither is the account the offer describes.
  const hostOffer =
    !invitationRedirect && !firstOwner ? authConfig?.features?.signUpOffer : undefined;
  const offeredApplication = hostOffer?.application;

  // #27509 — the server no longer knows this invitation: no form to fill.
  if (invitationRedirect && invitationArrival.gone) {
    return (
      <AuthLayout formWidth="md">
        <Card className="border-border/60 px-4 py-8 shadow-sm shadow-primary/5 backdrop-blur supports-[backdrop-filter]:bg-card/95">
          <InvitationGoneNotice />
        </Card>
        <AuthFooter privacyUrl={legalLinks.privacyUrl} termsUrl={legalLinks.termsUrl} />
      </AuthLayout>
    );
  }

  // objectui#11691 — registration here is by invitation only. Say so BEFORE
  // the form instead of refusing the finished form with
  // `SELF_REGISTRATION_CLOSED`; the sentence is that refusal's own copy.
  if (signUpOffer === 'by-invitation') {
    return (
      <AuthLayout formWidth="md">
        <Card className="border-border/60 px-4 py-8 shadow-sm shadow-primary/5 backdrop-blur supports-[backdrop-filter]:bg-card/95">
          <div
            data-testid="register-by-invitation"
            className="mx-auto flex w-full flex-col justify-center space-y-7 sm:w-[400px]"
          >
            <AuthFormHeader
              // [#40303 item 9] Nothing can be created here: the title says so.
              title={t('auth.register.byInvitationTitle', { defaultValue: 'Registration is by invitation' })}
              description={t('auth.register.errors.selfRegistrationClosed', {
                defaultValue:
                  'Self-registration is not open on this system. Ask an administrator for an invitation.',
              })}
            />
            <p className="px-8 text-center text-sm text-muted-foreground">
              {t('auth.register.hasAccountText', { defaultValue: 'Already have an account?' })}{' '}
              <Link to={loginUrl} className={AUTH_LINK_CLASS}>
                {t('auth.register.signInText', { defaultValue: 'Sign in' })}
              </Link>
            </p>
          </div>
        </Card>
      </AuthLayout>
    );
  }

  const form = (
      <RegisterForm
        hideHeader={Boolean(offeredApplication)}
        // #25886 — an invitee is told to register the invited address: the
        // invitation is accepted only by the account that carries it. #26473 —
        // with the preview, the card names the inviter and the organization,
        // and shows the masked address; the email field stays empty.
        title={
          invitationCopy
            ? invitationCopy.title
            : firstOwner
              ? t('auth.register.firstOwner.title', { defaultValue: 'Create the owner account' })
              : t('auth.register.title', { defaultValue: 'Create an account' })
        }
        description={
          invitationCopy
            ? invitationCopy.description
            : firstOwner
              ? t('auth.register.firstOwner.description', {
                  defaultValue:
                    'Nobody has an account here yet. The account you create now owns this deployment; you can invite colleagues after.',
                })
              : t('auth.register.description', {
                  defaultValue: 'Create your account to start building.',
                })
        }
        loginUrl={loginUrl}
        verificationCallbackURL={mailCallbackURL}
        // The sign-up presents the invitation its link names: under
        // `invite_only` the server admits a sign-up only by it.
        invitationId={invitationIdOf(redirect) ?? undefined}
        linkComponent={RouterLink}
        // Server refusal `code` → localized end-user text: the one map both
        // register pages pass, owned by `@object-ui/app-shell` (objectui#11030).
        errorMessages={signUpRefusalMessages(
          t,
          invitationRedirect ? { preview: invitationArrival.preview } : undefined,
          // A refused origin names the served address to open instead (objectstack#40296).
          { publicBaseUrl: authConfig?.features?.publicBaseUrl },
        )}
        // #27509 — a refused invitee re-reads the preview: the invitation may
        // have gone away since the page opened.
        onError={(error) => {
          if (invitationRedirect && (error as Error & { code?: string }).code === 'SELF_REGISTRATION_CLOSED') {
            invitationArrival.recheck();
          }
        }}
        onVerificationRequired={(email) => {
          const sp = new URLSearchParams();
          sp.set('email', email);
          if (redirect) sp.set('redirect', redirect);
          // The sign-up has sent the verification mail (objectstack#34706).
          sp.set(VERIFICATION_SENT_PARAM, '1');
          navigate(`/verify-email-prompt?${sp.toString()}${handoffMarkQuery(redirect)}`, { replace: true });
        }}
        labels={{
          nameLabel: t('auth.register.nameLabel', { defaultValue: 'Name' }),
          namePlaceholder: t('auth.register.namePlaceholder', { defaultValue: 'John Doe' }),
          emailLabel: t('auth.register.emailLabel', { defaultValue: 'Email' }),
          emailPlaceholder: t('auth.register.emailPlaceholder', { defaultValue: 'name@example.com' }),
          passwordLabel: t('auth.register.passwordLabel', { defaultValue: 'Password' }),
          passwordPlaceholder: t('auth.register.passwordPlaceholder', {
            defaultValue: 'At least {min} characters',
          }),
          confirmPasswordLabel: t('auth.register.confirmPasswordLabel', {
            defaultValue: 'Confirm Password',
          }),
          confirmPasswordPlaceholder: t('auth.register.confirmPasswordPlaceholder', {
            defaultValue: 'Repeat it',
          }),
          passwordMismatchError: t('auth.register.passwordMismatchError', {
            defaultValue: 'Passwords do not match',
          }),
          passwordTooShortError: t('auth.register.passwordTooShortError', {
            defaultValue: 'Password must be at least {min} characters',
          }),
          nameRequiredError: t('auth.register.nameRequiredError', { defaultValue: 'Enter your name' }),
          emailRequiredError: t('auth.register.emailRequiredError', {
            defaultValue: 'Enter your email address',
          }),
          emailInvalidError: t('auth.register.emailInvalidError', {
            defaultValue: 'Enter an email address such as name@example.com',
          }),
          submitButton: t('auth.register.submitButton', { defaultValue: 'Create Account' }),
          submittingButton: t('auth.register.submittingButton', { defaultValue: 'Creating account…' }),
          hasAccountText: t('auth.register.hasAccountText', { defaultValue: 'Already have an account?' }),
          signInText: t('auth.register.signInText', { defaultValue: 'Sign in' }),
          // `{provider}` is `SocialSignInButtons`' own single-brace hole — kept
          // out of i18next's `{{…}}` interpolation on purpose.
          socialButton: t('auth.register.socialButton', { defaultValue: 'Sign up with {provider}' }),
          orText: t('auth.register.orText', { defaultValue: 'or continue with email' }),
          captchaFailed: signUpCaptchaFailedMessage(t),
          captchaRetry: t('auth.register.captchaRetry', { defaultValue: 'Retry' }),
        }}
        // The opt-in Turnstile challenge: served only while the server's
        // sign-up door requires a token; absent, the form is unchanged.
        turnstileSiteKey={authConfig?.features?.turnstileSiteKey}
        // objectstack#39869 item 1 — what creating the account agrees to, next
        // to the button that does it; the footer keeps its links.
        consent={legalLinks.privacyUrl || legalLinks.termsUrl
          ? <RegisterConsent privacyUrl={legalLinks.privacyUrl} termsUrl={legalLinks.termsUrl} />
          : undefined}
        intro={hostOffer && !offeredApplication ? <SignUpOfferNote offer={hostOffer} /> : undefined}
      />
  );

  if (hostOffer && offeredApplication) {
    return (
      <AuthLayout formWidth="split" hideBrand>
        <Card className="grid gap-0 overflow-hidden border-border/60 p-0 shadow-sm shadow-primary/5 backdrop-blur supports-[backdrop-filter]:bg-card/95 lg:grid-cols-[360px_minmax(0,1fr)]">
          <SignUpApplicationPanel application={offeredApplication} lines={hostOffer.lines} />
          <div className="px-4 pb-8 pt-6 lg:px-12 lg:py-10">{form}</div>
        </Card>
        <AuthFooter privacyUrl={legalLinks.privacyUrl} termsUrl={legalLinks.termsUrl} showPoweredBy />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout formWidth="md">
      <Card className="border-border/60 px-4 py-8 shadow-sm shadow-primary/5 backdrop-blur supports-[backdrop-filter]:bg-card/95">
        {form}
      </Card>
      <AuthFooter privacyUrl={legalLinks.privacyUrl} termsUrl={legalLinks.termsUrl} />
    </AuthLayout>
  );
}

export default RegisterPage;
