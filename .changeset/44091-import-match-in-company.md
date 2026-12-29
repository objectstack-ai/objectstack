---
'@objectstack/spec': minor
'@objectstack/core': minor
'@objectstack/objectql': minor
'@objectstack/metadata-protocol': minor
'@objectstack/rest': minor
---

feat(import): a number that is unique inside a company is matched in the row's own company

Clause-②: yes (widening)
Metadata-protocol: semantic
Skills-docs: follow-up #46240 (`skills/objectstack-data`, where that card names the scope). `content/docs/data-modeling/import-mappings.mdx` carries the rule.

Two companies of one organization may each have an invoice `INV-001` (`unique: 'company'`). An update or upsert import matched by that number was refused with a `400`. It is taken now, and each row finds the record of its own company:

- **The company of a row** is the one a record created from it would get: the company it names in `owning_company_id`, else that of its source document or its master, else that of its owner, else that of the person who imports.
- **One file may carry several companies.** The same number for two companies is two records, not a duplicate; twice in one company, no row of it is written, as with any key. A row whose company comes from a record that an earlier row of the file creates is known only in its turn: a record the import has written is not written again, so of two such rows or documents the first is written and the later one is refused with a message that says so. A row without a company matches only a record without one, so an organization without companies imports as with `unique: 'organization'`.
- **An update leaves the company of the record as it is**, and a record the person cannot read is not found, as before.
- This holds for the `matchFields` of an import, the `upsertKey` of a saved mapping, ordered key sets, documents with their lines, import jobs and the dry run.

**Records from before an organization had companies have none**, so a row of a company does not find them and creates the number a second time, in the company. Run `os migrate owning-companies` before the first such import.

A key that is unique in the organization, that names `owning_company_id`, or that has another field beside the number matches by its own values, as before. A batch `upsert` still refuses such a key with a `400`.

This replaces, for an import, two sentences of the note `44085-company-unique-word`: "An import or a batch `upsert` whose whole match key is unique inside a company only is refused with a `400`: matched by the number alone, one company's file could rewrite another company's record. In an import, add `owning_company_id` to the key and to each row." They still hold for a batch `upsert`; in an import, `owning_company_id` may still be added and need not be.

New, all additive: the optional member `owningCompaniesOf` of `ImportProtocolLike` in `@objectstack/core`, which tells the import the company of each row, with `ObjectStackProtocolImplementation#owningCompaniesOf` and `ObjectQL#owningCompaniesOfNewRows` behind it. An own `ImportProtocolLike` without it imports as before, except that a row matched by such a number fails instead of being matched across companies. The optional `declaration` of `RunImportOptions` (and of the prepared import of `@objectstack/rest`) hands the import the declaration its caller has read: where the import cannot read its own, it still knows that the key is unique inside a company. Two validation messages, `import_match_key_already_written` and `import_document_already_written`, in the four built-in languages.
