# Scim schema — Identity Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

## SCIM 2.0 Protocol Implementation

System for Cross-domain Identity Management (SCIM) 2.0 specification
implementation for ObjectStack.

### Overview

SCIM 2.0 is an HTTP-based protocol for managing user and group identities
across domains. It provides a standardized REST API for user provisioning,
de-provisioning, and synchronization.

### Use Cases

1. **Enterprise SSO Integration**
   - Integrate with Okta, Azure AD, OneLogin
   - Automatic user provisioning from corporate directory
   - Just-in-Time (JIT) user creation on first login

2. **User Lifecycle Management**
   - Automatically create users when they join organization
   - Update user attributes when they change roles
   - Deactivate users when they leave organization

3. **Group/Department Synchronization**
   - Sync organizational structure from AD/LDAP
   - Maintain group memberships automatically
   - Map corporate roles to application permissions

4. **Compliance & Audit**
   - Maintain accurate user directory
   - Track all identity changes
   - Meet SOX/HIPAA requirements for user management

### Specification References

- **RFC 7643**: SCIM Core Schema
- **RFC 7644**: SCIM Protocol
- **RFC 7642**: SCIM Requirements

### Industry Implementations

- **Okta**: Leading SCIM provider
- **Azure AD**: Microsoft's identity platform
- **OneLogin**: Enterprise SSO provider
- **Google Workspace**: Google's identity management

See also: https://datatracker.ietf.org/doc/html/rfc7643

See also: https://datatracker.ietf.org/doc/html/rfc7644

> **Source:** `packages/spec/src/identity/scim.zod.ts`

## TypeScript Usage

```typescript
import { SCIMAddressSchema, SCIMBulkOperationSchema, SCIMBulkRequestSchema, SCIMBulkResponseSchema, SCIMBulkResponseOperationSchema, SCIMEmailSchema, SCIMEnterpriseUserSchema, SCIMErrorSchema, SCIMGroupSchema, SCIMGroupReferenceSchema, SCIMListResponseSchema, SCIMMemberReferenceSchema, SCIMMetaSchema, SCIMNameSchema, SCIMPatchOperationSchema, SCIMPatchRequestSchema, SCIMPhoneNumberSchema, SCIMUserSchema } from '@objectstack/spec/identity';
import type { SCIMAddress, SCIMBulkOperation, SCIMBulkRequest, SCIMBulkResponse, SCIMBulkResponseOperation, SCIMEmail, SCIMEnterpriseUser, SCIMError, SCIMGroup, SCIMGroupReference, SCIMListResponse, SCIMMemberReference, SCIMMeta, SCIMName, SCIMPatchOperation, SCIMPatchRequest, SCIMPhoneNumber, SCIMUser } from '@objectstack/spec/identity';

// Validate data
const result = SCIMAddressSchema.parse(data);
```

---

## SCIMAddress

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **formatted** | `string` | optional | Formatted address |
| **streetAddress** | `string` | optional | Street address |
| **locality** | `string` | optional | City/Locality |
| **region** | `string` | optional | State/Region |
| **postalCode** | `string` | optional | Postal code |
| **country** | `string` | optional | Country |
| **type** | `Enum<'work' \| 'home' \| 'other'>` | optional | Address type |
| **primary** | `boolean` | optional (default: `false`) | Primary address indicator |


---

## SCIMBulkOperation

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **method** | `Enum<'POST' \| 'PUT' \| 'PATCH' \| 'DELETE'>` | ✅ | HTTP method for the bulk operation |
| **path** | `string` | ✅ | Resource endpoint path (e.g. /Users, /Groups/`{id}`) |
| **bulkId** | `string` | optional | Client-assigned ID for cross-referencing between operations |
| **data** | `Record<string, any>` | optional | Request body for POST/PUT/PATCH operations |
| **version** | `string` | optional | ETag for optimistic concurrency control |


---

## SCIMBulkRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **schemas** | `'urn:ietf:params:scim:api:messages:2.0:BulkRequest'[]` | optional (default: `["urn:ietf:params:scim:api:messages:2.0:BulkRequest"]`) | SCIM schema URIs (BulkRequest) |
| **operations** | `{ method: Enum<'POST' \| 'PUT' \| 'PATCH' \| 'DELETE'>; path: string; bulkId?: string; data?: Record<string, any>; … }[]` | ✅ | Bulk operations to execute (minimum 1) |
| **failOnErrors** | `integer` | optional | Stop processing after this many errors |

### Nested Shape: `SCIMBulkRequest.operations[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **method** | `Enum<'POST' \| 'PUT' \| 'PATCH' \| 'DELETE'>` | ✅ | HTTP method for the bulk operation |
| **path** | `string` | ✅ | Resource endpoint path (e.g. /Users, /Groups/`{id}`) |
| **bulkId** | `string` | optional | Client-assigned ID for cross-referencing between operations |
| **data** | `Record<string, any>` | optional | Request body for POST/PUT/PATCH operations |
| **version** | `string` | optional | ETag for optimistic concurrency control |


---

## SCIMBulkResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **schemas** | `'urn:ietf:params:scim:api:messages:2.0:BulkResponse'[]` | optional (default: `["urn:ietf:params:scim:api:messages:2.0:BulkResponse"]`) | SCIM schema URIs (BulkResponse) |
| **operations** | `{ method: Enum<'POST' \| 'PUT' \| 'PATCH' \| 'DELETE'>; bulkId?: string; location?: string; status: string; … }[]` | ✅ | Results for each bulk operation |

### Nested Shape: `SCIMBulkResponse.operations[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **method** | `Enum<'POST' \| 'PUT' \| 'PATCH' \| 'DELETE'>` | ✅ | HTTP method that was executed |
| **bulkId** | `string` | optional | Client-assigned bulk operation ID |
| **location** | `string` | optional | URL of the created or modified resource |
| **status** | `string` | ✅ | HTTP status code as string (e.g. "201", "400") |
| **response** | `any` | optional | Response body (typically present for errors) |


---

## SCIMBulkResponseOperation

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **method** | `Enum<'POST' \| 'PUT' \| 'PATCH' \| 'DELETE'>` | ✅ | HTTP method that was executed |
| **bulkId** | `string` | optional | Client-assigned bulk operation ID |
| **location** | `string` | optional | URL of the created or modified resource |
| **status** | `string` | ✅ | HTTP status code as string (e.g. "201", "400") |
| **response** | `any` | optional | Response body (typically present for errors) |


---

## SCIMEmail

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **value** | `string` | ✅ | Email address |
| **type** | `Enum<'work' \| 'home' \| 'other'>` | optional | Email type |
| **display** | `string` | optional | Display label |
| **primary** | `boolean` | optional (default: `false`) | Primary email indicator |


---

## SCIMEnterpriseUser

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **employeeNumber** | `string` | optional | Employee number |
| **costCenter** | `string` | optional | Cost center |
| **organization** | `string` | optional | Organization |
| **division** | `string` | optional | Division |
| **department** | `string` | optional | Department |
| **manager** | `{ value: string; $ref?: string; displayName?: string }` | optional | Manager reference |

### Nested Shape: `SCIMEnterpriseUser.manager`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **value** | `string` | ✅ | Manager ID |
| **$ref** | `string` | optional | Manager URI |
| **displayName** | `string` | optional | Manager name |


---

## SCIMError

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **schemas** | `string[]` | optional (default: `["urn:ietf:params:scim:api:messages:2.0:Error"]`) | SCIM schema URIs |
| **status** | `integer` | ✅ | HTTP status code |
| **scimType** | `Enum<'invalidFilter' \| 'tooMany' \| 'uniqueness' \| 'mutability' \| 'invalidSyntax' \| 'invalidPath' \| 'noTarget' \| 'invalidValue' \| 'invalidVers' \| 'sensitive'>` | optional | SCIM error type |
| **detail** | `string` | optional | Error detail message |


---

## SCIMGroup

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **schemas** | `string[]` | optional (default: `["urn:ietf:params:scim:schemas:core:2.0:Group"]`) | SCIM schema URIs (must include Group schema) |
| **id** | `string` | optional | Unique resource identifier |
| **externalId** | `string` | optional | External identifier from client system |
| **displayName** | `string` | ✅ | Group display name (REQUIRED) |
| **members** | `{ value: string; $ref?: string; type?: Enum<'User' \| 'Group'>; display?: string }[]` | optional | Group members |
| **meta** | `{ resourceType?: string; created?: string; lastModified?: string; location?: string; … }` | optional | Resource metadata |

### Nested Shape: `SCIMGroup.members[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **value** | `string` | ✅ | Member ID |
| **$ref** | `string` | optional | URI reference to the member |
| **type** | `Enum<'User' \| 'Group'>` | optional | Member type |
| **display** | `string` | optional | Member display name |

### Nested Shape: `SCIMGroup.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **resourceType** | `string` | optional | Resource type |
| **created** | `string` | optional | Creation timestamp |
| **lastModified** | `string` | optional | Last modification timestamp |
| **location** | `string` | optional | Resource location URI |
| **version** | `string` | optional | Entity tag (ETag) for concurrency control |


---

## SCIMGroupReference

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **value** | `string` | ✅ | Group ID |
| **$ref** | `string` | optional | URI reference to the group |
| **display** | `string` | optional | Group display name |
| **type** | `Enum<'direct' \| 'indirect'>` | optional | Membership type |


---

## SCIMListResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **schemas** | `string[]` | optional (default: `["urn:ietf:params:scim:api:messages:2.0:ListResponse"]`) | SCIM schema URIs |
| **totalResults** | `integer` | ✅ | Total results count |
| **Resources** | `({ schemas?: string[]; id?: string; externalId?: string; userName: string; … } \| { schemas?: string[]; id?: string; externalId?: string; displayName: string; … } \| Record<string, any>)[]` | ✅ | Resources array (Users, Groups, or custom resources) |
| **startIndex** | `integer` | optional | Start index (1-based) |
| **itemsPerPage** | `integer` | optional | Items per page |

### Nested Shape: `SCIMListResponse.Resources[number][option 1]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **schemas** | `string[]` | optional (default: `["urn:ietf:params:scim:schemas:core:2.0:User"]`) | SCIM schema URIs (must include User schema) |
| **id** | `string` | optional | Unique resource identifier |
| **externalId** | `string` | optional | External identifier from client system |
| **userName** | `string` | ✅ | Unique username (REQUIRED) |
| **name** | `{ formatted?: string; familyName?: string; givenName?: string; middleName?: string; … }` | optional | Structured name components |
| **displayName** | `string` | optional | Display name for UI |
| **nickName** | `string` | optional | Nickname |
| **profileUrl** | `string` | optional | Profile page URL |
| **title** | `string` | optional | Job title |
| **userType** | `string` | optional | User type (employee, contractor) |
| **preferredLanguage** | `string` | optional | Preferred language (ISO 639-1) |
| **locale** | `string` | optional | Locale (e.g., en-US) |
| **timezone** | `string` | optional | Timezone |
| **active** | `boolean` | optional (default: `true`) | Account active status |
| **password** | `string` | optional | Password (write-only) |
| **emails** | `{ value: string; type?: Enum<'work' \| 'home' \| 'other'>; display?: string; primary?: boolean }[]` | optional | Email addresses |
| **phoneNumbers** | `{ value: string; type?: Enum<'work' \| 'home' \| 'mobile' \| 'fax' \| 'pager' \| 'other'>; display?: string; primary?: boolean }[]` | optional | Phone numbers |
| **ims** | `{ value: string; type?: string; primary?: boolean }[]` | optional | IM addresses |
| **photos** | `{ value: string; type?: Enum<'photo' \| 'thumbnail'>; primary?: boolean }[]` | optional | Photo URLs |
| **addresses** | `{ formatted?: string; streetAddress?: string; locality?: string; region?: string; … }[]` | optional | Physical addresses |
| **groups** | `{ value: string; $ref?: string; display?: string; type?: Enum<'direct' \| 'indirect'> }[]` | optional | Group memberships |
| **entitlements** | `{ value: string; type?: string; primary?: boolean }[]` | optional | Entitlements |
| **roles** | `{ value: string; type?: string; primary?: boolean }[]` | optional | Roles |
| **x509Certificates** | `{ value: string; type?: string; primary?: boolean }[]` | optional | X509 certificates |
| **meta** | `{ resourceType?: string; created?: string; lastModified?: string; location?: string; … }` | optional | Resource metadata |
| **urn:ietf:params:scim:schemas:extension:enterprise:2.0:User** | `{ employeeNumber?: string; costCenter?: string; organization?: string; division?: string; … }` | optional | Enterprise user attributes |

### Nested Shape: `SCIMListResponse.Resources[number][option 2]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **schemas** | `string[]` | optional (default: `["urn:ietf:params:scim:schemas:core:2.0:Group"]`) | SCIM schema URIs (must include Group schema) |
| **id** | `string` | optional | Unique resource identifier |
| **externalId** | `string` | optional | External identifier from client system |
| **displayName** | `string` | ✅ | Group display name (REQUIRED) |
| **members** | `{ value: string; $ref?: string; type?: Enum<'User' \| 'Group'>; display?: string }[]` | optional | Group members |
| **meta** | `{ resourceType?: string; created?: string; lastModified?: string; location?: string; … }` | optional | Resource metadata |


---

## SCIMMemberReference

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **value** | `string` | ✅ | Member ID |
| **$ref** | `string` | optional | URI reference to the member |
| **type** | `Enum<'User' \| 'Group'>` | optional | Member type |
| **display** | `string` | optional | Member display name |


---

## SCIMMeta

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **resourceType** | `string` | optional | Resource type |
| **created** | `string` | optional | Creation timestamp |
| **lastModified** | `string` | optional | Last modification timestamp |
| **location** | `string` | optional | Resource location URI |
| **version** | `string` | optional | Entity tag (ETag) for concurrency control |


---

## SCIMName

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **formatted** | `string` | optional | Formatted full name |
| **familyName** | `string` | optional | Family name (last name) |
| **givenName** | `string` | optional | Given name (first name) |
| **middleName** | `string` | optional | Middle name |
| **honorificPrefix** | `string` | optional | Honorific prefix (Mr., Ms., Dr.) |
| **honorificSuffix** | `string` | optional | Honorific suffix (Jr., Sr.) |


---

## SCIMPatchOperation

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **op** | `Enum<'add' \| 'remove' \| 'replace'>` | ✅ | Operation type |
| **path** | `string` | optional | Attribute path (optional for add) |
| **value** | `any` | optional | Value to set |


---

## SCIMPatchRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **schemas** | `string[]` | optional (default: `["urn:ietf:params:scim:api:messages:2.0:PatchOp"]`) | SCIM schema URIs |
| **Operations** | `{ op: Enum<'add' \| 'remove' \| 'replace'>; path?: string; value?: any }[]` | ✅ | Patch operations |

### Nested Shape: `SCIMPatchRequest.Operations[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **op** | `Enum<'add' \| 'remove' \| 'replace'>` | ✅ | Operation type |
| **path** | `string` | optional | Attribute path (optional for add) |
| **value** | `any` | optional | Value to set |


---

## SCIMPhoneNumber

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **value** | `string` | ✅ | Phone number |
| **type** | `Enum<'work' \| 'home' \| 'mobile' \| 'fax' \| 'pager' \| 'other'>` | optional | Phone number type |
| **display** | `string` | optional | Display label |
| **primary** | `boolean` | optional (default: `false`) | Primary phone indicator |


---

## SCIMUser

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **schemas** | `string[]` | optional (default: `["urn:ietf:params:scim:schemas:core:2.0:User"]`) | SCIM schema URIs (must include User schema) |
| **id** | `string` | optional | Unique resource identifier |
| **externalId** | `string` | optional | External identifier from client system |
| **userName** | `string` | ✅ | Unique username (REQUIRED) |
| **name** | `{ formatted?: string; familyName?: string; givenName?: string; middleName?: string; … }` | optional | Structured name components |
| **displayName** | `string` | optional | Display name for UI |
| **nickName** | `string` | optional | Nickname |
| **profileUrl** | `string` | optional | Profile page URL |
| **title** | `string` | optional | Job title |
| **userType** | `string` | optional | User type (employee, contractor) |
| **preferredLanguage** | `string` | optional | Preferred language (ISO 639-1) |
| **locale** | `string` | optional | Locale (e.g., en-US) |
| **timezone** | `string` | optional | Timezone |
| **active** | `boolean` | optional (default: `true`) | Account active status |
| **password** | `string` | optional | Password (write-only) |
| **emails** | `{ value: string; type?: Enum<'work' \| 'home' \| 'other'>; display?: string; primary?: boolean }[]` | optional | Email addresses |
| **phoneNumbers** | `{ value: string; type?: Enum<'work' \| 'home' \| 'mobile' \| 'fax' \| 'pager' \| 'other'>; display?: string; primary?: boolean }[]` | optional | Phone numbers |
| **ims** | `{ value: string; type?: string; primary?: boolean }[]` | optional | IM addresses |
| **photos** | `{ value: string; type?: Enum<'photo' \| 'thumbnail'>; primary?: boolean }[]` | optional | Photo URLs |
| **addresses** | `{ formatted?: string; streetAddress?: string; locality?: string; region?: string; … }[]` | optional | Physical addresses |
| **groups** | `{ value: string; $ref?: string; display?: string; type?: Enum<'direct' \| 'indirect'> }[]` | optional | Group memberships |
| **entitlements** | `{ value: string; type?: string; primary?: boolean }[]` | optional | Entitlements |
| **roles** | `{ value: string; type?: string; primary?: boolean }[]` | optional | Roles |
| **x509Certificates** | `{ value: string; type?: string; primary?: boolean }[]` | optional | X509 certificates |
| **meta** | `{ resourceType?: string; created?: string; lastModified?: string; location?: string; … }` | optional | Resource metadata |
| **urn:ietf:params:scim:schemas:extension:enterprise:2.0:User** | `{ employeeNumber?: string; costCenter?: string; organization?: string; division?: string; … }` | optional | Enterprise user attributes |

### Nested Shape: `SCIMUser.name`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **formatted** | `string` | optional | Formatted full name |
| **familyName** | `string` | optional | Family name (last name) |
| **givenName** | `string` | optional | Given name (first name) |
| **middleName** | `string` | optional | Middle name |
| **honorificPrefix** | `string` | optional | Honorific prefix (Mr., Ms., Dr.) |
| **honorificSuffix** | `string` | optional | Honorific suffix (Jr., Sr.) |

### Nested Shape: `SCIMUser.emails[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **value** | `string` | ✅ | Email address |
| **type** | `Enum<'work' \| 'home' \| 'other'>` | optional | Email type |
| **display** | `string` | optional | Display label |
| **primary** | `boolean` | optional (default: `false`) | Primary email indicator |

### Nested Shape: `SCIMUser.phoneNumbers[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **value** | `string` | ✅ | Phone number |
| **type** | `Enum<'work' \| 'home' \| 'mobile' \| 'fax' \| 'pager' \| 'other'>` | optional | Phone number type |
| **display** | `string` | optional | Display label |
| **primary** | `boolean` | optional (default: `false`) | Primary phone indicator |

### Nested Shape: `SCIMUser.addresses[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **formatted** | `string` | optional | Formatted address |
| **streetAddress** | `string` | optional | Street address |
| **locality** | `string` | optional | City/Locality |
| **region** | `string` | optional | State/Region |
| **postalCode** | `string` | optional | Postal code |
| **country** | `string` | optional | Country |
| **type** | `Enum<'work' \| 'home' \| 'other'>` | optional | Address type |
| **primary** | `boolean` | optional (default: `false`) | Primary address indicator |

### Nested Shape: `SCIMUser.groups[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **value** | `string` | ✅ | Group ID |
| **$ref** | `string` | optional | URI reference to the group |
| **display** | `string` | optional | Group display name |
| **type** | `Enum<'direct' \| 'indirect'>` | optional | Membership type |

### Nested Shape: `SCIMUser.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **resourceType** | `string` | optional | Resource type |
| **created** | `string` | optional | Creation timestamp |
| **lastModified** | `string` | optional | Last modification timestamp |
| **location** | `string` | optional | Resource location URI |
| **version** | `string` | optional | Entity tag (ETag) for concurrency control |

### Nested Shape: `SCIMUser.urn:ietf:params:scim:schemas:extension:enterprise:2.0:User`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **employeeNumber** | `string` | optional | Employee number |
| **costCenter** | `string` | optional | Cost center |
| **organization** | `string` | optional | Organization |
| **division** | `string` | optional | Division |
| **department** | `string` | optional | Department |
| **manager** | `{ value: string; $ref?: string; displayName?: string }` | optional | Manager reference |


---

