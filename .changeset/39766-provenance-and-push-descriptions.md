---
'@objectstack/spec': patch
---

docs(spec): two descriptions say what the platform does today

Clause-②: no
Metadata-protocol: none

- The description of `provenance.filterFields` in a `query_dataset` answer now says that a select field with options to show and no label is listed too, under its name.
- The comments on `PushVendorSchema` and `UserDeviceSchema` no longer say that the hosted push relay is still to be served. It is served, and it is the default: `vendor` is the token type the sender routes on through the relay and the direct transport alike.

Text only: no schema, default or export changes. Nothing to change on upgrade.
