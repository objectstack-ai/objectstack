---
'@objectstack/spec': minor
'@objectstack/service-automation': patch
'@objectstack/mcp': patch
---

feat(spec,service-automation,mcp): a flow run that succeeds says at the top level which records were refused

Clause-②: yes (widening)
Metadata-protocol: added

A `create_record` step with a list goes on past a record the platform refuses, so a run could answer `success: true` with none of its records stored, and only the step's output variable said so. The run's answer now carries `refusedWrites` beside `success`:

```json
{
  "success": true,
  "refusedWrites": [
    { "object": "asset_loan", "total": 1, "written": 0, "refused": 1,
      "first": { "code": "VALIDATION_FAILED", "message": "Name must be at most 20 characters" } }
  ]
}
```

- **One entry per object**, with the counts of all its steps and the first refusal's reason (`code` and `message`, and `userMessage` where the refusal has a text for the user). Called flows (`subflow`, `map`) add theirs. The key is absent when nothing was refused.
- **The run's outcome does not change**: `success`, `status`, `summary` and `output` are what they were.
- **Every way to start or resume a run answers it**: the action, trigger and resume routes, a flow behind an endpoint, and MCP. Each step in the run log has its own.
- **MCP `run_action` and `resume_run`** add a second text block that tells the assistant to say what was not saved, and why. The first block is unchanged.
- **After a pause, the last answer covers the whole run**, so whoever resumes it can read why a record from before the pause was refused.
- **A run that ends `refused`** (an `end` node with `outcome: 'refused'`) now carries `droppedFields` too, by the same rule as a completed one.

An absent key does not prove that no write was refused. A refusal that failed its step and that the flow handled (a `fault` edge, `try_catch`, `continue_on_error`) is counted in `summary.failed`, as before.

A flow needs no change. A caller that shows the answer to a person should show this too.
