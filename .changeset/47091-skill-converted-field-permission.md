---
'@objectstack/skills': patch
---

docs(skills): the data skill says who reads a stored home amount and a stored base quantity

Clause-②: no
Metadata-protocol: none

`objectstack-data` now says that the field a `currencyConfig.homeAmount` or a `unitConfig.baseQuantity` stores its result in follows the field permission of the amount or quantity that declares it, with no key to opt out. `rules/field-types.md` says it at both keys: a caller who is not served the amount whole, a masked amount included, gets no home amount; a filter, a total, a save or an import that names it is refused, so the payload or the import file leaves it out; an amount with a `maskingRule` and no `requiredPermissions` serves its home amount to nobody; the rate, the factors, the codes and the date keep their own permission, and so does a roll-up on the parent. `rules/security.md`, under field visibility, says to hide or open the source and not the result. One eval case asks to hide an amount from a position and expects one `fields` row, on the amount.

Nothing an author can write changes. Both files stay at their size ceilings: the new text is paid by cuts in the same files (the link list at the top of `field-types.md`, whose headings follow it, and wording that another sentence or another skill file already carries).
