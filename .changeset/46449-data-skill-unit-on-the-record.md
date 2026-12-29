---
'@objectstack/skills': patch
---

docs(skills): the data skill teaches sharing each record with the business unit the record names

Clause-②: no
Metadata-protocol: none

`skills/objectstack-data/rules/security.md` has a new section, "Sharing with the unit a record names". An assistant asked to share each record with the business unit it belongs to now writes one sharing rule, `sharedWith: { type: 'field', value: 'owning_unit', expandAs: 'business_unit' }`, and not one rule for each unit. The section says that the application declares the field and fills it, that an empty field shares with nobody, that whoever may write the field chooses who sees the record, and where such a rule is refused.

The section is paid for by cuts in the same file. The file does not grow.
