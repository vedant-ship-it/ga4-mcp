# GA4 MCP — Herbal Hills

Hosted MCP server giving Claude read access to Herbal Hills GA4 properties.
Built to replace Windsor.ai for GA4 data.

Starts with Center and PVT. Prime (`425349676`) and the Online Shop are a
variable change, not a code change — add them to `PROPERTIES` when their
service-account access is granted.

## Why a service account, not OAuth

The Google Ads MCP uses an OAuth refresh token tied to a person's login. That
created three problems: passkey prompts blocking authorisation, a refresh token
that could be revoked out from under n8n, and credentials that die when a person
leaves.

GA4 avoids all of it. The service account is added as a **Viewer** on each
property under Admin → Property access management. It has no password, no
passkey, no OAuth consent screen, and nothing a revoke call can cascade into.

## Design

| Decision | Choice |
|---|---|
| Transport | Streamable HTTP, stateless |
| Server instance | New `McpServer` + transport per request (CVE-2026-25536 mitigation) |
| API | GA4 Data API `v1beta` (REST) |
| Auth | Service account JWT bearer flow, signed in-process with `node:crypto` |
| Access | Read-only. GA4 has no write surface worth exposing. |

## Tools

- `list_properties` — configured divisions plus everything the service account can reach
- `get_traffic_overview` — users, sessions, engagement, key events
- `get_traffic_sources` — by source/medium, channel group, campaign or source
- `get_top_pages` — page views or landing pages
- `get_events` — events by count
- `get_conversions` — key events by event name or by converting source
- `get_breakdown` — device, country, city, browser, OS, language
- `get_realtime` — active users in the last 30 minutes
- `run_report` — arbitrary dimensions and metrics with an optional filter
- `list_dimensions_and_metrics` — exact API names, including custom fields

### keyEvents vs conversions

GA4 renamed the `conversions` metric to `keyEvents`. Which name a property
accepts depends on when it was created, so the conversion tools try `keyEvents`
first and fall back to `conversions` on a 400. Set `CONVERSION_METRIC` to force
one if the fallback ever misbehaves.

## Deployment runbook

### 1. Repo
```bash
git init && git add . && git commit -m "GA4 MCP"
git remote add origin git@github.com:<you>/ga4-mcp.git
git push -u origin main
```
Leave Railway's **Root Directory blank**.

### 2. Grant property access
In each GA4 property: Admin → Property access management → `+` → Add users →
the service account email → untick "notify by email" → role **Viewer** → Add.

### 3. Railway variables
Open the downloaded service account JSON and copy two fields:
- `client_email` → `GA_CLIENT_EMAIL`
- `private_key` → `GA_PRIVATE_KEY` (the whole value, BEGIN/END lines included)

Set `PROPERTIES` to `{"center":"471442703","pvt":"334851553"}`.

The JSON file itself never goes in the repo — `.gitignore` blocks it.

### 4. Verify
```bash
curl https://<your-app>.up.railway.app/health
```
Then connect `https://<your-app>.up.railway.app/mcp` as a custom connector and
ask Claude to *list my GA4 properties*.

## Notes

- The Admin API call in `list_properties` may fail if the Google Analytics Admin
  API isn't enabled in the Cloud project. Reporting still works regardless —
  the tool reports the failure and carries on.
- `PRIVATE_KEY` newlines: Railway stores `\n` literally. The config layer
  converts them back, so paste the key either way.
