/**
 * OrganizationsPage
 *
 * Supabase-style landing page that lists the organizations the current user
 * belongs to. Users can search, select (which switches the active
 * organization and navigates to `/home`), or create a new organization.
 *
 * Above the list it shows the user's pending invitations (the server's
 * `list-user-invitations` inbox), each opening the existing accept page. While
 * one is open neither first-run shortcut fires — the one-org auto-skip and the
 * zero-org create dialog would otherwise carry the user past it.
 * @module
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Avatar,
  AvatarImage,
  AvatarFallback,
  Button,
  Input,
  Empty,
  EmptyTitle,
  EmptyDescription,
} from '@object-ui/components';
import { Plus, Search, Loader2, Mail } from 'lucide-react';
import { useAuth } from '@object-ui/auth';
import type { AuthInvitation, AuthOrganization } from '@object-ui/auth';
import { formatDate } from '@object-ui/core';
import { useDisplayLocale, useObjectTranslation } from '@object-ui/i18n';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CreateWorkspaceDialog } from './CreateWorkspaceDialog.js';
import { resolveRootUrl } from './resolveHomeUrl.js';
import { resolveOrgRoleLabel } from './orgRoleLabel.js';

/**
 * better-auth's code for the invitation inbox refused to a session whose
 * address is not verified (objectstack plugin-auth
 * `list-user-invitations-verification.ts`). The page then shows no section:
 * the accept page is where an unverified invitee is sent to verify.
 */
const LIST_INVITATIONS_NEEDS_VERIFIED_EMAIL_CODE =
  'EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION';

/**
 * The server answers `pending` rows only, expired ones included; an expired
 * invitation cannot be accepted, so it is not offered.
 */
function isOpenInvitation(inv: AuthInvitation, now: number): boolean {
  return !inv.expiresAt || Date.parse(inv.expiresAt) > now;
}

function getOrgInitials(name: string): string {
  return name
    .split(/[\s_-]+/)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);
}

export function OrganizationsPage() {
  const { t } = useObjectTranslation();
  const displayLocale = useDisplayLocale();
  const navigate = useNavigate();
  // Two deliberate ways to reach this page (vs the auto-skipping post-login
  // redirect), both from the avatar menu:
  //   `?manage=1` ("My Workspaces") — the user came to MANAGE. With ≥2 orgs
  //     that means the picker; with exactly one it RE-TARGETS the auto-skip
  //     below at that org's members page rather than suppressing it, since a
  //     one-item picker is not a choice. Either way they land somewhere they
  //     can act, which is the point (objectstack#8096).
  //   `?create=1` ("Create workspace") — suppresses the auto-skip outright and
  //     opens the create dialog, so a single-org user can reach "New
  //     organization" instead of being bounced back into their existing org.
  const [searchParams] = useSearchParams();
  const manageMode = searchParams.get('manage') === '1';
  const wantsCreate = searchParams.get('create') === '1';
  const {
    user,
    organizations,
    activeOrganization,
    isOrganizationsLoading,
    switchOrganization,
    getAuthConfig,
    listUserInvitations,
  } = useAuth();

  const [query, setQuery] = useState('');
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  // `multiOrgEnabled === false` ⇒ server-side `beforeCreateOrganization` hook
  // blocks creation. Mirror that in the UI so users don't see a button that
  // only ever fails. Default to allowing creation until we've heard back so
  // we don't briefly hide the button on slow networks.
  const [canCreateOrg, setCanCreateOrg] = useState(true);

  useEffect(() => {
    let cancelled = false;
    getAuthConfig()
      .then((cfg) => {
        if (cancelled) return;
        if (cfg?.features?.multiOrgEnabled === false) setCanCreateOrg(false);
      })
      .catch(() => {
        /* leave default — server will still enforce */
      });
    return () => {
      cancelled = true;
    };
  }, [getAuthConfig]);

  // `null` while the inbox is being read; `[]` when there is nothing to offer
  // (none pending, or the listing refused).
  const [pendingInvitations, setPendingInvitations] = useState<AuthInvitation[] | null>(null);

  // Read once per signed-in user, keyed on the id, never on the identity of the
  // context's callback (ui/AGENTS.md #10).
  const listUserInvitationsRef = useRef(listUserInvitations);
  listUserInvitationsRef.current = listUserInvitations;
  const userId = user?.id;
  useEffect(() => {
    let cancelled = false;
    listUserInvitationsRef.current()
      .then((rows) => {
        if (cancelled) return;
        const now = Date.now();
        setPendingInvitations(rows.filter((inv) => isOpenInvitation(inv, now)));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const code = (err as { code?: unknown } | null)?.code;
        if (code !== LIST_INVITATIONS_NEEDS_VERIFIED_EMAIL_CODE) {
          console.warn('[OrganizationsPage] Pending invitations are not shown: listing failed:', err);
        }
        setPendingInvitations([]);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const invitationsLoading = pendingInvitations === null;
  const hasPendingInvitations = (pendingInvitations?.length ?? 0) > 0;

  const orgList = organizations ?? [];

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return orgList;
    return orgList.filter(
      (o) => o.name.toLowerCase().includes(q) || o.slug?.toLowerCase().includes(q),
    );
  }, [orgList, query]);

  // A select ends in a full-page navigation, so the page selects at most once.
  // The first-run create calls `handleSelect` from its success callback, and the
  // refreshed one-org list then fires the auto-skip below; a second card click
  // can land while the first switch is in flight. A second navigation to the
  // console root aborts the first, and the hosted cloud spends its first-open
  // work on that aborted request. Cleared only when the switch fails, so the
  // user can pick again.
  const selectingRef = useRef(false);

  const handleSelect = async (org: AuthOrganization) => {
    if (selectingRef.current) return;
    selectingRef.current = true;
    setSwitchingId(org.id);
    try {
      if (org.id !== activeOrganization?.id) {
        await switchOrganization(org.id);
      }
      // Land on the console ROOT so RootLandingRedirect resolves the right
      // landing — a single-app workspace (e.g. a fresh cloud signup, whose only
      // app is Cloud) goes straight INTO that app instead of the redundant
      // workspace launcher; multi-app workspaces still fall back to /home.
      window.location.href = resolveRootUrl();
    } catch (err) {
      console.error('[OrganizationsPage] Failed to switch:', err);
      selectingRef.current = false;
      setSwitchingId(null);
    }
  };

  const handleCreated = (org: AuthOrganization) => {
    setIsCreateOpen(false);
    handleSelect(org);
  };

  /**
   * UX P0-1: auto-skip the picker when the user belongs to exactly one
   * organization. The picker is friction for >90% of users (single-org
   * tenants) and only useful when there's an actual choice. We still mount
   * the page (so direct navigation to `/organizations` works) but redirect
   * once orgs have finished loading.
   *
   * Guarded by a ref so we only auto-redirect once per mount — if the user
   * later creates a second org and returns here, they'll see the picker.
   */
  const autoSelectedRef = useRef(false);
  useEffect(() => {
    if (autoSelectedRef.current) return;
    if (selectingRef.current) return; // already leaving the page (first-run create)
    if (isOrganizationsLoading || invitationsLoading) return;
    if (wantsCreate) return; // came to create — don't bounce
    if (hasPendingInvitations) return; // a pending invitation is a choice to make here
    if (orgList.length !== 1) return;
    autoSelectedRef.current = true;
    // Single-org users have no real choice to make. In manage mode (`?manage=1`,
    // used by the Cloud app "Members" nav and the avatar "My Workspaces"
    // entry), skip the pointless one-item picker and deep-link straight to that
    // org's member management; otherwise switch into the org and land on home.
    if (manageMode) {
      navigate(`/organizations/${orgList[0].slug}/members`, { replace: true });
    } else {
      void handleSelect(orgList[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isOrganizationsLoading,
    invitationsLoading,
    hasPendingInvitations,
    orgList.length,
    manageMode,
    wantsCreate,
  ]);

  // Open the create dialog when arriving via the header "Create workspace"
  // entry (`?create=1`), OR for a brand-new user who has ZERO organizations:
  // they have nothing to pick, so land them straight on the "name your
  // workspace" form instead of an empty picker (one hop fewer on first run).
  // The empty-state (with its own "New organization" button) remains the
  // backdrop if they dismiss the dialog. Guarded so closing never re-opens it.
  const createOpenedRef = useRef(false);
  useEffect(() => {
    if (isOrganizationsLoading) return;
    // A zero-org user with a pending invitation is joining, not creating.
    const firstRunNoOrg =
      orgList.length === 0 && canCreateOrg && !invitationsLoading && !hasPendingInvitations;
    if ((wantsCreate || firstRunNoOrg) && !createOpenedRef.current) {
      createOpenedRef.current = true;
      setIsCreateOpen(true);
    }
  }, [
    wantsCreate,
    orgList.length,
    canCreateOrg,
    isOrganizationsLoading,
    invitationsLoading,
    hasPendingInvitations,
  ]);

  // Show a spinner while we're either still loading, about to auto-redirect
  // because there's only one org, or about to auto-open the create dialog for a
  // brand-new zero-org user. This prevents the picker / empty-state from
  // briefly flashing on screen before the redirect or dialog. The invitation
  // inbox is part of "still loading": both shortcuts wait for its answer.
  const willAutoSelect =
    !wantsCreate && !hasPendingInvitations && orgList.length === 1;
  const willAutoCreate =
    !hasPendingInvitations && orgList.length === 0 && canCreateOrg && !createOpenedRef.current;
  if (isOrganizationsLoading || invitationsLoading || willAutoSelect || willAutoCreate) {
    return (
      <div className="flex flex-1 items-center justify-center py-20">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-4 sm:px-6 py-8 sm:py-12">
      <div className="mb-8">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
          {t('organizations.heading', { defaultValue: 'Your Organizations' })}
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          {t('organizations.subtitle', {
            defaultValue: 'Select an organization to continue, or create a new one.',
          })}
        </p>
      </div>

      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('organizations.searchPlaceholder', {
              defaultValue: 'Search for an organization',
            })}
            className="ps-9"
            data-testid="organizations-search"
          />
        </div>
        {canCreateOrg && (
          <Button onClick={() => setIsCreateOpen(true)} data-testid="organizations-new">
            <Plus className="me-2 h-4 w-4" />
            {t('organizations.new', { defaultValue: 'New organization' })}
          </Button>
        )}
      </div>

      {hasPendingInvitations && pendingInvitations && (
        <section
          className="mb-8"
          aria-labelledby="organizations-pending-invitations-title"
          data-testid="organizations-pending-invitations"
        >
          <h2 id="organizations-pending-invitations-title" className="text-lg font-semibold">
            {t('organization.pendingInvitations.title', { defaultValue: 'Pending invitations' })}
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            {t('organization.pendingInvitations.description', {
              defaultValue: 'You have been invited to join these organizations.',
            })}
          </p>
          {/* `@container`: a row too narrow for one line puts its button under the text and lets the text wrap. */}
          <ul className="mt-3 space-y-2 @container">
            {pendingInvitations.map((inv) => (
              <li
                key={inv.id}
                className="flex flex-wrap items-center gap-3 rounded-lg border bg-card p-4 @md:flex-nowrap"
                data-testid={`pending-invitation-${inv.id}`}
              >
                <Avatar className="h-10 w-10 rounded-md shrink-0">
                  <AvatarFallback className="rounded-md bg-primary/10 text-primary">
                    <Mail className="h-4 w-4" />
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">
                    {inv.organizationName ?? inv.organizationId}
                  </div>
                  <div
                    className="break-words text-xs text-muted-foreground @md:truncate"
                    data-testid={`pending-invitation-details-${inv.id}`}
                  >
                    {resolveOrgRoleLabel(inv.role, t)}
                    {inv.expiresAt && (
                      <>
                        {' · '}
                        {t('organization.invitations.expiresAt', { defaultValue: 'Expires' })}{' '}
                        {/* No workspace is chosen yet, so this is the browser's day, as on the accept page. */}
                        {formatDate(inv.expiresAt, undefined, { locale: displayLocale, alwaysShowYear: true })}
                      </>
                    )}
                  </div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="shrink-0 basis-full @md:basis-auto"
                  onClick={() => navigate(`/accept-invitation/${encodeURIComponent(inv.id)}`)}
                  data-testid={`pending-invitation-open-${inv.id}`}
                >
                  {t('organization.pendingInvitations.open', { defaultValue: 'View invitation' })}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {orgList.length === 0 ? (
        <Empty>
          <EmptyTitle>
            {t('organizations.emptyTitle', { defaultValue: 'No organizations yet' })}
          </EmptyTitle>
          <EmptyDescription>
            {t('organizations.emptyDescription', {
              defaultValue: 'Create your first organization to get started.',
            })}
          </EmptyDescription>
          {canCreateOrg && (
            <Button className="mt-6" onClick={() => setIsCreateOpen(true)}>
              <Plus className="me-2 h-4 w-4" />
              {t('organizations.new', { defaultValue: 'New organization' })}
            </Button>
          )}
        </Empty>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          {t('organizations.noMatches', {
            defaultValue: 'No organizations match your search.',
          })}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {filtered.map((org) => {
            const isActive = org.id === activeOrganization?.id;
            const isSwitching = switchingId === org.id;
            return (
              // objectui#13461 — the card holds two controls side by side: the
              // card itself switches to the organization, "Manage" opens its
              // members. "Manage" used to be a clickable `span` inside the card's
              // `button`, which a keyboard could not reach and a screen reader
              // read as part of the card's name; a button cannot hold another.
              <div
                key={org.id}
                className={`group flex items-center gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-primary/50 hover:bg-accent${isSwitching ? ' opacity-60' : ''}`}
              >
                <button
                  type="button"
                  onClick={() => handleSelect(org)}
                  disabled={isSwitching}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  data-testid={`organization-card-${org.slug}`}
                >
                  <Avatar className="h-10 w-10 rounded-md shrink-0">
                    {org.logo && <AvatarImage src={org.logo} alt={org.name} />}
                    <AvatarFallback className="rounded-md bg-primary/10 text-primary text-sm font-medium">
                      {getOrgInitials(org.name)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{org.name}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {isActive
                        ? t('organizations.current', { defaultValue: 'Current organization' })
                        : org.slug}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  className="shrink-0 rounded-sm text-xs text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => navigate(`/organizations/${org.slug}/members`)}
                  data-testid={`organization-manage-${org.slug}`}
                >
                  {t('organizations.manage', { defaultValue: 'Manage' })}
                </button>
                {isSwitching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
              </div>
            );
          })}
        </div>
      )}

      <CreateWorkspaceDialog
        open={isCreateOpen}
        onOpenChange={setIsCreateOpen}
        onCreated={handleCreated}
      />
    </div>
  );
}
