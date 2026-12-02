---
'@objectstack/runtime': patch
---

fix(runtime): `list_drafts` answers in bounded time when many drafts are pending

Clause-②: no
Metadata-protocol: none

`list_drafts` on the MCP draft door (and on the in-process authoring tools that share it) used to judge every pending draft, one after another. Each verdict is a strict draft read and a publish judgement, and its cost grows with the size of the draft's package. With 500 drafts on a remote database the call never answered. Now:

- Every pending draft is still listed, in the same order, with the same fields.
- One call judges at most 50 drafts, most recently saved first, and starts no new verdict once 20 seconds have passed since the call began. The verdict that is running when the time runs out still finishes.
- A draft that was not judged answers `verdict: null` with `verdictWithheld: { code: 'MAX_RECORDS_EXCEEDED', message, status: 400 }`. A withheld verdict already had this shape, and the console's draft review card shows it as "Verdict withheld".
- The answer gains `judged`, the number of drafts that were judged. When some were not, it also gains `notJudged`, a sentence that says how many were left out and to pass `package` to list fewer.
- The tool description says that verdicts are bounded and how to narrow the list.

Nothing else changes: the input schema is the same, and a list under the bound answers as before, plus `judged`.
