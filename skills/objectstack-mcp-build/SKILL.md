---
name: objectstack-mcp-build
description: >
  Build or change an ObjectStack app's metadata through its MCP draft door
  (list_metadata_items, get_metadata_item, save_metadata_draft, list_drafts,
  delete_metadata_draft, describe_object_access), with no project files: read
  what exists, load the type's domain skill, save a draft, read the publish
  verdict the save answers, repair it, and hand the Studio review route to a
  person. Use when connected to an environment over MCP and asked to add or
  change an object, field, view, page, dashboard, flow, action or permission
  there, before the first save ("build an app", "add a field", "建一个应用",
  "加个字段", "做个审批流"), or asked who may do what on an object there ("who
  can delete accounts?", "谁能看合同"). Do not use for metadata written in a
  project's files (the domain skills cover that) or to answer a question from
  the app's records (objectstack-ask).
license: Apache-2.0
compatibility: Requires an environment whose @objectstack/runtime 19.x serves the MCP draft door (none through 18.6.0 does), on a connection granted metadata:write
metadata:
  author: objectstack-ai
  version: "19.0.0"
  domain: process
  tags: mcp, build, draft, save_metadata_draft, verdict, studio, no-project, 草稿
---

# Building an ObjectStack app through the MCP draft door

This door saves drafts only: a person reviews and publishes them in Studio.
Each tool's description governs its arguments and reply.

## 1. Check the door

- The tools: `list_metadata_items`, `get_metadata_item`, `list_drafts`,
  `describe_object_access`, `save_metadata_draft` and `delete_metadata_draft`,
  listed only with the `metadata:write` scope, for a user who may manage
  metadata.
- Not listed: say you cannot author here and stop.
- Refused `PERMISSION_DENIED`: relay its message and stop what it refuses,
  the door or one type or item. Never write records instead.

## 2. Read what exists

- `list_metadata_items` for each type you write, then `get_metadata_item`
  for each item you change or name (a view's object). `describe_object`
  reads an object's fields where listed.
- Only an `app` item's `navigation` opens objects, boards and dashboards to a
  person. A new app's package has no `app` item: save one right after its
  objects, an entry for each; again as a board, page or dashboard joins.
  A package with one gets no second: add the entries to it or ask. Adding to
  an existing app: add its entry or report you did not. A field or flow
  change leaves navigation alone.
- Change an item: read it whole, edit that, save it whole.
  Reuse existing names, namespace prefix included; never guess.
- A save names a package: for an item you change, the one its list entry
  names. A new item's save without one is refused, listing the writable
  packages: use the only one, or ask which.

## 3. Load the type's domain skill

Load it first: its text is your contract. Follow its `node_modules`
pointers if you can read files. Else read the lean contract
(`contract: true`), drill to your key with `contractPath`; the save checks
you. Write only keys these show.

| You write | Skill |
|:--|:--|
| Object, field, validation, permission set or seed | objectstack-data |
| View, app, page, dashboard, report, dataset or action | objectstack-ui |
| Flow, approval, job or webhook | objectstack-automation |
| Agent skill, tool or knowledge source | objectstack-ai |
| Translation | objectstack-i18n |
| Any expression: formula, condition or filter | objectstack-formula |

An item is the JSON literal a project passes to its `define…` helper.

## 4. Save, then read the verdict

- `save_metadata_draft`, one item a call, an object before what reads it, a
  new `app` after its objects, before any flow.
- A refused save saved nothing: fix what its `error` names, save again.
- An accepted save's reply carries the verdict:

| Reply | Do |
|:--|:--|
| `verdict.refusals` not empty | Fix as each `hint` says, save again till none is left. A rename leaves the old-name draft, blocking the package's publish: `delete_metadata_draft` it, or say it stays. |
| `verdict.publishable: true` | Done. Tell the user the `verdict.advisories`. |
| `verdict: null` | Saved, not judged; `verdictWithheld` or `verdictError` says why. Say so. |

- Never clear a refusal by dropping what the user asked for. Where the hint
  leaves the user a choice, ask.
- `list_drafts` before you report. Not every draft is yours. Empty
  after a publish: published, not lost.
- Wrote permission sets? First check every position's writes (objectstack-data
  `rules/security.md`); give the person its explain step for after publishing.

## 5. Hand over

- Nothing you saved is live: never say an item is published, live or in use,
  or look for another way to publish.
- Report each draft you saved as `list_drafts` judges it, not as a
  save reply did: its type, name and package, any refusal left, and that it
  is publishable, or passed a check, only where that verdict says so. Name
  the `app` item that opens what you saved, or say none does.
- Give the save reply's `review` routes as written (`changes` for the package,
  `item` for one draft).

## Who may do what on an object

- Asked who can read, create, edit or delete an object, or whether a position
  or a person can: call `describe_object_access` on the first ask. Never
  answer from documentation, or by reading permission sets one by one.
- A `baseline` set is held beside the positions and counts its row shows
  (`member`: by every non-external member).
- Say each part under `notRead` as not read, with its reason, never as no
  access.
