---
'@objectstack/spec': patch
'@objectstack/types': patch
'@objectstack/plugin-sharing': patch
'@objectstack/verify': patch
---

feat(plugin-sharing): the community edition allows one company in an organization

**BREAKING**: a write of `sys_business_unit` that adds a company to an
organization that has one already is refused with `403 COMPANY_LIMIT_REACHED`:
creating a unit of kind `company`, changing a unit's kind to `company`, and
moving a unit so that one more company results, from the screen, the API, an
import, seed data and a package alike. The refusal carries
`details: { reason: 'company_limit', allowed, current }`, and a sentence in the
person's language.

The top unit of a group is not counted once a company is below it. Departments,
divisions, offices and cost centers are never counted. An organization that has
several companies keeps all of them, and can rename, move, deactivate and delete
them; only adding one is refused.

A distribution says how many companies are allowed by registering a kernel
service under `multi-company-gate` (`IMultiCompanyGate`,
`MULTI_COMPANY_GATE_SERVICE`, `@objectstack/spec/contracts`). With none
registered the number is one. Where the answer cannot be had, no company is
added and the reason reads `license_unconfirmed`; where it says that a licence
has ended, none is added beyond the first and the reason reads `license_ended`.

**BREAKING** for code that writes business units as the system: a write whose
context names one organization, for a unit of another, is refused with
`400 VALIDATION_FAILED` on `organization_id` where it could add a company. Write
the unit under the context of its own organization.

An insert or an update of a business unit now runs in a transaction where the
database has them, so a hook that fails after the write undoes it.

A test whose organization has several companies boots with
`bootStack(app, { companies: 'any-number' })` (`@objectstack/verify`).

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No declared metadata key and no stored record changes. An organization that has several companies keeps them, so an upgrading author has nothing to convert. -->
