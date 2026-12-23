---
'@objectstack/objectql': patch
---

fix(objectql)!: installing a stack whose own items share a name with an item another app ships gives a customization saved without an app the answer a restart gives, at once

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authored key, schema or stored row changes: the install notice every package body already gives is given for a stack's own items too, so the running process answers what the next restart already answered; what a caller does about a customization two apps' items share is the entry package-less-overlay-row-holder-slot-on-install -->

**BREAKING** for a reader of app A's items in the process that installed the stack, shipped as `patch`: no key an author writes changes (`Metadata-protocol: none`), and nothing stored is changed. A stack of several packages can declare items on its top level that none of its packages declares; they belong to the stack's own id. An app's items gave notice of their arrival, these did not.

FROM, until the next list read of the type that names no package, or until the next restart on a server that runs for one environment: app A ships an email template, a dashboard or a report, an administrator customized it without naming an app, and a stack whose own items use the same name is installed. A's list (`GET /api/v1/meta/TYPE?package=A`) and the registry's item of A answered the administrator's version as A's own. TO, at once: they answer the item A ships, as after a restart and as after installing an ordinary app with that name.

FROM, for as long: a stored `doc` of that name that belongs to no app. The read by name answered `409 RESOURCE_CONFLICT`, the read of A's doc (`GET /api/v1/meta/doc/NAME?package=A`, and the same read of the stack's) answered that owner's own doc, and the list of docs left the stored one out. TO, at once, as after a restart: both reads by name answer the stored doc, and the list shows it beside the two owners' own.

Nothing to change in an app or a client. A caller that reads A's list for the administrator's version of a name two apps ship saves that version as A's declared override, as `os migrate meta --from 18` says in the entry `package-less-overlay-row-holder-slot-on-install`. A stack that is refused gives no notice for its own items, and its install leaves every answer as it was.
