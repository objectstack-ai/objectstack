---
'@objectstack/core': patch
---

fix(import)!: a reference cell that matches the target's title no longer links another company's record

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill says how an import reads such a cell; `content/docs/data-modeling/import-mappings.mdx` and `indexing.mdx` carry the rule and are updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is which reference cells of an import file find a record, and the repair is in the file: name the company, or use the record id -->

**BREAKING** for an import into an organization with two or more companies, where a lookup points at an object whose title or display field is `unique: 'company'`.

A document number is often the title of its document. An import took the one record the importing person could read by it, whatever its company, so a payment of East could be linked to the order of South, where only South had that number, and nothing said so. Such a title is now read as every other number that is unique inside a company: in the company of the row.

- **The company of the row has it**: that record is linked, as before.
- **Only another company has it**: the cell fails with `reference_not_found`, nothing of the row is written, and the sentence says that each company can have its own number. The dry run says the same.
- **The company of the row cannot be told**, or the person may not read `owning_company_id` of the target: the cell fails in the same way.
- **The cell is the only thing that could give the row its company** (it names the source document), and records of two companies come into question: the cell fails.

**Fix in the file**: name the right company in `owning_company_id`, or put the record id in the cell. The id links a record of any company, so a link between two companies that is meant stays possible.

Not changed: a title that is not `unique: 'company'`, and an organization with no company or with one. A record that an import linked before is not touched: check the links of earlier imports into such lookups where two companies number their documents alike.

This replaces a sentence of the note `47053-import-reference-in-company`: "one record found by it is taken whatever its company". It holds only for a title that is not `unique: 'company'`.

An own `ImportProtocolLike` without `owningCompaniesOf` cannot say the company of a new record, so there such a title finds a record only in an organization with fewer than two companies.
