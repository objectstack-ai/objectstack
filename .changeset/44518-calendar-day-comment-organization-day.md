---
'@objectstack/spec': patch
---

docs(spec): the calendar-day helpers' comments say that a bare day is the organization's day

Clause-②: no
Metadata-protocol: none

The comments on `nextUtcCalendarDay` and `utcInstantMs` (`@objectstack/spec/data`) said that a bare day such as `2026-10-01`, compared with a date-time field, starts at midnight UTC. The server reads it as the organization's day, from the first instant of that day in the organization's time zone. The comments now say so, and name the cases that still read the UTC day. No code changes.
