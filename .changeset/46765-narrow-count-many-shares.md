---
'@objectstack/driver-sql': patch
---

On MySQL, a count that is narrowed to a few records is fast again for a person with many shared records.

Counting the orders of one customer read every record shared with the person first. With 50,000 shares that took about 0.12 s on 100,000 records, and it now takes less than 0.001 s. Other counts, sums and groups for such a person get slightly faster. The numbers are the same as before, and SQLite, PostgreSQL, SQL Server and Oracle send the same statements as before.

Clause-②: no
Metadata-protocol: none
