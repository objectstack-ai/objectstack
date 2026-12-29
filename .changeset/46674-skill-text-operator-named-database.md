---
'@objectstack/skills': patch
---

The data skill's datasource rules now say what happens when an operator names a
database (a flag, `OS_DATABASE_URL`, `DATABASE_URL`, `TURSO_DATABASE_URL`,
`os dev --fresh`)
on a stack that declares its own: the named database replaces the datasource of
the `default: true` mapping rule only, objects placed by name stay where they
are, and there are two ways back: name the declared datasource's own database,
or name no database.

Clause-②: no
Metadata-protocol: none

The upgrade skill names the two ways to edit a stored row the stored pass lists
for a withdrawn field (Studio, or a `PUT` on the metadata API, with `?mode=draft` for a draft), and the formula
skill no longer counts `owning_business_unit_id` among the fields the platform
adds. One file costs more tokens, the datasource rules (908 to 1052); the formula
skill and the upgrade reference cost fewer.
