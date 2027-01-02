# Auth Endpoints schema — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

Authentication Endpoint Specification

Defines the canonical HTTP endpoints for the authentication service.
Based on better-auth v1.4.18 endpoint conventions.

NOTE: ObjectStack's auth implementation uses better-auth library which has
established endpoint conventions. This spec documents those conventions as
the canonical API contract.

> **Source:** `packages/spec/src/api/auth-endpoints.zod.ts`

## TypeScript Usage

```typescript
import { AuthEndpointSchema, AuthFeaturesConfigSchema, AuthProviderInfoSchema, DeviceRequestResponseSchema, DeviceTokenResponseSchema, EmailPasswordConfigPublicSchema, GetAuthConfigResponseSchema, OneTimeTokenHandoffQuerySchema, OneTimeTokenVerifyRequestSchema, OneTimeTokenVerifyResponseSchema, OrganizationEditionChoiceSchema, SignUpOfferApplicationSchema, SignUpOfferTextSchema } from '@objectstack/spec/api';
import type { AuthEndpoint, AuthFeaturesConfig, AuthProviderInfo, DeviceRequestResponse, DeviceTokenResponse, EmailPasswordConfigPublic, GetAuthConfigResponse, OneTimeTokenHandoffQuery, OneTimeTokenVerifyRequest, OneTimeTokenVerifyResponse, OrganizationEditionChoice, SignUpOfferApplication, SignUpOfferText } from '@objectstack/spec/api';

// Validate data
const result = AuthEndpointSchema.parse(data);
```

---

## AuthEndpoint

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **signInEmail** | `{ method: 'POST'; path: '/sign-in/email'; description: 'Sign in with email and password' }` | ✅ |  |
| **signUpEmail** | `{ method: 'POST'; path: '/sign-up/email'; description: 'Register new user with email and password' }` | ✅ |  |
| **signOut** | `{ method: 'POST'; path: '/sign-out'; description: 'Sign out current user' }` | ✅ |  |
| **getSession** | `{ method: 'GET'; path: '/get-session'; description: 'Get current user session' }` | ✅ |  |
| **forgetPassword** | `{ method: 'POST'; path: '/forget-password'; description: 'Request password reset email' }` | ✅ |  |
| **resetPassword** | `{ method: 'POST'; path: '/reset-password'; description: 'Reset password with token' }` | ✅ |  |
| **sendVerificationEmail** | `{ method: 'POST'; path: '/send-verification-email'; description: 'Send email verification link' }` | ✅ |  |
| **verifyEmail** | `{ method: 'GET'; path: '/verify-email'; description: 'Verify email with token' }` | ✅ |  |


---

## AuthFeaturesConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **twoFactor** | `boolean` | optional (default: `false`) | Two-factor authentication enabled |
| **passkeys** | `never` | optional | [REMOVED] `features.passkeys` was removed from GET /api/v1/auth/config in @objectstack/spec 17 (ADR-0049) — it was served from introduction and consumed by nothing: no login UI in any client reads it, and no better-auth passkey plugin is wired behind it, so a deployer who set `plugins.passkeys: true` flipped a switch that changed no behaviour anywhere. Delete the key. There is no replacement flag to read: passkey sign-in is not a capability this platform offers yet. It returns to this payload in the change that ships the login UI, classified in PUBLIC_AUTH_FEATURES again at that point — do not re-add it ahead of a consumer. |
| **magicLink** | `never` | optional | [REMOVED] `features.magicLink` was removed from GET /api/v1/auth/config in @objectstack/spec 17 (ADR-0049) — the ADVERTISEMENT was inert, not the capability: no client renders a magic-link sign-in affordance off this flag, so it only told a deployer that a UI existed when none did. Delete the key. The server side is unchanged and still yours to call: `AuthPluginConfig.plugins.magicLink` wires better-auth's magic-link plugin, and `/api/v1/auth/magic-link/send` + `/magic-link/verify` answer exactly as before — drive them from your own UI, or wait for the console release that restores this flag along with the login UI that reads it. |
| **organization** | `boolean` | optional (default: `false`) | Multi-tenant organization support enabled |
| **sso** | `boolean` | optional | Enterprise SSO sign-in usable: the domain-routed SSO plugin is wired AND at least one SSO provider is configured, so the login UI offers its "Sign in with SSO" entry; false when SSO is off, or on with no provider yet. The served value is that usable answer (isSsoUsable), not the coarse wired flag: GET /auth/config refines it before answering, and falls open to the wired flag when providers cannot be counted. Unlike ssoEnforced, which takes the password form away, this only says whether the SSO entry exists; absent means not usable |
| **ssoEnforced** | `boolean` | optional | SSO-only login enforced: the UI hides the local password form + self-registration (a break-glass "use a password" link remains) |
| **directSignIn** | `boolean` | optional | Direct sign-in on and able to start: a signed-out visitor to the sign-in page is sent straight to the identity provider through GET /auth/sign-in/direct and returns to the page they opened. The served value is refined twice before answering: true only when this server mounted the start door at start-up and one provider resolves; absent or false means the sign-in page is shown as usual |
| **localSignIn** | `Enum<'hidden' \| 'off'>` | optional | The local sign-in path behind direct sign-in, served while the direct sign-in setting is on, whatever directSignIn reads (it can read false when no provider can start, or when the setting was turned on after start-up and the door is not mounted): hidden keeps the sign-in form at /login?local=1, off means the sign-in form offers no local way in. It changes no server door: password sign-in answers the same either way |
| **afterSignOut** | `Enum<'hold' \| 'identity-provider'>` | optional | Where an explicit sign-out returns when the identity provider ends its own session, served on the same terms as localSignIn: hold sends the browser back to the sign-in page, which holds with a button to sign in again; identity-provider sends it back through GET /auth/sign-in/direct, so the identity provider shows its own sign-in page. The sign-in page reads identity-provider only while directSignIn reads true; absent means hold |
| **phoneNumber** | `boolean` | optional | Phone-number sign-in enabled (phone + password, V1.5) |
| **phoneNumberOtp** | `boolean` | optional | Phone-number OTP sign-in and self-service password reset available — requires the phoneNumber plugin plus a deliverable SMS service |
| **emailDelivery** | `boolean` | optional | Email leaves this deployment: the wired email service reports itself configured with a real transport, so password-reset, verification and invitation mail is delivered. False with no email service and with the stock log transport, which writes mail to the server console instead of sending it; the forgot-password page can then say a reset link cannot be emailed here and to ask an administrator. A statement about the deployment, never about an address: the password-reset request answers known and unknown addresses alike either way. Absent means not live |
| **cloudManaged** | `boolean` | optional | Managed (cloud-hosted, SSO-only) mode: people arrive through the identity provider, so the UI hides inviting, creating users and setting their passwords; absent means not managed |
| **hostOrganizationMenu** | `boolean` | optional | The host serves its own organization entries in the account menu: the built-in My Organizations and Create Organization rows of the Account app's grp_account_menu_organization and the menu's organization switcher yield, and the rows the host contributes into that group are the section. Set by the host (AuthManagerOptions.hostOrganizationMenu), never by package metadata: a package that contributes a row into the group adds it beside the built-in rows. An instruction to the console only: it changes no server behaviour. Absent or false means the built-in entries follow multiOrgEnabled and cloudManaged as before |
| **developerEditionCreate** | `boolean` | optional | Developer Edition organizations can be created here: true exactly when organizationEditions holds a choice whose edition is developer, i.e. the host's organization-create door accepts ?edition=developer. The same fact as a boolean, so an action, param or field group can gate on it with requiresFeature; the choice's words and cap live in organizationEditions. An advertisement of the host's door, not a switch: it changes no server behaviour. Absent or false means no developer choice is offered |
| **organizationEditions** | `{ edition: string; label: string; hint: string; memberLimit?: integer }[]` | optional | Editions the host's organization-create door accepts besides its default, each with the edition query value, a label and a hint the host resolved in the request language, and its member cap when one applies. Each edition value appears once, so a picked choice names one door value. The create-organization form draws each as a choice that starts unchecked (the renderer's rule: no choice is ever picked for the user) and, when one is picked, sends its edition value to the create door. Served only when the host declares choices; absent means the door takes no edition and the form offers none |
| **signUpOffer** | `{ title: string; lines: string[]; application?: object }` | optional | What an account created here gets, as a title and one to three short items the host already resolved in the request language. The register page draws it as given, as one line of small text under its description, for an ordinary sign-up only: not for a sign-up from an invitation, which joins an organization that exists, and not for the deployment's first account, once the page's owner probe has answered that the deployment has no owner yet (before that answer, or when the probe fails, the offer may still show). With an application it is drawn as a panel beside the form instead, for the same sign-ups. Display text only: it changes no server behaviour. Served only when the host sets it; absent means the register page says nothing of the kind |
| **turnstileSiteKey** | `string` | optional | Public Cloudflare Turnstile site key, present only while the opt-in sign-up challenge is on: the sign-up form renders the widget and sends its token in the x-captcha-response header; absent means no challenge |
| **multiOrgEnabled** | `boolean` | optional | Multi-organization capability: true when the effective tenancy posture enforces an organization wall (group or isolated), the same answer the create-organization door gives; false on a single posture, and on a degraded deployment that asked for isolation but has none. The console offers creating, switching and leaving organizations only when it is on; the flag is default-on, so absent reads as on |
| **tenancyPosture** | `Enum<'single' \| 'group' \| 'isolated'>` | optional | Which tenancy posture is in force (single, group or isolated): the effective posture, from the same derivation as multiOrgEnabled. A value, not a gate: multiOrgEnabled stays the capability flag, while this tells the console how to render organization context (under group the organization switcher picks the write target and reads span every organization the member belongs to) |
| **audiencePosture** | `Enum<'invite_only' \| 'email_domain' \| 'open'>` | optional | Who may self-register into this environment (invite_only, email_domain or open): the posture the sign-up path enforces, reported as invite_only when the configured value is off-vocabulary. A value, not a gate: emailPassword.disableSignUp stays the boolean that hides the sign-up form, while this lets the login page say that registration is by invitation instead of offering a form the server refuses |
| **degradedTenancy** | `boolean` | optional | Degraded tenancy: true when multi-organization isolation was requested but is not active (the deployment booted only because OS_ALLOW_DEGRADED_TENANCY=1), so no engine enforces organization boundaries; the console can raise an operator warning off it. A status signal, not a capability gate; absent means not degraded |
| **oidcProvider** | `boolean` | optional | Embedded OIDC authorization server wired, from the same decision that mounts it, so OAuth applications can be registered and managed; on by default alongside the MCP surface. It says nothing about sign-in providers, which socialProviders lists; the flag is default-on, so absent reads as on |
| **deviceAuthorization** | `boolean` | optional | Device authorization (browser-approved CLI login) wired, so the device-code endpoints answer; when false the console device-approval page says device authorization is not enabled instead of calling them. Absent means not wired |
| **admin** | `boolean` | optional | Admin plugin wired (forced on whenever SCIM is enabled), so creating and impersonating users is available; the console shows those actions only when it is true. Banning, unbanning, unlocking and setting a password answer without it, and whether the console offers those actions does not depend on it. Absent means not wired |
| **termsUrl** | `string` | optional | Terms-of-service link shown beneath the login and register cards: the trimmed OS_TERMS_URL value; absent when OS_TERMS_URL is unset, empty or blank (whitespace-only), so no link is shown unless the operator configures one |
| **privacyUrl** | `string` | optional | Privacy-policy link shown beneath the login and register cards: the trimmed OS_PRIVACY_URL value; absent when OS_PRIVACY_URL is unset, empty or blank (whitespace-only), so no link is shown unless the operator configures one |
| **publicBaseUrl** | `string` | optional | This deployment's public base URL, the one the auth layer builds every link it hands out on: the configured baseUrl (OS_BASE_URL, unless one of its older names OS_AUTH_URL or BETTER_AUTH_URL is set, which is read first) with any sub-path it carries, https:// prepended to a bare host, and the loopback fallback when none is set. Served as an address only: scheme, host and path, with no trailing slash, credentials, query or fragment. The console encodes it in the mobile-app connect code, and refuses to when it names a loopback or private address or a public host on plain http. Absent when the configured value is not an absolute URL |

### Nested Shape: `AuthFeaturesConfig.organizationEditions[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **edition** | `string` | ✅ | The value the organization-create door takes in its edition query parameter for this choice (snake_case, e.g. developer); the client sends it back unchanged when the choice is picked |
| **label** | `string` | ✅ | Display name of the choice, already resolved by the host in the language the request asked for; the form shows it as given |
| **hint** | `string` | ✅ | One line under the label saying what the choice means, already resolved by the host in the request language; the form shows it as given |
| **memberLimit** | `integer` | optional | Most members an organization of this edition may hold, when the edition caps them; the host's own figure, so a form that mentions the cap never spells a constant of its own. Absent means no cap is stated |

### Nested Shape: `AuthFeaturesConfig.signUpOffer`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **title** | `string` | ✅ | A few words naming what a new account gets (at most 40 characters), already resolved by the host in the request language; the register page shows it as given, first on its line |
| **lines** | `string[]` | ✅ | One to three short items (each at most 40 characters), each one thing the account gets, already resolved by the host in the request language; the register page shows them as given, in this order, on the same line as the title |
| **application** | `{ heading: string; tagline?: string; iconUrl?: string }` | optional | The application this visitor came to get. When present, the register page draws its icon, heading and tagline with the lines above in a panel beside the form (above it on a phone) in place of its own title, its brand row and the offer's title. Absent means the one-line offer and the page's own layout |


---

## AuthProviderInfo

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Provider ID (e.g., google, github, microsoft, okta) |
| **name** | `string` | ✅ | Display name (e.g., Google, GitHub) |
| **enabled** | `boolean` | ✅ | Whether this provider is enabled |
| **type** | `Enum<'social' \| 'oidc'>` | optional (default: `"social"`) | Provider type |
| **iconUrl** | `string` | optional | Absolute URL of the image the sign-in button draws for this provider, as the host configured it (`OidcProviderConfig.iconUrl`). Absent when none is configured; the button then draws its default mark. The Console serves only https: or data: images here; any other scheme also falls back to the default mark. |


---

## DeviceRequestResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `string` | ✅ | Short-lived device code used for polling |
| **verificationUrl** | `string` | ✅ | URL the user should open in a browser |
| **expiresAt** | `string` | ✅ | ISO timestamp when the code expires |
| **intervalSeconds** | `number` | optional (default: `2`) | Recommended polling interval in seconds |
| **interval** | `never` | optional | [REMOVED] `DeviceRequestResponse.interval` was renamed to `intervalSeconds` in @objectstack/spec 17 — the polling cadence is a duration and its unit lived only in the describe prose. Rename the key to `intervalSeconds`; the value (seconds) is unchanged. This response is not an RFC 8628 device-authorization payload — it renames every RFC field it carries — so the standard does not fix the bare spelling here. |


---

## DeviceTokenResponse

### Union Options

This schema accepts one of the following structures:

#### Option 1

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **status** | `'pending'` | ✅ |  |

---

#### Option 2

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **status** | `'approved'` | ✅ |  |
| **token** | `string` | ✅ | Bearer token to store in credentials file |
| **user** | `{ id: string; email: string; name?: string }` | ✅ |  |

---

#### Option 3

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **status** | `'expired'` | ✅ |  |

---


---

## EmailPasswordConfigPublic

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | ✅ | Whether email/password auth is enabled |
| **disableSignUp** | `boolean` | optional | Whether new user registration is disabled |
| **requireEmailVerification** | `boolean` | optional | Whether email verification is required |
| **minPasswordLength** | `integer` | optional | The shortest password the server accepts, in characters: the length rule the sign-up, reset, set-password and change-password doors enforce (the auth.password_min_length setting, otherwise the library default of 8). The console password forms state it before submit and refuse a shorter password; absent from a host that does not serve it, in which case a reader assumes 8 |
| **maxPasswordLength** | `integer` | optional | The longest password the server accepts, in characters, enforced by the same doors as minPasswordLength (the auth.password_max_length setting, otherwise the library default of 128). The console password forms refuse a longer password before submit; absent from a host that does not serve it, in which case a reader checks no maximum and the server still refuses |


---

## GetAuthConfigResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **emailPassword** | `{ enabled: boolean; disableSignUp?: boolean; requireEmailVerification?: boolean; minPasswordLength?: integer; … }` | ✅ | Email/password authentication config |
| **socialProviders** | `{ id: string; name: string; enabled: boolean; type?: Enum<'social' \| 'oidc'>; … }[]` | ✅ | Available social/OAuth providers |
| **features** | `{ twoFactor?: boolean; organization?: boolean; sso?: boolean; ssoEnforced?: boolean; … }` | ✅ | Enabled authentication features |

### Nested Shape: `GetAuthConfigResponse.emailPassword`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | ✅ | Whether email/password auth is enabled |
| **disableSignUp** | `boolean` | optional | Whether new user registration is disabled |
| **requireEmailVerification** | `boolean` | optional | Whether email verification is required |
| **minPasswordLength** | `integer` | optional | The shortest password the server accepts, in characters: the length rule the sign-up, reset, set-password and change-password doors enforce (the auth.password_min_length setting, otherwise the library default of 8). The console password forms state it before submit and refuse a shorter password; absent from a host that does not serve it, in which case a reader assumes 8 |
| **maxPasswordLength** | `integer` | optional | The longest password the server accepts, in characters, enforced by the same doors as minPasswordLength (the auth.password_max_length setting, otherwise the library default of 128). The console password forms refuse a longer password before submit; absent from a host that does not serve it, in which case a reader checks no maximum and the server still refuses |

### Nested Shape: `GetAuthConfigResponse.socialProviders[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Provider ID (e.g., google, github, microsoft, okta) |
| **name** | `string` | ✅ | Display name (e.g., Google, GitHub) |
| **enabled** | `boolean` | ✅ | Whether this provider is enabled |
| **type** | `Enum<'social' \| 'oidc'>` | optional (default: `"social"`) | Provider type |
| **iconUrl** | `string` | optional | Absolute URL of the image the sign-in button draws for this provider, as the host configured it (`OidcProviderConfig.iconUrl`). Absent when none is configured; the button then draws its default mark. The Console serves only https: or data: images here; any other scheme also falls back to the default mark. |

### Nested Shape: `GetAuthConfigResponse.features`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **twoFactor** | `boolean` | optional (default: `false`) | Two-factor authentication enabled |
| **passkeys** | `never` | optional | [REMOVED] `features.passkeys` was removed from GET /api/v1/auth/config in @objectstack/spec 17 (ADR-0049) — it was served from introduction and consumed by nothing: no login UI in any client reads it, and no better-auth passkey plugin is wired behind it, so a deployer who set `plugins.passkeys: true` flipped a switch that changed no behaviour anywhere. Delete the key. There is no replacement flag to read: passkey sign-in is not a capability this platform offers yet. It returns to this payload in the change that ships the login UI, classified in PUBLIC_AUTH_FEATURES again at that point — do not re-add it ahead of a consumer. |
| **magicLink** | `never` | optional | [REMOVED] `features.magicLink` was removed from GET /api/v1/auth/config in @objectstack/spec 17 (ADR-0049) — the ADVERTISEMENT was inert, not the capability: no client renders a magic-link sign-in affordance off this flag, so it only told a deployer that a UI existed when none did. Delete the key. The server side is unchanged and still yours to call: `AuthPluginConfig.plugins.magicLink` wires better-auth's magic-link plugin, and `/api/v1/auth/magic-link/send` + `/magic-link/verify` answer exactly as before — drive them from your own UI, or wait for the console release that restores this flag along with the login UI that reads it. |
| **organization** | `boolean` | optional (default: `false`) | Multi-tenant organization support enabled |
| **sso** | `boolean` | optional | Enterprise SSO sign-in usable: the domain-routed SSO plugin is wired AND at least one SSO provider is configured, so the login UI offers its "Sign in with SSO" entry; false when SSO is off, or on with no provider yet. The served value is that usable answer (isSsoUsable), not the coarse wired flag: GET /auth/config refines it before answering, and falls open to the wired flag when providers cannot be counted. Unlike ssoEnforced, which takes the password form away, this only says whether the SSO entry exists; absent means not usable |
| **ssoEnforced** | `boolean` | optional | SSO-only login enforced: the UI hides the local password form + self-registration (a break-glass "use a password" link remains) |
| **directSignIn** | `boolean` | optional | Direct sign-in on and able to start: a signed-out visitor to the sign-in page is sent straight to the identity provider through GET /auth/sign-in/direct and returns to the page they opened. The served value is refined twice before answering: true only when this server mounted the start door at start-up and one provider resolves; absent or false means the sign-in page is shown as usual |
| **localSignIn** | `Enum<'hidden' \| 'off'>` | optional | The local sign-in path behind direct sign-in, served while the direct sign-in setting is on, whatever directSignIn reads (it can read false when no provider can start, or when the setting was turned on after start-up and the door is not mounted): hidden keeps the sign-in form at /login?local=1, off means the sign-in form offers no local way in. It changes no server door: password sign-in answers the same either way |
| **afterSignOut** | `Enum<'hold' \| 'identity-provider'>` | optional | Where an explicit sign-out returns when the identity provider ends its own session, served on the same terms as localSignIn: hold sends the browser back to the sign-in page, which holds with a button to sign in again; identity-provider sends it back through GET /auth/sign-in/direct, so the identity provider shows its own sign-in page. The sign-in page reads identity-provider only while directSignIn reads true; absent means hold |
| **phoneNumber** | `boolean` | optional | Phone-number sign-in enabled (phone + password, V1.5) |
| **phoneNumberOtp** | `boolean` | optional | Phone-number OTP sign-in and self-service password reset available — requires the phoneNumber plugin plus a deliverable SMS service |
| **emailDelivery** | `boolean` | optional | Email leaves this deployment: the wired email service reports itself configured with a real transport, so password-reset, verification and invitation mail is delivered. False with no email service and with the stock log transport, which writes mail to the server console instead of sending it; the forgot-password page can then say a reset link cannot be emailed here and to ask an administrator. A statement about the deployment, never about an address: the password-reset request answers known and unknown addresses alike either way. Absent means not live |
| **cloudManaged** | `boolean` | optional | Managed (cloud-hosted, SSO-only) mode: people arrive through the identity provider, so the UI hides inviting, creating users and setting their passwords; absent means not managed |
| **hostOrganizationMenu** | `boolean` | optional | The host serves its own organization entries in the account menu: the built-in My Organizations and Create Organization rows of the Account app's grp_account_menu_organization and the menu's organization switcher yield, and the rows the host contributes into that group are the section. Set by the host (AuthManagerOptions.hostOrganizationMenu), never by package metadata: a package that contributes a row into the group adds it beside the built-in rows. An instruction to the console only: it changes no server behaviour. Absent or false means the built-in entries follow multiOrgEnabled and cloudManaged as before |
| **developerEditionCreate** | `boolean` | optional | Developer Edition organizations can be created here: true exactly when organizationEditions holds a choice whose edition is developer, i.e. the host's organization-create door accepts ?edition=developer. The same fact as a boolean, so an action, param or field group can gate on it with requiresFeature; the choice's words and cap live in organizationEditions. An advertisement of the host's door, not a switch: it changes no server behaviour. Absent or false means no developer choice is offered |
| **organizationEditions** | `{ edition: string; label: string; hint: string; memberLimit?: integer }[]` | optional | Editions the host's organization-create door accepts besides its default, each with the edition query value, a label and a hint the host resolved in the request language, and its member cap when one applies. Each edition value appears once, so a picked choice names one door value. The create-organization form draws each as a choice that starts unchecked (the renderer's rule: no choice is ever picked for the user) and, when one is picked, sends its edition value to the create door. Served only when the host declares choices; absent means the door takes no edition and the form offers none |
| **signUpOffer** | `{ title: string; lines: string[]; application?: object }` | optional | What an account created here gets, as a title and one to three short items the host already resolved in the request language. The register page draws it as given, as one line of small text under its description, for an ordinary sign-up only: not for a sign-up from an invitation, which joins an organization that exists, and not for the deployment's first account, once the page's owner probe has answered that the deployment has no owner yet (before that answer, or when the probe fails, the offer may still show). With an application it is drawn as a panel beside the form instead, for the same sign-ups. Display text only: it changes no server behaviour. Served only when the host sets it; absent means the register page says nothing of the kind |
| **turnstileSiteKey** | `string` | optional | Public Cloudflare Turnstile site key, present only while the opt-in sign-up challenge is on: the sign-up form renders the widget and sends its token in the x-captcha-response header; absent means no challenge |
| **multiOrgEnabled** | `boolean` | optional | Multi-organization capability: true when the effective tenancy posture enforces an organization wall (group or isolated), the same answer the create-organization door gives; false on a single posture, and on a degraded deployment that asked for isolation but has none. The console offers creating, switching and leaving organizations only when it is on; the flag is default-on, so absent reads as on |
| **tenancyPosture** | `Enum<'single' \| 'group' \| 'isolated'>` | optional | Which tenancy posture is in force (single, group or isolated): the effective posture, from the same derivation as multiOrgEnabled. A value, not a gate: multiOrgEnabled stays the capability flag, while this tells the console how to render organization context (under group the organization switcher picks the write target and reads span every organization the member belongs to) |
| **audiencePosture** | `Enum<'invite_only' \| 'email_domain' \| 'open'>` | optional | Who may self-register into this environment (invite_only, email_domain or open): the posture the sign-up path enforces, reported as invite_only when the configured value is off-vocabulary. A value, not a gate: emailPassword.disableSignUp stays the boolean that hides the sign-up form, while this lets the login page say that registration is by invitation instead of offering a form the server refuses |
| **degradedTenancy** | `boolean` | optional | Degraded tenancy: true when multi-organization isolation was requested but is not active (the deployment booted only because OS_ALLOW_DEGRADED_TENANCY=1), so no engine enforces organization boundaries; the console can raise an operator warning off it. A status signal, not a capability gate; absent means not degraded |
| **oidcProvider** | `boolean` | optional | Embedded OIDC authorization server wired, from the same decision that mounts it, so OAuth applications can be registered and managed; on by default alongside the MCP surface. It says nothing about sign-in providers, which socialProviders lists; the flag is default-on, so absent reads as on |
| **deviceAuthorization** | `boolean` | optional | Device authorization (browser-approved CLI login) wired, so the device-code endpoints answer; when false the console device-approval page says device authorization is not enabled instead of calling them. Absent means not wired |
| **admin** | `boolean` | optional | Admin plugin wired (forced on whenever SCIM is enabled), so creating and impersonating users is available; the console shows those actions only when it is true. Banning, unbanning, unlocking and setting a password answer without it, and whether the console offers those actions does not depend on it. Absent means not wired |
| **termsUrl** | `string` | optional | Terms-of-service link shown beneath the login and register cards: the trimmed OS_TERMS_URL value; absent when OS_TERMS_URL is unset, empty or blank (whitespace-only), so no link is shown unless the operator configures one |
| **privacyUrl** | `string` | optional | Privacy-policy link shown beneath the login and register cards: the trimmed OS_PRIVACY_URL value; absent when OS_PRIVACY_URL is unset, empty or blank (whitespace-only), so no link is shown unless the operator configures one |
| **publicBaseUrl** | `string` | optional | This deployment's public base URL, the one the auth layer builds every link it hands out on: the configured baseUrl (OS_BASE_URL, unless one of its older names OS_AUTH_URL or BETTER_AUTH_URL is set, which is read first) with any sub-path it carries, https:// prepended to a bare host, and the loopback fallback when none is set. Served as an address only: scheme, host and path, with no trailing slash, credentials, query or fragment. The console encodes it in the mobile-app connect code, and refuses to when it names a loopback or private address or a public host on plain http. Absent when the configured value is not an absolute URL |


---

## OneTimeTokenHandoffQuery

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **redirect_uri** | `string` | ✅ | Where to send the token: an absolute URI whose scheme is registered in AuthConfig.trustedAppSchemes (e.g. com.example.app://auth/callback); any other scheme is refused with 400 and no redirect |
| **code_challenge** | `string` | ✅ | RFC 7636 S256 code challenge: the unpadded base64url SHA-256 of the verifier the app keeps (43 characters) |
| **code_challenge_method** | `'S256'` | optional | RFC 7636 challenge method; only S256 is accepted (plain is refused), and absent means S256 |


---

## OneTimeTokenVerifyRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **token** | `string` | ✅ | The hand-off token, a dot, then the RFC 7636 code verifier (43-128 characters) whose S256 challenge was sent to the hand-off |


---

## OneTimeTokenVerifyResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **session** | `{ id: string; expiresAt: string; token?: string; ipAddress?: string; … }` | ✅ | The session the token was minted from |
| **user** | `{ id: string; email: string; emailVerified?: boolean; name: string; … }` | ✅ | The signed-in user |

### Nested Shape: `OneTimeTokenVerifyResponse.session`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ |  |
| **expiresAt** | `string` | ✅ |  |
| **token** | `string` | optional |  |
| **ipAddress** | `string` | optional |  |
| **userAgent** | `string` | optional |  |
| **userId** | `string` | ✅ |  |
| **screenWatermark** | `{ name?: string; account: string }` | optional | What the console draws over every signed-in page. Present on `GET /auth/get-session` only while the organization has the screen watermark on, on an edition that offers it. In an impersonation session it names the administrator who started it. |

### Nested Shape: `OneTimeTokenVerifyResponse.user`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | User ID |
| **email** | `string` | ✅ | Email address |
| **emailVerified** | `boolean` | optional (default: `false`) | Is email verified? |
| **name** | `string` | ✅ | Display name |
| **image** | `string \| null` | optional | Avatar URL |
| **username** | `string` | optional | Username (optional) |
| **roles** | `string[]` | optional (default: `[]`) | Assigned role IDs |
| **tenantId** | `string` | optional | Current tenant ID |
| **language** | `never` | optional | [REMOVED] `SessionUser.language` was removed in @objectstack/spec 17.4.0 (ADR-0049 enforce-or-remove) — it was declared with a permanent default of `'en'` and never produced by any session endpoint nor read by any client, so a reader keying on it saw a constant, not the user's language. Delete the key. Read the signed-in user's language from `GET /auth/me/localization` (`locale`: the user's own `sys_user.locale` when set → the request's `Accept-Language` → the deployment default). |
| **timezone** | `string` | optional | Preferred timezone |
| **createdAt** | `string` | optional |  |
| **updatedAt** | `string` | optional |  |


---

## OrganizationEditionChoice

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **edition** | `string` | ✅ | The value the organization-create door takes in its edition query parameter for this choice (snake_case, e.g. developer); the client sends it back unchanged when the choice is picked |
| **label** | `string` | ✅ | Display name of the choice, already resolved by the host in the language the request asked for; the form shows it as given |
| **hint** | `string` | ✅ | One line under the label saying what the choice means, already resolved by the host in the request language; the form shows it as given |
| **memberLimit** | `integer` | optional | Most members an organization of this edition may hold, when the edition caps them; the host's own figure, so a form that mentions the cap never spells a constant of its own. Absent means no cap is stated |


---

## SignUpOfferApplication

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **heading** | `string` | ✅ | The register page's title while this application is shown (at most 80 characters), e.g. a sentence naming the application, already resolved by the host in the request language and shown as given |
| **tagline** | `string` | optional | One sentence saying what the application does (at most 160 characters), already resolved by the host in the request language; drawn under the heading where the page is wide enough for two columns. Absent means none is drawn |
| **iconUrl** | `string` | optional | The application's own icon, an https URL the visitor's browser loads before sign-in; drawn above the heading as supplied. Absent, or when the image does not load, the page draws no icon |


---

## SignUpOfferText

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **title** | `string` | ✅ | A few words naming what a new account gets (at most 40 characters), already resolved by the host in the request language; the register page shows it as given, first on its line |
| **lines** | `string[]` | ✅ | One to three short items (each at most 40 characters), each one thing the account gets, already resolved by the host in the request language; the register page shows them as given, in this order, on the same line as the title |
| **application** | `{ heading: string; tagline?: string; iconUrl?: string }` | optional | The application this visitor came to get. When present, the register page draws its icon, heading and tagline with the lines above in a panel beside the form (above it on a phone) in place of its own title, its brand row and the offer's title. Absent means the one-line offer and the page's own layout |

### Nested Shape: `SignUpOfferText.application`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **heading** | `string` | ✅ | The register page's title while this application is shown (at most 80 characters), e.g. a sentence naming the application, already resolved by the host in the request language and shown as given |
| **tagline** | `string` | optional | One sentence saying what the application does (at most 160 characters), already resolved by the host in the request language; drawn under the heading where the page is wide enough for two columns. Absent means none is drawn |
| **iconUrl** | `string` | optional | The application's own icon, an https URL the visitor's browser loads before sign-in; drawn above the heading as supplied. Absent, or when the image does not load, the page draws no icon |


---

