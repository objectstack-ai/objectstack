---
'@objectstack/spec': minor
'@objectstack/core': patch
'@objectstack/lint': patch
'@objectstack/cli': patch
'@objectstack/verify': patch
'@objectstack/metadata-protocol': patch
'@objectstack/runtime': patch
'@objectstack/plugin-sharing': patch
'@objectstack/plugin-security': patch
'@objectstack/plugin-audit': patch
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
'@objectstack/setup': patch
'@objectstack/example-showcase': patch
'@objectstack/skills': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(spec)!: a permission set can use the record depths `unit`, `unit_and_below` and `own_and_reports` without declaring a capability

Clause-②: yes (narrowing)
Metadata-protocol: added
Skills-docs: follow-up #46190

<!-- adr-0087: not-required (no-migration-prescription) no stored metadata changes shape and nothing an author wrote stops loading -->

Every edition enforces these depths, so a stack declares nothing to use them.

The hierarchy resolver belongs to the community edition now: `@objectstack/plugin-sharing` brings it. This replaces what the entry for `capabilities.hierarchyScopes` in the same release says, that the enterprise `hierarchy-security` capability registers it. What `hierarchyScopes` answers follows the same rule as before: `true` when a resolver is mounted.

- `defineStack` accepts a grant with `readScope` or `writeScope` set to one of the three. Before, it refused the stack unless `requires` named `hierarchy-security`.
- A stack that still declares `requires: ['hierarchy-security']` builds as before. The token names record sharing now (`@objectstack/plugin-sharing`), which every start mounts except one with `--preset minimal`; there it mounts record sharing, as `sharing` does. `os validate`, `os verify` and `os serve` no longer advise on it. You can delete it.
- The lint hint on a private object that is read without a depth offers every scope.
- In Studio and Setup the depths no longer carry the note that they need the enterprise edition. The Business Unit page, the Setup manual and the documentation say the same.
- On a kernel composed without record sharing nothing changes: the depths behave as `own`, publishing a permission set that uses one is refused, and discovery answers `hierarchyScopes: false`. The refusal names the package that brings the depths.

With `OS_SECURITY_STRICT_TENANT_GATE=1` the server also does not start when its objects or permission sets cannot be read. Without it, that case is a warning in the log.

**BREAKING** for code that names the refusal: `STACK_HIERARCHY_SCOPE_CAPABILITY_REQUIRED` is removed from `ErrorCode` and `ERROR_CODE_LEDGER`, because nothing raises it. FROM a branch on `error.code === 'STACK_HIERARCHY_SCOPE_CAPABILITY_REQUIRED'` TO nothing: delete the branch.
