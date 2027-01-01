---
'@objectstack/formula': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): a condition on an optional read says how to repair it, in the author's language

Clause-②: yes
Metadata-protocol: none

- In Studio, a condition such as `record.?a > 1` was refused with the engine's own fault, and the two spellings that work were left out. The condition field and the flow panels now name them, in English and in Chinese. Every other engine fault keeps its plain sentence. Where the engine prints the line with a `^` under the fault, the field now sets it in a fixed-width font, so the mark stands under its spot.
- The condition field of the Setup assignment-rule form gives the same advice, in each of its eleven languages.
- `validateExpression` reports this refusal under a code of its own, `cel-optional-read`, with the operator and, for each optional read, its spellings as `params`. It was `invalid-cel` before. The sentence, what is refused and the `role`, `detail`, `celCode` and `pos` params are unchanged. A consumer that keys on `invalid-cel` and means this fault too adds the new code.
