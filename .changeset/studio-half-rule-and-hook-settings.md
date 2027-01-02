---
'@object-ui/app-shell': patch
---

fix(studio): an unfinished validation rule is asked about before it is dropped, and a hook's settings keep their width

Clause-②: no
Metadata-protocol: none

- **Validations tab.** A new rule that is not complete yet is kept on the page only. The menu, another tab of the object, the close button and a reload dropped it without a word, while the page said "Your changes are kept here". Each of them now asks first, and Cancel keeps the rule.
- **Hooks tab, More fields.** "Timeout Ms" and "Run As" were about 30 px wide, and their labels ran into the next one. Every setting now has the full width of the form.
