---
'@objectstack/skills': patch
---

docs(skills): tell sample data from the rows an app needs, and write release notes in two parts

Clause-②: no
Metadata-protocol: none

- **Seed data.** `objectstack-data` teaches the key `sample: false` for rows an app cannot work without, such as a settings record. Without the key a set is sample data: it goes when an administrator purges the samples, and an upgrade does not bring it back until the samples are loaded again.
- **Release notes.** `objectstack-project` says which part is for administrators and which for developers, shows the form in English and Chinese, and names `releaseNotesPath`, which `os validate` checks.
