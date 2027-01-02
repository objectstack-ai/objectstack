---
'@objectstack/objectql': minor
'@objectstack/spec': minor
'@objectstack/platform-objects': patch
'@objectstack/cli': patch
---

fix(objectql)!: a record without a company gets the company of its first owner

Clause-②: yes (narrowing)
Metadata-protocol: semantic
Skills-docs: follow-up owed — `skills/objectstack-data/references/examples-objects.md` says that the company is written "once, at create"

<!-- adr-0087: registered owning-company-filled-at-first-owner -->

**BREAKING** for an organization with a business unit of kind `company`. An update that gives an owner to a record with an empty `owning_company_id` now writes the company in the same statement. Until now the company was written at create alone, so a web lead taken from a queue had none for good, and the managers of the company whose person took it did not see it.

- **Which company:** the one a create would write for that owner: of the first source document in `owningCompany.inheritFrom` that has one, or of the master, else of the owner's primary unit. The person who writes is not asked, and needs no right to move records.
- **Every door:** taking from a queue, Change Owner, an edit, an import, an upsert, a batch, a flow, and an update of many records by a condition. The record's history shows the company beside the owner.
- **A record that has a company keeps it**, whoever its next owner is, also when it went back to a queue in between. Only Move to Another Company changes it.
- **Who sees the record changes:** the holders of the record scope `company` in that company see it from then on. The top of every group reads the records without a company, so the top of another group no longer sees this one.
- **An update that was stored can now be refused:** where a field or an index is `unique: 'company'` and the owner's company already holds the value, giving the owner answers `UNIQUE_VIOLATION` and the record stays as it was. A row rule whose `check` names the company judges the record with the company it gets, so it can refuse, or let through, an update it answered the other way before.
- **Two people at once:** the first one's company stays. On a database that cannot lock rows, the second update by id answers a conflict (409), and an update of many records leaves such a record out of its count.

Fix: FROM a hook or a flow that writes the new owner's company after a record was taken TO none. One that chooses another company stays; where it waits for an empty `owning_company_id`, take that condition out, because the record has a company by the time it runs. A system write that gives an owner and wants no company sends `owning_company_id: null` beside it. Records that were taken before the upgrade are filled by `os migrate owning-companies`.

The help of `owningCompany` in the Studio object form, in every language, says when the company is read.
