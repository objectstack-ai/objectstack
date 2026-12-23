# fleet-write-service

A small Cloudflare Worker that receives the fleet's write requests from the fleet App's webhook. **Step 1: it records each request and writes nothing.** `.github/workflows/fleet-write.yml` still does every write. The service holds no App key and no GitHub token, and makes no call to GitHub.

| File | What it is |
|---|---|
| `worker.mjs`, `receive.mjs` | the entry, and the service: check the signature, record, answer |
| `record.mjs` | what one record holds, and why no payload text can be in it |
| `schema.sql` | the record table (Cloudflare D1) |
| `build.mjs` | bundles the Worker with the relay's own validator, stamps it, and reports a deploy that lags |
| `compare.mjs` | the service's records against the relay's runs: missed, doubled, late |
| `self-test.mjs` | `node scripts/pm/fleet-write-service/self-test.mjs --self-test`, offline |

## What it keeps

One row per delivery: delivery id, request id, dispatch time, receive time, sender login, target repository, op names, the validator's answer with a count of its reasons, the commit the service was built from, and how often the delivery arrived. ⛔ It keeps and logs no payload text. Two kept values are words a sender chose, inside a closed shape: the request id, already public as the run's name, and the repository name in the target.

**GitHub keeps the payload too.** While the App's webhook is active, GitHub stores each delivery's full payload for 3 days on the App's page (Advanced, Recent deliveries). Owners of the organization and managers of the App can read it there, and a payload can carry a security report. That is outside this service's control.

## Settings

⛔ No value goes into chat, a card, a pull request or a log. The person who holds it types it where the table says.

| Name | What it can do | Where it goes |
|---|---|---|
| `OS_FLEET_WEBHOOK_SECRET` | lets the service check that GitHub sent a delivery; it can write nothing | the App's "Webhook secret" field, and the Worker's secret of that name |
| `CLOUDFLARE_API_TOKEN` | deploys the Worker and reads and writes its table: template "Edit Cloudflare Workers" plus D1 Edit, for one account | the environment of whoever deploys |
| `CLOUDFLARE_ACCOUNT_ID` | names the account; not a secret | the same place |

## Deploy

From a clean checkout of `main`, after `pnpm install`:

```bash
cd scripts/pm/fleet-write-service
node build.mjs
npx wrangler d1 create fleet-write-records        # once: put the id it prints into wrangler.jsonc as database_id
npx wrangler d1 execute fleet-write-records --remote --file schema.sql
npx wrangler deploy
npx wrangler secret put OS_FLEET_WEBHOOK_SECRET   # once: it asks for the value
```

Then, on the App's settings page: webhook active, URL `https://…workers.dev/webhook` (the address `wrangler deploy` prints), the same secret, and the event **Repository dispatch**.

Until the secret is set the service answers 503, and GitHub lists those deliveries as failed.

## Is the deployed one current?

```bash
node scripts/pm/fleet-write-service/build.mjs --check-live https://…workers.dev
```

On a checkout of `main` it exits 0 when the service runs the same source and 1 when it LAGS. It compares one digest over every repository file in the bundle, so an unrelated commit is no lag. Every record also names the commit that answered it.

## Compare with the relay

Read the records from 10 minutes before the window to 10 minutes after it, then compare. The runs are read live with `gh`.

```bash
cd scripts/pm/fleet-write-service
npx wrangler d1 execute fleet-write-records --remote --json \
  --command "SELECT * FROM deliveries WHERE received_at BETWEEN '2027-01-04T23:50:00.000Z' AND '2027-01-08T00:10:00.000Z'" > /tmp/records.json
node compare.mjs --records /tmp/records.json --from 2027-01-05T00:00:00Z --to 2027-01-08T00:00:00Z --save-runs /tmp/runs.json
```

It prints a report to post on the card. Under 72 hours, or without an hour of 600 runs, the report is headed NOT ENOUGH and the exit code is 4. Differences exit 1. `compare.mjs`'s header defines each one.

## Turn it off

Untick **Active** on the App's webhook. Nothing else depends on the service.
