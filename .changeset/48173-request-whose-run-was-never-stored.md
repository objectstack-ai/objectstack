---
"@objectstack/plugin-approvals": patch
---

fix(approvals): a pending request whose run was lost when the server stopped is closed, and its record is released

Clause-②: no
Metadata-protocol: none

An approval step opens its request first, and the pause of its run is stored
after it. When the server stopped in between, the request stayed `pending` for
good: every decision answered `409 RESUME_TARGET_LOST`, and the record stayed
locked until somebody recalled the request.

The sweep that releases records held by a dead run now closes such a request
too, as `recalled`, with a line on its timeline that says the run is gone. The
record is put back and unlocked, as for any other dead run. It waits until the
request is more than an hour old and two sweeps in a row found neither a pause
nor an end of the run. A store that cannot be read closes nothing.

On several servers with `suspendedRunStore: 'memory'`, one server cannot see a
run that another one holds and closes its request after that hour. Use the
stored runs (the default) there.
