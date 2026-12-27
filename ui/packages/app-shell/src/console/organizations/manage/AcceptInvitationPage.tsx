/**
 * AcceptInvitationPage
 *
 * Standalone page for accepting or rejecting an organization invitation.
 * Route: /accept-invitation/:invitationId
 *
 * Exported as `DefaultAcceptInvitationPage` and routed by `apps/console`
 * (objectui#3811) as well as by downstream apps. The page paints its own
 * full-viewport shell, so hosts mount it bare — no auth layout around it. That
 * shell takes the served brand colour as its primary, the same rule as the
 * console's AuthLayout (`servedAuthBrandPrimaryProps`, objectstack#40877).
 */

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Button, Input, Label } from '@object-ui/components';
import {
  SocialSignInButtons,
  readPasswordLengthRule,
  refusalSentence,
  servedPasswordLengthProblem,
  useAuth,
  usePasswordLengthRule,
} from '@object-ui/auth';
import type { AuthInvitation, AuthInvitationPreview } from '@object-ui/auth';
import { formatDate } from '@object-ui/core';
import { useDisplayLocale, useObjectTranslation } from '@object-ui/i18n';
import { Loader2, Building2, CheckCircle, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { resolveOrgRoleLabel } from '../orgRoleLabel.js';
import {
  isAcceptNeedsVerifiedEmail,
  isNotTheInvitationRecipient,
  readInvitationAlreadyAccepted,
  resolveInvitationLookupMessage,
  resolveOrgErrorMessage,
  type JoinedOrganization,
} from '../orgErrorMessage.js';
import { resolveRootUrl } from '../resolveHomeUrl.js';
import { passwordPolicyRefusalMessages, passwordLengthRefusalMessages } from '../../auth/signInRefusalMessages.js';
import { servedAuthBrandPrimaryProps } from '../../auth/authBrandPrimary.js';
import { useOrganizationNamespace } from '@object-ui/i18n/namespaces/organization';
import { I18nNamespaceGate } from '../../../components/I18nNamespaceGate.js';

type InvitationWithOrg = AuthInvitation & {
  organizationName?: string;
  organizationSlug?: string;
  /**
   * The inviting member's email, which better-auth's `get-invitation` adds to
   * its answer. The route returns no inviter name: the page reads the name
   * from the public invitation preview and falls back to this address
   * (#25886, #40303).
   */
  inviterEmail?: string;
};

/** The URL fragment key the invitation mail's link carries its mailbox proof under. */
const PROOF_FRAGMENT_KEY = 'proof';

/**
 * The query marker a provider sign-in started on this page returns with, so
 * the page redeems the invitation for the session the provider just opened.
 */
const PROVIDER_RETURN_KEY = 'via';
const PROVIDER_RETURN_VALUE = 'provider';

/**
 * Reads the mailbox proof from the URL fragment once, and clears the fragment
 * from the address bar, so the proof is not left in the visible URL, the
 * history entry or a link copied from the page. A fragment never reaches the
 * server, so the proof is only ever sent in the one-step request's body.
 */
function takeProofFromFragment(): string | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash;
  if (!hash || hash.length < 2) return null;
  const proof = new URLSearchParams(hash.slice(1)).get(PROOF_FRAGMENT_KEY);
  if (!proof) return null;
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  return proof;
}

/** This page's address with the provider-return marker set, for a provider sign-in to come back to. */
function providerReturnUrl(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const url = new URL(window.location.href);
  url.hash = '';
  url.searchParams.set(PROVIDER_RETURN_KEY, PROVIDER_RETURN_VALUE);
  return url.toString();
}

/** Removes the provider-return marker from the address bar once it has been read. */
function clearProviderReturn(): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (!url.searchParams.has(PROVIDER_RETURN_KEY)) return;
  url.searchParams.delete(PROVIDER_RETURN_KEY);
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
}

const readCode = (err: unknown): string | undefined => {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
};

/**
 * Its strings are the lazy `organization` i18n namespace's, so the page body
 * renders under `I18nNamespaceGate`, waiting on
 * `useOrganizationNamespace()` (objectstack#42238).
 */
export function AcceptInvitationPage() {
  const organizationNamespace = useOrganizationNamespace();
  return (
    <I18nNamespaceGate name="organization" namespace={organizationNamespace} className="mx-auto max-w-5xl">
      <AcceptInvitationPageBody />
    </I18nNamespaceGate>
  );
}

function AcceptInvitationPageBody() {
  const { t } = useObjectTranslation();
  // Dates and numbers on this surface read the display locale; a bare
  // `toLocale*()` call used the MACHINE's locale (objectui#9909).
  const displayLocale = useDisplayLocale();
  const navigate = useNavigate();
  const location = useLocation();
  const { invitationId } = useParams<{ invitationId: string }>();
  const {
    user,
    isAuthenticated,
    isLoading: isAuthLoading,
    getInvitation,
    getInvitationPreview,
    acceptInvitation,
    acceptInvitationOneStep,
    rejectInvitation,
    switchOrganization,
    signOut,
  } = useAuth();

  const [invitation, setInvitation] = useState<InvitationWithOrg | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAccepting, setIsAccepting] = useState(false);
  const [isDeclining, setIsDeclining] = useState(false);
  // Set once the membership exists and the session is switched to it: the page
  // then says the user joined, and Continue enters the organization.
  const [joined, setJoined] = useState(false);
  // The mailbox proof the invitation mail's link carries in its fragment. A
  // signed-out visitor holding it is offered the one-step form in place of
  // the sign-in redirect; without it (a copied link) the page keeps its path.
  const [proof] = useState<string | null>(() =>
    typeof window === 'undefined'
      ? null
      : new URLSearchParams(window.location.hash.slice(1)).get(PROOF_FRAGMENT_KEY) || null,
  );
  // True while the page redeems the invitation for a session a provider
  // sign-in started here just opened.
  const [providerReturn, setProviderReturn] = useState<boolean>(
    () =>
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get(PROVIDER_RETURN_KEY) === PROVIDER_RETURN_VALUE,
  );
  // Joined through the one-step door: the organization's name to welcome the
  // visitor to (the door answers no role).
  const [oneStepJoined, setOneStepJoined] = useState<{ orgName: string } | null>(null);
  // The provider session's address is not the invited one, or not verified.
  const [needsVerifiedEmail, setNeedsVerifiedEmail] = useState(false);
  // The invitation was accepted before, by this account, which is a member of
  // its organization now: the lookup's refusal names the organization, and the
  // page offers the way in instead of the not-found sentence.
  const [alreadyJoined, setAlreadyJoined] = useState<JoinedOrganization | null>(null);
  const [isOpening, setIsOpening] = useState(false);
  // The lookup refused this account as not the invitation's recipient: the
  // error state offers to sign out and continue as the invited address
  // (objectstack#42701).
  const [notRecipient, setNotRecipient] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  // The proof leaves the address bar as soon as it has been read.
  useEffect(() => {
    if (proof) takeProofFromFragment();
  }, [proof]);

  // Redirect to login if not authenticated.
  //
  // The return path comes from the ROUTER (`useLocation`), never from
  // `window.location.pathname`: `?redirect=` is a basename-stripped path by
  // contract — a host mounted under `<base href="/console/">` re-prefixes it
  // before navigating (see `apps/console` `LoginPage.withConsoleBase`), so a
  // window-derived path that already carries the mount doubles it into
  // `/console/console/accept-invitation/…`. Under the default `/` mount the two
  // spellings agree, which is why only the basename case can catch it
  // (objectui#3811).
  //
  // A visitor holding the mailbox proof is not redirected: the page offers the
  // one-step form instead.
  const loginRedirect = '/login?redirect=' + encodeURIComponent(location.pathname + location.search);
  useEffect(() => {
    if (!isAuthLoading && !isAuthenticated && !proof) {
      navigate(loginRedirect);
    }
  }, [isAuthenticated, isAuthLoading, navigate, loginRedirect, proof]);

  // Back from a provider sign-in started on this page: read the invitation
  // while it is still pending, then redeem it for the new session. Anything
  // but an acceptance falls back to the page's own path.
  // Runs once: the redemption is not repeated when the effect re-runs.
  const redeemStarted = useRef(false);
  useEffect(() => {
    if (!providerReturn || !invitationId || isAuthLoading || !isAuthenticated) return;
    if (redeemStarted.current) return;
    redeemStarted.current = true;
    clearProviderReturn();
    setIsLoading(true);
    void (async () => {
      const inv = await getInvitation(invitationId).catch(() => null);
      try {
        const outcome = await acceptInvitationOneStep({ invitationId });
        if (outcome.outcome === 'accepted') {
          await switchOrganization(outcome.organizationId).catch(() => null);
          setOneStepJoined({
            orgName: (inv as InvitationWithOrg | null)?.organizationName ?? outcome.organizationId,
          });
          setIsLoading(false);
          return;
        }
        if (outcome.outcome === 'verify_email') {
          setNeedsVerifiedEmail(true);
          setIsLoading(false);
          return;
        }
      } catch {
        // Falls through to the page's own path below.
      }
      setProviderReturn(false);
    })();
  }, [providerReturn, invitationId, isAuthLoading, isAuthenticated, getInvitation, acceptInvitationOneStep, switchOrganization]);

  // [#40303 item 8] The inviter by name: `get-invitation` carries only the
  // inviter's address, the public invitation preview carries the name. The
  // address stays the fallback (no name set, or the preview not answered).
  // The not-the-recipient refusal reads the preview too, for the invited
  // address it carries, masked by the server, to name in the hint.
  const [inviterName, setInviterName] = useState<string | null>(null);
  const [invitedEmail, setInvitedEmail] = useState<string | null>(null);
  useEffect(() => {
    if (!invitationId || (!invitation && !notRecipient)) return;
    let cancelled = false;
    Promise.resolve()
      .then(() => getInvitationPreview(invitationId))
      .then((answer) => {
        if (cancelled) return;
        setInviterName(answer?.inviterName?.trim() || null);
        setInvitedEmail(answer?.email?.trim() || null);
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [invitationId, invitation, notRecipient, getInvitationPreview]);

  // Fetch invitation details. After a provider return this waits for the
  // redemption above, and runs when that did not settle the page (objectstack#43301).
  useEffect(() => {
    if (!invitationId || !isAuthenticated || providerReturn) return;
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    setAlreadyJoined(null);
    setNotRecipient(false);
    getInvitation(invitationId)
      .then((inv) => {
        if (!cancelled) setInvitation(inv);
      })
      .catch((err) => {
        if (cancelled) return;
        // objectstack#40719 — an invitation this account already accepted,
        // read by its code, names the organization it joined.
        const joinedOrg = readInvitationAlreadyAccepted(err);
        if (joinedOrg) {
          setAlreadyJoined(joinedOrg);
          return;
        }
        setNotRecipient(isNotTheInvitationRecipient(err));
        // objectstack#33650 — the lookup's own not-found answer carries no
        // code; read by route, status and the missing code, never the text.
        setError(resolveInvitationLookupMessage(err, t));
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [invitationId, isAuthenticated, providerReturn, getInvitation, t]);

  // The verification-mail screen for this account's address, whose link
  // brings the person back to this page to answer the invitation.
  const toVerifyEmailPrompt = () => {
    const sp = new URLSearchParams();
    if (user?.email) sp.set('email', user.email);
    sp.set('redirect', location.pathname + location.search);
    navigate(`/verify-email-prompt?${sp.toString()}`);
  };

  const handleAccept = async () => {
    if (!invitation || !invitationId) return;
    setIsAccepting(true);
    try {
      await acceptInvitation(invitationId);
      await switchOrganization(invitation.organizationId).catch(() => null);
      setJoined(true);
    } catch (err) {
      // An address that was never verified may not accept. The next step is
      // to verify it, so the page hands over to the verification-mail screen.
      if (isAcceptNeedsVerifiedEmail(err)) {
        toVerifyEmailPrompt();
        return;
      }
      // objectui#4474 — the card's site 5: a wrong recipient produced better-auth's
      // English sentence under the translated title. Mapped by `code` now.
      toast.error(
        resolveOrgErrorMessage(err, t, {
          key: 'organization.accept.acceptFailed',
          defaultValue: 'Failed to accept invitation',
        }),
      );
      setIsAccepting(false);
    }
  };

  // Continue from the "you joined" state. The confirmation is the page, not a
  // toast: the full-page navigation below would drop a toast before anyone
  // read it.
  const handleContinue = () => {
    // The console ROOT, as a full-page navigation — NOT a router `navigate()`
    // and NOT `useHomePath()` (objectui#7373).
    //
    // ⭐ WHY THE HOOK IS WRONG *HERE*, while it is right at this card's nine
    // other sites: the app list this component can read belongs to the
    // organization the user is LEAVING. `switchOrganization` in `handleAccept`
    // only updates auth state; `MetadataProvider` drops its whole cache when the
    // active org changes (objectui#4486) and refetches, and nothing here waits
    // for that to land. A declared-landing answer read here would
    // therefore name the PREVIOUS org's app — an app the new organization may
    // not even carry — which is worse than the launcher this replaced.
    //
    // Landing on the ROOT resolves the declaration AFTER the switch instead
    // of before it: the full page load re-seats every data scope on the new
    // org, then `RootLandingRedirect` reads the new org's list and applies
    // `resolveLandingPath` — the declared landing, a single-app workspace's
    // one app, or the launcher. So this page honours `app.isDefault` for the
    // organization the user just joined, which is what objectui#7373 asked
    // for, by the only route that can read it.
    //
    // This is the shape both other org-switch paths already take, for this
    // same reason, and their comments say so: `layout/WorkspaceSwitcher.tsx`
    // (`handleSwitch`) and `console/organizations/OrganizationsPage.tsx`
    // (`handleSelect`). Accepting an invitation is the third site of one
    // transition; it was the only one not taking it.
    //
    // `resolveRootUrl()` and not a bare `'/'`: a full-page navigation leaves
    // React Router, so nothing applies the host's `basename`, and a console
    // served under `<base href="/_console/">` would drop the user at the
    // origin root, outside the SPA.
    window.location.href = resolveRootUrl();
  };

  // The way in from the already-joined state: make the named organization the
  // active one, then the same full-page navigation as Continue above. A
  // refused switch still lands on the root, which opens the account's
  // current organization, as accepting does.
  const handleOpenJoined = async () => {
    if (!alreadyJoined || isOpening) return;
    setIsOpening(true);
    await switchOrganization(alreadyJoined.organizationId).catch(() => null);
    handleContinue();
  };

  // Sign out of the account the invitation was not sent to. Signed out, the
  // page's own redirect above sends the visitor to sign-in with this
  // invitation as the return path (sign-up is offered there too), or, when
  // the link carried the mailbox proof, shows the one-step form here. Where the
  // sign-out leaves through an identity provider, this page is gone by then:
  // `returnTo` brings the next sign-in back to it (objectstack#42893). The
  // proof does not travel with it, so that person signs in or up first. Nor
  // does the query: its one key is the provider-return marker, and the next
  // account answers the invitation itself.
  const handleSignOutToSwitch = async () => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      await signOut({ returnTo: location.pathname });
    } finally {
      // A sign-out that did not end the session leaves the button usable.
      setIsSigningOut(false);
    }
  };

  const handleDecline = async () => {
    if (!invitationId) return;
    setIsDeclining(true);
    try {
      await rejectInvitation(invitationId);
      toast.success(t('organization.accept.declined', { defaultValue: 'Invitation declined' }));
      navigate('/organizations');
    } catch (err) {
      // Declining needs a verified address too: the same hand-over as accept.
      if (isAcceptNeedsVerifiedEmail(err)) {
        toVerifyEmailPrompt();
        return;
      }
      toast.error(
        resolveOrgErrorMessage(err, t, {
          key: 'organization.accept.declineFailed',
          defaultValue: 'Failed to decline invitation',
        }),
      );
      setIsDeclining(false);
    }
  };

  // objectstack#40877 — the invitation flow is part of sign-in: its shell takes
  // the served brand colour as its primary, as AuthLayout's pages do, so the
  // colour does not change between this page and set-password.
  const brand = servedAuthBrandPrimaryProps();
  const shell = (base: string) => ({
    'data-brand-primary': brand['data-brand-primary'],
    style: brand.style,
    className: brand.className ? `${base} ${brand.className}` : base,
  });

  // Show spinner while auth is loading
  if (isAuthLoading) {
    return (
      <div {...shell('flex min-h-svh items-center justify-center')}>
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  // Joined in one step: welcomed by name, and Continue enters the organization.
  const oneStepJoinedState = oneStepJoined ? (
    <div className="flex flex-col items-center gap-6 text-center" data-testid="accept-invitation-joined">
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
        <CheckCircle className="h-7 w-7 text-primary" />
      </div>
      <div role="status">
        <h1 className="text-xl font-bold">
          {t('organization.accept.accepted', { defaultValue: 'Invitation accepted' })}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t('organization.accept.joinedWelcome', {
            defaultValue: 'Welcome to {{orgName}}.',
            orgName: oneStepJoined.orgName,
          })}
        </p>
      </div>
      <Button className="w-full" onClick={handleContinue} autoFocus>
        {t('organization.accept.continue', { defaultValue: 'Continue' })}
      </Button>
    </div>
  ) : null;

  if (!isAuthenticated) {
    // Will redirect when the link carries no proof — show nothing meanwhile.
    if (!proof || !invitationId) return null;
    return (
      <div {...shell('flex min-h-svh items-center justify-center px-4 py-12 bg-background')}>
        <div className="w-full max-w-md rounded-xl border bg-card p-8 shadow-sm" data-testid="accept-invitation-page">
          {oneStepJoinedState ?? (
            <OneStepJoinForm
              invitationId={invitationId}
              proof={proof}
              acceptInvitationOneStep={acceptInvitationOneStep}
              onJoined={(orgName) => setOneStepJoined({ orgName })}
              onSignIn={() => navigate(loginRedirect)}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div {...shell('flex min-h-svh items-center justify-center px-4 py-12 bg-background')}>
      <div className="w-full max-w-md rounded-xl border bg-card p-8 shadow-sm" data-testid="accept-invitation-page">
        {oneStepJoinedState ? (
          oneStepJoinedState
        ) : needsVerifiedEmail ? (
          <div className="flex flex-col items-center gap-4 py-8 text-center" data-testid="accept-invitation-verify-email">
            <XCircle className="h-10 w-10 text-muted-foreground" />
            <h1 className="text-xl font-semibold">
              {t('organization.accept.verifyEmailTitle', { defaultValue: 'Verify your email address' })}
            </h1>
            <p className="text-sm text-muted-foreground">
              {t('organization.accept.verifyEmailDescription', {
                defaultValue:
                  'The email address of this account must be the invited one, and verified. Verify it, then open the invitation link from your mailbox again.',
              })}
            </p>
          </div>
        ) : isLoading ? (
          <div className="flex flex-col items-center gap-4 py-8">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              {t('organization.accept.loading', { defaultValue: 'Loading invitation…' })}
            </p>
          </div>
        ) : alreadyJoined ? (
          <div className="flex flex-col items-center gap-6 text-center" data-testid="accept-invitation-already-joined">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
              <CheckCircle className="h-7 w-7 text-primary" />
            </div>
            <div role="status">
              <h1 className="text-xl font-bold">
                {t('organization.accept.alreadyJoinedTitle', { defaultValue: 'Invitation already accepted' })}
              </h1>
              <p className="mt-2 text-sm text-muted-foreground break-words">
                {t('organization.accept.alreadyJoinedDescription', {
                  defaultValue: 'You have joined {{orgName}}.',
                  orgName: alreadyJoined.organizationName,
                })}
              </p>
            </div>
            <Button className="w-full" onClick={handleOpenJoined} disabled={isOpening} autoFocus>
              {isOpening && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {t('organization.accept.openOrganization', { defaultValue: 'Open organization' })}
            </Button>
          </div>
        ) : error ? (
          <div className="flex flex-col items-center gap-4 py-8 text-center">
            <XCircle className="h-10 w-10 text-destructive" />
            <h1 className="text-xl font-semibold">
              {t('organization.accept.errorTitle', { defaultValue: 'Invitation unavailable' })}
            </h1>
            <p className="text-sm text-muted-foreground">{error}</p>
            {notRecipient && (
              <>
                {user?.email && (
                  <p className="text-sm text-muted-foreground break-words" data-testid="accept-invitation-wrong-account">
                    {invitedEmail
                      ? t('organization.accept.wrongAccountInvitedDescription', {
                          defaultValue:
                            'This invitation was sent to {{invitedEmail}}, and you are signed in as {{currentEmail}}. Sign out, then sign in or sign up with that address to accept it.',
                          invitedEmail,
                          currentEmail: user.email,
                        })
                      : t('organization.accept.wrongAccountDescription', {
                          defaultValue:
                            'You are signed in as {{currentEmail}}. Sign out, then sign in or sign up with the invited address to accept this invitation.',
                          currentEmail: user.email,
                        })}
                  </p>
                )}
                <Button
                  className="w-full"
                  onClick={handleSignOutToSwitch}
                  disabled={isSigningOut}
                  data-testid="accept-invitation-sign-out"
                  autoFocus
                >
                  {isSigningOut && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                  {t('organization.accept.signOutToSwitch', { defaultValue: 'Sign out and switch account' })}
                </Button>
              </>
            )}
            <Button
              variant="outline"
              className={notRecipient ? 'w-full' : undefined}
              onClick={() => navigate('/organizations')}
            >
              {t('organization.accept.goToOrgs', { defaultValue: 'Go to organizations' })}
            </Button>
          </div>
        ) : invitation && joined ? (
          <div className="flex flex-col items-center gap-6 text-center" data-testid="accept-invitation-joined">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
              <CheckCircle className="h-7 w-7 text-primary" />
            </div>
            <div role="status">
              <h1 className="text-xl font-bold">
                {t('organization.accept.accepted', { defaultValue: 'Invitation accepted' })}
              </h1>
              <p className="mt-2 text-sm text-muted-foreground">
                {t('organization.accept.joinedDescription', {
                  defaultValue: 'Welcome to {{orgName}}. You joined as {{role}}.',
                  orgName: invitation.organizationName ?? invitation.organizationId,
                  role: resolveOrgRoleLabel(invitation.role, t),
                })}
              </p>
            </div>
            {/* Focused when the state appears, so Enter continues. */}
            <Button className="w-full" onClick={handleContinue} autoFocus>
              {t('organization.accept.continue', { defaultValue: 'Continue' })}
            </Button>
          </div>
        ) : invitation ? (
          <div className="flex flex-col items-center gap-6 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
              <Building2 className="h-7 w-7 text-primary" />
            </div>

            <div>
              <h1 className="text-xl font-bold">
                {t('organization.accept.title', { defaultValue: 'You have been invited' })}
              </h1>
              <p className="mt-2 text-sm text-muted-foreground">
                {t('organization.accept.description', {
                  defaultValue:
                    'You have been invited to join {{orgName}} as {{role}}.',
                  orgName: invitation.organizationName ?? invitation.organizationId,
                  role: resolveOrgRoleLabel(invitation.role, t),
                })}
              </p>
            </div>

            <div className="w-full rounded-lg border bg-muted/50 p-4 text-start space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">
                  {t('organization.accept.organization', { defaultValue: 'Organization' })}
                </span>
                <span className="font-medium">
                  {invitation.organizationName ?? invitation.organizationId}
                </span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">
                  {t('organization.accept.role', { defaultValue: 'Role' })}
                </span>
                <span className="font-medium" data-testid="accept-invitation-role">
                  {resolveOrgRoleLabel(invitation.role, t)}
                </span>
              </div>
              {(inviterName || invitation.inviterEmail) && (
                <div className="flex justify-between gap-4 text-sm">
                  <span className="text-muted-foreground">
                    {t('organization.accept.invitedBy', { defaultValue: 'Invited by' })}
                  </span>
                  <span
                    className="truncate font-medium"
                    data-testid="accept-invitation-inviter"
                    title={inviterName && invitation.inviterEmail ? invitation.inviterEmail : undefined}
                  >
                    {inviterName ?? invitation.inviterEmail}
                  </span>
                </div>
              )}
              {invitation.expiresAt && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">
                    {t('organization.accept.expiresAt', { defaultValue: 'Expires' })}
                  </span>
                  <span className="font-medium">
                    {/* No workspace is known yet, so this is the browser's day (objectstack#43356). */}
                    {formatDate(invitation.expiresAt, undefined, { locale: displayLocale, alwaysShowYear: true })}
                  </span>
                </div>
              )}
            </div>

            <div className="flex w-full gap-3">
              <Button
                variant="outline"
                className="flex-1"
                onClick={handleDecline}
                disabled={isDeclining || isAccepting}
              >
                {isDeclining && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                {t('organization.accept.decline', { defaultValue: 'Decline' })}
              </Button>
              <Button
                className="flex-1"
                onClick={handleAccept}
                disabled={isAccepting || isDeclining}
              >
                {isAccepting && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                <CheckCircle className="me-2 h-4 w-4" />
                {t('organization.accept.accept', { defaultValue: 'Accept invitation' })}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

interface OneStepJoinFormProps {
  invitationId: string;
  proof: string;
  acceptInvitationOneStep: ReturnType<typeof useAuth>['acceptInvitationOneStep'];
  /** The door accepted: the visitor has an account, a session and the membership. */
  onJoined: (orgName: string) => void;
  /** The address has an account the visitor signs in to, as today. */
  onSignIn: () => void;
}

/**
 * The one form a signed-out visitor holding the mailbox proof sees: a name and
 * a password, or a provider sign-in. One request creates the account (or sets
 * the password of an unverified one), verifies the address, accepts and signs
 * in. A provider sign-in returns to this page, which redeems the invitation for
 * the provider's session.
 */
function OneStepJoinForm({ invitationId, proof, acceptInvitationOneStep, onJoined, onSignIn }: OneStepJoinFormProps) {
  const { t } = useObjectTranslation();
  const { getInvitationPreview } = useAuth();
  const [preview, setPreview] = useState<AuthInvitationPreview | null>(null);
  const [gone, setGone] = useState(false);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // The served length rule: stated under the field and checked before submit.
  // A server length refusal means the rule moved since it was read, so that
  // sentence names no number.
  const { rule: servedRule } = usePasswordLengthRule();
  // A server length refusal means the rule read is stale: from then on the
  // form states and checks no number, as when none is served.
  const [ruleStale, setRuleStale] = useState(false);
  const rule = ruleStale ? readPasswordLengthRule(null) : servedRule;

  useEffect(() => {
    let cancelled = false;
    getInvitationPreview(invitationId)
      .then((answer) => {
        if (cancelled) return;
        if (answer === null) setGone(true);
        else setPreview(answer);
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [getInvitationPreview, invitationId]);

  const invalidMessage = t('organization.accept.proofInvalid', {
    defaultValue: 'This invitation link can no longer be used. Ask for a new invitation, or sign in to an existing account.',
  });

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    const lengthProblem = servedPasswordLengthProblem(password, rule);
    if (lengthProblem) {
      setFailure(passwordLengthRefusalMessages(t, rule)[lengthProblem === 'too_short' ? 'PASSWORD_TOO_SHORT' : 'PASSWORD_TOO_LONG']);
      return;
    }
    setSubmitting(true);
    setFailure(null);
    try {
      const outcome = await acceptInvitationOneStep({ invitationId, proof, name: name.trim(), password });
      if (outcome.outcome === 'accepted') {
        onJoined(preview?.organizationName ?? outcome.organizationId);
        return;
      }
      onSignIn();
    } catch (err) {
      const code = readCode(err);
      const lengthRefusal = code === 'PASSWORD_TOO_SHORT' || code === 'PASSWORD_TOO_LONG'
        ? passwordLengthRefusalMessages(t)[code] : undefined;
      if (lengthRefusal) setRuleStale(true);
      setFailure(
        code === 'INVALID_TOKEN'
          ? invalidMessage
          : lengthRefusal ?? refusalSentence(err, passwordPolicyRefusalMessages(t)) ?? resolveOrgErrorMessage(err, t, {
              key: 'organization.accept.acceptFailed',
              defaultValue: 'Failed to accept invitation',
            }),
      );
      setSubmitting(false);
    }
  };

  if (gone) {
    return (
      <div className="flex flex-col items-center gap-4 py-8 text-center" data-testid="accept-invitation-proof-gone">
        <XCircle className="h-10 w-10 text-destructive" />
        <h1 className="text-xl font-semibold">
          {t('organization.accept.errorTitle', { defaultValue: 'Invitation unavailable' })}
        </h1>
        <p className="text-sm text-muted-foreground">{invalidMessage}</p>
        <Button variant="outline" onClick={onSignIn}>
          {t('organization.accept.signInInstead', { defaultValue: 'Sign in to an existing account' })}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6" data-testid="accept-invitation-one-step">
      <div className="flex flex-col items-center gap-4 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
          <Building2 className="h-7 w-7 text-primary" />
        </div>
        <div>
          <h1 className="text-xl font-bold">
            {preview
              ? t('organization.accept.proofTitle', {
                  defaultValue: 'Join {{orgName}}',
                  orgName: preview.organizationName,
                })
              : t('organization.accept.title', { defaultValue: 'You have been invited' })}
          </h1>
          {preview && (
            <p className="mt-2 text-sm text-muted-foreground">
              {t('organization.accept.proofDescription', {
                defaultValue: 'Set up your account for {{email}} to accept the invitation.',
                email: preview.email,
              })}
            </p>
          )}
        </div>
      </div>

      <SocialSignInButtons
        mode="sign-up"
        callbackURL={providerReturnUrl()}
        dividerText={t('organization.accept.proofDivider', { defaultValue: 'or set a password' })}
      />

      <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
        {failure && (
          <div className="rounded-md bg-destructive/15 p-3 text-sm text-destructive" role="alert">
            {failure}
          </div>
        )}
        <div className="flex flex-col gap-2">
          <Label htmlFor="accept-invitation-name">
            {t('organization.accept.proofNameLabel', { defaultValue: 'Name' })}
          </Label>
          <Input
            id="accept-invitation-name"
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="accept-invitation-password">
            {t('organization.accept.proofPasswordLabel', { defaultValue: 'Password' })}
          </Label>
          <Input
            id="accept-invitation-password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            aria-describedby={rule.served ? 'accept-invitation-password-rule' : undefined}
          />
          {rule.served ? (
            <p id="accept-invitation-password-rule" className="text-xs text-muted-foreground">
              {t('auth.passwordRule.atLeast', { defaultValue: 'Use at least {{min}} characters.', min: rule.min })}
            </p>
          ) : null}
        </div>
        <Button type="submit" className="w-full" disabled={submitting || !name.trim() || !password}>
          {submitting && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
          {t('organization.accept.proofSubmit', { defaultValue: 'Create account and join' })}
        </Button>
        <Button type="button" variant="ghost" className="w-full" onClick={onSignIn} disabled={submitting}>
          {t('organization.accept.signInInstead', { defaultValue: 'Sign in to an existing account' })}
        </Button>
      </form>
    </div>
  );
}
