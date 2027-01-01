---
'@objectstack/spec': minor
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
---

fix(objectql): a search finds a telephone number in any spelling

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up #47609

- A search on a `phone` field compares digits: ordinary spaces, hyphens, brackets, dots and a leading `+` or `00` make no difference, in what is typed and in what is stored. `(202) 555 0133` now finds a record that stores `+12025550133`. Records saved before this are found as well, and no stored value changes. A term with any other character, or with fewer than three digits, is still matched as text, and so is every field of another type.
- `DriverCapabilities` has a new optional bit, `phoneDigitsMatch`. A driver that declares it receives `{ $icontains: PhoneDigits }` on a `phone` field; the SQL drivers (`driver-sql`, `driver-sqlite-wasm`, `driver-turso`) declare it. A driver that does not gets the text clauses it got before: `driver-memory` and `driver-mongodb`, which are being retired (#47610), keep searching a phone number as text.
- `@objectstack/spec/data` exports `PhoneDigits`, `isPhoneDigits`, `isPhoneText`, `phoneDigitsOfText`, `PHONE_SIGNS` and `PHONE_DIGITS_BRAND`; `@objectstack/core` exports `phoneDigitsMatchSql`.
- A search on a `phone` field is faster on PostgreSQL and MySQL, and slower on SQLite: about 66 ms instead of 15 ms over 200,000 rows.
