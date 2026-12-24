---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

fix(studio): a background job's preview says what the job runs, and lists no runs for a job that is switched off

In Studio, the preview of a job that pulls data on a schedule said "No handler bound — the job will be a no-op", although its pull runs. The preview now shows the field mapping the job pulls. A job whose code is a `body` got the same line; it now says the job runs its own script. The no-handler line stays for a job with no handler, body or pull.

A job stored with `enabled: false`, such as the job of a duplicated package, was listed with its next five runs. The preview now says the job is switched off and lists none. A cron expression that never fires is still reported.

`@object-ui/i18n` gains five `studio` keys in English and Chinese: `engine.jobPreview.switchedOff`, `.pull`, `.pullMapping`, `.pullNoMapping` and `.ownScript`.

Clause-②: yes (widening)
Metadata-protocol: none
