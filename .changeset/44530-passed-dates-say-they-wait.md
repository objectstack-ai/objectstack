---
'@objectstack/plugin-sharing': patch
---

fix(sharing): Setup says when a passed membership or assignment date still waits for some people

Clause-②: no
Metadata-protocol: none

When the date of a business unit membership or a position assignment passes, a background job (`sharing_passed_dates_recompute`) brings the records shared with the person, and the person's primary unit, in step. When that kept failing for somebody, the job tried again every five minutes, and only the server log said clearly that a date was waiting.

Now such a run is a failed run of the job:

- **Setup → Audit & Data → Job Runs** shows it as `failed`. Its error says for how many people a date waits and since when, for example "Waiting for 2 people since 2026-03-02 09:00 (UTC)". It names nobody; the server log does.
- After three failed runs in a row the administrators get the existing message about a job that keeps failing, with a link to these runs. Failing Jobs in Setup switches it off or changes the number.
- The next run that completes is a `success`, and the count of failures starts again at 0.

Before, these runs were recorded as `degraded`, which counts as no failure and tells nobody. **Expect the message soon after the upgrade if a date is already waiting on your installation.** A run that ends because the server stops is still `degraded`.

What the job does, and when, is unchanged.
