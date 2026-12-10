---
'@objectstack/spec': minor
'@objectstack/objectql': minor
'@object-ui/fields': minor
---

feat(data): a `url` field accepts a bare domain and stores it with `https://`

Clause-②: yes
Metadata-protocol: added

`acme.example` written to a `url` field is stored as `https://acme.example`, and `www.acme.example/path` as `https://www.acme.example/path`, on every write path: form, inline cell, REST, MCP and import. Before, each of them refused it with `invalid_url`.

- **`@objectstack/spec`.** `normalizeUrlFieldValue(value)`, `isBareDomainUrl(value)` and `URL_FIELD_DEFAULT_SCHEME` (`@objectstack/spec/data`) are the one rule that the server and the Console share. A trimmed value with no scheme gets `https://` when it is host-shaped: at least two dot-separated labels with a letter in the last one, or an IPv4 address, then an optional `:port` and path. Anything else comes back unchanged.
- **`@objectstack/objectql`.** The write-door rewrite applies the rule on `insert`, `update`, the `validate` dry run and the seed verdict (`validateInsertValues`). Values the `url` check accepted before (`scheme://…`, `/…`, `data:`, `blob:`) are stored unchanged. A value that is still not a URL after the rule (`not a url`, `javascript:alert(1)`) is refused with `invalid_url`, as before.
- **`@object-ui/fields`.** `UrlField` uses a text input with `inputMode="url"`, in a form and in a list cell, so the browser's own unlocalized URL tooltip no longer blocks the submit. When the field loses focus, the value is shown in its normalized form. In read-only mode, a stored bare domain links to its `https://` form. `javascript:` and `data:` values never become a link.
