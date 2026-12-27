---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a seed record that names its organization is written as that organization, also on a load that names none

Clause-②: no
Metadata-protocol: none

A seed load that names no organization (a publish, on a deployment with several) asks each record of an organization-owned object to name its organization. A record that did so landed in that organization, but was written as if none were known: `today()` as a field default and as a seed value counted from the deployment's day, else the UTC day, and a hook on the row saw no organization. Such a record is now written as the organization it names, by internal id or by name: its field defaults, its seed values and its hooks all use that organization and its time zone. This lifts the limit stated with the previous change to seed values, that such a load uses the deployment's time zone even for a record that names its organization.

- A record that names no organization, a load that names one, and a load on a deployment with one organization are unchanged.
- A seed in `upsert` or `update` mode moves such a row to its organization's day on its next load.
