# fleet-write-service

A small Cloudflare Worker that receives the fleet's write requests from the fleet App's webhook. It has four modes:

- **`record`, the default:** it records each relay request and writes nothing. `.github/workflows/fleet-write.yml` does every write. The service makes no call to GitHub.
- **`trial`:** it also executes comments and label changes, as the fleet App, for the seats that ask for it with `OS_FLEET_ROUTE=service`. Every other seat stays on the relay. It needs the App's private key.
- **`write`:** the same, for every seat.
- **`write-all`:** also assignees, card edits, new cards, new pull requests, review requests, ready, draft and auto-merge. `ALL_SERVICE_OPS` in `service-route.mjs` is the list. A stroke with one of the last three gets a token that also holds `contents`, and `workflows` for turning auto-merge on; it is made for that stroke and revoked after it.

⛔ In every mode, strokes for a private repository stay on the relay, all but those that only set labels, people or a state (`TEXTLESS_OPS`). A seat's tool reads that from GitHub before each stroke, and the service refuses one that comes all the same, with zero writes; an answer that is not a plain "public" counts as private.

⛔ Leaving `record`, going from `trial` to `write`, and from `write` to `write-all`, are each the maintainer's decision (#43325).

| File | What it is |
|---|---|
| `worker.mjs`, `receive.mjs` | the entry, and the service: check the signature, record, answer |
| `record.mjs` | what one record holds, and why no payload text can be in it |
| `writer.mjs` | the one queue every write goes through, and why none is done twice |
| `pace.mjs`, `github.mjs` | the pace for the whole App; the narrow tokens and the check runs |
| `../fleet-write/service-route.mjs` | which route a stroke takes and where its answer is read; the seat side imports it too |
| `schema.sql` | the record table (Cloudflare D1) |
| `build.mjs` | bundles the Worker with the relay's own validator, stamps it, and reports a deploy that lags |
| `cloudflare.mjs` | deploys the service and reads its records back; the workflow runs it |
| `compare.mjs` | the service's records against the relay's runs: missed, doubled, late |
| `self-test.mjs`, `writer.battery.mjs` | `node scripts/pm/fleet-write-service/self-test.mjs --self-test`, offline |

## What it keeps

One row per delivery of a relay request: delivery id, request id, dispatch time, receive time, sender login, target repository, op names, the validator's answer with a count of its reasons, the commit the service was built from, and how often the delivery arrived. ⛔ This table and the logs hold no payload text. Two kept values are words a sender chose, inside a closed shape: the request id, already public as the run's name, and the repository name in the target.

**GitHub keeps the payload too.** While the App's webhook is active, GitHub stores each delivery's full payload for 3 days on the App's page (Advanced, Recent deliveries). Owners of the organization and managers of the App can read it there, and a payload can carry a security report. That is outside this service's control.

In every mode but `record` the queue also holds the payload of a stroke sent to it, until the stroke has run or was refused. Then the payload is deleted. The request id and the outcome stay for 7 days. Strokes for a private repository (all but `TEXTLESS_OPS`) and the advisory ops stay on the relay.

## Writing

A seat's tools choose the route before they send: the service when its status check run is at most 5 minutes old and says `writing` (or `trial`, for a seat with `OS_FLEET_ROUTE=service`), and the stroke holds only ops the status lists. The list follows the mode, so a deploy moves every seat with it; a checkout from before `write-all` stays with the first four ops. Everything else goes to the relay. The service says that it is not writing when no delivery arrived for 15 minutes, and while GitHub has asked for a back-off longer than a minute. It still says `writing` while the App's comments fill the minute; a comment that then waits too long ends with zero writes. The status names how many content-creating requests of the App it saw in the last hour. It does not count the service's own check runs. That number holds nothing back: the relay would write the same strokes with the same App. The two routes have different event types, so no request can run on both.

The answer is a check run named `fleet-write <request id>` on the repository's first commit:

| Check run | Meaning |
|---|---|
| none, 150 s after the dispatch | nothing was written and nothing will be. A resend is safe |
| `in_progress` | started; it may have written |
| completed, `success` | written |
| completed, `failure` | refused, too old or failed. The title says which, and the summary names what landed |
| completed, `timed_out` | cut off, or GitHub gave no answer to a write. It may have written: read the target before any resend. The seat's tool exits 6, UNCONFIRMED |

The number of a card that a written stroke created stands in the first lines of the summary, where the seat's tool reads it.

### Turn writing on

After the maintainer's approval, in this order:

1. The App has the permission **Checks: Read and write**.
2. On the App's page, generate a second private key, for this service alone. ⛔ Not the relay's key: this one must be deletable without stopping the relay.
3. In Cloudflare, on the Worker's settings page, add it as the secret `OS_FLEET_PRIVATE_KEY`. It does not go through this repository, and a deploy keeps it.
4. In the environment `fleet-write-service`, set the variable `FLEET_WRITE_SERVICE_MODE` to `trial`, then run the workflow "Fleet-write service" by hand with the task `deploy`. The seats on trial prefix their tools with `OS_FLEET_ROUTE=service`, on a checkout that holds the mode `trial`; an older one stays on the relay.
5. After the trial and a second approval, set it to `write` and deploy again. Every seat whose checkout holds #44172 then takes the service.
6. For the other ops, after an approval of its own, set it to `write-all` and deploy again. Back to `write` the same way: until a seat reads the new status, a stroke with one of those ops is refused with zero writes, and a resend is safe. One the queue already holds is still written.

### Turn writing off

Any one of these is enough. Seats take the relay again by themselves within 5 minutes; a stroke sent to the service until then reads NEVER STARTED, and a resend is safe. For one seat at once: `OS_FLEET_ROUTE=relay`.

- Set the environment's `FLEET_WRITE_SERVICE_MODE` to `record` and run the same workflow. ⛔ Do not delete it instead: GitHub then falls back to a variable of that name in the repository or the organization. What the service still holds is closed with zero writes.
- Delete the service's own key on the App's page. This one takes up to 10 minutes: a token already issued is used for 4 more.
- Untick **Active** on the App's webhook. This one takes up to 20 minutes instead of 5.

⛔ Reverting the change that brought the writer is not a way back. It takes away a Durable Object class that Cloudflare still stores, and the deploy is expected to be refused (not tried), which leaves the running version in place. To remove the class, a deploy must declare it deleted; that also deletes the queue.

## Settings

⛔ No value goes into chat, a card, a pull request or a log. The person who holds it types it where the table says.

The first four live in the environment `fleet-write-service` of this repository: Settings, Environments, New environment. **Before typing a value, set "Deployment branches and tags" to selected branches and add `main`**, so that no other branch's workflow can read them.

| Name | Kind | What it can do | Also goes |
|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` | secret | deploys the Worker and reads and writes its table: template "Edit Cloudflare Workers" plus D1 Edit, for one account | nowhere |
| `CLOUDFLARE_ACCOUNT_ID` | variable | names the account; not a secret | nowhere |
| `OS_FLEET_WEBHOOK_SECRET` | secret | lets the service check that GitHub sent a delivery; it can write nothing. A long random string | the App's "Webhook secret" field, the same value |
| `FLEET_WRITE_SERVICE_MODE` | variable | `trial`, `write` or `write-all` lets the service write; `record`, or no such variable anywhere, and it only records. ⛔ Each of the three needs the maintainer's approval | nowhere: ⛔ never in the repository or the organization as well |
| `OS_FLEET_APP_ID` | variable of the organization, already there for the relay | names the App; not a secret | nowhere |

## Deploy

`.github/workflows/fleet-write-service-deploy.yml` deploys on a change on `main` to any file the bundle holds, and by hand: Actions, **Fleet-write service**, Run workflow. It runs `cloudflare.mjs deploy`: build, create the database if the account has none, apply `schema.sql`, upload the Worker with its secret, and check that the live service answers with this source. A service that is writing is first asked to finish the stroke in hand and take no other; the uploaded version starts again at once, so a deploy holds writes for a few seconds. A missing setting is a red run that names it.

The first run prints the webhook URL. Then, on the App's settings page: webhook active, that URL (`https://…workers.dev/webhook`), the same secret, and the event **Repository dispatch**.

To change the webhook secret, type the new value in both places and run the workflow. Until both hold it, deliveries are answered 401.

## Is the deployed one current?

```bash
node scripts/pm/fleet-write-service/build.mjs --check-live https://…workers.dev
```

On a checkout of `main` it exits 0 when the service runs the same source and 1 when it LAGS. It compares one digest over every repository file in the bundle, so an unrelated commit is no lag. Every record also names the commit that answered it.

## Compare with the relay

Run the same workflow with the task `compare` and a window in UTC. Write both times with their `Z`. It reads the records from 10 minutes before the window to 10 minutes after it and the runs live from GitHub, and puts the report into the run's summary. With the Cloudflare settings in the environment and `gh` signed in, the same by hand:

```bash
node scripts/pm/fleet-write-service/cloudflare.mjs records --from 2027-01-05T02:00:00Z --to 2027-01-05T14:00:00Z --out /tmp/records.json
node scripts/pm/fleet-write-service/compare.mjs --records /tmp/records.json --from 2027-01-05T02:00:00Z --to 2027-01-05T14:00:00Z --save-runs /tmp/runs.json
```

⛔ The records file names target repositories: it stays on the machine that read it.

It covers the relay's strokes alone: one the service took has no run to compare with. It prints a report to post on the card. Under 12 hours, or without an hour of 600 runs, the report is headed NOT ENOUGH and the exit code is 4. Differences exit 1. `compare.mjs`'s header defines each one.

## Turn it off

Untick **Active** on the App's webhook. In the mode `record` nothing else depends on the service; in every other mode, turn writing off first.
