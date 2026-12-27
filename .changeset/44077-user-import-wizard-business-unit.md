---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): the user import wizard offers the business unit and says when it was not assigned

Clause-②: yes (widening)
Metadata-protocol: none

The Users list's import wizard now offers **Business Unit** as a mapping target, with a line that says what the cell holds, in every language the Console ships. Its result step lists, per imported user, a business unit that was not found, that several units match, that is switched off, that the user's membership of has ended or that was refused, and each position that was not assigned for that reason, that the user already holds with no unit, or that the database refused in a second unit (see the note on the user import and a second business unit in this release).

Where the served user object has a field named `business_unit`, that field keeps the column: the wizard offers it as the field it is, and not the business unit.
