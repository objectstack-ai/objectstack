---
'@objectstack/skills': patch
---

docs(skills): the objectstack-formula date trap names a date ordered against a number

Clause-②: no
Metadata-protocol: none

`skills/objectstack-formula/SKILL.md`, trap 5, one sentence: "The build refuses date arithmetic (`end - start`, `date + n`)" becomes "The build refuses date arithmetic (`end - start`, `date + n`) and a date ordered against a number". The build refuses `record.due_date > 5` and `record.due_date > record.amount` wherever a record or flow expression is judged (`date-number-ordering`), and the skill named date arithmetic alone, so an agent kept writing a condition the build rejects. The two rewrites the sentence already lists are the ones the refusal prescribes: a day count ordered against the number (`daysBetween(today(), record.due)`), or the date ordered against a date (`daysFromNow(n)`).
