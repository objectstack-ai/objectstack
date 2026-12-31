// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { SettingsManifest } from '@objectstack/spec/system';

// Open-source auth settings intentionally stay small: platform-wide auth
// policy toggles plus the baseline Google social-login provider.
const manifest = {
  namespace: 'auth',
  version: 1,
  label: 'Authentication',
  icon: 'LockKeyhole',
  description: 'How people register and sign in, and the rules for passwords and sessions. Change it when you want to open up or tighten sign-in. It affects everyone in the whole system.',
  scope: 'global',
  readPermission: 'manage_platform_settings',
  writePermission: 'manage_platform_settings',
  category: 'Security',
  order: 15,
  specifiers: [
    {
      type: 'group',
      id: 'email_password',
      label: 'Email and password',
      required: false,
      description: 'Control local email/password sign-in and self-service registration.',
    },
    {
      type: 'toggle',
      key: 'email_password_enabled',
      label: 'Enable email/password login',
      required: false,
      default: true,
      // Asked before the switch goes off (#30418). The server already refuses a
      // save that leaves no sign-in method at all (#30202); this is the case
      // where another method exists and the operator should still be told.
      confirmOffText: 'People who sign in with a password will need another way in.',
    },
    // The email/password sign-up route's own switch (`emailAndPassword.
    // disableSignUp`), a door of its own beside the audience posture below:
    // the route admits a registrant only when BOTH say yes. So it is not
    // hidden under `invite_only` — there it still decides whether an invited
    // address may register through the form — and its default stays `true`,
    // the runtime's own default (`disableSignUp` unset ⇒ open). The help text
    // states the conjunction, so ON beside "Invitation only" reads as what it
    // is rather than as a contradiction.
    {
      type: 'toggle',
      key: 'signup_enabled',
      label: 'Allow email sign-up',
      required: false,
      default: true,
      description:
        'Opens the email-and-password sign-up form. Who it admits is decided by the Self-registration audience below: under Invitation only, only an address holding a pending invitation; under Allowlisted email domains, the allowlisted domains and invited addresses; under Open, anyone. Off closes the form under every audience, invitations included.',
      visible: "${data.email_password_enabled !== false}",
    },
    {
      type: 'toggle',
      key: 'require_email_verification',
      label: 'Require email verification',
      required: false,
      default: false,
      visible: "${data.email_password_enabled !== false}",
    },

    // ADR-0093 D1 — deliberately its OWN group, not a member of
    // `email_password`: membership is decided for EVERY creation path (email
    // sign-up, SSO just-in-time provisioning, admin create-user, bulk import),
    // so hiding it behind `email_password_enabled` would leave an SSO-only
    // deployment unable to configure the one posture it most needs.
    {
      type: 'group',
      id: 'membership',
      label: 'Membership',
      required: false,
      description: 'What a newly created user joins. Pairs with self-service registration above.',
    },
    {
      type: 'select',
      key: 'membership_policy',
      label: 'New user membership',
      required: false,
      default: 'auto',
      options: [
        { value: 'auto', label: 'Join the default organization automatically' },
        { value: 'invite-only', label: 'Invitation only — never join automatically' },
      ],
      description:
        'Automatic binds every new user to this deployment\'s default organization. Invitation only grants membership solely through an explicit act — creating an organization, accepting an invitation, being added by an admin, or SSO just-in-time provisioning. Applies to the backfill of pre-existing member-less users too.',
    },

    // [#11768] Audience posture (#11739, epic #11723) — who may BECOME a user
    // of this environment's apps. Like `membership` above, deliberately its
    // OWN group and never gated on `email_password_enabled`: the posture
    // judges every self-serve creation path (email sign-up AND social-provider
    // OAuth), so a social-login-only deployment still needs the switch. The
    // three keys are ONE atomic declaration — `bindAuthSettings` writes the
    // full audience object in one stroke (the #11767 contract: the patch
    // replaces the whole object and validates the MERGED result), so the
    // domain list and permission set apply only under a posture that reads
    // them: the one stored, else the one the deployment declares. A sibling
    // with neither, or under a posture that does not read it, is ignored.
    {
      type: 'group',
      id: 'audience',
      label: 'Audience',
      required: false,
      description:
        'Who may become a user of this system\'s apps. Allowlisted email domains always force email verification on. Open forces it on unless the deployment turns it off; a value saved in this console cannot. Invitations, admin-created users, SCIM provisioning, and enterprise SSO are admitted under every posture.',
    },
    {
      type: 'select',
      key: 'audience_posture',
      label: 'Self-registration audience',
      required: false,
      default: 'invite_only',
      options: [
        { value: 'invite_only', label: 'Invitation only — no self-registration (default)' },
        { value: 'email_domain', label: 'Allowlisted email domains only' },
        { value: 'open', label: 'Open — anyone may self-register' },
      ],
      description:
        'Invitation only closes self-registration: people become users only when an administrator invites, creates or imports them, or through directory provisioning (SCIM) or enterprise single sign-on. Allowlisted email domains opens it to the domains listed below. Open admits anyone. Both Allowlisted email domains and Open need the self-registration permission set below. Allowlisted email domains always requires email verification. Open requires it unless the server configuration turns it off; turning it off in this console is refused under Open.',
    },
    {
      type: 'textarea',
      key: 'audience_allowed_email_domains',
      label: 'Allowed email domains',
      required: false,
      description:
        'Bare domains, one per line or comma-separated (e.g. acme.com). Matching is exact and case-insensitive; subdomains need their own entries; no wildcards. Required (non-empty) when the audience is allowlisted email domains.',
      visible: "${data.audience_posture === 'email_domain'}",
    },
    {
      type: 'text',
      key: 'audience_self_registration_permission_set',
      label: 'Self-registration permission set',
      required: false,
      description:
        'Name of the permission set each self-registered user receives. The standard member set is fine; the full administrator set is refused. Required whenever the audience allows self-registration.',
      visible: "${data.audience_posture === 'email_domain' || data.audience_posture === 'open'}",
    },

    {
      type: 'group',
      id: 'password_policy',
      label: 'Password policy',
      required: false,
      description: 'Length bounds enforced by the auth provider on sign-up and password reset.',
    },
    {
      type: 'number',
      key: 'password_min_length',
      label: 'Minimum password length',
      required: false,
      default: 8,
      min: 6,
      max: 64,
      visible: "${data.email_password_enabled !== false}",
    },
    {
      type: 'number',
      key: 'password_max_length',
      label: 'Maximum password length',
      required: false,
      default: 128,
      min: 16,
      max: 256,
      description: 'Upper bound guards against denial-of-service via very long password hashing.',
      visible: "${data.email_password_enabled !== false}",
    },
    {
      type: 'toggle',
      key: 'password_reject_breached',
      label: 'Reject breached passwords',
      required: false,
      default: false,
      description:
        'Block passwords found in public breach corpora via Have I Been Pwned (k-anonymity range check; the password is never sent in full).',
      visible: "${data.email_password_enabled !== false}",
    },
    {
      type: 'toggle',
      key: 'password_require_complexity',
      label: 'Require complex passwords',
      required: false,
      default: false,
      description:
        'Require passwords to mix character classes (uppercase, lowercase, digits, symbols) on sign-up and password change/reset.',
      visible: "${data.email_password_enabled !== false}",
    },
    {
      type: 'number',
      key: 'password_min_classes',
      label: 'Minimum character classes',
      required: false,
      default: 3,
      min: 1,
      max: 4,
      description: 'How many of the four classes (upper / lower / digit / symbol) a password must include.',
      visible: "${data.email_password_enabled !== false && data.password_require_complexity === true}",
    },
    {
      type: 'number',
      key: 'password_history_count',
      label: 'Password history (no reuse)',
      required: false,
      default: 0,
      min: 0,
      max: 24,
      description: 'Block reusing this many previous passwords on change/reset. 0 disables the check.',
      visible: "${data.email_password_enabled !== false}",
    },
    {
      type: 'number',
      key: 'password_expiry_days',
      label: 'Password expiry (days)',
      required: false,
      default: 0,
      min: 0,
      max: 3650,
      description: 'Force a password change after this many days. 0 disables expiry. While expired, the user is blocked from data until they change their password.',
      visible: "${data.email_password_enabled !== false}",
    },

    {
      type: 'group',
      id: 'anti_abuse',
      label: 'Anti-abuse',
      required: false,
      description:
        'Brute-force protection: per-identity account lockout and per-IP rate limiting on auth endpoints.',
    },
    // [#3690] The threshold/duration pair governs BOTH sign-in stages — the
    // password check and the second factor. Always visible: two-factor
    // verification exists in passwordless deployments too, so gating these on
    // `email_password_enabled` would leave the 2FA lockout untunable there.
    {
      type: 'number',
      key: 'lockout_threshold',
      label: 'Account lockout threshold',
      required: false,
      default: 0,
      min: 0,
      max: 20,
      description:
        'Lock an account after this many consecutive failed sign-in attempts — wrong passwords and wrong two-factor codes alike. While locked, sign-in is rejected even with the correct credentials. 0 disables the password-stage lockout; two-factor verification then keeps its built-in limit of 10 attempts per 15 minutes, since it is the last check before a session is issued.',
    },
    {
      type: 'number',
      key: 'lockout_duration_minutes',
      label: 'Lockout duration (minutes)',
      required: false,
      default: 15,
      min: 1,
      max: 1440,
      description: 'How long an account stays locked once the threshold is crossed, at either sign-in stage.',
      visible: '${data.lockout_threshold > 0}',
    },
    {
      type: 'number',
      key: 'rate_limit_max',
      label: 'Auth rate-limit: max requests',
      required: false,
      default: 10,
      min: 1,
      max: 1000,
      description: 'Maximum requests per IP, per window, to the sign-in / sign-up / password-reset endpoints.',
    },
    {
      type: 'number',
      key: 'rate_limit_window_seconds',
      label: 'Auth rate-limit: window (seconds)',
      required: false,
      default: 60,
      min: 1,
      max: 3600,
      description: 'Sliding window over which the request cap above is counted.',
    },
    {
      type: 'group',
      id: 'multi_factor',
      label: 'Multi-factor',
      required: false,
      description: 'Require members to protect their account with an authenticator app (TOTP).',
    },
    // [ruling 「可以，按三档做（推荐）」, objectstack-ai/cloud#3668] Three levels.
    // "Administrators" are ADR-0090 D12's three kinds — tenant-level,
    // organization-level and delegated. This is the deployment's level: the
    // default and the floor of every organization's own `access_policy`
    // level, which can only be stronger. It was a toggle; plugin-auth rewrites
    // a stored toggle as a level at boot (on → everyone).
    {
      type: 'select',
      key: 'mfa_required',
      label: 'Require multi-factor authentication',
      required: false,
      default: 'off',
      options: [
        { value: 'off', label: 'Off' },
        { value: 'administrators', label: 'Administrators' },
        { value: 'everyone', label: 'Everyone' },
      ],
      description:
        'Who must use an authenticator app: nobody, administrators (platform, organization and delegated administrators), or everyone. Those required who have not enrolled are blocked from data once their grace period ends. Any requirement also turns on the two-factor feature so people can enroll. Every organization is held to at least this level and may require more in its access policy.',
      visible: "${data.email_password_enabled !== false}",
    },
    {
      type: 'number',
      key: 'mfa_grace_period_days',
      label: 'MFA grace period (days)',
      required: false,
      default: 7,
      min: 0,
      max: 90,
      description: 'How long users may defer enrollment before the hard block. 0 blocks immediately.',
      visible: "${data.mfa_required !== 'off'}",
    },
    {
      type: 'group',
      id: 'sessions',
      label: 'Sessions',
      required: false,
      description: 'How long a signed-in session stays valid.',
    },
    {
      type: 'number',
      key: 'session_expiry_days',
      label: 'Session lifetime (days)',
      required: false,
      default: 7,
      min: 1,
      max: 365,
      description: 'A session expires this many days after sign-in.',
    },
    {
      type: 'number',
      key: 'session_refresh_days',
      label: 'Refresh threshold (days)',
      required: false,
      default: 1,
      min: 1,
      max: 90,
      description: 'An active session is extended when it is older than this.',
    },
    {
      type: 'number',
      key: 'session_idle_timeout_minutes',
      label: 'Idle timeout (minutes)',
      required: false,
      default: 0,
      min: 0,
      max: 10080,
      description: 'Sign a user out after this many minutes of inactivity. 0 disables. Every organization is held to at most this, and may set a shorter limit in its access policy.',
    },
    {
      type: 'number',
      key: 'session_absolute_max_hours',
      label: 'Absolute session lifetime (hours)',
      required: false,
      default: 0,
      min: 0,
      max: 8760,
      description: 'Force re-authentication this many hours after sign-in, regardless of activity. 0 disables. Every organization is held to at most this, and may set a shorter limit in its access policy.',
    },
    {
      type: 'number',
      key: 'max_concurrent_sessions_per_user',
      label: 'Max concurrent sessions per user',
      required: false,
      default: 0,
      min: 0,
      max: 100,
      description: 'Cap simultaneous signed-in sessions per user; the oldest are signed out past the cap. 0 = unlimited. Every organization is held to at most this, and may set a lower cap in its access policy.',
    },

    {
      type: 'group',
      id: 'network',
      label: 'Network',
      required: false,
      description: 'Restrict where users can authenticate from.',
    },
    {
      type: 'textarea',
      key: 'allowed_ip_ranges',
      label: 'Allowed IP ranges',
      required: false,
      description:
        'Only allow sign-in from these addresses. When set, sign-in from outside these ranges is rejected, and so is any request whose client address the server cannot establish. Empty = no restriction. Every organization is held to these ranges and may narrow them in its access policy. The address judged is the one the connection comes from; behind a reverse proxy, the server must be configured to trust that proxy so the original client address is judged instead. Format: CIDR ranges or exact IPs (one per line, or comma-separated), e.g. 203.0.113.0/24.',
    },
    // [#23367, ruling A] The API-key lifecycle policy. Two readers, one
    // source: `bindAuthSettings` binds these into the auth service
    // (`resolveApiKeyLifecyclePolicy`), which the signing door (`POST /keys`)
    // and the key-admission seam (`resolveApiKeyAdmission`) both ask. Never
    // gated on `email_password_enabled`: API keys exist under every sign-in
    // method.
    {
      type: 'group',
      id: 'api_keys',
      label: 'API keys',
      required: false,
      description:
        'How long personal API keys live. A key that expires, sits unused past the inactivity window, or is revoked is refused with its own error code, and the remedy is always a new key.',
    },
    {
      type: 'number',
      key: 'api_key_default_expiry_days',
      label: 'Default key lifetime (days)',
      required: false,
      default: 90,
      min: 1,
      max: 3650,
      description:
        'A key created without an expiry date expires this many days after it is created. Never longer than the maximum lifetime below.',
    },
    {
      type: 'number',
      key: 'api_key_max_expiry_days',
      label: 'Maximum key lifetime (days)',
      required: false,
      default: 365,
      min: 1,
      max: 3650,
      description:
        'The furthest expiry date a new key may ask for, counted from its creation. A longer one is refused; exactly this many days is accepted.',
    },
    {
      type: 'number',
      key: 'api_key_inactivity_days',
      label: 'Inactivity expiry (days)',
      required: false,
      default: 90,
      min: 0,
      max: 3650,
      description:
        'A key with no recorded use for this many days is refused. It is not revoked; create a new key. A key never used counts from its creation, or from the policy start below when it is older. 0 turns inactivity expiry off.',
    },
    {
      type: 'text',
      key: 'api_key_policy_started_at',
      label: 'Key policy started at',
      required: false,
      pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,3})?)?Z$',
      description:
        'Recorded automatically (UTC, ISO 8601) the first time the server runs with this policy. Keys created before it with no expiry date expire one year after it; keys with no recorded use count their inactivity from it. Changing it moves both dates for keys not yet given one.',
    },

    {
      type: 'group',
      id: 'social',
      label: 'Social sign-in',
      required: false,
      description:
        'Configure the built-in Google sign-in provider. Credentials set in the server configuration still win.',
    },
    // Google is offered only when this is on AND a client ID and secret both
    // resolve (saved here, or GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET, which
    // the settings service cannot see). The default stays `true` because that
    // is the runtime's own default for an undeclared toggle, and a deployment
    // signing in with env credentials relies on it; the help text carries the
    // conjunction, so ON beside two empty fields reads as "not offered yet".
    //
    // The two credential keys below are therefore NOT `required`. `required`
    // is judged by `setMany` against the stored value, and the runtime needs
    // the pair to RESOLVE, not to be stored: on a deployment that sets
    // GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET, a `required` here refused
    // `google_enabled: true` (the save touches both through `visible`), so an
    // admin who switched Google off could not switch it back on, although
    // the server held valid credentials. Saving ON with nothing resolving is
    // the same runtime state as the default: no Google button.
    {
      type: 'toggle',
      key: 'google_enabled',
      label: 'Enable Google login',
      required: false,
      default: true,
      description:
        'Offers Google sign-in once a client ID and a client secret are both available: saved below, or set in the server configuration, which wins over saved values. Until both are available, the login page shows no Google button, even while this is on. Off withdraws Google sign-in even when the server sets both. Create the OAuth client in Google Cloud Console.',
    },
    {
      type: 'text',
      key: 'google_client_id',
      label: 'Google client ID',
      required: false,
      description:
        'OAuth client ID from Google Cloud Console. It can also be set in the server configuration.',
      visible: "${data.google_enabled !== false}",
    },
    {
      type: 'password',
      key: 'google_client_secret',
      label: 'Google client secret',
      required: false,
      encrypted: true,
      description:
        'Stored encrypted at rest. It can also be set in the server configuration.',
      visible: "${data.google_enabled !== false}",
    },

  ],
};

/** Authentication - sign-in, registration, and built-in auth controls. */
export const authSettingsManifest = manifest as unknown as SettingsManifest;
