---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(studio): a customer can add a validation rule to an installed package's object; it is saved in the App's customization package

Clause-②: no
Metadata-protocol: none

- Studio → an installed object → Validations: the package's own rules are listed first, marked 「来自软件包」 / "From the package", and open read-only. **New validation rule** is offered beside them.
- A rule you create or edit there is saved in your customizations (the object's extension in the App's `.custom` package) by the top bar's Save, which publishes it at once. It runs on every record save of the object, and it stays in place when the package is reinstalled or upgraded.
- A rule cannot take the name of one of the package's rules. Typing that name is refused with a message, and a new rule is named past it, because a same-named rule would replace the package's.
- On an object your own package owns, the tab is unchanged.
