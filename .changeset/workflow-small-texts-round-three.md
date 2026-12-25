---
'@objectstack/service-automation': patch
'@objectstack/spec': patch
---

fix(service-automation): a resume that comes second to another one says to read the run again, not to retry

Clause-②: no
Metadata-protocol: none

- When a run waits for a flow it called, and another resume takes the called flow at the same moment, the second resume is refused with `RESUME_IN_PROGRESS`. Its message said to retry, and a retry can answer the next step in place of the one it was meant for. It now says that the other resume carries the called run on, and to read the run again before resuming it. The code, the status and what is stored are as before. The contract of `AutomationResult.code` says the same.
- The contract of `ResumeSignal` names both cases in which `output`, `branchLabel` and `variables` are not taken: the called run or batch item ended without a result, or a restored pause holds the result it handed over.
