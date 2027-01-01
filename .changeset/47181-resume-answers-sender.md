---
'@objectstack/service-automation': patch
'@objectstack/plugin-approvals': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

An approver is told why the flow stopped in their own language, no longer in that of the person who started it

Clause-②: yes (widening)
Metadata-protocol: none

The answer to a decision, to a screen's next step or to any other resume is in the language of whoever sent it: a hook's or an action's refusal, a text marked `locale: 'caller'`, a refusing `end`, the flow's closing message, the next screen. Before, a person who approved in English a step of a flow started in Chinese was told in Chinese why the next step stopped. On a run a record change started, an approver used to read the declared sentence and now reads its translation.

The run's history keeps such a sentence as it was told: the refusal of an `end`, and a refused write's message in the run's error and step log, are in the language of whoever resumed that leg, for every later reader of the run. They used to be in the starter's.

Who the run acts for and what it may read stay as they were, and it keeps the language of the person who started it for what comes later: a screen it waits at is stored in that language, and so is what it does later with nobody waiting for an answer, such as the steps after a timed wait.

`ResumeSignal.locale` is new and optional. The resume route, `resume_run` and the approval doors send the request's language in it; a request body cannot. Code that calls `automation.resume()` for a person passes `ExecutionContext.locale`; without it the answer is in the run's own language, as before.
