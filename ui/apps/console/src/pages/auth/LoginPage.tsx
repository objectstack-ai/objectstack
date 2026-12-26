/**
 * LoginPage — Console-hosted sign-in surface.
 *
 * Ported from `framework/apps/account/src/routes/login.tsx`. Wraps
 * `<LoginForm>` from `@object-ui/auth` so the visual + a11y behaviour
 * stays in sync with every other auth surface, then layers Console-
 * specific concerns on top:
 *
 *  - SSO hand-off banner when `client_id` + `redirect_uri` are present
 *    in the query string (better-auth's oauth-provider redirects the
 *    unauthenticated user here before issuing a code).
 *  - Post-login orchestration: replay the original `/oauth2/authorize`
 *    request, forward to the mobile sign-in hand-off when `?redirect=` names
 *    it (#29971, `./handoffRedirect`), auto-select the user's single
 *    organization, or honour a safe `?redirect=` target.
 *  - Offers the "Sign up" link only when the server would accept a sign-up
 *    from this visitor: never under `emailPassword.disableSignUp === true`,
 *    and under an audience posture closed to strangers (`invite_only`) only
 *    for an invitation redirect or a deployment with no owner yet — see
 *    `decideSignUpOffer` in `@object-ui/app-shell`, the one decision this page
 *    shares with the package's exported `DefaultLoginPage` (objectui#11691,
 *    objectui#11705). The link waits for the config read to ANSWER: while it
 *    is pending, or after it failed, the posture is unknown and nothing is
 *    offered (objectui#11806).
 *  - Says so when the server cannot be reached: a failed config read replaces
 *    the form with "Cannot connect to server" and a Retry that reads it again
 *    (objectui#11806). The sign-in request goes to the same server, so a
 *    live-looking form would only have deferred that news to the submit.
 *
 * A visitor who arrived signed out from an invitation link
 * (`?redirect=/accept-invitation/ID`) is greeted for that invitation instead
 * of as a returning user, and, where sign-up is offered, gets app-shell's
 * `InvitationSignUpPrompt` above the form in place of the small "Sign up"
 * link — the same prompt `DefaultLoginPage` shows (#25886). The greeting
 * names the organization and the inviter when the signed-out invitation
 * preview answers, with the masked invited address as the one to use (#26473,
 * app-shell's `useInvitationArrival`); otherwise it keeps the generic copy.
 * For an invitation the server no longer knows, the card holds app-shell's
 * `InvitationGoneNotice` alone: no prompt, no form (#27509).
 *
 * A deployment with no account yet — `GET /auth/bootstrap-status` answered
 * `hasOwner: false`, the probe whose `status` also switches the footer between
 * "Sign up" and "Have an invitation?" — is set up, not signed in to: the card
 * says so and leads with Create the owner account (the first-run owner wizard
 * at `/setup`, objectstack#40859), with the sign-in form below it. Only on the
 * server's own answer: a probe that failed keeps the returning-user copy. Never
 * under a walled tenancy posture, where the first registrant is not promoted,
 * nor with sign-up turned off (objectstack#41265): there the card asks to sign
 * in and welcomes nobody back.
 *
 * A wrong password names the administrator instead of promising a reset when
 * the server reports that no mail leaves this deployment
 * (`features.emailDelivery: false`, see app-shell's `signInRefusalMessages`).
 *
 * Layout (objectui#12600): one 400 px column — brand mark, the card, a footer.
 * The card carries this page's own two-line header, so `<LoginForm>` renders
 * with `hideHeader`. On a dev instance the card's last row offers a one-click
 * sign-in as the seeded admin; the footer holds the locale switch and the
 * legal links the server's auth config serves.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  useAuth,
  LoginForm,
  isInAppPath,
  AuthErrorBanner,
  AuthAlertIcon,
  AuthFormHeader,
  AuthSpinner,
  AUTH_PRIMARY_BUTTON_CLASS,
  AUTH_LINK_CLASS,
} from '@object-ui/auth';
import type { AuthPublicConfig, LoginFormSignInStep } from '@object-ui/auth';
import { useObjectTranslation } from '@object-ui/i18n';
import { Card } from '@object-ui/components';
import {
  signInRefusalMessages,
  decideSignUpOffer,
  isInvitationRedirect,
  needsOwnerProbe,
  useBootstrapProbe,
  postureHasOrgWall,
  InvitationGoneNotice,
  InvitationLinkHint,
  InvitationSignUpPrompt,
  invitationArrivalCopy,
  useInvitationArrival,
  hasSignInLanguagePick,
  saveSignInLanguagePick,
  getRuntimeConfig,
} from '@object-ui/app-shell';
import { AuthLayout } from './AuthLayout';
import { AuthFooter, readLegalLinks } from './AuthFooter';
import { followOauthAuthorize } from './followAuthorize';
import { useOauthPromptLogin, withoutPromptLogin } from './oauthPromptLogin';
import { handoffMarkQuery, useHandoffRedirect } from './handoffRedirect';
import {
  accessDeniedExits,
  holdsSignedInPerson,
  REFUSAL_REASON_PARAM,
  ssoCallbackRefusalMessage,
  type AccessDeniedExits,
} from './ssoCallbackRefusal';
import { REFUSED_SIGN_IN_WAY_ON, RefusalTechnicalDetails, RefusedSignInNotice } from './RefusedSignInNotice';
import {
  clearPromptLoginStart,
  decideDirectSignIn,
  directSignInStartUrl,
  isWrongAccountRefusal,
  notePromptLoginStart,
  readPromptLoginRestart,
} from './directSignIn';
import { useHandoffClientName } from './handoffClientName';
// Was module-private here; lifted to a shared module so `SetupPage` (whose
// first-run exits went without it) and `RegisterPage` (which had copied it)
// share ONE implementation — objectui#4181. Behaviour here is unchanged.
import { withConsoleBase } from '../../utils/consoleBase';
import { holdLinkRefusalForLanding } from '../../components/LinkRefusalNotice';
import { SIGNUP_DISABLED, signupDisabledLanding, signupDisabledMessage } from './signupDisabledArrival';

/** The auth API base the direct sign-in door lives under (`main.tsx`'s `AUTH_URL`). */
const AUTH_URL = `${import.meta.env.VITE_SERVER_URL || ''}/api/v1/auth`;

/** The dev-seeded admin `/auth/config` reports on a development instance. */
interface DevSeedAdmin {
  email: string;
  password?: string;
}

function RouterLink(props: { href: string; className?: string; children: React.ReactNode }) {
  return (
    <Link to={props.href} className={props.className}>
      {props.children}
    </Link>
  );
}

export function LoginPage() {
  const { t } = useObjectTranslation();
  const [params, setParams] = useSearchParams();
  const {
    user,
    session,
    isLoading,
    organizations,
    isOrganizationsLoading,
    activeOrganization,
    switchOrganization,
    getAuthConfig,
    sessionEndedBySignOut,
    signOutReturnTo,
    clearSignOutReturnTo,
  } = useAuth();
  // objectstack#42893 — back from a sign-out that left through the identity
  // provider and asked for a page (`signOut({ returnTo })`): this page is then
  // opened for it, as an in-app sign-out opens it with `?redirect=`. Written
  // to the URL, which the sign-up link, the direct sign-in's return address and
  // a reload read. An address with a target of its own keeps it: its
  // `?redirect=`, or an OAuth client's hand-off.
  const [returnTo] = useState(() =>
    params.has('redirect') || params.has('client_id') ? null : signOutReturnTo,
  );
  const redirect = params.get('redirect') ?? returnTo;
  useEffect(() => {
    if (!signOutReturnTo) return;
    clearSignOutReturnTo();
    if (!returnTo) return;
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('redirect', returnTo);
      return next;
    }, { replace: true });
  }, [signOutReturnTo, clearSignOutReturnTo, returnTo, setParams]);
  // #29971 — a `redirect` naming the mobile sign-in hand-off: where to go
  // after sign-in, and whether the signed-in session is too old for it, in
  // which case the form shows instead (see `./handoffRedirect`).
  const handoff = useHandoffRedirect(redirect, { user, session, isLoading });
  // An OAuth hand-off with `prompt=login`: the client asked for a fresh
  // sign-in, so a session older than its signed request shows the form
  // instead of being replayed (see `./oauthPromptLogin`).
  const promptLogin = useOauthPromptLogin(typeof window === 'undefined' ? '' : window.location.search, {
    user,
    session,
    isLoading,
  });
  // objectstack#40898 — a password sign-in the form has not let go of yet: it
  // is reading whether an administrator's forced password change is pending,
  // or asking for the new password with the one just typed. The form stays up
  // and every exit below waits, since leaving would drop that password.
  const [formSignInStep, setFormSignInStep] = useState<LoginFormSignInStep>(null);
  const changingPassword = formSignInStep === 'changing-password';
  // Nobody signed in, or a session the hand-off would refuse, or a session
  // older than a `prompt=login` request, or a sign-in the form still holds:
  // either way this page is talking to someone who has to sign in.
  const signInNeeded =
    !user || handoff.holdForSignIn || promptLogin.holdForSignIn || formSignInStep !== null;

  // The public auth config and where its read stands (objectui#11806):
  // `loading` until `getAuthConfig()` settles, `failed` once it rejected — the
  // auth client has already retried by then — and `known` once the server
  // answered. `authConfig` stays `null` until `known`; `decideSignUpOffer`
  // answers `null` as "offer the link", so the page consults it only once the
  // read is `known`. `configReadAttempt` counts Retry presses, and re-runs the
  // read below.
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
  // Dev-only seeded admin (15.1 third-party eval): the runtime seeds an admin
  // on an empty dev DB, but nothing on this page said so — new users clicked
  // "Sign up" and landed in an empty non-admin workspace. The server reports
  // the credentials via /auth/config `devSeedAdmin` ONLY in development while
  // the account still carries the default password, so production can never
  // render the row. The password is held here to submit, never rendered
  // (objectui#12600): the row signs in with it, it does not print it.
  const [devSeedAdmin, setDevSeedAdmin] = useState<DevSeedAdmin | null>(null);
  const [autoSelectingOrg, setAutoSelectingOrg] = useState(false);
  // The OAuth hand-off fetch must fire at most once even though the post-login
  // effect re-runs as org state settles (it navigates away on success).
  const ssoHandoffStartedRef = useRef(false);
  // The same once-only latch for the mobile sign-in hand-off navigation.
  const mobileHandoffStartedRef = useRef(false);
  // #30399 — a language picked on this page, saved as the person's own before
  // any exit below navigates away. The ref is the once-only latch; the state
  // re-runs the post-login effect when the save has settled.
  const signInPickSaveRef = useRef<'idle' | 'saving' | 'settled'>('idle');
  const [signInPickSaved, setSignInPickSaved] = useState(false);

  // `isLoading` from useAuth() is overloaded: it is true both during the
  // initial session check AND during every in-flight signIn. The full-page
  // spinner below should only cover the initial bootstrap (and post-login
  // orchestration when `user` is set) — never an in-flight signIn. Latch once
  // the first session check resolves so a failed login does not unmount
  // <LoginForm>, which would otherwise discard the error banner it holds in
  // local state and silently reset the fields.
  const [hasBootstrapped, setHasBootstrapped] = useState(false);
  useLayoutEffect(() => {
    if (!isLoading) setHasBootstrapped(true);
  }, [isLoading]);

  // objectui#11691 — whether this visitor is offered "Sign up"; see app-shell's
  // `decideSignUpOffer`, which reads the bootstrap probe's `status` only for a
  // posture closed to strangers. The probe runs for every posture that offers
  // a form to a visitor not invited (`needsOwnerProbe`): its explicit
  // `hasOwner: false` is what turns this page into the first-owner lead.
  // objectstack#41265 — with sign-up turned off there is no owner path to lead
  // with, but the sign-in page still asks: on a deployment nobody has an
  // account on yet, the card welcomes nobody back (`unownedSignIn` below).
  const invitationRedirect = isInvitationRedirect(redirect);
  const probeOwner =
    needsOwnerProbe(authConfig, invitationRedirect)
    || (authConfig?.emailPassword?.disableSignUp === true && !invitationRedirect);
  const ownerProbe = useBootstrapProbe(hasBootstrapped && signInNeeded && probeOwner);
  const bootstrap = ownerProbe.status;
  const signUpOffer = decideSignUpOffer(authConfig, { invitationRedirect, bootstrap });
  // #26473 — who invited this visitor, and to what; `null` keeps the generic
  // copy. #27509 — `gone` when the server no longer knows the invitation.
  const invitationArrival = useInvitationArrival(redirect);
  const invitationGone = invitationRedirect && invitationArrival.gone;
  const invitationCopy = invitationRedirect
    ? invitationArrivalCopy('login', invitationArrival.preview, t)
    : null;

  // Detect SSO hand-off so we can surface the relying-party host.
  const ssoTarget = useMemo(() => {
    if (typeof window === 'undefined') return null;
    const sp = new URLSearchParams(window.location.search);
    const redirectUri = sp.get('redirect_uri');
    if (!sp.has('client_id') || !redirectUri) return null;
    try {
      return new URL(redirectUri).host;
    } catch {
      return null;
    }
  }, []);
  // The application's own name, when the server answers it for this signed
  // hand-off; any other answer keeps the host line above.
  const ssoClientName = useHandoffClientName(AUTH_URL, ssoTarget !== null);

  // Surface an OAuth/SSO callback failure. better-auth redirects a failed
  // callback (expired hand-off, replayed `state`, IdP error, …) to its
  // error URL with `?error=<code>` — the runtime points that at this login
  // page (framework AuthManager `onAPIError.errorURL`). Without this banner
  // the user who just SUCCEEDED at typing their password on the IdP lands
  // back on a login form with zero explanation (objectui#2458 item 1). Each
  // refusal code reads as its own end-user sentence (`ssoCallbackRefusal.ts`),
  // never as an expired link it is not.
  const callbackError = useMemo(() => {
    const code = params.get('error');
    if (!code) return null;
    const description = params.get('error_description');
    const reason = params.get(REFUSAL_REASON_PARAM);
    // ADR-0166 D3 — the refused provider, beside `signup_disabled`.
    const link = params.get('link');
    return { code, description, reason, link };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // objectstack#43537, #43697 — a sign-in was refused, and the person who comes
  // back from it is already signed in. They are held here with the reason until
  // they press the way on, whatever the code (`holdsSignedInPerson`). Someone
  // who signs in on this page read the reason above the form and goes on as
  // after any sign-in; an OAuth or mobile hand-off on the address goes first,
  // `error` or not.
  const [signedOutArrival, setSignedOutArrival] = useState(false);
  useLayoutEffect(() => {
    if (!isLoading && !user) setSignedOutArrival(true);
  }, [isLoading, user]);
  const [refusalLeft, setRefusalLeft] = useState(false);
  const holdRefusal =
    callbackError !== null
    && holdsSignedInPerson(callbackError)
    && !signedOutArrival
    && !refusalLeft
    && !handoff.target
    && !(params.has('client_id') && params.has('redirect_uri'));

  // Read public auth config to know whether sign-up is offered and whether
  // the dev-seeded admin credentials should be surfaced — once on mount, and
  // again on each Retry after a failed read.
  useEffect(() => {
    let cancelled = false;
    getAuthConfig()
      .then((cfg) => {
        if (cancelled) return;
        setAuthConfig(cfg ?? null);
        setConfigRead('known');
        const seed = (cfg as { devSeedAdmin?: { email?: unknown; password?: unknown } } | null)
          ?.devSeedAdmin;
        setDevSeedAdmin(
          seed && typeof seed.email === 'string'
            ? {
                email: seed.email,
                password: typeof seed.password === 'string' ? seed.password : undefined,
              }
            : null,
        );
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

  // Direct sign-in (`./directSignIn`): decided once the server's config is
  // known, from the server's own flag and this URL. `start` navigates a
  // signed-out visitor straight to the identity provider; `hold`,
  // `incomplete` and `signedOut` (an explicit sign-out in this tab) draw the
  // page with a sign-in button instead (the loop guard); `off`, `local` and
  // `handoff` draw today's page. `restart` starts again with `prompt=login`
  // after the provider refused the account, once (the tab's note, read on
  // arrival); a note that cannot be kept holds instead.
  const [promptLoginRestarted] = useState(readPromptLoginRestart);
  const [restartUnnoted, setRestartUnnoted] = useState(false);
  const signedIn = user !== null;
  useEffect(() => {
    if (signedIn) clearPromptLoginStart();
  }, [signedIn]);
  const directSignInDecision =
    configRead === 'known' && typeof window !== 'undefined'
      ? decideDirectSignIn({
          features: authConfig?.features,
          search: window.location.search,
          signedOut: sessionEndedBySignOut,
          promptLoginRestarted,
        })
      : 'off';
  const directSignIn = directSignInDecision === 'restart' && restartUnnoted ? 'hold' : directSignInDecision;
  const directSignInStartedRef = useRef(false);
  const startDirectSignIn = (promptLogin = false): boolean => {
    if (!notePromptLoginStart(promptLogin) && promptLogin && directSignIn === 'restart') return false;
    directSignInStartedRef.current = true;
    window.location.replace(
      directSignInStartUrl(AUTH_URL, window.location.pathname, window.location.search, { promptLogin }),
    );
    return true;
  };
  useEffect(() => {
    if ((directSignIn !== 'start' && directSignIn !== 'restart') || !hasBootstrapped || !signInNeeded) return;
    if (directSignInStartedRef.current) return;
    if (!startDirectSignIn(directSignIn === 'restart')) setRestartUnnoted(true);
  }, [directSignIn, hasBootstrapped, signInNeeded]);
  const directSignInRetry =
    directSignIn === 'hold' || directSignIn === 'incomplete' || directSignIn === 'signedOut';

  // Post-login orchestration — fires once we observe an authenticated user.
  useEffect(() => {
    if (!user || formSignInStep !== null) return;

    // 0. A language picked on this page while signed out (#30399): saved as
    //    this person's own when they have none, and AWAITED before every exit
    //    below — each leaves by a full navigation, which ends the page-load
    //    that knows the pick was made here, and a write sent beside it races
    //    the unload. Without a pick nothing is sent and nothing waits. A failed
    //    save does not hold the sign-in: the pick still applies on this device.
    //    A session the hand-off would refuse, or one older than a
    //    `prompt=login` request, is not a sign-in yet: skipped.
    if (signInPickSaveRef.current === 'saving') return;
    if (
      signInPickSaveRef.current === 'idle' &&
      !handoff.holdForSignIn &&
      !promptLogin.holdForSignIn &&
      hasSignInLanguagePick()
    ) {
      signInPickSaveRef.current = 'saving';
      void saveSignInLanguagePick(String(user.id)).finally(() => {
        signInPickSaveRef.current = 'settled';
        setSignInPickSaved(true);
      });
      return;
    }

    // 1. OAuth provider hand-off (see file header). Replay the signed
    //    authorize params so the IdP issues the code, then FOLLOW the redirect
    //    it hands back. better-auth's oauth-provider answers a same-origin
    //    fetch with `200 { redirect: true, url }` (NOT a 302), so a plain
    //    navigation to /authorize would just render that JSON and strand the
    //    user on this spinner — we must fetch + navigate ourselves.
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (sp.has('client_id') && sp.has('redirect_uri')) {
        // A `prompt=login` request waits for a session newer than it, then
        // is replayed with `login` satisfied and taken out.
        if (promptLogin.holdForSignIn) return;
        if (!ssoHandoffStartedRef.current) {
          ssoHandoffStartedRef.current = true;
          followOauthAuthorize(
            promptLogin.asks ? withoutPromptLogin(window.location.search) : window.location.search,
          );
        }
        return;
      }
    }

    // 2. The mobile sign-in hand-off (#29971), before the organization steps:
    //    it carries the session and nothing else, and the app's WebView picks
    //    the organization after it. Navigated to unprefixed, by script from
    //    this page, so the route sees `Sec-Fetch-Site: same-origin`. A session
    //    the route would refuse for its age keeps the form up instead.
    if (handoff.target) {
      if (handoff.holdForSignIn) return;
      if (!mobileHandoffStartedRef.current) {
        mobileHandoffStartedRef.current = true;
        window.location.assign(handoff.target);
      }
      return;
    }

    // A refused sign-in holds the page until the person goes on (above).
    if (holdRefusal) return;

    // Every exit below lands in the console. A signed-in person who came back
    // from linking another sign-in with a refusal (`?error=`) is never shown
    // this page's form, so the reason goes with them to where they land
    // (`../../components/LinkRefusalNotice`).
    holdLinkRefusalForLanding(callbackError?.code);
    // A `signup_disabled` arrival goes on to Linked Accounts to link the refused method.
    // A held refusal goes on to a page that cannot start that sign-in again.
    const landing = refusalLeft
      ? REFUSED_SIGN_IN_WAY_ON
      : signupDisabledLanding(callbackError?.code, callbackError?.link)
        ?? (isInAppPath(redirect) ? redirect : '/');

    // 3. Auto-select a single org so post-login redirect doesn't bounce
    //    off `RequireOrganization`.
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
        // No org yet — let the Console pick (CreateWorkspaceDialog or the
        // org list, depending on `multiOrgEnabled`). Send to root.
        window.location.assign(withConsoleBase(landing));
        return;
      }
      // Multiple orgs, no active selection — surface the picker.
      window.location.assign(withConsoleBase('/organizations'));
      return;
    }

    if (autoSelectingOrg) return;

    window.location.assign(withConsoleBase(landing));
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
    promptLogin.asks,
    promptLogin.holdForSignIn,
    signInPickSaved,
    callbackError,
    holdRefusal,
    refusalLeft,
    formSignInStep,
  ]);

  if (holdRefusal && hasBootstrapped && !signInNeeded) {
    return (
      <AuthLayout formWidth="base">
        <RefusedSignInNotice error={callbackError} onContinue={() => setRefusalLeft(true)} />
      </AuthLayout>
    );
  }

  if ((isLoading && !hasBootstrapped) || !signInNeeded || directSignIn === 'start' || directSignIn === 'restart') {
    return (
      <AuthLayout>
        <div className="flex flex-col items-center gap-3 py-10 text-sm text-muted-foreground">
          <div className="size-6 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent" />
          <span>{t('auth.login.signingIn', { defaultValue: 'Signing you in…' })}</span>
        </div>
      </AuthLayout>
    );
  }

  // Build search-aware sign-up URL so the redirect param survives the
  // bounce from /login → /register → /login, and the hand-off route's mark with it.
  const registerUrl = redirect
    ? `/register?redirect=${encodeURIComponent(redirect)}${handoffMarkQuery(redirect)}`
    : '/register';
  const legalLinks = readLegalLinks(authConfig);
  const offerSignUp = configRead === 'known' && signUpOffer === 'form';
  // Nobody has an account here yet, on the server's word, and the server takes
  // this visitor's sign-up: lead with creating the owner account.
  // objectstack#40859 — never under a walled tenancy posture (`group`,
  // `isolated`), where the first registrant is not promoted (ruling 7618467217
  // item 12); there the card asks to sign in (`unownedSignIn` below).
  const firstOwner =
    offerSignUp
    && !invitationRedirect
    && ownerProbe.noOwner
    && !postureHasOrgWall(authConfig?.features?.tenancyPosture);
  // objectstack#40859 — nobody has an account here yet under a walled tenancy
  // posture, so the page offers no owner path: nobody is welcomed back, and
  // nothing promises ownership; the card just asks to sign in. The same holds
  // with sign-up turned off (objectstack#41265), where `firstOwner` is false.
  const unownedSignIn = !firstOwner && !invitationRedirect && ownerProbe.noOwner;
  const emailDelivery = authConfig?.features?.emailDelivery;
  // A refused origin names the served address to open instead (objectstack#40296).
  const publicBaseUrl = authConfig?.features?.publicBaseUrl;
  // objectstack#32992 — an `access_denied` return from the control plane's
  // identity provider: switch account and back to the console, where the page
  // can name them (`accessDeniedExits`).
  const refusalExits = callbackError
    ? accessDeniedExits({
        code: callbackError.code,
        cloudManaged: authConfig?.features?.cloudManaged,
        cloudBase: getRuntimeConfig().cloudUrl ?? '',
      })
    : null;

  return (
    <AuthLayout formWidth="base">
      <div className="flex flex-col gap-5">
        {callbackError ? (
          // The sentence is for the person signing in; the code and the
          // server's description are written for administrators, so they sit
          // behind a toggle the person can open and pass on.
          <div className="flex flex-col gap-1.5" data-testid="sso-callback-refusal">
            <AuthErrorBanner
              message={callbackError.code === SIGNUP_DISABLED
                ? signupDisabledMessage(t, callbackError.link, authConfig)
                : ssoCallbackRefusalMessage(t, callbackError)}
            />
            {refusalExits ? <AccessDeniedActions exits={refusalExits} /> : null}
            <RefusalTechnicalDetails error={callbackError} />
          </div>
        ) : null}
        {directSignIn === 'incomplete' && !callbackError ? (
          <div data-testid="direct-sign-in-incomplete">
            <AuthErrorBanner
              message={t('auth.login.errors.directSignInIncomplete', {
                defaultValue:
                  'Sign-in did not complete: you came back from single sign-on without being signed in. Check that this browser allows cookies for this site, then try again.',
              })}
            />
          </div>
        ) : null}
        {ssoTarget ? (
          <div
            role="status"
            className="flex items-start gap-3 rounded-md border border-primary/30 bg-primary/5 px-4 py-3 text-sm text-foreground"
          >
            <span className="mt-0.5 inline-block size-2 shrink-0 rounded-full bg-primary" />
            <span data-testid="sso-handoff-target">
              {ssoClientName
                ? t('auth.login.ssoHandoffClient', {
                    clientName: ssoClientName,
                    defaultValue: `Sign in to continue to ${ssoClientName}`,
                  })
                : t('auth.login.ssoHandoff', {
                    target: ssoTarget,
                    defaultValue: `Continue to ${ssoTarget}`,
                  })}
            </span>
          </div>
        ) : null}
        <Card
          data-testid="login-card"
          className="rounded-xl border-border/60 px-7 pb-5 pt-7 shadow-sm shadow-primary/5"
        >
          {serverUnreachable ? (
            <ServerUnreachable
              retrying={configRead === 'loading'}
              onRetry={retryConfigRead}
            />
          ) : directSignInRetry ? (
            <DirectSignInRetry
              onRetry={() => startDirectSignIn(isWrongAccountRefusal(authConfig?.features, window.location.search))}
            />
          ) : invitationGone ? (
            <InvitationGoneNotice />
          ) : (
            <>
              <div className="mb-5">
                <h1 className="text-xl font-semibold tracking-tight text-foreground">
                  {changingPassword
                    ? t('auth.login.forcedPasswordChangeTitle', { defaultValue: 'You must change your password' })
                    : invitationCopy
                    ? invitationCopy.title
                    : firstOwner
                      ? t('auth.login.firstOwner.title', { defaultValue: 'Set up this deployment' })
                      : unownedSignIn
                        ? t('auth.login.title', { defaultValue: 'Sign in to your account' })
                        : t('auth.login.welcomeTitle', { defaultValue: 'Welcome back' })}
                </h1>
                {/* The step draws its own line under this title. */}
                {changingPassword ? null : (
                <p className="mt-1 text-xs text-muted-foreground">
                  {invitationCopy
                    ? invitationCopy.description
                    : firstOwner
                      ? t('auth.login.firstOwner.description', {
                          defaultValue:
                            'Nobody has an account here yet. The first account you create owns this deployment.',
                        })
                      : unownedSignIn
                        ? t('auth.login.description', {
                            defaultValue: 'Enter your email and password to continue',
                          })
                        : t('auth.login.welcomeDescription', {
                            defaultValue: 'Sign in to continue your work',
                          })}
                </p>
                )}
              </div>
              {invitationRedirect && offerSignUp && !changingPassword ? (
                <div className="mb-5">
                  <InvitationSignUpPrompt registerUrl={registerUrl} />
                </div>
              ) : null}
              {firstOwner && !changingPassword ? (
                <div className="mb-5">
                  <FirstOwnerPrompt />
                </div>
              ) : null}
              <LoginFormCard
                // An invitee's sign-up is the prompt above, not a second link,
                // and so is the first owner's.
                registerUrl={offerSignUp && !invitationRedirect && !firstOwner ? registerUrl : undefined}
                redirect={redirect}
                emailDelivery={emailDelivery}
                publicBaseUrl={publicBaseUrl}
                onSignInStepChange={setFormSignInStep}
              />
              {changingPassword ? null : <InvitationLinkHint offer={signUpOffer} />}
              {/* The row signs in with email and password: with that sign-in
                  off (the same answer `LoginForm` reads) the server refuses
                  it, and with the local sign-in path `off` the sign-in form
                  draws no local way in, so neither does this row. */}
              {devSeedAdmin
                && !changingPassword
                && authConfig?.emailPassword?.enabled !== false
                && authConfig?.features?.localSignIn !== 'off' ? (
                <DevAdminRow seed={devSeedAdmin} emailDelivery={emailDelivery} publicBaseUrl={publicBaseUrl} />
              ) : null}
            </>
          )}
        </Card>
        <AuthFooter privacyUrl={legalLinks.privacyUrl} termsUrl={legalLinks.termsUrl} />
      </div>
    </AuthLayout>
  );
}

/**
 * The ways on from an `access_denied` return (objectstack#32992), beside its
 * sentence: the same two the identity provider's own refusal page offers.
 * Switch account opens the provider's end-session door in a new tab, because
 * the provider stays on its own page after it ends the session; this page
 * stays put, with the sign-in below it, for the account that has access.
 */
function AccessDeniedActions({ exits }: { exits: AccessDeniedExits }) {
  const { t } = useObjectTranslation();
  const linkClass = `${AUTH_LINK_CLASS} inline-flex min-h-[44px] items-center sm:min-h-0`;
  return (
    <div data-testid="sso-access-denied-actions" className="flex flex-col gap-1 px-1 text-sm">
      <div className="flex flex-wrap gap-x-4">
        <a
          data-action="switch-account"
          href={exits.switchAccountUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={linkClass}
        >
          {t('auth.login.errors.ssoSwitchAccount', { defaultValue: 'Switch account' })}
        </a>
        <a data-action="back-to-console" href={exits.consoleUrl} className={linkClass}>
          {t('auth.login.errors.ssoBackToConsole', { defaultValue: 'Back to console' })}
        </a>
      </div>
      <p className="text-xs text-muted-foreground">
        {t('auth.login.errors.ssoSwitchAccountHint', {
          defaultValue:
            'Switch account opens your sign-in service in a new tab and signs you out there. Then sign in here again with an account that has access.',
        })}
      </p>
    </div>
  );
}

/**
 * Direct sign-in's retry, in place of the form when the last attempt came back
 * with an error or without a session, or the person just signed out (the loop
 * guard in `./directSignIn`): the page says why above where there is a why,
 * and this starts the sign-in again only when the person asks. No password form: under direct sign-in that page lives at
 * `/login?local=1`, when the deployment keeps it at all.
 */
function DirectSignInRetry({ onRetry }: { onRetry: () => void }) {
  const { t } = useObjectTranslation();
  const [pending, setPending] = useState(false);
  return (
    <div data-testid="direct-sign-in-retry" className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          {t('auth.login.welcomeTitle', { defaultValue: 'Welcome back' })}
        </h1>
        <p className="mt-1 text-xs text-muted-foreground">
          {t('auth.login.directSignIn.description', {
            defaultValue: "Sign in with your organization's single sign-on.",
          })}
        </p>
      </div>
      <button
        type="button"
        data-testid="direct-sign-in-retry-button"
        disabled={pending}
        aria-busy={pending}
        onClick={() => {
          setPending(true);
          onRetry();
        }}
        className={AUTH_PRIMARY_BUTTON_CLASS}
      >
        {pending ? <AuthSpinner /> : null}
        {t('auth.login.directSignIn.retry', { defaultValue: 'Continue with single sign-on' })}
      </button>
    </div>
  );
}

const WrenchIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="h-3.5 w-3.5 text-muted-foreground"
    aria-hidden="true"
  >
    <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
  </svg>
);

/**
 * The card's last row on a dev instance (objectui#12600): "Local development
 * instance" at the left and a chip that signs in as the seeded admin at the
 * right, through the same `signIn` the form submits with. Success hands over to
 * the page's post-login orchestration (the `user` effect above), exactly as a
 * typed sign-in does.
 *
 * ⛔ The password is never rendered — not as text, not in an attribute, not in
 * a hidden element. Only the email is shown, as the chip's tooltip. A seed
 * reported without a password gets the row with the email and no chip.
 */
function DevAdminRow({
  seed,
  emailDelivery,
  publicBaseUrl,
}: {
  seed: DevSeedAdmin;
  emailDelivery?: boolean;
  publicBaseUrl?: string;
}) {
  const { t } = useObjectTranslation();
  const { signIn } = useAuth();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signInAsDevAdmin = async () => {
    if (pending || !seed.password) return;
    setError(null);
    setPending(true);
    try {
      const { twoFactorRequired } = await signIn(seed.email, seed.password);
      // The seeded admin enrolled two-factor sign-in: the form beside this
      // row now asks for the code (objectstack#29105), so this chip is idle.
      if (twoFactorRequired) {
        setPending(false);
        return;
      }
      // Signed in: `user` is set and the page swaps to its post-login state.
    } catch (err) {
      const authError = err instanceof Error ? err : new Error(String(err));
      const code = (authError as Error & { code?: string }).code;
      setError((code && signInRefusalMessages(t, { emailDelivery, publicBaseUrl })[code]) || authError.message);
      setPending(false);
    }
  };

  return (
    <div data-testid="dev-admin-hint" className="mt-5 border-t border-dashed border-border pt-3.5">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
          {t('auth.login.devAdminHint.title', { defaultValue: 'Local development instance' })}
        </span>
        {seed.password ? (
          <button
            type="button"
            data-testid="dev-admin-signin"
            title={seed.email}
            onClick={signInAsDevAdmin}
            disabled={pending}
            aria-busy={pending}
            className="inline-flex h-7 min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border sm:min-h-0 border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:pointer-events-none disabled:opacity-60"
          >
            {pending ? <AuthSpinner /> : <WrenchIcon />}
            {t('auth.login.devAdminHint.signIn', { defaultValue: 'Sign in as dev admin' })}
          </button>
        ) : (
          <span className="truncate font-mono text-xs text-muted-foreground">{seed.email}</span>
        )}
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * In place of the form while the server cannot be reached (objectui#11806);
 * `RegisterPage` shows the same panel. Built from `@object-ui/auth`'s own form
 * primitives so it sits where `<LoginForm>` would, at the same width and in
 * the same visual language.
 */
export function ServerUnreachable({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
  const { t } = useObjectTranslation();
  return (
    <div
      data-testid="auth-server-unreachable"
      className="mx-auto flex w-full flex-col justify-center space-y-7 sm:max-w-[400px]"
    >
      <div role="alert">
        <AuthFormHeader
          icon={<AuthAlertIcon className="h-6 w-6 text-destructive" />}
          title={t('console.error.connectionFailed', { defaultValue: 'Cannot connect to server' })}
          description={t('console.error.checkServer', {
            defaultValue: 'Please check your network connection or that the backend is running.',
          })}
        />
      </div>
      <button
        type="button"
        onClick={onRetry}
        disabled={retrying}
        className={AUTH_PRIMARY_BUTTON_CLASS}
      >
        {retrying ? <AuthSpinner /> : null}
        {retrying
          ? t('console.actions.retrying', { defaultValue: 'Retrying…' })
          : t('console.actions.retry', { defaultValue: 'Retry' })}
      </button>
    </div>
  );
}

/**
 * The first-owner lead: on a deployment with no account yet, creating the
 * owner account is the primary action, with the sign-in form below it — the
 * layout `InvitationSignUpPrompt` gives an invitee, with the form's own
 * primary button style because nothing else on the card is the way in.
 */
function FirstOwnerPrompt() {
  const { t } = useObjectTranslation();
  return (
    <div data-testid="first-owner-sign-up" className="flex flex-col gap-4">
      {/* objectstack#40859 — the first-run owner wizard (`/setup`, `SetupRoute`),
          not the generic register form. */}
      <Link to="/setup" className={AUTH_PRIMARY_BUTTON_CLASS}>
        {t('auth.login.firstOwner.createButton', { defaultValue: 'Create the owner account' })}
      </Link>
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span aria-hidden="true" className="h-px flex-1 bg-border" />
        <span>
          {t('auth.login.firstOwner.signInDivider', { defaultValue: 'or sign in to an existing account' })}
        </span>
        <span aria-hidden="true" className="h-px flex-1 bg-border" />
      </div>
    </div>
  );
}

function LoginFormCard({
  registerUrl,
  redirect,
  emailDelivery,
  publicBaseUrl,
  onSignInStepChange,
}: {
  registerUrl?: string;
  redirect: string | null;
  emailDelivery?: boolean;
  publicBaseUrl?: string;
  onSignInStepChange: (step: LoginFormSignInStep) => void;
}) {
  const { t } = useObjectTranslation();
  const navigate = useNavigate();
  // LoginForm doesn't expose the submitted email, so we capture it here
  // to forward into the verify-email-prompt redirect. A ref is used instead
  // of state so capturing each keystroke doesn't re-render this subtree
  // (which would otherwise recompute every translated label and re-render
  // <LoginForm> on every character typed into the email field).
  const lastEmailRef = useRef('');

  useEffect(() => {
    const handler = (e: Event) => {
      const target = e.target as HTMLInputElement;
      if (target?.id === 'login-email') lastEmailRef.current = target.value;
    };
    document.addEventListener('input', handler, true);
    return () => document.removeEventListener('input', handler, true);
  }, []);

  return (
    <LoginForm
      onError={(err) => {
        const message = err.message || '';
        const code = (err as Error & { code?: string }).code;
        const lower = message.toLowerCase();
        const isEmailUnverified =
          code === 'EMAIL_NOT_VERIFIED' ||
          (lower.includes('email') &&
            (lower.includes('verif') || lower.includes('not verified')));
        if (isEmailUnverified) {
          const sp = new URLSearchParams();
          if (lastEmailRef.current) sp.set('email', lastEmailRef.current);
          if (redirect) sp.set('redirect', redirect);
          navigate(`/verify-email-prompt?${sp.toString()}${handoffMarkQuery(redirect)}`);
        }
      }}
      // The card above draws this page's own header (objectui#12600).
      hideHeader
      onSignInStepChange={onSignInStepChange}
      registerUrl={registerUrl}
      forgotPasswordUrl="/forgot-password"
      linkComponent={RouterLink}
      // Server refusal `code` → localized end-user text: the one map both
      // login pages pass, owned by `@object-ui/app-shell` (objectui#11058).
      errorMessages={signInRefusalMessages(t, { emailDelivery, publicBaseUrl })}
      labels={{
        emailLabel: t('auth.login.emailLabel', { defaultValue: 'Email' }),
        emailPlaceholder: t('auth.login.emailPlaceholder', { defaultValue: 'name@example.com' }),
        emailOrPhoneLabel: t('auth.login.emailOrPhoneLabel', { defaultValue: 'Email or phone number' }),
        emailOrPhonePlaceholder: t('auth.login.emailOrPhonePlaceholder', {
          defaultValue: 'name@example.com or +1 555 000 0000',
        }),
        passwordLabel: t('auth.login.passwordLabel', { defaultValue: 'Password' }),
        passwordPlaceholder: t('auth.login.passwordPlaceholder', { defaultValue: 'Enter your password' }),
        showPasswordText: t('auth.login.showPasswordText', { defaultValue: 'Show password' }),
        hidePasswordText: t('auth.login.hidePasswordText', { defaultValue: 'Hide password' }),
        forgotPasswordText: t('auth.login.forgotPasswordText', { defaultValue: 'Forgot password?' }),
        submitButton: t('auth.login.submitButton', { defaultValue: 'Sign In' }),
        submittingButton: t('auth.login.submittingButton', { defaultValue: 'Signing in…' }),
        noAccountText: t('auth.login.noAccountText', { defaultValue: "Don't have an account?" }),
        signUpText: t('auth.login.signUpText', { defaultValue: 'Sign up' }),
        phoneLabel: t('auth.login.phoneLabel', { defaultValue: 'Phone number' }),
        phonePlaceholder: t('auth.login.phonePlaceholder', { defaultValue: '+1 555 000 0000' }),
        otpCodeLabel: t('auth.login.otpCodeLabel', { defaultValue: 'Verification code' }),
        otpCodePlaceholder: t('auth.login.otpCodePlaceholder', { defaultValue: '6-digit code' }),
        sendOtpButton: t('auth.login.sendOtpButton', { defaultValue: 'Get code' }),
        // `{seconds}` (single braces) is the component's own hole — kept out
        // of i18next's `{{…}}` interpolation on purpose.
        resendOtpCountdownText: t('auth.login.resendOtpCountdownText', {
          defaultValue: 'Resend in {seconds}s',
        }),
        usePhoneOtpText: t('auth.login.usePhoneOtpText', {
          defaultValue: 'Sign in with verification code',
        }),
        usePasswordSignInText: t('auth.login.usePasswordSignInText', {
          defaultValue: 'Sign in with password instead',
        }),
        // `{provider}` is `SocialSignInButtons`' own single-brace hole — kept
        // out of i18next's `{{…}}` interpolation on purpose.
        socialButton: t('auth.login.socialButton', { defaultValue: 'Continue with {provider}' }),
        orText: t('auth.login.orText', { defaultValue: 'or continue with email' }),
        // The SSO button, and under SSO-only mode the line above the federated
        // buttons, the break-glass link and the link back (objectui#12762).
        // This block passes every `LoginFormLabels` member; a pin enumerates
        // the interface and holds both login pages to that.
        ssoButton: t('auth.login.ssoButton', { defaultValue: 'Sign in with SSO' }),
        ssoEmailRequiredText: t('auth.login.ssoEmailRequiredText', {
          defaultValue: 'Enter your work email to sign in with SSO.',
        }),
        ssoNoProviderText: t('auth.login.ssoNoProviderText', {
          defaultValue: 'No SSO provider is configured for this email domain.',
        }),
        ssoOnlyDescription: t('auth.login.ssoOnlyDescription', {
          defaultValue: "Sign in with your organization's single sign-on",
        }),
        usePasswordText: t('auth.login.usePasswordText', { defaultValue: 'Use a password instead' }),
        backToSsoText: t('auth.login.backToSsoText', { defaultValue: 'Back to single sign-on' }),
        // Drawn in place of the form when the server offers no sign-in method.
        noSignInMethodText: t('auth.login.noSignInMethodText', {
          defaultValue: 'No sign-in method is available. Contact your administrator.',
        }),
        // The two-factor step a password sign-in leads to when the account
        // has two-factor sign-in on (objectstack#29105).
        twoFactorTitle: t('auth.login.twoFactorTitle', { defaultValue: 'Two-factor authentication' }),
        twoFactorDescription: t('auth.login.twoFactorDescription', { defaultValue: 'Enter the 6-digit code from your authenticator app.' }),
        twoFactorBackupDescription: t('auth.login.twoFactorBackupDescription', { defaultValue: 'Enter one of the backup codes you saved when you set up two-factor authentication.' }),
        twoFactorCodeLabel: t('auth.login.twoFactorCodeLabel', { defaultValue: 'Authentication code' }),
        twoFactorBackupCodeLabel: t('auth.login.twoFactorBackupCodeLabel', { defaultValue: 'Backup code' }),
        twoFactorVerifyButton: t('auth.login.twoFactorVerifyButton', { defaultValue: 'Verify' }),
        twoFactorVerifyingButton: t('auth.login.twoFactorVerifyingButton', { defaultValue: 'Verifying…' }),
        twoFactorUseBackupCodeText: t('auth.login.twoFactorUseBackupCodeText', { defaultValue: 'Use a backup code instead' }),
        twoFactorUseAuthenticatorText: t('auth.login.twoFactorUseAuthenticatorText', { defaultValue: 'Use your authenticator app instead' }),
        twoFactorBackText: t('auth.login.twoFactorBackText', { defaultValue: 'Back to sign in' }),
        // The step a password sign-in continues into when an administrator's
        // forced password change is pending (objectstack#40898). `{min}` and
        // `{max}` are the step's own single-brace holes, kept out of i18next's.
        forcedPasswordChangeTitle: t('auth.login.forcedPasswordChangeTitle', { defaultValue: 'You must change your password' }),
        forcedPasswordChangeDescription: t('auth.login.forcedPasswordChangeDescription', { defaultValue: 'An administrator set a temporary password for you. Choose a new password of your own to continue.' }),
        forcedPasswordChangeNewPasswordLabel: t('auth.login.forcedPasswordChangeNewPasswordLabel', { defaultValue: 'New password' }),
        forcedPasswordChangeConfirmPasswordLabel: t('auth.login.forcedPasswordChangeConfirmPasswordLabel', { defaultValue: 'Confirm new password' }),
        forcedPasswordChangeSignOutOthersLabel: t('auth.login.forcedPasswordChangeSignOutOthersLabel', { defaultValue: 'Sign out other devices' }),
        forcedPasswordChangeRuleText: t('auth.login.forcedPasswordChangeRuleText', { defaultValue: 'Use at least {min} characters.' }),
        forcedPasswordChangeSubmitButton: t('auth.login.forcedPasswordChangeSubmitButton', { defaultValue: 'Change password & continue' }),
        forcedPasswordChangeSubmittingButton: t('auth.login.forcedPasswordChangeSubmittingButton', { defaultValue: 'Updating…' }),
        forcedPasswordChangeMismatchError: t('auth.login.forcedPasswordChangeMismatchError', { defaultValue: 'New passwords do not match.' }),
        forcedPasswordChangeSameAsTemporaryError: t('auth.login.forcedPasswordChangeSameAsTemporaryError', { defaultValue: 'Choose a new password that is different from your temporary password.' }),
        forcedPasswordChangeTooShortError: t('auth.login.forcedPasswordChangeTooShortError', { defaultValue: 'This password is too short. Use at least {min} characters.' }),
        forcedPasswordChangeTooLongError: t('auth.login.forcedPasswordChangeTooLongError', { defaultValue: 'This password is too long. Use at most {max} characters.' }),
        forcedPasswordChangeServerTooShortError: t('auth.login.forcedPasswordChangeServerTooShortError', { defaultValue: "This password is shorter than this system's minimum length. Choose a longer password, or ask your administrator what the minimum is." }),
        forcedPasswordChangeServerTooLongError: t('auth.login.forcedPasswordChangeServerTooLongError', { defaultValue: 'This password is longer than this system allows. Choose a shorter password.' }),
        forcedPasswordChangeWrongPasswordError: t('auth.login.forcedPasswordChangeWrongPasswordError', { defaultValue: 'The password you entered is incorrect. Check it and try again.' }),
        forcedPasswordChangeFailedError: t('auth.login.forcedPasswordChangeFailedError', { defaultValue: 'Could not change password.' }),
        forcedPasswordChangeSignOutText: t('auth.login.forcedPasswordChangeSignOutText', { defaultValue: 'Sign out instead' }),
      }}
    />
  );
}

export default LoginPage;

