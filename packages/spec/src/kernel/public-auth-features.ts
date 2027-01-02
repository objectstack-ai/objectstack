// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { z } from 'zod';

/**
 * # Public auth feature-flag registry (#2874)
 *
 * Classification registry for the **public `/api/v1/auth/config` `features`
 * contract** produced by plugin-auth's `getPublicConfig()`. Every boolean flag
 * served there MUST be classified here — a drift guard in plugin-auth
 * (`public-feature-registry.test.ts`) asserts the served key set ≡ this
 * registry's key set, so a new flag that ships unclassified turns CI red.
 *
 * Why: the create-user `phoneNumber` bug (#2871 / objectui#2406) was one
 * instance of a broader class — *the UI advertises a capability the runtime
 * doesn't have because the plugin behind it is off*. Manual per-site gating
 * discipline inevitably leaves silent gaps; this registry is the single place
 * where each flag's consumption surface, default semantics, and gated spec
 * inputs (or exemption rationale) are recorded and CI-enforced.
 *
 * NOT to be confused with a runtime setting — that is declared on the settings
 * manifest of the plugin that reads it (ADR-0007), not in this registry; there
 * is no central feature-flag namespace (the former `kernel/feature.zod.ts`
 * `FeatureFlagSchema` was removed as an orphan: zero runtime consumers once its
 * dead capabilities-descriptor home went, #3605).
 * This registry classifies the fixed, deployment-level capability flags that
 * plugin-auth advertises to anonymous clients.
 *
 * Consumers:
 * - `ui/action.zod.ts` — `requiresFeature` sugar on actions/params is lowered
 *   at parse time (see {@link lowerRequiresFeature}) into the canonical
 *   `visible` CEL predicate using {@link featureGatePredicate}.
 * - `data/object.zod.ts` — the same sugar on an object's field group
 *   (`fieldGroups[].requiresFeature`) is lowered the same way into the
 *   group's `visibleWhen`, the section predicate the form and the record
 *   page both evaluate with the host's `features` root in scope.
 * - plugin-auth drift guard (key-set equivalence with `getPublicConfig()`).
 * - platform-objects completeness guard (`feature-gate-guard.test.ts`) —
 *   every path in `gatedInputs` must resolve to an input whose `visible`
 *   carries the matching predicate as one of its `&&` conjuncts (a param path
 *   resolves to the FIRST param on that name or field), and every
 *   `features.*` reference in a `visible` predicate must be booked here; the
 *   same two directions for action notices: every path in `noticePaths` must
 *   resolve to a declared notice whose `visible` reads the flag, and every
 *   `features.*` read in a notice condition must be booked there.
 *
 * This module is deliberately **import-free** (type-only zod import aside) so
 * schema modules can depend on it file-directly without cycle risk, and it
 * contains constants plus pure lowering helpers only (Prime Directive #2).
 */

/**
 * Where a flag is consumed:
 * - `crud`  — admin/CRUD surface: action/param `visible` predicates rendered
 *   through objectui's `filterVisibleParams` chain. The surface this registry
 *   actively guards.
 * - `login` — objectui login/auth UI reads the flag straight off
 *   `/auth/config` (no spec metadata in between).
 * - `status` — operational status indicator, not a capability gate.
 * - `shell` — a console form outside the login/auth UI (the signed-in app
 *   shell, e.g. the create-organization form) reads the flag straight off
 *   `/auth/config` (no spec metadata in between). Not `login`, whose readers
 *   are the sign-in pages, and not `crud`, which goes through spec predicates.
 *
 * The surface names where the flag is consumed as a capability. A flag on any
 * surface may ALSO be read by an authored action notice's condition, booked in
 * `noticePaths`: a notice is display only and gates nothing, so that read does
 * not move the flag to `crud` (see `emailDelivery`).
 */
export type PublicAuthFeatureSurface = 'crud' | 'login' | 'status' | 'shell';

/**
 * Default semantics of the flag, which decide the lowered predicate:
 * - `opt-in`       — default `false`; gate with `features.X == true`.
 * - `default-on`   — default `true`; gate with `features.X != false` so a
 *   missing/undefined flag (e.g. config not yet fetched) keeps the input
 *   visible.
 * - `hide-when-on` — default `false`, and the flag being ON is what HIDES the
 *   input (a mode that takes a capability away, not one that grants it); gate
 *   with `features.X != true` so a missing/undefined flag keeps the input
 *   visible, exactly as the flag being off does.
 *
 * "Keeps the input visible" is the fault direction of the slot the gate lands
 * in, not of the gate (see {@link RequiresFeatureSlot}). In CEL, reading a key
 * that `features` does not carry is a runtime fault ("No such key"), not
 * `null`, so with `features = {}` every gate above faults instead of answering:
 * - an action's or param's `visible` is fail-soft, so a faulting gate shows
 *   the input, which is the behavior the list above describes;
 * - a field group's `visibleWhen` is fail-closed (a faulting section predicate
 *   hides its group), so the same gate HIDES the group until the host
 *   publishes the flag, whichever semantics it has.
 */
export type PublicAuthFeatureSemantics = 'opt-in' | 'default-on' | 'hide-when-on';

export type PublicAuthFeatureEntry = {
  surface: PublicAuthFeatureSurface;
  semantics: PublicAuthFeatureSemantics;
  /**
   * Spec inputs gated on this flag. Path grammar:
   * `<object>.actions.<action>`, `<object>.actions.<action>.params.<name|field>`,
   * or `<object>.fieldGroups.<key>` for an object's field group (whose
   * predicate slot is `visibleWhen`).
   * The platform-objects completeness guard resolves each path and asserts the
   * target's `visible` (a field group's `visibleWhen`) predicate carries
   * {@link featureGatePredicate} as a conjunct. A param path resolves to the FIRST param on that name or field;
   * further params on the same field that reference the flag are booked by the
   * same path, whatever their gate (see `phoneNumber`).
   * Mutually exclusive with `exempt`.
   */
  gatedInputs?: readonly string[];
  /** Required when `gatedInputs` is absent — why no spec input needs gating. */
  exempt?: { reason: string };
  /**
   * Action notices (`ActionSchema.notices`) whose `visible` condition reads
   * this flag. Path grammar: `<object>.actions.<action>.notices.<name>`.
   * A notice gates nothing (it is drawn or not in the dialog the action opens
   * before it runs), so it is booked here rather than in `gatedInputs`, and a
   * flag read by notices alone keeps its `exempt` reason. The platform-objects
   * completeness guard resolves each path to a declared notice whose
   * condition reads the flag, and asserts every `features.*` read in a notice
   * condition is booked here. Independent of `gatedInputs` / `exempt`.
   */
  noticePaths?: readonly string[];
  /** Audit notes: login-surface consumption sites, known gaps, follow-ups. */
  notes?: string;
};

/**
 * The registry. Keys mirror the boolean flags assembled in plugin-auth's
 * `getPublicConfig()` (auth-manager.ts, `features` literal) — see the drift
 * guard. Login-surface consumption sites below were audited against objectui
 * on 2026-07-15 (#2874 P2②).
 */
export const PUBLIC_AUTH_FEATURES = {
  twoFactor: {
    surface: 'crud',
    semantics: 'opt-in',
    gatedInputs: [
      'sys_user.actions.enable_two_factor',
      'sys_user.actions.disable_two_factor',
      'sys_user.actions.generate_backup_codes',
      'sys_two_factor.actions.enable_two_factor',
      'sys_two_factor.actions.disable_two_factor',
      'sys_two_factor.actions.regenerate_backup_codes',
    ],
    notes:
      'Login-surface 2FA challenge is server-driven remediation (ADR-0069), ' +
      'so the flag is intentionally unread by objectui LoginForm.',
  },
  organization: {
    surface: 'crud',
    semantics: 'default-on',
    gatedInputs: [
      'sys_user.actions.invite_user',
      // [#11544] Third mirror of the email-invite entry — the org record
      // page's default Members tab renders sys_member's toolbar, so this is
      // where an admin looking to invite a teammate actually looks. Listed
      // ahead of `add_member` to match the object's own declaration order,
      // which IS the render order.
      'sys_member.actions.invite_user',
      'sys_member.actions.add_member',
      'sys_member.actions.update_member_role',
      'sys_member.actions.remove_member',
      'sys_member.actions.transfer_ownership',
      'sys_invitation.actions.invite_user',
      'sys_invitation.actions.cancel_invitation',
      'sys_invitation.actions.resend_invitation',
      // [#27843] The pending invitation's accept link — same gates as resend.
      'sys_invitation.actions.copy_invitation_link',
      'sys_invitation.actions.admit_invitation',
      'sys_team.actions.create_team',
      'sys_team.actions.update_team',
      'sys_team.actions.remove_team',
      'sys_team.actions.add_team_member',
      'sys_team_member.actions.add_team_member',
      'sys_team_member.actions.remove_team_member',
      // Fourth mirror of the email-invite entry, at the organization record
      // page's header (`record_page`) — a `page:header` resolves ids against its own
      // object's actions only (ruling 6228318638, B′ on #24034).
      'sys_organization.actions.invite_user',
      // The name/logo-only rename door, at the record header and the row:
      // `update_organization`'s endpoint and grades, without its `slug` param.
      // On the capability, not multi-org: a `single` deployment's one
      // organization has no other name door (ruling 6384629949 on #25347).
      'sys_organization.actions.rename_organization',
    ],
    notes: 'Org CAPABILITY gate, not multi-org (cloud ADR-0081 D1).',
  },
  multiOrgEnabled: {
    surface: 'crud',
    semantics: 'default-on',
    gatedInputs: [
      'sys_organization.actions.create_organization',
      'sys_organization.actions.update_organization',
      'sys_organization.actions.delete_organization',
      'sys_organization.actions.set_active_organization',
      'sys_organization.actions.leave_organization',
      // Parent Organization and Sort Order: they order and group organizations
      // against each other, so Edit organization hides them on one organization.
      'sys_organization.fieldGroups.group_structure',
    ],
    notes:
      'Reflects ACTUAL multi-tenancy capability (the tenancy posture enforces ' +
      'an organization wall — `group` or `isolated`, ADR-0093 D4 / ADR-0105 D1), ' +
      'not just the requested posture.',
  },
  degradedTenancy: {
    surface: 'status',
    semantics: 'opt-in',
    exempt: {
      reason:
        'Operator status banner (ADR-0093 D5) — signals degraded tenant ' +
        'isolation, not an input capability gate.',
    },
  },
  oidcProvider: {
    surface: 'crud',
    semantics: 'default-on',
    gatedInputs: [
      'sys_oauth_application.actions.create_oauth_application',
      'sys_oauth_application.actions.delete_oauth_application',
      'sys_oauth_application.actions.disable_oauth_application',
      'sys_oauth_application.actions.enable_oauth_application',
      'sys_oauth_application.actions.rotate_client_secret',
    ],
    notes:
      'Default-ON: the embedded OIDC authorization server follows the ' +
      'default-on MCP surface (resolveOidcProviderEnabled). Login surface ' +
      'consumes the socialProviders[] array (per-provider enabled), not this ' +
      'flag.',
  },
  sso: {
    surface: 'login',
    semantics: 'opt-in',
    exempt: {
      reason:
        'Deliberately ungated on the CRUD surface: the served value is ' +
        'refined to "usable" (≥1 provider configured) via isSsoUsable() at ' +
        '/auth/config, so gating sys_sso_provider registration actions on it ' +
        'would deadlock first-provider setup. Login consumption verified: ' +
        'objectui LoginForm gates the "Sign in with SSO" button.',
    },
  },
  ssoEnforced: {
    surface: 'login',
    semantics: 'opt-in',
    exempt: {
      reason:
        'Login-surface consumption: objectui LoginForm hides the password form and ' +
        'self-registration (break-glass link remains). No spec input is gated on it ' +
        'as a whole: sys_user.actions.set_user_password reads it only to hide the ' +
        'rows its door refuses under SSO-only mode (IdP-provisioned, not the ' +
        "caller's own), a row-scoped read booked in platform-objects' " +
        'feature-gate guard (ROW_SCOPED_HIDES), not here (#34225).',
    },
  },
  directSignIn: {
    surface: 'login',
    semantics: 'opt-in',
    exempt: {
      reason:
        'Login-surface only: the Console sign-in page navigates a signed-out ' +
        'visitor straight to the identity provider through the start door. The ' +
        'served value is refined to "able to start" (one provider resolves) at ' +
        '/auth/config. No spec input to gate.',
    },
  },
  deviceAuthorization: {
    surface: 'login',
    semantics: 'opt-in',
    exempt: {
      reason:
        'No spec input (sys_device_code declares no actions). Login ' +
        'consumption verified: objectui DeviceAuthPage reads this flag and, ' +
        'when it is off, says device authorization is not enabled instead ' +
        'of calling the device-auth endpoints.',
    },
  },
  admin: {
    surface: 'crud',
    semantics: 'opt-in',
    gatedInputs: [
      'sys_user.actions.create_user',
      // `ban_user` / `unban_user` / `unlock_user` / `set_user_password` are
      // not booked: their doors are ObjectStack mounts that work without the
      // admin plugin, so none is gated on this flag (see the admin block
      // header in sys-user.object.ts).
      // 'sys_user.actions.set_user_role' retired (#9968) — see the removal
      // note beside `impersonate_user` in sys-user.object.ts.
      'sys_user.actions.impersonate_user',
    ],
    notes: 'SCIM forces the admin plugin (and this flag) on — ADR-0134.',
  },
  phoneNumber: {
    surface: 'crud',
    semantics: 'opt-in',
    gatedInputs: ['sys_user.actions.create_user.params.phoneNumber', 'sys_user.actions.create_user.params.email'],
    notes:
      'The fix this registry generalizes: create-user\'s phone field ' +
      'follows the opt-in phoneNumber plugin instead of offering a field ' +
      'the backend refuses. Also read by objectui LoginForm for the ' +
      'phone+password sign-in mode. The create_user email path stands for ' +
      'TWO params on the email field: the first, optional one carries this ' +
      'gate; the second, required one is NEGATIVELY gated ' +
      '(has(features.phoneNumber) && features.phoneNumber != true), because ' +
      'the endpoint requires an email only while phone sign-in is off.',
  },
  // The managed (cloud-hosted, SSO-only) mode — ruling 6341690661 on #25083,
  // Q2 D (one accessor) and Q3 A (this flag, camelCase, hide-when-on).
  cloudManaged: {
    surface: 'crud',
    semantics: 'hide-when-on',
    gatedInputs: [
      // The four mirrors of the email-invite entry (see `organization` above
      // for why there are four): a managed environment's people arrive from
      // the organisation through the identity provider, never by invitation.
      'sys_user.actions.invite_user',
      'sys_member.actions.invite_user',
      'sys_invitation.actions.invite_user',
      'sys_organization.actions.invite_user',
      // A resend is a call to invite-member, which refuses it here.
      'sys_invitation.actions.resend_invitation',
      // [#27843] The invitation's accept link: no invitation is handed out here.
      'sys_invitation.actions.copy_invitation_link',
      'sys_invitation.actions.admit_invitation',
      'sys_user.actions.create_user',
      // The server refuses it too, for every target (plugin-auth
      // `admin-user-endpoints.ts`): a hosted environment sets no local
      // password for anyone and keeps no local break-glass administrator.
      'sys_user.actions.set_user_password',
      // Membership and its tiers are managed by the hosting organisation:
      // every door that writes or deletes a membership row refuses (Make
      // Owner rides update-member-role; create makes the caller an owner;
      // delete ends every membership), add-member alone excepted.
      'sys_member.actions.update_member_role',
      'sys_member.actions.remove_member',
      'sys_member.actions.transfer_ownership',
      'sys_organization.actions.leave_organization',
      'sys_organization.actions.create_organization',
      'sys_organization.actions.delete_organization',
      'sys_invitation.actions.accept_invitation',
    ],
    notes:
      'Served from the one isCloudManaged() accessor in @objectstack/core. ' +
      'Each gated input but sys_invitation.actions.accept_invitation is also ' +
      'gated on `organization`, `multiOrgEnabled` or `admin`, so its `visible` ' +
      'predicate carries two gates. Also read straight off ' +
      '/auth/config by objectui (the Setup → Users copy, the password reminder).',
  },
  phoneNumberOtp: {
    surface: 'login',
    semantics: 'opt-in',
    exempt: {
      reason:
        'Login-surface only: gates the "sign in with verification code" link ' +
        '(LoginForm) and the phone branch of forgot-password. Only advertised ' +
        'when an SMS service can actually deliver the code; a log-only ' +
        'transport in production keeps it off.',
    },
  },
  emailDelivery: {
    surface: 'login',
    semantics: 'opt-in',
    exempt: {
      reason:
        'Gates no input. Tells the forgot-password page whether a reset ' +
        'link can be emailed on this deployment, so its success screen does ' +
        'not say a link was sent when no mail leaves. The invite dialogs\' ' +
        'notice that no email will go out reads it in its condition ' +
        '(noticePaths), which is display only. True only when the wired email service reports itself ' +
        'configured; no email service and the stock log transport keep it ' +
        'off. Describes the deployment, never an address: the reset request ' +
        'answers known and unknown addresses alike.',
    },
    // [#39045, ruling A] The invite actions warn before submit when no mail
    // is delivered; their notice reads the flag negatively, guarded by `has()`.
    noticePaths: [
      'sys_user.actions.invite_user.notices.mail_not_delivered',
      'sys_member.actions.invite_user.notices.mail_not_delivered',
      'sys_invitation.actions.invite_user.notices.mail_not_delivered',
      'sys_invitation.actions.resend_invitation.notices.mail_not_delivered',
      'sys_organization.actions.invite_user.notices.mail_not_delivered',
    ],
    notes:
      'Read straight off /auth/config by objectui\'s forgot-password page ' +
      '(login surface), and by the invite actions\' notices in authored ' +
      'metadata, judged in the action dialogs\' predicate scope.',
  },
  // objectstack#40089 — a host that serves its own organization entries.
  hostOrganizationMenu: {
    surface: 'shell',
    semantics: 'hide-when-on',
    exempt: {
      reason:
        'No spec input gates it: plugin-auth serves the host option ' +
        'AuthManagerOptions.hostOrganizationMenu. Its readers are the Account ' +
        'app\'s own built-in organization rows (platform-objects ' +
        'account.app.ts, `features.hostOrganizationMenu != true` in their ' +
        'nav `visible`) and the account menu\'s built-in organization ' +
        'switcher (objectui app-shell), which yield while it is on.',
    },
    notes:
      'A host-only switch, never package metadata: the cloud control plane ' +
      'is multi-organization but not cloud-managed, contributes its own My ' +
      'Organizations into grp_account_menu_organization, and sets this so ' +
      'the menu draws no second one. Always served as a boolean, because the ' +
      'built-in rows\' predicate names it and a predicate naming an absent ' +
      'key withholds the row.',
  },
  developerEditionCreate: {
    surface: 'shell',
    semantics: 'opt-in',
    exempt: {
      reason:
        'No spec input gates it: plugin-auth derives it from the host option ' +
        'AuthManagerOptions.organizationEditions, true exactly when that list ' +
        'holds a developer choice, i.e. only where the host\'s ' +
        'organization-create door accepts the developer edition.',
    },
    notes:
      'Its surface is the console create-organization form, which reads ' +
      '/auth/config straight (hence shell, not login). That form draws ' +
      'organizationEditions (the non-flag list carrying the host\'s label, ' +
      'hint and member cap) and does not read this boolean, which is the ' +
      'same fact kept for requiresFeature gates.',
  },
} as const satisfies Record<string, PublicAuthFeatureEntry>;

export type PublicAuthFeatureName = keyof typeof PUBLIC_AUTH_FEATURES;

/** Tuple of registry keys — feeds `z.enum(...)` for the `requiresFeature` sugar. */
export const PUBLIC_AUTH_FEATURE_NAMES = Object.keys(PUBLIC_AUTH_FEATURES) as [
  PublicAuthFeatureName,
  ...PublicAuthFeatureName[],
];

/**
 * Non-boolean keys `getPublicConfig()` may spread into `features` (legal-link
 * URLs; the tenancy posture). Exempt from FLAG classification — a flag is a
 * boolean capability gate, and these are values — but the drift guard still
 * asserts no OTHER non-boolean key sneaks in.
 *
 * `tenancyPosture` (ADR-0105 D1) reports WHICH of `single` | `group` |
 * `isolated` is in force. It gates nothing: `multiOrgEnabled` remains the
 * boolean capability gate ("is an organization wall enforced at all?"), while
 * this tells the console how to render org context — under `group` the org
 * switcher picks the WRITE target and reads span every organization the member
 * belongs to.
 *
 * `audiencePosture` (#11739) reports WHICH of `invite_only` | `email_domain` |
 * `open` is in force — the declared answer to "who may self-register into this
 * environment". It gates no spec input: `emailPassword.disableSignUp` remains
 * the login UI's boolean for hiding the sign-up form (it is NOT forced by the
 * posture — under `invite_only` the sign-up route still admits a pending
 * invitee, so hiding the form would dead-end invited users), while this value
 * lets the login surface render honest messaging ("registration is by
 * invitation") instead of a form the server will refuse.
 *
 * `turnstileSiteKey` is the PUBLIC Cloudflare Turnstile site key, served only
 * while the opt-in sign-up challenge is wired (the deployment set both
 * `OS_TURNSTILE_SITE_KEY` and `OS_TURNSTILE_SECRET_KEY`). Its presence is the
 * signal: the sign-up form renders the widget and sends its token, because the
 * sign-up door then refuses a request without one. Absent ⇒ no challenge. The
 * secret is never served.
 *
 * `organizationEditions` lists the editions the host's organization-create
 * door accepts besides its default (`OrganizationEditionChoiceSchema`: the
 * door's edition value, a label and a hint the host resolved in the request
 * language, an optional member cap). Served only when the host sets
 * `AuthManagerOptions.organizationEditions`; absent ⇒ the door takes no
 * edition. Its reader is the console create-organization form
 * (`CreateWorkspaceDialog` in app-shell), which draws each entry with a generic
 * block and no product words of its own. `developerEditionCreate` is derived
 * from it.
 *
 * `signUpOffer` says what an account created here gets (`SignUpOfferTextSchema`:
 * a title and one to three short items the host resolved in the request language).
 * Served only when the host sets `AuthManagerOptions.signUpOffer`; absent ⇒
 * the register page says nothing of the kind. Its reader is the console
 * register page, which draws it under its description for an ordinary
 * sign-up only, with no product words of its own; an offer that names an
 * `application` is drawn as a panel beside the form. Display text: it gates no
 * spec input and changes no server door.
 *
 * `localSignIn` reports the local sign-in path behind direct sign-in: `hidden`
 * (the sign-in form stays at `/login?local=1`) or `off` (the sign-in form
 * offers no local way in). Served while the direct sign-in setting is on,
 * whatever `directSignIn` reads (it can read `false` when no provider can
 * start, or when the setting was turned on after start-up and the door is not
 * mounted). It gates no spec input and changes no server door: the server's
 * password sign-in is the same either way.
 *
 * `afterSignOut` reports where an explicit sign-out returns when the identity
 * provider ends its own session: `hold` (the sign-in page, which holds) or
 * `identity-provider` (the direct sign-in start door, so the identity
 * provider's own sign-in page is shown). Served on the same terms as
 * `localSignIn`. It gates no spec input and changes no server door.
 *
 * `publicBaseUrl` is the deployment's public base URL (the canonical origin
 * every link the auth layer hands out is built on, sub-path included), served
 * as an address only. Its reader is the console's mobile-app connect page,
 * which encodes it in the connect code. It gates no spec input.
 */
export const PUBLIC_AUTH_CONFIG_NON_FLAG_KEYS = ['termsUrl', 'privacyUrl', 'tenancyPosture', 'audiencePosture', 'turnstileSiteKey', 'organizationEditions', 'signUpOffer', 'localSignIn', 'afterSignOut', 'publicBaseUrl'] as const;

/**
 * Capabilities that are RESERVED but deliberately **not advertised** — the
 * server-side plugin flag may exist in `AuthPluginConfig`, but nothing is
 * published on `/api/v1/auth/config` because no consumer can act on it.
 *
 * Why this list exists rather than a registry entry: {@link PUBLIC_AUTH_FEATURES}
 * classifies flags that ARE served (the plugin-auth drift guard asserts key-set
 * equivalence with `getPublicConfig()`), so an unserved flag has no honest entry
 * shape there — and leaving it served-but-exempt is precisely what this list
 * records the retirement of. Membership here is the *negative* record: these
 * names must be absent from {@link PUBLIC_AUTH_FEATURES}, absent from the
 * `features` payload, and therefore un-gateable via `requiresFeature`.
 *
 * - `passkeys` / `magicLink` (#7481, maintainer ruling 2026-08-11): both were
 *   advertised from introduction with no login UI at either consumer — an
 *   advertised-but-unconsumed capability, so a deployer could flip a flag that
 *   did nothing anywhere. objectui#2514 documented them as reserved on the
 *   consumer side (objectui PR #4182) and closed; the login UI that would make
 *   them real is scoped as **objectui#4179**. They return to
 *   {@link PUBLIC_AUTH_FEATURES} in the change that ships that UI — not before.
 *
 * `magicLink` remains a live **server** capability (`AuthPluginConfig.plugins.magicLink`
 * still wires better-auth's magic-link endpoints); what was withdrawn is the
 * public advertisement of it, not the endpoints.
 */
export const PUBLIC_AUTH_FEATURES_NOT_ADVERTISED = ['passkeys', 'magicLink'] as const;

/**
 * The CEL comparison each semantics lowers to. A total map rather than a
 * conditional, so a fourth semantics added to {@link PublicAuthFeatureSemantics}
 * fails to compile here instead of silently taking another arm's operator.
 */
const FEATURE_GATE_OPERATORS = {
  'opt-in': '== true',
  'default-on': '!= false',
  'hide-when-on': '!= true',
} as const satisfies Record<PublicAuthFeatureSemantics, string>;

/**
 * The canonical CEL gate for a flag, per its default semantics:
 * `opt-in` → `features.X == true`; `default-on` → `features.X != false`
 * (so an absent flag — e.g. config not yet fetched — fails open);
 * `hide-when-on` → `features.X != true` (absent fails open too). "Fails open"
 * holds on a fail-soft slot only: on a fail-closed one (a field group's
 * `visibleWhen`) the absent flag's fault hides — see
 * {@link PublicAuthFeatureSemantics}.
 */
export function featureGatePredicate(name: PublicAuthFeatureName): string {
  return `features.${name} ${FEATURE_GATE_OPERATORS[PUBLIC_AUTH_FEATURES[name].semantics]}`;
}

/**
 * The predicate slots {@link lowerRequiresFeature} lowers into, each with its
 * own fault direction (what a predicate that faults at evaluation does):
 * - `visible` (an action or a param): fail-soft, a fault SHOWS the input;
 * - `visibleWhen` (an object field group): fail-closed, a fault HIDES the
 *   group (both renderers' section gate).
 */
export type RequiresFeatureSlot = 'visible' | 'visibleWhen';

/**
 * A slot's value after field-level parse: already normalized by
 * ExpressionInputSchema to the `{dialect, source}` envelope, except for the
 * literal arm, which surfaces here verbatim on the surfaces that declare one
 * (`ActionSchema.visible`, commit 97e7e3caa).
 */
type SlotPredicate = boolean | ({ dialect?: unknown; source?: unknown } & Record<string, unknown>);

/**
 * Object shape the lowering transform operates on (post field-level parse),
 * keyed on the slot it lowers into: it may carry slot `S` and must not carry
 * the other slot. So lowering an action (which has `visible`) into
 * `'visibleWhen'`, or a field group (which has `visibleWhen`) into the default
 * `'visible'`, fails to compile instead of writing the gate into a key the
 * schema does not read.
 */
type WithRequiresFeature<S extends RequiresFeatureSlot> =
  { requiresFeature?: PublicAuthFeatureName }
  & { [K in S]?: SlotPredicate }
  & { [K in Exclude<RequiresFeatureSlot, S>]?: never };

/**
 * Lower the declarative `requiresFeature: '<flag>'` sugar into the canonical
 * `visible` CEL predicate (or, on a field group, `visibleWhen` — the `slot`
 * argument; every rule below reads the same with that slot's name) and strip
 * the sugar key from the output — the same
 * schema-boundary fold onto one canonical key that ADR-0089 ran for
 * `visibleOn` / `visibility` → `visibleWhen` through 17: persisted artifacts,
 * lint, runtime, and objectui only ever see the canonical envelope.
 *
 * - No existing `visible` → `{ dialect: 'cel', source: <gate> }`, string-equal
 *   to the hand-written gates it replaces.
 * - Existing CEL `visible` with a `source` → composed as
 *   `(<existing>) && <gate>` (existing predicate first, gate last — the
 *   hand-written convention).
 * - Existing `visible: true` → the gate alone. `true && <gate>` IS `<gate>`, so
 *   an author who spelled the default out explicitly gets the same lowering as
 *   one who omitted the key (the literal arm arrived with commit 97e7e3caa).
 * - Existing `visible: false` → loud parse error. Here the boolean algebra runs
 *   the other way: `false && <gate>` is `false` whatever the flag says, so the
 *   gate could never take effect and the declaration is inert on arrival —
 *   precisely the parses-clean-changes-nothing key ADR-0078 exists to reject.
 *   Drop one of the two rather than shipping a gate that reads as load-bearing.
 * - Existing `visible` that is non-CEL or AST-only → loud parse error
 *   (ADR-0078 no-silently-inert); write the combined predicate by hand.
 * - Existing CEL `visible` whose `source` is blank after trimming → loud parse
 *   error, for the same reason one step further in. `source` is `min(1)` on the
 *   persistence contract and whitespace clears it, so a blank one is a *string*
 *   and would compose: the result parenthesises nothing (`( ) && <gate>`) and
 *   faults at CEL parse on every scope, so the gate decides nothing wherever
 *   the consuming surface is fail-soft and hides the element regardless of the
 *   flag wherever it is fail-closed — the inert arrival again, reached through
 *   the one spelling that passes the type test above. The notion of blank is
 *   `source.trim()`, the one the engine's own helpers apply.
 *
 * Designed as a zod `.transform((v, ctx) => lowerRequiresFeature(v, ctx))`
 * appended after the schema's refinements.
 */
export function lowerRequiresFeature<
  T extends WithRequiresFeature<S>,
  S extends RequiresFeatureSlot = 'visible',
>(
  input: T,
  ctx: z.core.$RefinementCtx,
  /**
   * The predicate slot the gate lowers into. `visible` on actions and params;
   * `visibleWhen` on an object's field group, whose section predicate slot is
   * spelled that way (ADR-0089) — same gate, same composition, same refusals,
   * each worded with the slot the author actually wrote.
   */
  // `S` is `'visible'` exactly when the argument is omitted (its type default),
  // so the value default matches it.
  slot: S = 'visible' as S,
): Omit<T, 'requiresFeature'> {
  const { requiresFeature, ...rest } = input;
  if (requiresFeature === undefined) return rest as Omit<T, 'requiresFeature'>;

  const gate = featureGatePredicate(requiresFeature);
  // Read through `T`'s slot-keyed half (a widening assignment, not a cast):
  // `input[slot]` directly is a deferred `T[S]` that control flow cannot
  // narrow, and resolving it through the whole constraint also meets the
  // other-slot `never` half, since `S` is not known to be disjoint from it.
  const slotted: { [K in S]?: SlotPredicate } = input;
  const existing: SlotPredicate | undefined = slotted[slot];
  // `true` is the explicit spelling of "no gate of my own" — same lowering as an
  // absent key. `false` can never be gated into visibility, so it is refused.
  if (existing === undefined || existing === true) {
    return { ...rest, [slot]: { dialect: 'cel', source: gate } } as Omit<T, 'requiresFeature'>;
  }
  if (existing === false) {
    ctx.addIssue({
      code: 'custom',
      path: ['requiresFeature'],
      message:
        `\`requiresFeature\` cannot compose with \`${slot}: false\` — the literal already hides this ` +
        'unconditionally, so the feature gate can never take effect. Drop `requiresFeature` to keep it ' +
        `hidden, or drop \`${slot}: false\` to let the flag decide.`,
    });
    return rest as Omit<T, 'requiresFeature'>;
  }
  if (existing.dialect !== 'cel' || typeof existing.source !== 'string') {
    ctx.addIssue({
      code: 'custom',
      path: ['requiresFeature'],
      message:
        `\`requiresFeature\` composes only with a CEL \`${slot}\` carrying a \`source\` string; ` +
        'this expression is AST-only or non-CEL — write the combined predicate by hand.',
    });
    return rest as Omit<T, 'requiresFeature'>;
  }
  if (existing.source.trim().length === 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['requiresFeature'],
      // ⚠ Deliberately does NOT interpolate `gate`. Doing so puts
      // `featureGatePredicate` — and through it the whole
      // `PUBLIC_AUTH_FEATURES` registry — in a customer-facing message
      // position, and `check:doc-authoring`'s per-module fixed point then
      // sweeps that registry's INTERNAL `notes` / `exempt.reason` prose as
      // customer-facing text (measured: green at the base commit, three
      // pre-existing strings flagged with the interpolation in). The concrete
      // gate is one `featureGatePredicate` call away for anyone who wants it.
      message:
        `\`requiresFeature\` composes only with a CEL \`${slot}\` carrying a NON-BLANK \`source\`; this `
        + '`source` is blank after trimming, so composing the feature gate onto it would parenthesise '
        + 'nothing — the predicate would read `( ) && ` followed by the gate — which no CEL parse '
        + 'accepts on any scope. The gate would fault at evaluation instead of gating: the element is '
        + 'shown regardless of the flag where the consuming surface is fail-soft and hidden regardless '
        + 'of it where it is fail-closed, so the flag decides nothing — the inert arrival ADR-0078 '
        + `rejects. Drop the blank \`${slot}\` and \`requiresFeature\` emits the gate alone, or put the `
        + 'predicate the gate should compose with in `source`.',
    });
    return rest as Omit<T, 'requiresFeature'>;
  }
  return {
    ...rest,
    [slot]: { ...existing, source: `(${existing.source}) && ${gate}` },
  } as Omit<T, 'requiresFeature'>;
}
