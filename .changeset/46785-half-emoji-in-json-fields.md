---
"@objectstack/core": patch
"@objectstack/driver-sql": patch
"@objectstack/service-analytics": patch
---

On PostgreSQL, a filter by tags, a multi-select or another field stored as JSON answers again when one record holds half of an emoji, which is what a program leaves that cuts a text at a fixed length. Before, one such record failed the filter for every reader. The record answers by its other values, stays readable, and an ordinary update repairs it. Writes are stored as before.

Clause-②: no
Metadata-protocol: none
