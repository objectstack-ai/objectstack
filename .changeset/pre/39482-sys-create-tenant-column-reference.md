---
'@objectstack/objectql': patch
---

fix(objectql): a non-system create of a platform table that names its organization has the organization checked like any other reference

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) only a create no organization wall judged, naming an organization that does not exist or that the caller cannot read, is refused; stored rows and metadata are untouched, so there is nothing for an upgrader to migrate -->

Who sees it: a caller that creates a row of a platform (`sys_`) table outside the system context and names the row's organization itself, where no organization wall judges that organization: every caller under the `single` posture, and, under `isolated` or `group`, a platform operator who crosses the wall. The doors are `POST /api/v1/data/sys_queue`, `POST /api/v1/data/sys_assignment_rule` or any other platform table that carries the platform's organization column, an import, a batch insert, or a user-context automation. The Setup forms send no organization, so they are not reached.

- **The crossing operator:** a platform operator with no active organization, whose write the wall lets cross without judging the organization. A create naming an organization that does not exist is refused; one naming an organization the operator can read is stored, as before.

- **Before:** the organization column is read-only, and the reference check skipped every read-only column, on the ground that the read-only strip had already taken a caller's value. A create of a platform table is the one write that strip does not judge, so the value was stored as sent and never checked: a row could be stored under an organization id that names no organization, wherever the organization wall does not judge the column (the `single` posture, or a caller the wall lets cross).
- **Now:** that value is checked as the lookup it is. An organization that does not exist, and one the caller cannot read, answer `400 VALIDATION_FAILED` with one `fields` entry, `organization_id` with code `reference_not_found`, and nothing is stored. The two answers are the same.
- **Not reached:** a member under `isolated` or `group`, whose organization the wall judges: the wall refuses a value outside the caller's organizations, as before, and under `group` a member organization that is not the active one is stored, as before (ADR-0105 D5); a create that names no organization (the write's own organization is stamped, as before); a system write (seed replay, package install, boot); an update (the read-only strip takes the value, as before); a value a `beforeInsert` hook wrote over the caller's; an app object's organization column, which the create strip still takes.

**BREAKING** for a caller that creates a platform-table row outside the system context, where no organization wall judges the organization (the `single` posture, or a platform operator crossing the wall), naming an organization that does not exist or that it cannot read: it answered 2xx and stored the row under that id; it answers 400 `VALIDATION_FAILED` and stores nothing.
The fix for a caller: name an organization it can read, usually its active one, or name none and let the write's organization be stamped.
