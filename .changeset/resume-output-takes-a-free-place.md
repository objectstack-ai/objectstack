---
'@objectstack/service-automation': minor
'@objectstack/spec': minor
---

feat(service-automation)!: a resume's `output` takes a place the run holds nothing in

Clause-②: no (narrowing)
Metadata-protocol: semantic
Skills-docs: none — no published skill teaches the resume body; `content/docs/automation/flows.mdx` carries the rule and is updated here

**BREAKING** What a caller sends in `output` when it continues a paused flow run is kept under the waiting step's id, and only where the run holds nothing yet. A key that would land on, inside or above a name the run holds answers `400` `INVALID_SIGNAL` and names the key. It binds every caller of `POST /automation/:name/runs/:runId/resume` and of `resume()` in process, and a run that waits on a flow it called is judged at that flow's own step.

- A name the run holds is any variable, the trigger's `record` and `previous`, a column of the record, what a step wrote, and what the waiting step published at its pause (`waitUntil` of a timed `wait`).
- The place under the id of another step of the flow is that step's, whether the run reached it or not: at a step `ask` beside a step `ask.calc`, a key `calc` is refused.
- A variable declared under the waiting step's id takes the answer as long as it has no value before it. One with a `defaultValue`, or an input the start gave, is held.
- The place counts, not the spelling: at a step `ask`, `{ "calc.fee": 1 }` and `{ "calc": { "fee": 1 } }` are both `ask.calc.fee`.
- A list is sent whole. A key that runs into a list, one that an earlier answer holds or one sent in the same `output`, is refused, with a number in it or not: beside `{ "items": [1, 2] }`, a key `items.0` or `items.count`.
- A key of `output` has at most 100 dot-separated parts, and all its keys together have at most 10,000. More answers the same `400`.
- A step that failed, was tried again and waits takes an answer as any other. Its own `STEP.error` is held.
- When the flow comes back to a waiting step, what an earlier resume of the same step sent may be sent again. A value the flow changed since is the flow's, and is refused.
- `STEP.$answered` is a name of the engine's: a resume that sends a `$answered` key, at any depth of `output` or `inputs`, answers `400` `INVALID_SIGNAL`, and what a step puts out under it is not kept. A start binds no variable whose name has a `.$` in it, a declared one included: its `defaultValue` or start value does not apply. A column of the trigger's record with such a name is read through `record`, and registering a flow logs a `warn` for a declared variable with one.
- An approval's decision is not a caller's resume and is as before.

A refused resume applies nothing and leaves the run paused. A run that is already paused at a second round when this release is installed holds no record of the earlier answer: the same name is refused, and a resume without it goes on.

Fix: give the waiting step an id that no variable has.

- FROM a `wait` step `payment` beside a variable `payment`
- TO a `wait` step `wait_payment`, with the flow reading `wait_payment.amount`

A flow that tidies an answer and asks again assigns the result to a name of its own.

- FROM an assignment to `ask.note`
- TO an assignment to `note_clean`, with `ask.note` left as it was sent

A variable declared as the place for an answer has no default, and a condition asks whether the answer is there.

- FROM a variable `wait_payment.amount` with `defaultValue: 0`, and the condition `wait_payment.amount > 0`
- TO the variable with no default, and `has(vars.wait_payment) && has(vars.wait_payment.amount) && vars.wait_payment.amount > 0`

A declared variable has no `.$` in its name.

- FROM a variable `cfg.$mode`
- TO a variable `cfg_mode`, renamed wherever the flow reads or writes it

Registering a flow logs one `warn` for each step that waits for a resume and whose id is the name of a variable of the flow, `record`, `previous`, or shares its start with another step's id, and for one with a variable under its id that has a default or is an input. The flow registers and runs. A step whose type is registered after the flow is not judged.

One text reads another value. Where the run holds an object under a dotted name (`ask.calc`) and a name inside it (`ask.calc.fee`) entered the run later, `{{ ask.calc.fee }}` shows the later one, as a condition reads it, and `{{ ask.calc }}` shows the object with it. A list, a text or any other value held on the way is shown as it is, and so is a declared variable. What a condition or a computed value reads is unchanged.

<!-- adr-0087: registered resume-output-takes-a-free-place -->
