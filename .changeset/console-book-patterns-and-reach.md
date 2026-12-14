---
'@object-ui/console': patch
---

fix(console): the Console reads book patterns and reach as the server does

Docs navigation reads a book group's `include` pattern with `*` as its only wildcard,
every other character literal, and lets a public book's rules, its `...` rest and a doc's
own `group` placement reach only the docs owned as the book is owned; any other doc
appears in a public book only where a group pins its exact name.

Clause-②: no
Metadata-protocol: none
