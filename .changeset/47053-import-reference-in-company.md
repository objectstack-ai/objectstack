---
'@objectstack/core': patch
'@objectstack/spec': patch
---

feat(import): a reference cell finds a record by a number that is unique inside a company

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — no published skill says how an import reads such a cell; `content/docs/data-modeling/import-mappings.mdx` carries the rule and is updated here

An invoice file names its order by the order number. Where each company counts its own (`unique: 'company'`), that cell failed with `reference_not_found`, also where the import could tell the company. Now the number is looked up in the company of the row:

- **A row that updates a stored record**: the company that record is in.
- **A row that creates one**: the company the new record would get. That is the company the row names in `owning_company_id`, else that of its source document or its master, else that of its owner, else that of the person who imports.
- **A line of a document in the same file**: the company it names, else that of its document.

The number never says the company it is looked up in. Where the company is not certain, or does not have the number, the cell still fails with `reference_not_found` and nothing of the row is written; the sentence now says that each company can have its own number, and to name the company or use the record id. The lookup reads as the importing person: a record they cannot read is neither found nor mentioned. The target's title or display field is asked first, as before: one record found by it is taken whatever its company, also a record that an earlier row of the file wrote. In an organization with no company or with one, the number works as with `unique: 'organization'`.

One kind of row that was accepted before can now be refused, with `DUPLICATE_MATCH_KEY`: the match key holds such a cell, one row names a stored record by its title or id, and another row has the number of that record. The number names the record now, so the two have one key.

- Where the row with the number failed before, both are refused now. Keep one row per key.
- Where the lookup points at the imported object itself, and the number is also the title of an earlier row, the row was accepted before too. Now the first of the two is refused and the later one is written, or both are refused where the first is itself the row with that title. Import the first refused row alone, then the others.

Each refusal is reported, and no record is linked or stored differently because of it.

This replaces a sentence of the note `44085-company-unique-word`: "A reference cell of an import does not try the field."

New, additive: the validation message `import_reference_per_company`, in the four built-in languages. No new error code and no new key. An own `ImportProtocolLike` without `owningCompaniesOf` cannot say the company of a new record, so there such a cell fails as before, unless the organization has fewer than two companies.
