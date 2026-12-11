---
'@objectstack/lint': minor
'@objectstack/metadata-protocol': minor
'@objectstack/spec': minor
---

feat(lint,metadata-protocol)!: a tool record saved in an environment is judged at publish

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered tool-record-binding-judged-at-publish -->

**BREAKING** accept-set narrowing of the publish door: a tool record saved in an environment (Studio, REST `/meta`, the MCP draft door, and every record of an app's `.custom` pair) is now judged when it is published, by the rule `os validate` runs on project files (`validateAiToolRecords`), with the same verdict. `ToolSchema` is unchanged; a record already published keeps being read and only its next publish is judged. No switch restores the old behaviour.

- **Refused at publish (422 `INVALID_METADATA`).** A binding naming an action or flow the record's package does not declare (`ai-tool-binding-target-unknown`, with the name to write when one is close), a target another package declares (`ai-tool-binding-target-out-of-reach`), an action with no headless path (`ai-tool-binding-not-headless`), and a required action input with no source (`ai-tool-binding-input-unsourced`). `ai-tool-binding-mcp-unnarrowed` rides the 2xx as a warning.
- **What it is judged against.** On a `tool` write only, the server reads the environment's actions and flows (registered and stored, every package's), with the objects it already reads, and hands them to the rule beside the per-write snapshot: the record's own package, and for a record in an app's pair its base app, are in reach. Actions and flows the same publish batch declares join the record's package, so a package publishing an action beside the record that binds it resolves it. Every other write type reads none of it.
- **Pair base not installed.** A target missing from a pair whose base app is not installed is a warning, as in `os validate` when the artifact does not carry the base.
- **Nothing judged, said so.** A server whose registry cannot list its packages' actions and flows judges nothing and puts the warning `tool-record-binding-unjudged` on the verdict. A record saved with no package is not judged here; the tool-record door refuses it at every call.
- **The G-f listing** (`tool-record-opens-base-target`, what a pair's record opens of its base app) now reads the same targets, stored rows and the batch's drafts included.

Fix: bind an action or flow of the record's own package (or, in an app's pair, of its base app), as `os validate` prescribes; `os explain RULE` prints each rule, and `os migrate meta --from 18` lists the entry `tool-record-binding-judged-at-publish`.
