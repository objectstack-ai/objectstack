---
'@objectstack/spec': patch
'@objectstack/metadata-protocol': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(metadata-protocol,app-shell): a duplicated package's jobs arrive switched off, and the answer names them

Clause-②: yes (widening) — `notes[].code` of the duplicate answer gains one value
Metadata-protocol: none

A package made on a running system can hold a pull job. A duplicate of that package copied the job switched on, so the copy began to call the source at once, beside the original, and nothing said so. Now every copied job arrives switched off, and the Duplicate dialog names each one.

- Such a job is saved with `enabled: false` and everything else as authored. It counts as copied. The original job is unchanged and keeps running.
- While it is off, it does not run on its schedule and cannot be started by hand. Switch it on in the copy to run it.
- `notes` in the answer of `POST /api/v1/packages/:id/duplicate` has one entry per job switched off, with `code: 'job_switched_off'`, `type`, `name` and `label`. A job that was off already gets no entry. A client that switches on `notes[].code` should pass over a code it does not know.
- In Studio, the Duplicate dialog lists these jobs in the reader's language and says where to switch one on: under Advanced › Automation › Background Job in the copy.
