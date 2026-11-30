// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * OrganizationsPage — zero-org first-run auto-opens the create-workspace form.
 *
 * A brand-new user with NO organizations has nothing to pick, so the page must
 * land them straight on the "name your workspace" dialog instead of an empty
 * picker (one hop fewer on first run). Users who already have organizations
 * still see the picker; the `?create=1` entry still opens the dialog.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
  }),
}));

const navigate = vi.fn();
let searchParams = new URLSearchParams();
vi.mock('react-router-dom', () => ({
  useNavigate: () => navigate,
  useSearchParams: () => [searchParams],
}));

let authState: Record<string, unknown>;
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => authState,
}));

vi.mock('../resolveHomeUrl', () => ({ resolveRootUrl: () => '/root' }));

// Stub the dialog so the test observes only whether it is opened.
vi.mock('../CreateWorkspaceDialog', () => ({
  CreateWorkspaceDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="create-workspace-dialog" /> : null,
}));

// Passthrough UI primitives (spread props → children render).
vi.mock('@object-ui/components', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Avatar: (p: any) => <div {...p} />,
  AvatarImage: (p: any) => <img {...p} />,
  AvatarFallback: (p: any) => <div {...p} />,
  Button: (p: any) => <button {...p} />,
  Input: (p: any) => <input {...p} />,
  Empty: (p: any) => <div {...p} />,
  EmptyTitle: (p: any) => <div {...p} />,
  EmptyDescription: (p: any) => <div {...p} />,
}));
vi.mock('lucide-react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Plus: () => <span />,
  Search: () => <span />,
  Loader2: () => <span />,
}));

import { OrganizationsPage } from '../OrganizationsPage';

beforeEach(() => {
  vi.clearAllMocks();
  searchParams = new URLSearchParams();
  authState = {
    organizations: [],
    activeOrganization: null,
    isOrganizationsLoading: false,
    switchOrganization: vi.fn(),
    getAuthConfig: vi.fn().mockResolvedValue({ features: { multiOrgEnabled: true } }),
    listUserInvitations: vi.fn().mockResolvedValue([]),
  };
});

describe('OrganizationsPage — zero-org first run', () => {
  it('auto-opens the create-workspace dialog when the user has no organizations', async () => {
    render(<OrganizationsPage />);
    await waitFor(() =>
      expect(screen.getByTestId('create-workspace-dialog')).toBeInTheDocument(),
    );
    // Landed straight on the form — no picker card navigation happened.
    expect(navigate).not.toHaveBeenCalled();
  });

  it('does NOT auto-open the dialog when the user already has organizations', async () => {
    authState.organizations = [
      { id: 'o1', name: 'Alpha', slug: 'alpha' },
      { id: 'o2', name: 'Beta', slug: 'beta' },
    ];
    render(<OrganizationsPage />);
    await waitFor(() => expect((authState.getAuthConfig as any)).toHaveBeenCalled());
    expect(screen.queryByTestId('create-workspace-dialog')).toBeNull();
  });

  it('still opens the dialog via the explicit ?create=1 entry (regression)', async () => {
    authState.organizations = [{ id: 'o1', name: 'Alpha', slug: 'alpha' }];
    searchParams = new URLSearchParams('create=1');
    render(<OrganizationsPage />);
    await waitFor(() =>
      expect(screen.getByTestId('create-workspace-dialog')).toBeInTheDocument(),
    );
  });
});

describe('OrganizationsPage — the card\'s "Manage" control (objectui#13461)', () => {
  it('is its own button beside the card button, and opens the members page without switching', async () => {
    authState.organizations = [
      { id: 'o1', name: 'Alpha', slug: 'alpha' },
      { id: 'o2', name: 'Beta', slug: 'beta' },
    ];
    render(<OrganizationsPage />);
    const manage = await screen.findByTestId('organization-manage-alpha');
    const card = screen.getByTestId('organization-card-alpha');
    // A real button, reachable by Tab, and not nested in the card's button.
    expect(manage.tagName).toBe('BUTTON');
    expect(manage).toHaveAttribute('type', 'button');
    expect(card.tagName).toBe('BUTTON');
    expect(card.contains(manage)).toBe(false);
    expect(manage.closest('button')).toBe(manage);

    fireEvent.click(manage);
    expect(navigate).toHaveBeenCalledWith('/organizations/alpha/members');
    expect(authState.switchOrganization).not.toHaveBeenCalled();
  });
});

describe('OrganizationsPage — pending invitations (objectstack#38535)', () => {
  const FUTURE = new Date(Date.now() + 86_400_000).toISOString();
  const invitation = (over: Record<string, unknown> = {}) => ({
    id: 'inv1',
    organizationId: 'org-gamma',
    organizationName: 'Gamma',
    email: 'ada@example.test',
    role: 'member',
    status: 'pending',
    expiresAt: FUTURE,
    ...over,
  });

  it('lists a pending invitation as a row that opens its accept page', async () => {
    authState.organizations = [
      { id: 'o1', name: 'Alpha', slug: 'alpha' },
      { id: 'o2', name: 'Beta', slug: 'beta' },
    ];
    authState.listUserInvitations = vi.fn().mockResolvedValue([invitation()]);
    render(<OrganizationsPage />);
    const row = await screen.findByTestId('pending-invitation-inv1');
    expect(row).toHaveTextContent('Gamma');
    fireEvent.click(screen.getByTestId('pending-invitation-open-inv1'));
    expect(navigate).toHaveBeenCalledWith('/accept-invitation/inv1');
  });

  it('shows no section when nothing is pending', async () => {
    authState.organizations = [
      { id: 'o1', name: 'Alpha', slug: 'alpha' },
      { id: 'o2', name: 'Beta', slug: 'beta' },
    ];
    render(<OrganizationsPage />);
    await screen.findByTestId('organization-card-alpha');
    expect(screen.queryByTestId('organizations-pending-invitations')).toBeNull();
  });

  it('a single-org user with a pending invitation stays on the page (no auto-skip)', async () => {
    authState.organizations = [{ id: 'o1', name: 'Alpha', slug: 'alpha' }];
    authState.listUserInvitations = vi.fn().mockResolvedValue([invitation()]);
    render(<OrganizationsPage />);
    await screen.findByTestId('pending-invitation-inv1');
    expect(authState.switchOrganization).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('a zero-org user with a pending invitation is not pushed into the create dialog', async () => {
    authState.listUserInvitations = vi.fn().mockResolvedValue([invitation()]);
    render(<OrganizationsPage />);
    await screen.findByTestId('pending-invitation-inv1');
    expect(screen.queryByTestId('create-workspace-dialog')).toBeNull();
  });

  it('hides the section when the inbox refuses an unverified address, and first run proceeds', async () => {
    authState.listUserInvitations = vi.fn().mockRejectedValue(
      Object.assign(new Error('verify first'), {
        code: 'EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION',
        status: 403,
      }),
    );
    render(<OrganizationsPage />);
    await waitFor(() =>
      expect(screen.getByTestId('create-workspace-dialog')).toBeInTheDocument(),
    );
    expect(screen.queryByTestId('organizations-pending-invitations')).toBeNull();
  });

  it('does not offer an expired invitation, and names the organization by id when the listing carries no name', async () => {
    authState.organizations = [
      { id: 'o1', name: 'Alpha', slug: 'alpha' },
      { id: 'o2', name: 'Beta', slug: 'beta' },
    ];
    authState.listUserInvitations = vi.fn().mockResolvedValue([
      invitation({ id: 'old', expiresAt: new Date(Date.now() - 1000).toISOString() }),
      invitation({ id: 'inv2', organizationName: undefined }),
    ]);
    render(<OrganizationsPage />);
    const row = await screen.findByTestId('pending-invitation-inv2');
    expect(row).toHaveTextContent('org-gamma');
    expect(screen.queryByTestId('pending-invitation-old')).toBeNull();
  });
});
