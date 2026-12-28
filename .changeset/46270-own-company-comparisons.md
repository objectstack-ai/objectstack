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

**The preview of a default visibility change answers for "own company" too.** `POST /api/v1/security/access-impact` compares who reads and who changes apart, and says what each person meets with their own business units:

- `records[].from` and `records[].to` take three more words: `company_read` (their companies' records to read, their own to change), `company_read_write` (their companies' to read and change) and `read_company_write` (all to read, their companies' to change).
- A person in no company meets such a value as `private`, and where the organization has fewer than two companies everybody meets it as everyone.
- A change that lets a person read less and change more, or the reverse, stands under both `lost` and `gained`, the same entry twice. From `public_read` to `company_read_write` is one.

A client that switches over the words has three more cases.

**Access upgrade notices** say the three values in words, in eleven languages, instead of as they are stored.

**`os lint`** says nothing of a permission set that reads an "own company" object without a record scope: its holders read their company's records, not only their own.
