---
'@objectstack/core': patch
'@objectstack/spec': minor
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
'@objectstack/plugin-sharing': patch
'@objectstack/plugin-audit': patch
'@objectstack/runtime': patch
'@objectstack/service-automation': patch
'@objectstack/service-storage': patch
---

fix(plugin-security)!: under the `group` tenancy posture a row is judged by the grants held in the row's own organization

Clause-②: yes (narrowing)
Metadata-protocol: added
Skills-docs: none — the added key is on the execution context the platform builds, and no skill teaches which organization's grants judge a row

<!-- adr-0087: not-required (no-migration-prescription) the one added key, `ExecutionContext.organization_grants`, is optional and written by the platform, no accepted metadata value changes, and no stored row is rewritten; what narrows is which grants judge a row under the `group` posture -->

**BREAKING** under `OS_TENANCY_POSTURE=group` (ADR-0105 D4). No switch restores the old behaviour.

A member of several organizations now reads, creates, changes, deletes and shares each row by the permission sets, positions and field permissions held in the organization the row belongs to. Where a member holds nothing beyond membership, the member baseline applies. Moving a row to another organization needs the create permission there, and an update by filter that names `organization_id` needs it for every row it changes, including rows already in that organization.

- An API key uses its own organization's grants on that organization's rows, and the member baseline on rows of the member's other organizations.
- A list of fields for a whole object (the readable and queryable fields) names the fields allowed in every organization the member reaches. A query that filters or sorts by a field withheld in one of them is refused; the rows themselves are masked one by one.
- Record sharing, manager hierarchies and queue membership are judged in the row's organization too.
- A platform administrator's standing is the deployment's and is unchanged, and so is a member of one organization. The `isolated` and `single` postures are unchanged.

If a member loses access that is intended, grant the permission set or position in that organization as well.

A principal's memberships, position assignments and permission-set grants are now read to completion, however many there are.

For code that builds an execution context by hand: `ExecutionContext` gains the optional `organization_grants`, which travels with `permissions` and `positions`. A context that carries the grants without it gets the member baseline outside its active organization. `@objectstack/core` exports the helpers that read it (`organizationFacesOf`, `organizationFaceFor`, `organizationScopeOf`, `anyOrganizationScope`, `callerOfOrganizationFace`).
