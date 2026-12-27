---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a `bit(1)` column declared as `boolean` can be filtered, written and aggregated like a `boolean`

Clause-②: no
Metadata-protocol: none

This finishes the work of the note "a `bit(1)` column drafted as `boolean` reads `false` when it holds 0". What that note calls still open on PostgreSQL works now. All of it is about external objects only. An object whose table ObjectStack creates is unchanged.

**PostgreSQL**

- A filter with `true` or `false` on a `bit(1)` column answers the right records. It used to fail with a 500.
- Writing `true` or `false` to it stores the bit. It used to be refused with a 400.
- `distinct` and a group key answer `false` and `true`. They used to answer the text `'0'` and `'1'`.
- To do this, the driver sends `'1'` and `'0'` for every boolean field of an external object. A real `boolean` column reads them as true and false, so its answers do not change. A whole number column declared as `boolean` works now too.

**MySQL**

- `min`, `max` and `avg` over a boolean field answer numbers: 0, 1 and 0.5 for one 0 and one 1. Over a `bit(1)` column, `min` and `max` used to answer bytes, and `avg` answered 0.
- `min` and `max` over any boolean field of an external object no longer get their answer from the end of an index. MySQL reads the whole index: about 20 ms for 200,000 rows, where it took less than 1 ms.

**What to check after the update**

- PostgreSQL, a text column declared as `boolean`. ObjectStack refuses to start with one, unless the data source sets `onMismatch` to `warn` or `ignore`. A filter with `true` now matches the text `'1'`, not `'true'`, and `false` matches `'0'`. A write stores `'1'` or `'0'`. If the column holds `'true'` and `'false'`, declare the field as text.
- PostgreSQL, a wider column such as `bit(8)`, or a `bit varying` one, declared as `boolean`. A filter with `true` or `false` used to fail with a 500. It is now refused with a 400 `INVALID_FILTER` that says what to do: declare the field as text, or point it at a `bit(1)` or a `boolean` column. The refusal names the field when the platform knows that the caller wrote the filter. In every other case, such as the filter of a permission rule, the name is only in the server log. A check for an empty value still works.
- PostgreSQL, a write of `true` or `false` to such a column. For `bit(8)` it is still refused with a 400. The error code of the field is now `invalid_type`, not `invalid_boolean`. A `bit varying` column now stores the one bit, and a record reads it back as written.
- To know the width, the first filter with `true` or `false` on an external table reads the column types from the database, once per table. If that read fails, the filter runs without the check.
