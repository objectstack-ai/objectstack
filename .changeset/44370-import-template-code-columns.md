---
"@objectstack/rest": patch
---

fix(rest): the import template says what a unit, a currency and an address column accept

Clause-②: no
Metadata-protocol: none

The import template described a unit code, a currency code and an address column as "Text." and put the word "Sample" in the example row of the first two, which the import refuses. Now, in both languages of the template:

- **A unit code column** asks for the code, not the unit's name, and shows one of its own dimension (`KGM` for mass, `H87` when no dimension is declared). A column bound to a dimension lists that dimension's standard codes. The text says where your organization's own units are listed.
- **A currency code column** asks for the three-letter ISO 4217 code and shows `USD`.
- **A code column beside a quantity or an amount** says that a row filling that value needs the code too.
- **An address column** says to leave the one cell blank, and names the parts (`mailing_address.street` and so on) that a saved import mapping can fill.

What the import accepts is unchanged.
