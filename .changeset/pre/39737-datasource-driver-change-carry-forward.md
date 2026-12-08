---
'@objectstack/spec': patch
'@objectstack/metadata-protocol': patch
'@objectstack/service-datasource': patch
---

fix(spec,metadata-protocol,service-datasource): a datasource save that changes the driver no longer stores the old driver's credential

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: an admin who edits a datasource that still holds an inline credential from before the write door refused one (a legacy `config.password`, or a password inside a URL), and re-points it at another driver, in Setup or through `PUT /api/v1/meta/datasource/...`.

- **Before:** a read withholds that credential, and the save puts back whatever the read withheld. With a new driver the save stored the old driver's credential on the new driver's `config`, while the Setup door built the live pool without it. The row and the pool disagreed, and the next restart connected the new driver with a credential meant for the old one.
- **Now:** when the driver changes (a legacy spelling of the same driver, such as `postgresql` for `postgres`, is no change), the save drops every withheld `config` position of the stored row and names each drop on its answer (`withheld-key-dropped`), a URL sent back exactly as the read served it included. A URL sent back as served is stored as served, without the old password; a withheld slot such as `config.password` is stored without the key. The Setup door relays the drop as `droppedWithheldKeys`, and its live registry entry holds the same `config` as the stored row. An edit that keeps the driver keeps the stored credential, as before.
- `MetadataCarryForwardRetirement` (from `@objectstack/spec/kernel`) takes an optional second argument, the stored body the save replaces. Existing retirements that take one argument keep working.
