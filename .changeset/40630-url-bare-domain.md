---
'@objectstack/spec': minor
'@objectstack/objectql': minor
'@object-ui/fields': minor
---

feat(data): a `url` field accepts a bare domain and stores it with `https://`

Clause-②: yes
Metadata-protocol: added

`acme.example` written to a `url` field is stored as `https://acme.example`, and `www.acme.example/path` as `https://www.acme.example/path`, on every write path: form, inline cell, REST, MCP and import. Before, REST, MCP and import refused it with `invalid_url`, the form was blocked by the browser's own URL tooltip, and the inline cell by the Console's `http(s)`-only url check. A url parameter in an action dialog is now sent in its `https://` form too.

- **`@objectstack/spec`.** `normalizeUrlFieldValue(value)`, `isBareDomainUrl(value)` and `URL_FIELD_DEFAULT_SCHEME` (`@objectstack/spec/data`) are the one rule that the server and the Console share. `URL_FIELD_STORED_VALUE_RE` is the pattern a stored `url` value must match (the server's `invalid_url` check), and `URL_FIELD_ACCEPTED_VALUE_RE` is the set the server accepts on write, after the rule. A trimmed value with no scheme gets `https://` when it is host-shaped: at least two dot-separated labels with a letter in the last one, or an IPv4 address, then an optional `:port` and path. A value with surrounding whitespace that is a stored url value once trimmed (a pasted `  https://acme.example  `) comes back trimmed; whitespace inside a value is left as written. Anything else comes back unchanged.
- **`@objectstack/objectql`.** The write-door rewrite applies the rule on `insert`, `update`, the `validate` dry run and the seed verdict (`validateInsertValues`). Values the `url` check accepted before (`scheme://…`, `/…`, `data:`, `blob:`) are stored unchanged. A value that is still not a URL after the rule (`not a url`, `javascript:alert(1)`) is refused with `invalid_url`, as before.
- **`@object-ui/fields`.** `UrlField` uses a text input with `inputMode="url"`, in a form and in a list cell, so the browser's own unlocalized URL tooltip no longer blocks the submit. When the field loses focus, the value is shown in its normalized form. Read-only, in a form field and in a list or detail cell, a stored bare domain links to its `https://` form, and only values that start with `http://` or `https://` and same-origin root-relative paths (`/api/v1/storage/files/…`, not `//host`) become a link; any other scheme (`ftp://`, `javascript:`, `data:`) is shown as text. The form and the inline grid check a written value against the server's accept set (`URL_FIELD_ACCEPTED_VALUE_RE`), so `ftp://…`, `/api/v1/storage/files/…` and a bare domain are no longer refused there before the server sees them.
