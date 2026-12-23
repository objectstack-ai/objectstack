---
'@objectstack/scenarios': patch
---

feat(qa): the skill-evals grader takes a form scoped to code, `must_not_contain_in_code`

Clause-②: no
Metadata-protocol: none

A skill eval case can now list `assertions.must_not_contain_in_code` beside `must_contain`, `must_contain_any` and `must_not_contain`: tokens refused only inside the answer's fenced code. A wrong answer that writes a refused key in its code fails, and a right answer that quotes the same key in its prose, to say it is refused, passes. Matching stays literal and case-sensitive.

- Code is the lines inside a fenced block (backticks or tildes, any language or none, a block left open running to the end of the answer). An inline code span is not code.
- A case without the key grades, hashes, records and summarises exactly as before.
- The reader now refuses an `assertions` key it does not know, so a misspelt one is reported instead of grading nothing. No case in the catalog holds one.
