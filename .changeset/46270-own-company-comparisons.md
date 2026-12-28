---
"@objectstack/spec": patch
"@objectstack/core": patch
"@objectstack/runtime": patch
"@objectstack/plugin-security": patch
"@objectstack/lint": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

**The preview of a default visibility change answers for "own company" too.** `POST /api/v1/security/access-impact` compares who reads and who changes apart, and says what each person meets with their own business units:

- `records[].from` and `records[].to` take three more words: `company_read` (their companies' records to read, their own to change), `company_read_write` (their companies' to read and change) and `read_company_write` (all to read, their companies' to change).
- For a person in no company "own company" adds nothing: they meet `company_read` and `company_read_write` as `private`, and `public_read_company_write` as `read`. Where the organization has fewer than two companies it is everyone.
- On an object whose records name no company such a value is refused (`400 VALIDATION_ERROR`, reason `records_name_no_company`), as it is when it is saved. One that is still in force there after an upgrade of the app is compared as it is enforced, without "own company".
- A change that lets a person read less and change more, or the reverse, stands under both `lost` and `gained`, the same entry twice. From `public_read` to `company_read_write` is one.

A client that switches over the words has three more cases.

**Access upgrade notices** say the three values in words, in eleven languages, instead of as they are stored.

**`os lint`**: where a roll-up copies a value of an object with an "own company" read, `security-rollup-source-row-scoped` says "the own-company sharing model", not "the private sharing model". What it reports is unchanged.
