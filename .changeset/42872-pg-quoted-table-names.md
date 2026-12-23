---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a PostgreSQL database that holds a table with an upper-case letter, a space or a dot in its name can be introspected again

Clause-②: no
Metadata-protocol: none

One table such as `ERP_ORDERS` made `introspectSchema()` fail for the whole PostgreSQL database with `relation "erp_orders" does not exist`, so listing remote tables, importing them, refreshing the catalog and validating all failed, for the lower-case tables too. The primary-key and index reads now look the table up under its exact name.

- Such a table is listed with its columns and primary key, and its indexes are read. Before, its index list came back empty.
- With two tables that differ by case only (`Orders` beside `orders`), each now answers with its own key. Before, `Orders` answered with the key of `orders`.
- When one table cannot be read, `introspectSchema()` still fails as a whole, and the error now names that table and says how to go on without it. It carries `DATABASE_ERROR` / 500 and the database's own diagnostic; the original driver error, with its database code, is its `cause`.
