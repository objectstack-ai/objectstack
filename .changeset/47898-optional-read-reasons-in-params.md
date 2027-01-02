---
'@objectstack/formula': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): the console has words for the two optional reads that no spelling repairs

Clause-②: yes
Metadata-protocol: none

- `validateExpression`'s refusal `cel-optional-read` now says in its `params` why a read has no spelling that works. An entry of `reads` carries `unresolvedReference` (`record.owner`) where the site does not resolve the reference the read goes through, or `filterComparison` (`record.<field> == <value>`) where the condition compiles to a query filter and does not compile with the plain read either. Before, such an entry carried its `reference` alone. The code, the sentences and what is refused are unchanged, and both params are optional.
- The console words both cases: Studio in Chinese, and the condition field of the Setup assignment-rule form in each of its eleven languages. Before, it had no words for them and fell back to the engine's English sentence.
