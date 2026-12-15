---
'@object-ui/auth': patch
---

Clause-②: no
Metadata-protocol: none

The console follows a leave of the active organization without a reload. A
metadata action that posts better-auth's `organization/leave`,
`organization/delete` or `organization/remove-member` over the data lane now
reports a possible move of the active organization, as `create`, `set-active`
and `accept-invitation` already did. The provider reads the session and the
organization list once: the list drops the row that went, and when the
session's own `activeOrganizationId` says the server holds no active
organization any more, the console drops its own too (the account footer, the
`X-Tenant-ID` stamp and the member row with it), exactly what the next full
load would show. A session answer without that field moves nothing.
