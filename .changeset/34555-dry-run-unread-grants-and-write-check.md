---
'@objectstack/spec': patch
'@objectstack/service-automation': patch
'@objectstack/plugin-audit': patch
'@objectstack/plugin-security': patch
---

feat(spec): `ISecurityService` declares `canWriteObject?`, and a flow dry run that cannot read the named user's grants says so

Clause-②: yes (widening)
Metadata-protocol: none

- **`ISecurityService.canWriteObject?(object, operation, context?, data?)`** (optional member, `@objectstack/spec/contracts`) is the write twin of `canReadObject?`: whether a caller may create or update records of an object at all. `@objectstack/plugin-security` already served it; the contract now says what `true`, `false` and an absent member mean. `true` means the checks the contract names did not refuse, never that the write will succeed. Its two callers, the flow dry run and the comment-thread resolution door, now read the contract's type. What each does when the member is absent is unchanged, and so is who may do what.
- **`IAutomationService.dryRun`** answers one message when it needs the named user's grants and they could not be read: "The named user's grants could not be read, so the dry run did not start." Before, a dry run given a `tenantId` said the user is not a member of the organization, and one of a flow naming `requiredPermissions` said the user is missing a capability, neither of which had been checked. The status (`'refused'`) and the code (`PERMISSION_DENIED`) are unchanged.
- **`@objectstack/plugin-audit`, `@objectstack/plugin-security`**: the comment-thread resolution door's gate type is now `ISecurityService['canWriteObject']`, the member plugin-security serves. Nothing callable changes.

Nothing to migrate.
