---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: a per-item publish naming no package never makes a disabled package's draft live

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is one publish request naming no package, where the draft would go live in a disabled package, and it has no rewritten form -->

**BREAKING** narrowing of the per-item publish (`publishMetaItem` with no `packageId`, REST `POST /api/v1/meta/:type/:name/publish` with no `?package=`). No switch restores the old behaviour.

The draft reads withhold a disabled package's draft, and the draft save and discard naming no package are refused there, but the publish still made the draft live in the disabled package, to be served by the next enable. It is now refused `409 RESOURCE_CONFLICT`, promotes nothing and names no package:

- **The disabled package holds the draft**, and the message asks for the package to be named:
  - for a type the registry does not read by package (`view`, `action`, `position`, `doc` and others), with no published item or with that package's own;
  - for an `app`, `page` or `action` whose name an enabled package ships in code;
  - for a `dashboard`, `report` or `email_template`, where an enabled package holds the name with no stored row;
  - for every type, where the environment's own published row sits beside the disabled package's own;
  - for a declared override whose customization package is disabled.
- **A draft of no package sits beside the disabled package's own published row.** The publish moved that draft into the disabled package. Naming the package does not reach that draft, so the message gives another way:
  - for a type not read by package, where only the disabled package holds the name: enable the package, then send the same publish;
  - for a type read by package (`dashboard`, `report`, `email_template`, `app`, `page` and others), where an enabled package holds the name too: save the content as a draft of the package it is for, then publish it naming that package. After an enable two packages hold the name, so the same publish would still be refused.

Unchanged: `package` items, which a disable never hides; a publish that names its package; a publish with no draft (`404 NO_DRAFT`); and an item a managed package ships that takes no runtime edit (`403`).

To publish the disabled package's draft, name the package (`?package=` on the REST door, `packageId` in process) or enable it.
