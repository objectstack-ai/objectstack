---
'@objectstack/cloud-connection': minor
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
---

fix(cloud-connection)!: a package whose external object states no organization scope is refused at the install, not at the next boot

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — `skills/objectstack-data/rules/datasources.md` already teaches the three declarations and that the boot refuses an object stating none

Under the `isolated` and `group` tenancy postures the boot refuses, by name, an external object that states no organization scope (ADR-0015 §10). Installing a package that carries one at runtime answered 200: every read of the object answered no rows, and the server refused its next start until somebody edited the package.

**BREAKING** Where the posture in force is `isolated` or `group`, `POST /api/v1/marketplace/install-local` now refuses such a package with 422 `VALIDATION_ERROR` before anything is installed. `details.refusals` names each object and the rule `external-object-organization-scope-undeclared`. An upgrade of an installed package is judged the same way.

Fix: declare one of three on the object in the package: its own `organization_id` field, when the remote rows carry the organization (map a column of another name with `external.columnMap: { <remote column>: 'organization_id' }`); `tenancy: { enabled: false }`, when every organization shares it; or `systemFields: { tenant: false }`, the same opt-out. An `organization_id` that an object extension adds counts, as it does at the boot. One from a disabled package does not, and the refusal then names that package.

`SchemaRegistry.isPackageDisabled` (`@objectstack/objectql`) takes an optional second argument, `onInstall`: with it, a package that is not installed answers whether an install would leave it disabled, by the disable record the server read when it started.

A package that is already installed is not judged when the server starts: the boot refusal names its object, as before. The `single` posture owes no declaration and is unchanged.

<!-- adr-0087: not-required (already-registered external-object-organization-scope-declared) that entry names the same surface, the same three declarations and the same boot refusal; this change makes the install door refuse what the boot already refuses, and asks for no other rewrite -->
