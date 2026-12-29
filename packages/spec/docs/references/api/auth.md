# Auth schema — API Protocol property reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

Authentication Service Protocol

Defines the standard API contracts for Identity, Session Management,
and Access Control.

> **Source:** `packages/spec/src/api/auth.zod.ts`

## TypeScript Usage

```typescript
import { AuthProvider, LoginRequestSchema, LoginType, MePermissionsAnonymousResponseSchema, MePermissionsAuthenticatedResponseSchema, MePermissionsResponseSchema, RefreshTokenRequestSchema, RegisterRequestSchema, SessionSchema, SessionResponseSchema, SessionUserSchema, UserProfileResponseSchema } from '@objectstack/spec/api';
import type { AuthProvider, LoginRequest, LoginType, MePermissionsAnonymousResponse, MePermissionsAuthenticatedResponse, MePermissionsResponse, RefreshTokenRequest, RegisterRequest, Session, SessionResponse, SessionUser, UserProfileResponse } from '@objectstack/spec/api';

// Validate data
const result = AuthProvider.parse(data);
```

---

## AuthProvider

### Allowed Values

* `local`
* `google`
* `github`
* `microsoft`
* `ldap`
* `saml`


---

## LoginRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `Enum<'email' \| 'username' \| 'phone' \| 'magic-link' \| 'social'>` | optional (default: `"email"`) | Login method |
| **email** | `string` | optional | Required for email/magic-link |
| **username** | `string` | optional | Required for username login |
| **password** | `string` | optional | Required for password login |
| **provider** | `string` | optional | Required for social (google, github) |
| **redirectTo** | `string` | optional | Redirect URL after successful login |


---

## LoginType

### Allowed Values

* `email`
* `username`
* `phone`
* `magic-link`
* `social`


---

## MePermissionsAnonymousResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **authenticated** | `false` | ✅ | No session: the caller is anonymous. |


---

## MePermissionsAuthenticatedResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **authenticated** | `true` | ✅ | A session was resolved for the caller. |
| **userId** | `string` | ✅ | The caller's user id. |
| **tenantId** | `string \| null` | ✅ | The caller's active organization id, or null when the session has none. |
| **positions** | `string[]` | ✅ | The security positions the caller holds (ADR-0068 D3): built-in identity names plus assigned positions, scope-resolved. |
| **permissionSets** | `string[]` | ✅ | The names of the permission sets resolved for the caller. |
| **objects** | `Record<string, { allowCreate?: boolean; allowRead?: boolean; allowEdit?: boolean; allowDelete?: boolean; … }>` | ✅ | The effective object permissions, keyed by object name — the map `current_user.can()` reads on the server, except that `allowTransfer` follows edit here: it reads true only where the entry grants edit. |
| **fields** | `Record<string, { readable: boolean; editable: boolean }>` | ✅ | The effective field permissions, keyed `object.field`. |
| **systemPermissions** | `string[]` | optional | The effective system capabilities (ADR-0066). Absent only on the degraded body, where it means unknown; an empty array means none. |
| **tabPermissions** | `Record<string, Enum<'visible' \| 'hidden' \| 'default_on' \| 'default_off'>>` | optional | The effective app tab visibilities, keyed by app name. Absent only on the degraded body. |
| **hasAnyQueue** | `boolean` | ✅ | Whether the caller's organization has at least one ownership queue: a declared queue the activation ledger has not switched off, or a `sys_queue` row of the organization. Resolved server-side through the ownership-queue service, so a member who may not read `sys_queue` still gets the answer; no names and no counts are disclosed. False when no ownership-queue service is registered, and on the closed body. |
| **objectsUsingQueues** | `string[]` | ✅ | The objects, by name, on which a queue filter is offered in the caller's organization: an active assignment rule of the organization or of an installed package routes the object's new records into a queue. An object whose records are only moved into a queue by hand, with no such rule, is not listed. Resolved server-side through the ownership-queue service and listed only for objects the caller may read, except on the degraded body, where no object permissions resolved and the list is not narrowed; no queue names and no counts are disclosed. Empty when `hasAnyQueue` is false, for a person outside every organization, for a caller with no active organization on a deployment that walls organizations apart (`isolated` or `group`; under `single` that caller is answered environment-wide), when the ownership-queue service is not registered or cannot answer, and on the closed body. Read once per session, so a rule that starts routing into a queue later shows here from the next read on. |
| **fileDownloadsRestricted** | `boolean` | optional | True when the caller's organization keeps people who only view a record from downloading its files. The console then asks `GET /storage/files/:fileId/url` before it offers a download, since the answer is each file's own. Absent when downloads are not restricted, and from the open edition, which offers no such restriction. Also true when the setting cannot be read. It tells the console what to draw; the server decides every download itself. |
| **watermarkedCopiesOffered** | `boolean` | optional | True when the caller's organization lets whoever may read a file download a watermarked copy of it, from `GET /storage/files/:fileId/watermarked`. Absent when it does not, when the setting cannot be read, and from the open edition, which makes no such copy. It tells the console what to draw; the server decides every download itself. |
| **hasSeveralCompanies** | `boolean` | optional | Whether the caller's organization has two or more business units of kind company, a unit that was switched off included. The console shows the company a record belongs to (`owning_company_id`) only when this is true. Resolved server-side; it says two or more and names none, and no access is allowed or refused by it. False for a caller who may not read `sys_business_unit` (not asked on the degraded body, where no object permissions resolved), for a person outside every organization, for a caller with no active organization on a deployment that walls organizations apart, when the units cannot be read, and on the closed body. Absent from a server older than the key: read absent as false. Read once per session, so a company added later shows from the next read on. |

### Nested Shape: `MePermissionsAuthenticatedResponse.objects[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **allowCreate** | `boolean` | optional (default: `false`) | Create permission |
| **allowRead** | `boolean` | optional (default: `false`) | Read permission |
| **allowEdit** | `boolean` | optional (default: `false`) | Edit permission. Requires read on the same entry (allowRead, viewAllRecords or modifyAllRecords): an object permission that edits a record also reads it. |
| **allowDelete** | `boolean` | optional (default: `false`) | Delete permission. Requires read on the same entry (allowRead, viewAllRecords or modifyAllRecords): an object permission that deletes a record also reads it. |
| **allowDeleteOwn** | `boolean` | optional | Delete, by id, a record the person owns (`owner_id`), with its own controlled_by_parent lines, into the recycle bin. No write depth, share or queue widens it; nothing without an owner column. Requires read on the same entry; implied by allowDelete and modifyAllRecords, and never implies allowDelete. A set bound to everyone may carry it. Refused on the '*' entry and on a guest binding. |
| **allowExport** | `boolean` | optional | User-level export axis over read (opt-in grant). true = export granted (still bounded by read); unset/false = no export. Merged most-permissively like the CRUD bits; NOT implied by viewAllRecords/modifyAllRecords. |
| **allowTransfer** | `boolean` | optional (default: `false`) | [RBAC-gated; ENFORCED via the insert/update owner_id guard] Change record ownership (assign/reassign/disown owner_id) |
| **allowRestore** | `never` | optional | [REMOVED] `objects.<object>.allowRestore` was removed in @objectstack/spec 17 (ADR-0049): the `restore` ObjectQL operation it claimed to gate did not exist then, so granting the bit delivered nothing. Delete the key. The operation now exists with the recycle bin (ADR-0148), and its grants are spelled `allowRestoreOwnDeleted` (restore the entries you deleted) and `manageRecycleBin` (restore any entry). Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand. |
| **allowPurge** | `never` | optional | [REMOVED] `objects.<object>.allowPurge` was removed in @objectstack/spec 17 (ADR-0049): the `purge` ObjectQL operation it claimed to gate did not exist then, so granting the bit delivered nothing (a compliance/GDPR erase the author believed was permission-locked was not). Delete the key. The operation now exists with the recycle bin (ADR-0148), and its grant is spelled `manageRecycleBin` (purge an entry, empty an object's entries, and the permanent delete). Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand. |
| **allowRestoreOwnDeleted** | `boolean` | optional | Recycle bin: restore the entries of this object the caller deleted. Bounded by read; implied by manageRecycleBin and modifyAllRecords, not by allowDelete. |
| **manageRecycleBin** | `boolean` | optional | Recycle bin administration on this object: restore any entry, not only your own, and purge (the permanent delete, purging one entry, emptying the object's entries). Bounded by read; implied by modifyAllRecords. |
| **viewAllRecords** | `boolean` | optional (default: `false`) | View All Data (Bypass Sharing): reads every record of the object. Casts no field vote: a field another permission set hides stays hidden; reading every field is viewAllFields. |
| **modifyAllRecords** | `boolean` | optional (default: `false`) | Modify All Data (Bypass Sharing) — bypasses sharing rules and ownership on the objects record sharing enforces on; on an object with NO owner field sharing abstains, so the platform created_by write floor still applies. Includes delete: an omitted allowDelete parses to true, and an explicit allowDelete: false beside it is refused. Casts no field vote: field rows (this set's and others') still hide or lock their fields; reading every field is viewAllFields. |
| **viewAllFields** | `boolean` | optional | View All Fields: a read vote on every field of this object, including fields added later. Casts no edit vote: edits come from the default or from explicit editable: true field rows. A field row of the same set beats it, so an own readable: false row keeps the field hidden for this set. Grants no object access and widens no record. Allowed on the '*' entry. |
| **readScope** | `Enum<'own' \| 'own_and_reports' \| 'unit' \| 'unit_and_below' \| 'company' \| 'org'>` | optional | [ADR-0057 D1] Read depth: own\|own_and_reports\|unit\|unit_and_below\|company\|org |
| **writeScope** | `Enum<'own' \| 'own_and_reports' \| 'unit' \| 'unit_and_below' \| 'company' \| 'org'>` | optional | [ADR-0057 D1] Write depth: own\|own_and_reports\|unit\|unit_and_below\|company\|org |
| **apiOperations** | `Enum<'get' \| 'list' \| 'create' \| 'update' \| 'delete' \| 'upsert' \| 'bulk' \| …>[]` | optional | Server-resolved effective API operations for this object. Present only when the object tightens exposure via apiMethods; absent = default-allow. The frontend renders this effective set, never the raw whitelist. Vocabulary is the EFFECTIVE ApiOperation set (six primitives + eight derived verbs), not the authored six-value ApiMethod enum. |

### Nested Shape: `MePermissionsAuthenticatedResponse.fields[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **readable** | `boolean` | ✅ | The caller may read the field. |
| **editable** | `boolean` | ✅ | The caller may edit the field on some row (a row-conditioned entry is reported as its lock). |


---

## MePermissionsResponse

### Union Options

This schema accepts one of the following structures:

#### Option 1

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **authenticated** | `false` | ✅ | No session: the caller is anonymous. |

---

#### Option 2

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **authenticated** | `true` | ✅ | A session was resolved for the caller. |
| **userId** | `string` | ✅ | The caller's user id. |
| **tenantId** | `string \| null` | ✅ | The caller's active organization id, or null when the session has none. |
| **positions** | `string[]` | ✅ | The security positions the caller holds (ADR-0068 D3): built-in identity names plus assigned positions, scope-resolved. |
| **permissionSets** | `string[]` | ✅ | The names of the permission sets resolved for the caller. |
| **objects** | `Record<string, { allowCreate?: boolean; allowRead?: boolean; allowEdit?: boolean; allowDelete?: boolean; … }>` | ✅ | The effective object permissions, keyed by object name — the map `current_user.can()` reads on the server, except that `allowTransfer` follows edit here: it reads true only where the entry grants edit. |
| **fields** | `Record<string, { readable: boolean; editable: boolean }>` | ✅ | The effective field permissions, keyed `object.field`. |
| **systemPermissions** | `string[]` | optional | The effective system capabilities (ADR-0066). Absent only on the degraded body, where it means unknown; an empty array means none. |
| **tabPermissions** | `Record<string, Enum<'visible' \| 'hidden' \| 'default_on' \| 'default_off'>>` | optional | The effective app tab visibilities, keyed by app name. Absent only on the degraded body. |
| **hasAnyQueue** | `boolean` | ✅ | Whether the caller's organization has at least one ownership queue: a declared queue the activation ledger has not switched off, or a `sys_queue` row of the organization. Resolved server-side through the ownership-queue service, so a member who may not read `sys_queue` still gets the answer; no names and no counts are disclosed. False when no ownership-queue service is registered, and on the closed body. |
| **objectsUsingQueues** | `string[]` | ✅ | The objects, by name, on which a queue filter is offered in the caller's organization: an active assignment rule of the organization or of an installed package routes the object's new records into a queue. An object whose records are only moved into a queue by hand, with no such rule, is not listed. Resolved server-side through the ownership-queue service and listed only for objects the caller may read, except on the degraded body, where no object permissions resolved and the list is not narrowed; no queue names and no counts are disclosed. Empty when `hasAnyQueue` is false, for a person outside every organization, for a caller with no active organization on a deployment that walls organizations apart (`isolated` or `group`; under `single` that caller is answered environment-wide), when the ownership-queue service is not registered or cannot answer, and on the closed body. Read once per session, so a rule that starts routing into a queue later shows here from the next read on. |
| **fileDownloadsRestricted** | `boolean` | optional | True when the caller's organization keeps people who only view a record from downloading its files. The console then asks `GET /storage/files/:fileId/url` before it offers a download, since the answer is each file's own. Absent when downloads are not restricted, and from the open edition, which offers no such restriction. Also true when the setting cannot be read. It tells the console what to draw; the server decides every download itself. |
| **watermarkedCopiesOffered** | `boolean` | optional | True when the caller's organization lets whoever may read a file download a watermarked copy of it, from `GET /storage/files/:fileId/watermarked`. Absent when it does not, when the setting cannot be read, and from the open edition, which makes no such copy. It tells the console what to draw; the server decides every download itself. |
| **hasSeveralCompanies** | `boolean` | optional | Whether the caller's organization has two or more business units of kind company, a unit that was switched off included. The console shows the company a record belongs to (`owning_company_id`) only when this is true. Resolved server-side; it says two or more and names none, and no access is allowed or refused by it. False for a caller who may not read `sys_business_unit` (not asked on the degraded body, where no object permissions resolved), for a person outside every organization, for a caller with no active organization on a deployment that walls organizations apart, when the units cannot be read, and on the closed body. Absent from a server older than the key: read absent as false. Read once per session, so a company added later shows from the next read on. |

### Nested Shape: `MePermissionsResponse[authenticated=true].objects[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **allowCreate** | `boolean` | optional (default: `false`) | Create permission |
| **allowRead** | `boolean` | optional (default: `false`) | Read permission |
| **allowEdit** | `boolean` | optional (default: `false`) | Edit permission. Requires read on the same entry (allowRead, viewAllRecords or modifyAllRecords): an object permission that edits a record also reads it. |
| **allowDelete** | `boolean` | optional (default: `false`) | Delete permission. Requires read on the same entry (allowRead, viewAllRecords or modifyAllRecords): an object permission that deletes a record also reads it. |
| **allowDeleteOwn** | `boolean` | optional | Delete, by id, a record the person owns (`owner_id`), with its own controlled_by_parent lines, into the recycle bin. No write depth, share or queue widens it; nothing without an owner column. Requires read on the same entry; implied by allowDelete and modifyAllRecords, and never implies allowDelete. A set bound to everyone may carry it. Refused on the '*' entry and on a guest binding. |
| **allowExport** | `boolean` | optional | User-level export axis over read (opt-in grant). true = export granted (still bounded by read); unset/false = no export. Merged most-permissively like the CRUD bits; NOT implied by viewAllRecords/modifyAllRecords. |
| **allowTransfer** | `boolean` | optional (default: `false`) | [RBAC-gated; ENFORCED via the insert/update owner_id guard] Change record ownership (assign/reassign/disown owner_id) |
| **allowRestore** | `never` | optional | [REMOVED] `objects.<object>.allowRestore` was removed in @objectstack/spec 17 (ADR-0049): the `restore` ObjectQL operation it claimed to gate did not exist then, so granting the bit delivered nothing. Delete the key. The operation now exists with the recycle bin (ADR-0148), and its grants are spelled `allowRestoreOwnDeleted` (restore the entries you deleted) and `manageRecycleBin` (restore any entry). Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand. |
| **allowPurge** | `never` | optional | [REMOVED] `objects.<object>.allowPurge` was removed in @objectstack/spec 17 (ADR-0049): the `purge` ObjectQL operation it claimed to gate did not exist then, so granting the bit delivered nothing (a compliance/GDPR erase the author believed was permission-locked was not). Delete the key. The operation now exists with the recycle bin (ADR-0148), and its grant is spelled `manageRecycleBin` (purge an entry, empty an object's entries, and the permanent delete). Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand. |
| **allowRestoreOwnDeleted** | `boolean` | optional | Recycle bin: restore the entries of this object the caller deleted. Bounded by read; implied by manageRecycleBin and modifyAllRecords, not by allowDelete. |
| **manageRecycleBin** | `boolean` | optional | Recycle bin administration on this object: restore any entry, not only your own, and purge (the permanent delete, purging one entry, emptying the object's entries). Bounded by read; implied by modifyAllRecords. |
| **viewAllRecords** | `boolean` | optional (default: `false`) | View All Data (Bypass Sharing): reads every record of the object. Casts no field vote: a field another permission set hides stays hidden; reading every field is viewAllFields. |
| **modifyAllRecords** | `boolean` | optional (default: `false`) | Modify All Data (Bypass Sharing) — bypasses sharing rules and ownership on the objects record sharing enforces on; on an object with NO owner field sharing abstains, so the platform created_by write floor still applies. Includes delete: an omitted allowDelete parses to true, and an explicit allowDelete: false beside it is refused. Casts no field vote: field rows (this set's and others') still hide or lock their fields; reading every field is viewAllFields. |
| **viewAllFields** | `boolean` | optional | View All Fields: a read vote on every field of this object, including fields added later. Casts no edit vote: edits come from the default or from explicit editable: true field rows. A field row of the same set beats it, so an own readable: false row keeps the field hidden for this set. Grants no object access and widens no record. Allowed on the '*' entry. |
| **readScope** | `Enum<'own' \| 'own_and_reports' \| 'unit' \| 'unit_and_below' \| 'company' \| 'org'>` | optional | [ADR-0057 D1] Read depth: own\|own_and_reports\|unit\|unit_and_below\|company\|org |
| **writeScope** | `Enum<'own' \| 'own_and_reports' \| 'unit' \| 'unit_and_below' \| 'company' \| 'org'>` | optional | [ADR-0057 D1] Write depth: own\|own_and_reports\|unit\|unit_and_below\|company\|org |
| **apiOperations** | `Enum<'get' \| 'list' \| 'create' \| 'update' \| 'delete' \| 'upsert' \| 'bulk' \| …>[]` | optional | Server-resolved effective API operations for this object. Present only when the object tightens exposure via apiMethods; absent = default-allow. The frontend renders this effective set, never the raw whitelist. Vocabulary is the EFFECTIVE ApiOperation set (six primitives + eight derived verbs), not the authored six-value ApiMethod enum. |

### Nested Shape: `MePermissionsResponse[authenticated=true].fields[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **readable** | `boolean` | ✅ | The caller may read the field. |
| **editable** | `boolean` | ✅ | The caller may edit the field on some row (a row-conditioned entry is reported as its lock). |

---


---

## RefreshTokenRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **refreshToken** | `string` | ✅ | Refresh token |


---

## RegisterRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **email** | `string` | ✅ |  |
| **password** | `string` | ✅ |  |
| **name** | `string` | ✅ |  |
| **image** | `string` | optional |  |
| **invitationId** | `string` | optional | The id of the invitation this sign-up presents: the last path segment of its /accept-invitation/ link. Under the invite_only audience posture a sign-up is admitted only by the invitation it presents, pending, unexpired and addressed to this email; an address alone is refused SELF_REGISTRATION_CLOSED. The first account of a new deployment needs none, and the other postures do not read it. |


---

## Session

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ |  |
| **expiresAt** | `string` | ✅ |  |
| **token** | `string` | optional |  |
| **ipAddress** | `string` | optional |  |
| **userAgent** | `string` | optional |  |
| **userId** | `string` | ✅ |  |
| **screenWatermark** | `{ name?: string; account: string }` | optional | What the console draws over every signed-in page. Present on `GET /auth/get-session` only while the organization has the screen watermark on, on an edition that offers it. In an impersonation session it names the administrator who started it. |

### Nested Shape: `Session.screenWatermark`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | optional | The name of the person at the keyboard; absent when they have none beside the account. |
| **account** | `string` | ✅ | Their email; else their phone number, its middle digits starred; else the last characters of their user id. |


---

## SessionResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Operation success status |
| **error** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }` | optional | Error details if success is false |
| **meta** | `{ timestamp: string; duration?: integer; requestId?: string; traceId?: string }` | optional | Response metadata |
| **data** | `{ session: object; user: object; token?: string }` | ✅ |  |

### Nested Shape: `SessionResponse.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages) |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `any` | optional | Additional error context (e.g. field validation errors) |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `SessionResponse.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ |  |
| **duration** | `integer` | optional | Server-side processing duration in milliseconds |
| **requestId** | `string` | optional |  |
| **traceId** | `string` | optional |  |

### Nested Shape: `SessionResponse.data`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **session** | `{ id: string; expiresAt: string; token?: string; ipAddress?: string; … }` | ✅ | Active Session Info |
| **user** | `{ id: string; email: string; emailVerified?: boolean; name: string; … }` | ✅ | Current User Details |
| **token** | `string` | optional | Bearer token if not using cookies |


---

## SessionUser

### Properties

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

## UserProfileResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Operation success status |
| **error** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }` | optional | Error details if success is false |
| **meta** | `{ timestamp: string; duration?: integer; requestId?: string; traceId?: string }` | optional | Response metadata |
| **data** | `{ id: string; email: string; emailVerified?: boolean; name: string; … }` | ✅ |  |

### Nested Shape: `UserProfileResponse.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages) |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `any` | optional | Additional error context (e.g. field validation errors) |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `UserProfileResponse.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ |  |
| **duration** | `integer` | optional | Server-side processing duration in milliseconds |
| **requestId** | `string` | optional |  |
| **traceId** | `string` | optional |  |

### Nested Shape: `UserProfileResponse.data`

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

