---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

fix(studio): a background job's preview names what a pull job pulls, and lists no runs for a job that is switched off

In Studio, the preview of a job that pulls data on a schedule said "No handler bound — the job will be a no-op", although its pull runs. The preview now shows the mapping the job pulls. A job with neither a handler nor a pull still shows the no-handler line.

A job stored with `enabled: false`, such as the job of a duplicated package, was listed with its next five runs. The preview now says the job is switched off and lists none. A cron expression that never fires is still reported.

`@object-ui/i18n` gains four `studio` keys in English and Chinese: `engine.jobPreview.switchedOff`, `.pull`, `.pullMapping` and `.pullNoMapping`.

Clause-②: yes (widening)
Metadata-protocol: none
