---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/rest': patch
'@objectstack/client': patch
'@objectstack/cli': patch
---

feat(rest,cli): the preview of a move and the fill of old records name the ones whose number the company already has

Clause-②: yes (widening)
Metadata-protocol: none

A field or an index can be unique inside a company (`unique: 'company'`). A record that changes company takes its value along, and the other company may already hold it. The database then refuses that one record. Now both ways in which a record gets another company say so.

- **Moving records.** `POST /data/:object/move-company/preview` takes an optional `companyId`, the company the records would go to (`client.data.previewMoveToCompany(object, ids, { companyId })`). The answer then names the records that company cannot take in `duplicates`, and those among the records that would go along in `details[].duplicates`. `details[].notCompared` counts the ones beyond the 500 that one call compares. They are named only to a caller who holds the transfer grant on the object. The move refuses each of them with `UNIQUE_VIOLATION` and moves the others.
- **Filling old records.** `os migrate owning-companies` leaves such a record without a company and lists it with the company it belongs to, in the dry run and after `--apply`. `report.duplicates` in the `--json` answer holds every one, and `duplicates` on each object the count. These records no longer count as `decided`. The run exits 0 for them, because a person has to change one of the two numbers.

A preview without `companyId` answers as before. An object without a field or an index that is unique inside a company costs no further read, and neither does an organization without a business unit of kind Company.

`@objectstack/core` exports the judge that both ask, `CompanyDuplicates`, and `companyUniqueKeysOf`, with their types.
