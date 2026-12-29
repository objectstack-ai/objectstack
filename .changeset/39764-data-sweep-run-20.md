---
'@objectstack/driver-sql': patch
'@objectstack/cli': patch
'@objectstack/lint': patch
---

fix(driver-sql,cli,lint): a filter value with half an emoji is refused by name, and two `os migrate` answers say what they left out

Clause-②: no
Metadata-protocol: none

- **A `$contains` filter on a field stored as JSON, with half of an emoji in its value** (a text cut in the middle of one), answered `500 DATABASE_ERROR` on PostgreSQL and MySQL. It now answers `400 INVALID_FILTER` and says that the value holds half of an emoji. A stored value the database cannot read is still the server's fault, not the filter's.
- **The refusal of a date value** on a field that is not declared as a date, over a date column of an external database, no longer advises an ISO 8601 date: such a field passes the text as written, and the database reads it by its own format. The message now says so. The code is unchanged.
- **`os migrate owning-companies`** does not load the plugins `os plugin install` installed, and said nothing about it. It now names each one, in the text and in `installedPlugins` under `--json`, and `incomplete` then holds `installed_plugins_not_composed`. What it migrates and its exit code are unchanged.
- **`os migrate plan`** listed the day's table of an object kept as one table per day as a change to apply, just after midnight UTC. The text now says under that line that a running server creates it by itself. `--json` is unchanged.
- **`os explain`**: the text on a flow that writes a computed field names the limits the field declares itself (`required`, `min`, `max`, a length).
