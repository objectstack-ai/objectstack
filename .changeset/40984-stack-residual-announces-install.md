---
'@objectstack/objectql': patch
---

fix(objectql)!: installing a stack whose own items share a name with an item another app ships gives a customization saved without an app the answer a restart gives, at once

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (already-registered package-less-overlay-row-holder-slot-on-install packageless-row-holder-set-change-answers-as-hydration) the same moves of the same reads, which those entries describe for an installed package; a stack's own items now cause them too, under the stack's id, which has no package record; no authored key, schema or stored row changes -->

**BREAKING** for a reader of app A's items in the process that installed the stack, shipped as `patch`: no key an author writes changes (`Metadata-protocol: none`), and nothing stored is changed. A stack of several packages can declare items on its top level that none of its packages declares; they belong to the stack's own id. An app's items gave notice of their arrival, these did not.

FROM, until the next list read of the type that names no package, or until the next restart on a server that runs for one environment: app A ships an email template, a dashboard or a report, an administrator customized it without naming an app, and a stack whose own items use the same name is installed. A's list (`GET /api/v1/meta/TYPE?package=A`) and the registry's item of A answered the administrator's version as A's own. TO, at once: they answer the item A ships, as after a restart and as after installing an ordinary app with that name.

FROM, for as long: a stored `doc` of that name that belongs to no app. The read by name answered `409 RESOURCE_CONFLICT`, and the list of docs left the stored one out. TO, at once, as after a restart: the read by name answers the stored doc, and the list shows it beside the two owners' own. Where neither owner was part of the artifact the server booted, the read that names an owner (`GET /api/v1/meta/doc/NAME?package=A`) also moves, from that owner's own doc to the stored one. That is what a restart answers there today, and it is a defect of that read, tracked as #43611.

Where no other app ships the name, the stack's own item is its one holder, and two more answers move, each to what a restart answers:

- A stored `doc`, `app`, `page`, `dataset`, `book` or `mapping` that belongs to no app. FROM: the read by name kept answering the stored one, stamped with the stack's id unless it is a `doc`. TO, at once: it answers the stack's own. The entry `packageless-row-holder-set-change-answers-as-hydration` describes this for a package.
- A stored `email_template`, `dashboard` or `report` whose own app was uninstalled or disabled before the stack arrived. FROM: the registry's item of the bare name belonged to no app. TO, at once: it is the stack's customization. The metadata API's read by name already answered so.

Code that listens to `SchemaRegistry#onPackageInstalled` is now also told a stack's own id. That id may have no package record, and a listener is told it twice when it is also the id of one of the stack's packages.

Nothing to change in an app or a client. A caller that reads A's list for the administrator's version of a name two apps ship saves that version as A's declared override, as `os migrate meta --from 18` says in the entry `package-less-overlay-row-holder-slot-on-install`. A stack that is refused gives no notice for its own items, and its install leaves every answer as it was.
