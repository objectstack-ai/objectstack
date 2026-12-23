---
'@objectstack/spec': patch
'@objectstack/runtime': patch
'@objectstack/cloud-connection': patch
'@objectstack/metadata-protocol': patch
'@objectstack/cli': patch
'@object-ui/app-shell': patch
---

fix(runtime,cloud-connection,metadata-protocol,cli,spec): a package export carries translations, seed data and email templates, and names what it leaves out

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — no published skill teaches the package export or its file

A package made in the console and moved to another server through `GET /api/v1/packages/:id/export` or `os package export` arrived without its translations, its seed data and its email templates, and nothing said so: labels in English, no records, no mail template. Now the file holds everything that belongs to the package, and an install of it puts everything back.

- **Translations** are in the file under `translations`, one `{ language: strings }` bundle; **seed data** under `data`; **email templates** under `emailTemplates`, every language of each. These are the keys an install already reads.
- **An installed package exports what it was installed with**, so a second export carries the same content. Its translations, its seed data, the values it adds to another package's lists and the menu entries it adds to another app were missing from that export as well.
- **What a file does not carry is named.** The answer has a new optional key, `leftOut`: a list of `{ type, names, reason }`, there only when something was left out. A package's datasources are named and never written, because they hold connection details; so are its code, the stored table list of an external database, a field stored outside an object, a translation that names no language, and the seed data of a customization package, whose install loads no records. An install accepts the list and does nothing with it.
- **`os package export`** prints each of these with the reason. It also says that business records, users and position assignments are not part of a package.
- **A customization package** (`<app>.custom`) now installs with the `translations` its export writes. Such a file was refused `422 VALIDATION_ERROR` before. Each language becomes one translation of the package, named after the package's namespace and the language.
- **An unmanaged copy** of a package with one email template in two languages is no longer refused `400 INVALID_REQUEST` as two items of one name.
- **The Delete package dialog** counts the package's translations, seed data, email templates and datasources in what goes.

A client that reads the export as a list of collections meets three keys it did not see before: `data`, `translations` and `leftOut`. Export your packages again to get complete files: a file written before this release still installs, and still lacks what it lacked.
