# Identity schema — Identity Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

Identity & User Model Specification

Defines the standard user, account, and session data models for ObjectStack.
These schemas represent "who is logged in" and their associated data.

This is separate from authentication configuration (`auth.zod.ts`) which
defines "how to login".

> **Source:** `packages/spec/src/identity/identity.zod.ts`

## TypeScript Usage

```typescript
import { AccountSchema, UserSchema, VerificationTokenSchema } from '@objectstack/spec/identity';
import type { Account, User, VerificationToken } from '@objectstack/spec/identity';

// Validate data
const result = AccountSchema.parse(data);
```

---

## Account

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Unique account identifier |
| **userId** | `string` | ✅ | Associated user ID |
| **type** | `Enum<'oauth' \| 'oidc' \| 'email' \| 'credentials' \| 'saml' \| 'ldap'>` | ✅ | Account type |
| **provider** | `string` | ✅ | Provider name |
| **providerAccountId** | `string` | ✅ | Provider account ID |
| **refreshToken** | `string` | optional | OAuth refresh token |
| **accessToken** | `string` | optional | OAuth access token |
| **expiresAt** | `integer` | optional | Token expiry timestamp (Unix milliseconds) |
| **tokenType** | `string` | optional | OAuth token type |
| **scope** | `string` | optional | OAuth scope |
| **idToken** | `string` | optional | OAuth ID token |
| **sessionState** | `string` | optional | Session state |
| **createdAt** | `string` | ✅ | Account creation timestamp |
| **updatedAt** | `string` | ✅ | Last update timestamp |


---

## User

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Unique user identifier |
| **email** | `string` | ✅ | User email address |
| **emailVerified** | `boolean` | optional (default: `false`) | Whether email is verified |
| **name** | `string` | optional | User display name |
| **image** | `string \| null` | optional | Profile image URL |
| **createdAt** | `string` | ✅ | Account creation timestamp |
| **updatedAt** | `string` | ✅ | Last update timestamp |


---

## VerificationToken

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **identifier** | `string` | ✅ | Token identifier (email or phone) |
| **token** | `string` | ✅ | Verification token |
| **expires** | `string` | ✅ | Token expiry timestamp |
| **createdAt** | `string` | ✅ | Token creation timestamp |


---

