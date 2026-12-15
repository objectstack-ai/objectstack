# Auth Config schema — System Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

> **Source:** `packages/spec/src/system/auth-config.zod.ts`

## TypeScript Usage

```typescript
import { AdvancedAuthConfigSchema, AudienceConfigSchema, AuthConfigSchema, AuthPluginConfigSchema, AuthProviderConfigSchema, EmailAndPasswordConfigSchema, EmailVerificationConfigSchema, MutualTLSConfigSchema, OidcProviderConfigSchema, OidcProvidersConfigSchema, SocialProviderConfigSchema, TrustedAppSchemeSchema } from '@objectstack/spec/system';
import type { AdvancedAuthConfig, AudienceConfig, AuthConfig, AuthPluginConfig, AuthProviderConfig, EmailAndPasswordConfig, EmailVerificationConfig, MutualTLSConfig, OidcProviderConfig, OidcProvidersConfig, SocialProviderConfig, TrustedAppScheme } from '@objectstack/spec/system';

// Validate data
const result = AdvancedAuthConfigSchema.parse(data);
```

---

## AdvancedAuthConfig

Advanced / low-level Better-Auth options

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **crossSubDomainCookies** | `{ enabled: boolean; additionalCookies?: string[]; domain?: string }` | optional | Share auth cookies across subdomains (critical for *.example.com multi-tenant) |
| **useSecureCookies** | `boolean` | optional | Force Secure flag on cookies |
| **disableCSRFCheck** | `boolean` | optional | ⚠ Disable CSRF check — security risk, use with caution |
| **cookiePrefix** | `string` | optional | Prefix for auth cookie names |

### Nested Shape: `AdvancedAuthConfig.crossSubDomainCookies`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | ✅ | Enable cross-subdomain cookies |
| **additionalCookies** | `string[]` | optional | Extra cookies shared across subdomains |
| **domain** | `string` | optional | Cookie domain override — defaults to root domain derived from baseUrl |


---

## AudienceConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **posture** | `Enum<'invite_only' \| 'email_domain' \| 'open'>` | optional (default: `"invite_only"`) | Who may self-register: invite_only (default — operator acts only), email_domain (allowlisted email domains), or open (anyone). email_domain forces email verification on; open forces it on unless the deployment explicitly sets emailAndPassword.requireEmailVerification to false. |
| **allowedEmailDomains** | `string[]` | optional | Email domains admitted to self-register under posture email_domain (exact, case-insensitive match; subdomains need their own entries). Required non-empty for email_domain; refused under other postures. |
| **selfRegistrationPermissionSet** | `string` | optional | Name of the permission set granted to each self-registrant. Required when posture is email_domain or open; refused for invite_only. admin_full_access is refused. |


---

## AuthConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **secret** | `string` | optional | Encryption secret |
| **baseUrl** | `string` | optional | Base URL for auth routes |
| **uiBasePath** | `string` | optional (default: `"/_console"`) | Basename where the auth UI (Console) is mounted (default `/_console`) |
| **databaseUrl** | `string` | optional | Database connection string |
| **providers** | `{ id: string; clientId: string; clientSecret: string; scope?: string[] }[]` | optional |  |
| **plugins** | `{ organization?: boolean; twoFactor?: boolean; passkeys?: boolean; passwordRejectBreached?: boolean; … }` | optional |  |
| **session** | `{ expiresIn?: number; updateAge?: number }` | optional |  |
| **trustedOrigins** | `string[]` | optional | Trusted origins for CSRF protection. Supports wildcards (e.g. "https://*.example.com"). The baseUrl origin is always trusted implicitly. |
| **trustedAppSchemes** | `string[]` | optional | Native-app URI schemes the mobile sign-in hand-off may redirect a one-time token to (e.g. ["com.example.app"]). A hand-off to any other scheme is refused with 400 VALIDATION_ERROR and no redirect; absent or empty means the hand-off is not offered |
| **socialProviders** | `Record<string, { clientId: string; clientSecret: string; enabled?: boolean; scope?: string[] } & Record<string, any>>` | optional | Social/OAuth provider map forwarded to better-auth socialProviders. Keys are provider ids (google, github, apple, …). |
| **oidcProviders** | `{ providerId: string; name?: string; discoveryUrl?: string; issuer?: string; … }[]` | optional | List of OIDC/OAuth2 providers for enterprise SSO. Product or enterprise packages can pass this directly or contribute it through auth:configure. |
| **emailAndPassword** | `{ enabled?: boolean; disableSignUp?: boolean; requireEmailVerification?: boolean; minPasswordLength?: number; … }` | optional | Email and password authentication options forwarded to better-auth |
| **emailVerification** | `{ sendOnSignUp?: boolean; sendOnSignIn?: boolean; autoSignInAfterVerification?: boolean; expiresIn?: number }` | optional | Email verification options forwarded to better-auth |
| **audience** | `{ posture?: Enum<'invite_only' \| 'email_domain' \| 'open'>; allowedEmailDomains?: string[]; selfRegistrationPermissionSet?: string }` | optional | Audience posture: who may self-register (invite_only — the default — \| email_domain \| open). See AudienceConfigSchema. |
| **advanced** | `{ crossSubDomainCookies?: object; useSecureCookies?: boolean; disableCSRFCheck?: boolean; cookiePrefix?: string }` | optional | Advanced / low-level Better-Auth options |
| **ssoOnlyMode** | `boolean` | optional | SSO-only login: hide the local password form + self-registration, and refuse to give an IdP-provisioned user a local password (a platform administrator may still set their own; the break-glass password endpoint stays enabled) |
| **mutualTls** | `{ enabled?: boolean; clientCertRequired?: boolean; trustedCAs: string[]; crlUrl?: string; … }` | optional | Mutual TLS (mTLS) configuration |

### Nested Shape: `AuthConfig.providers[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Provider ID (github, google) |
| **clientId** | `string` | ✅ | OAuth Client ID |
| **clientSecret** | `string` | ✅ | OAuth Client Secret |
| **scope** | `string[]` | optional | Requested permissions |

### Nested Shape: `AuthConfig.plugins`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **organization** | `boolean` | optional (default: `true`) | Enable Organization/Teams support (frontend AuthProvider expects this enabled) |
| **twoFactor** | `boolean` | optional (default: `false`) | Enable 2FA |
| **passkeys** | `boolean` | optional (default: `false`) | Enable Passkey support |
| **passwordRejectBreached** | `boolean` | optional (default: `false`) | Reject passwords found in the Have I Been Pwned breach corpus (enables better-auth's haveibeenpwned plugin) |
| **magicLink** | `boolean` | optional (default: `false`) | Enable Magic Link login |
| **oidcProvider** | `boolean` | optional (default: `false`) | Enable the OpenID Connect provider plugin (acts as an OIDC IdP) |
| **dynamicClientRegistration** | `boolean` | optional | Allow unauthenticated RFC 7591 Dynamic Client Registration (default: follows OS_MCP_SERVER_ENABLED) |
| **deviceAuthorization** | `boolean` | optional (default: `false`) | Enable RFC 8628 Device Authorization Grant (CLI / TV-style login) |
| **admin** | `boolean` | optional | Enable the better-auth admin plugin: create-user, impersonation and the vendor admin routes (set-role, list-users, …). Ban/unban, unlock and set-password are served without it. Unset: forced on by effective SCIM (ADR-0134), otherwise off. An explicit false beside effective SCIM is a conflict refused at construction time. |
| **phoneNumber** | `boolean` | optional (default: `false`) | Enable phone-number sign-in (phone + password; OTP sign-in/reset when an SMS service is configured) |
| **scim** | `boolean` | optional | Enable the SCIM 2.0 provisioning surface. Unset: OS_SCIM_ENABLED decides (absent = off); an explicit value wins over the env var. Effective SCIM forces the admin plugin on when admin is unset; an explicit admin: false beside effective SCIM is refused at construction time. |
| **sso** | `boolean` | optional | Enable enterprise SSO (domain-routed OIDC/SAML sign-in). Unset: OS_SSO_ENABLED decides (absent = off); an explicit value wins over the env var. |
| **ssoDomainVerification** | `boolean` | optional | Enable DNS domain-verification for SSO providers (requires sso). Unset: OS_SSO_DOMAIN_VERIFICATION decides (absent = off); an explicit value wins over the env var. |

### Nested Shape: `AuthConfig.session`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **expiresIn** | `number` | optional (default: `604800`) | Session duration in seconds (unit per better-auth `session.expiresIn`) |
| **updateAge** | `number` | optional (default: `86400`) | Session update frequency in seconds (unit per better-auth `session.updateAge`) |

### Nested Shape: `AuthConfig.socialProviders[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **clientId** | `string` | ✅ | OAuth Client ID |
| **clientSecret** | `string` | ✅ | OAuth Client Secret |
| **enabled** | `boolean` | optional (default: `true`) | Enable this provider (default: true) |
| **scope** | `string[]` | optional | Additional OAuth scopes |

### Nested Shape: `AuthConfig.oidcProviders[number]`

OIDC / Generic OAuth2 provider configuration for enterprise SSO

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **providerId** | `string` | ✅ | Unique identifier for this provider (e.g., okta, azure-ad) |
| **name** | `string` | optional | Display name shown in the UI (defaults to providerId) |
| **discoveryUrl** | `string` | optional | OIDC discovery URL (.well-known/openid-configuration). When provided, authorizationUrl/tokenUrl/userInfoUrl are fetched automatically. |
| **issuer** | `string` | optional | Expected issuer identifier for token validation |
| **authorizationUrl** | `string` | optional | OAuth2 authorization endpoint (optional if discoveryUrl is set) |
| **tokenUrl** | `string` | optional | OAuth2 token endpoint (optional if discoveryUrl is set) |
| **userInfoUrl** | `string` | optional | OAuth2 userinfo endpoint (optional if discoveryUrl is set) |
| **clientId** | `string` | ✅ | OAuth2 client ID |
| **clientSecret** | `string` | ✅ | OAuth2 client secret |
| **scopes** | `string[]` | optional | Requested scopes (default: openid email profile) |
| **pkce** | `boolean` | optional | Enable PKCE (recommended for public clients) |
| **iconUrl** | `string` | optional | Absolute URL of the image drawn on this provider's sign-in button (e.g. an https: or data: URL of an SVG or square raster; drawn at 16 px). Served unchanged in the public auth config; when absent the button draws its default mark. The Console serves only https: or data: images here: its content security policy blocks a plain http: URL on another origin, and the button then draws its default mark. |
| **authorizationUrlParams** | `Record<string, string>` | optional | Extra query parameters added to this provider's authorization URL (e.g. a vendor's own app id parameter). A default, not a guarantee: a sign-in or link request that carries a parameter of the same name wins. Naming a parameter the sign-in flow sets itself (state, client_id, redirect_uri, response_type, code_challenge, code_challenge_method, nonce, scope) is refused when the server starts. |
| **disableSignUp** | `boolean` | optional | When true this provider never creates a person: an identity bound to no account whose address matches no person is sent back to the sign-in page with error=signup_disabled, under every audience posture and whatever invitation is pending. An identity whose address matches an existing person follows the implicit account-linking rules, which this key does not change; an identity already bound to an account signs that person in. A provider entry never meets the audience gate, so this is the only stop on it creating people. |
| **linkByIdentity** | `boolean` | optional | Let a signed-in person link this provider's identity to their own account even when the identity carries another email address, or none (a placeholder). Only an explicit link from the person's own session binds; an implicit link through this provider is always refused, and it signs in only the person a binding names. Requires disableSignUp: true on the same entry (refused at start otherwise), and the provider is trusted automatically. Every other provider keeps the rule that a linked identity has the account's own address. |

### Nested Shape: `AuthConfig.emailAndPassword`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `true`) | Enable email/password auth |
| **disableSignUp** | `boolean` | optional | Disable new user registration via email/password |
| **requireEmailVerification** | `boolean` | optional | Require email verification before creating a session |
| **minPasswordLength** | `number` | optional | Minimum password length (default 8) |
| **maxPasswordLength** | `number` | optional | Maximum password length (default 128) |
| **resetPasswordTokenExpiresIn** | `number` | optional | Reset-password token TTL in seconds (default 3600) (unit per better-auth `emailAndPassword.resetPasswordTokenExpiresIn`) |
| **autoSignIn** | `boolean` | optional | Auto sign-in after sign-up (default true) |
| **revokeSessionsOnPasswordReset** | `never` | optional | [REMOVED] `emailAndPassword.revokeSessionsOnPasswordReset` was removed in @objectstack/spec 18 (ADR-0049 enforce-or-remove) — it could hold only one value: a completed password reset always ends every session the account holds, on every reset door, and no setting turns that off. Delete the key; nothing replaces it. |

### Nested Shape: `AuthConfig.emailVerification`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **sendOnSignUp** | `boolean` | optional | Automatically send verification email after sign-up |
| **sendOnSignIn** | `boolean` | optional | Send verification email on sign-in when not yet verified |
| **autoSignInAfterVerification** | `boolean` | optional | Auto sign-in the user after email verification |
| **expiresIn** | `number` | optional | Verification token TTL in seconds (default 3600) (unit per better-auth `emailVerification.expiresIn`) |

### Nested Shape: `AuthConfig.audience`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **posture** | `Enum<'invite_only' \| 'email_domain' \| 'open'>` | optional (default: `"invite_only"`) | Who may self-register: invite_only (default — operator acts only), email_domain (allowlisted email domains), or open (anyone). email_domain forces email verification on; open forces it on unless the deployment explicitly sets emailAndPassword.requireEmailVerification to false. |
| **allowedEmailDomains** | `string[]` | optional | Email domains admitted to self-register under posture email_domain (exact, case-insensitive match; subdomains need their own entries). Required non-empty for email_domain; refused under other postures. |
| **selfRegistrationPermissionSet** | `string` | optional | Name of the permission set granted to each self-registrant. Required when posture is email_domain or open; refused for invite_only. admin_full_access is refused. |

### Nested Shape: `AuthConfig.advanced`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **crossSubDomainCookies** | `{ enabled: boolean; additionalCookies?: string[]; domain?: string }` | optional | Share auth cookies across subdomains (critical for *.example.com multi-tenant) |
| **useSecureCookies** | `boolean` | optional | Force Secure flag on cookies |
| **disableCSRFCheck** | `boolean` | optional | ⚠ Disable CSRF check — security risk, use with caution |
| **cookiePrefix** | `string` | optional | Prefix for auth cookie names |

### Nested Shape: `AuthConfig.mutualTls`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `false`) | Enable mutual TLS authentication |
| **clientCertRequired** | `boolean` | optional (default: `false`) | Require client certificates for all connections |
| **trustedCAs** | `string[]` | ✅ | PEM-encoded CA certificates or file paths |
| **crlUrl** | `string` | optional | Certificate Revocation List (CRL) URL |
| **ocspUrl** | `string` | optional | Online Certificate Status Protocol (OCSP) URL |
| **certificateValidation** | `Enum<'strict' \| 'relaxed' \| 'none'>` | ✅ | Certificate validation strictness level |
| **allowedCNs** | `string[]` | optional | Allowed Common Names (CN) on client certificates |
| **allowedOUs** | `string[]` | optional | Allowed Organizational Units (OU) on client certificates |
| **pinning** | `{ enabled: boolean; pins: string[] }` | optional | Certificate pinning configuration |


---

## AuthPluginConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **organization** | `boolean` | optional (default: `true`) | Enable Organization/Teams support (frontend AuthProvider expects this enabled) |
| **twoFactor** | `boolean` | optional (default: `false`) | Enable 2FA |
| **passkeys** | `boolean` | optional (default: `false`) | Enable Passkey support |
| **passwordRejectBreached** | `boolean` | optional (default: `false`) | Reject passwords found in the Have I Been Pwned breach corpus (enables better-auth's haveibeenpwned plugin) |
| **magicLink** | `boolean` | optional (default: `false`) | Enable Magic Link login |
| **oidcProvider** | `boolean` | optional (default: `false`) | Enable the OpenID Connect provider plugin (acts as an OIDC IdP) |
| **dynamicClientRegistration** | `boolean` | optional | Allow unauthenticated RFC 7591 Dynamic Client Registration (default: follows OS_MCP_SERVER_ENABLED) |
| **deviceAuthorization** | `boolean` | optional (default: `false`) | Enable RFC 8628 Device Authorization Grant (CLI / TV-style login) |
| **admin** | `boolean` | optional | Enable the better-auth admin plugin: create-user, impersonation and the vendor admin routes (set-role, list-users, …). Ban/unban, unlock and set-password are served without it. Unset: forced on by effective SCIM (ADR-0134), otherwise off. An explicit false beside effective SCIM is a conflict refused at construction time. |
| **phoneNumber** | `boolean` | optional (default: `false`) | Enable phone-number sign-in (phone + password; OTP sign-in/reset when an SMS service is configured) |
| **scim** | `boolean` | optional | Enable the SCIM 2.0 provisioning surface. Unset: OS_SCIM_ENABLED decides (absent = off); an explicit value wins over the env var. Effective SCIM forces the admin plugin on when admin is unset; an explicit admin: false beside effective SCIM is refused at construction time. |
| **sso** | `boolean` | optional | Enable enterprise SSO (domain-routed OIDC/SAML sign-in). Unset: OS_SSO_ENABLED decides (absent = off); an explicit value wins over the env var. |
| **ssoDomainVerification** | `boolean` | optional | Enable DNS domain-verification for SSO providers (requires sso). Unset: OS_SSO_DOMAIN_VERIFICATION decides (absent = off); an explicit value wins over the env var. |


---

## AuthProviderConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Provider ID (github, google) |
| **clientId** | `string` | ✅ | OAuth Client ID |
| **clientSecret** | `string` | ✅ | OAuth Client Secret |
| **scope** | `string[]` | optional | Requested permissions |


---

## EmailAndPasswordConfig

Email and password authentication options forwarded to better-auth

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `true`) | Enable email/password auth |
| **disableSignUp** | `boolean` | optional | Disable new user registration via email/password |
| **requireEmailVerification** | `boolean` | optional | Require email verification before creating a session |
| **minPasswordLength** | `number` | optional | Minimum password length (default 8) |
| **maxPasswordLength** | `number` | optional | Maximum password length (default 128) |
| **resetPasswordTokenExpiresIn** | `number` | optional | Reset-password token TTL in seconds (default 3600) (unit per better-auth `emailAndPassword.resetPasswordTokenExpiresIn`) |
| **autoSignIn** | `boolean` | optional | Auto sign-in after sign-up (default true) |
| **revokeSessionsOnPasswordReset** | `never` | optional | [REMOVED] `emailAndPassword.revokeSessionsOnPasswordReset` was removed in @objectstack/spec 18 (ADR-0049 enforce-or-remove) — it could hold only one value: a completed password reset always ends every session the account holds, on every reset door, and no setting turns that off. Delete the key; nothing replaces it. |


---

## EmailVerificationConfig

Email verification options forwarded to better-auth

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **sendOnSignUp** | `boolean` | optional | Automatically send verification email after sign-up |
| **sendOnSignIn** | `boolean` | optional | Send verification email on sign-in when not yet verified |
| **autoSignInAfterVerification** | `boolean` | optional | Auto sign-in the user after email verification |
| **expiresIn** | `number` | optional | Verification token TTL in seconds (default 3600) (unit per better-auth `emailVerification.expiresIn`) |


---

## MutualTLSConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `false`) | Enable mutual TLS authentication |
| **clientCertRequired** | `boolean` | optional (default: `false`) | Require client certificates for all connections |
| **trustedCAs** | `string[]` | ✅ | PEM-encoded CA certificates or file paths |
| **crlUrl** | `string` | optional | Certificate Revocation List (CRL) URL |
| **ocspUrl** | `string` | optional | Online Certificate Status Protocol (OCSP) URL |
| **certificateValidation** | `Enum<'strict' \| 'relaxed' \| 'none'>` | ✅ | Certificate validation strictness level |
| **allowedCNs** | `string[]` | optional | Allowed Common Names (CN) on client certificates |
| **allowedOUs** | `string[]` | optional | Allowed Organizational Units (OU) on client certificates |
| **pinning** | `{ enabled: boolean; pins: string[] }` | optional | Certificate pinning configuration |

### Nested Shape: `MutualTLSConfig.pinning`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | ✅ | Enable certificate pinning |
| **pins** | `string[]` | ✅ | Pinned certificate hashes |


---

## OidcProviderConfig

OIDC / Generic OAuth2 provider configuration for enterprise SSO

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **providerId** | `string` | ✅ | Unique identifier for this provider (e.g., okta, azure-ad) |
| **name** | `string` | optional | Display name shown in the UI (defaults to providerId) |
| **discoveryUrl** | `string` | optional | OIDC discovery URL (.well-known/openid-configuration). When provided, authorizationUrl/tokenUrl/userInfoUrl are fetched automatically. |
| **issuer** | `string` | optional | Expected issuer identifier for token validation |
| **authorizationUrl** | `string` | optional | OAuth2 authorization endpoint (optional if discoveryUrl is set) |
| **tokenUrl** | `string` | optional | OAuth2 token endpoint (optional if discoveryUrl is set) |
| **userInfoUrl** | `string` | optional | OAuth2 userinfo endpoint (optional if discoveryUrl is set) |
| **clientId** | `string` | ✅ | OAuth2 client ID |
| **clientSecret** | `string` | ✅ | OAuth2 client secret |
| **scopes** | `string[]` | optional | Requested scopes (default: openid email profile) |
| **pkce** | `boolean` | optional | Enable PKCE (recommended for public clients) |
| **iconUrl** | `string` | optional | Absolute URL of the image drawn on this provider's sign-in button (e.g. an https: or data: URL of an SVG or square raster; drawn at 16 px). Served unchanged in the public auth config; when absent the button draws its default mark. The Console serves only https: or data: images here: its content security policy blocks a plain http: URL on another origin, and the button then draws its default mark. |
| **authorizationUrlParams** | `Record<string, string>` | optional | Extra query parameters added to this provider's authorization URL (e.g. a vendor's own app id parameter). A default, not a guarantee: a sign-in or link request that carries a parameter of the same name wins. Naming a parameter the sign-in flow sets itself (state, client_id, redirect_uri, response_type, code_challenge, code_challenge_method, nonce, scope) is refused when the server starts. |
| **disableSignUp** | `boolean` | optional | When true this provider never creates a person: an identity bound to no account whose address matches no person is sent back to the sign-in page with error=signup_disabled, under every audience posture and whatever invitation is pending. An identity whose address matches an existing person follows the implicit account-linking rules, which this key does not change; an identity already bound to an account signs that person in. A provider entry never meets the audience gate, so this is the only stop on it creating people. |
| **linkByIdentity** | `boolean` | optional | Let a signed-in person link this provider's identity to their own account even when the identity carries another email address, or none (a placeholder). Only an explicit link from the person's own session binds; an implicit link through this provider is always refused, and it signs in only the person a binding names. Requires disableSignUp: true on the same entry (refused at start otherwise), and the provider is trusted automatically. Every other provider keeps the rule that a linked identity has the account's own address. |


---

## OidcProvidersConfig

List of OIDC/OAuth2 providers for enterprise SSO. Product or enterprise packages can pass this directly or contribute it through auth:configure.

**Type:** `{ providerId: string; name?: string; discoveryUrl?: string; issuer?: string; … }[]`


---

## SocialProviderConfig

Social/OAuth provider map forwarded to better-auth socialProviders. Keys are provider ids (google, github, apple, …).

**Type:** `Record<string, { clientId: string; clientSecret: string; enabled?: boolean; scope?: string[] } & Record<string, any>>`


---

## TrustedAppScheme

A registered native-app URI scheme: lowercase, reverse-domain (two or more non-empty labels joined by single dots, the first starting with a letter), written bare (e.g. com.example.app)

**Type:** `string`


---

