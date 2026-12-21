# Customer Finder: n8n Lead Generation Workflow

A webhook-triggered n8n workflow that finds or receives leads, scores them against your ideal customer profile (ICP), filters out poor fits and duplicates, saves the qualified ones to Google Sheets, and alerts you in Slack and by email.

## Files

| File | Purpose |
|---|---|
| `customer-finder-workflow.json` | Main workflow (17 nodes). Import into n8n. |
| `customer-finder-error-alerts.json` | Catch-all error workflow that emails you if anything fails unexpectedly. |
| `src/validate.js`, `src/score.js` | Code node source (readable copies). |
| `src/build.py` | Regenerates both workflow JSON files from the source. |
| `tests/run.js`, `tests/expr.js` | Local tests for the scoring logic and node expressions (`node tests/run.js`). |
| `tests/payloads.json`, `tests/send-test-requests.sh` | Sample requests and a curl helper for testing a live instance. |

## How it works

```
Lead Webhook (POST, header auth)
  -> Validate & Normalize
  -> Valid Request? --no--> Respond 400 (lists what is wrong)
       |yes
  -> Search Mode? --yes--> Apollo People Search --error--> Respond 502
       |no (inbound)            |
       +-----------> Score & Qualify --error--> Respond 500
                        |-> Respond 200 (summary + top 10 leads)
                        |-> Split Leads -> Keep Qualified Leads (filter)
                              -> Save to Google Sheets (upsert on lead_key)
                              -> Bundle for Alerts -> Slack Alert + Email Digest
```

Two ways to call it:

1. Search mode: `{"search": {...}}` queries Apollo's People API Search (`POST /api/v1/mixed_people/api_search`) for net-new prospects by title, seniority, location and company size. That endpoint uses no Apollo credits but does not return emails or phone numbers, so leads it finds show "email available via enrichment" when Apollo has one.
2. Inbound mode: `{"leads": [...]}` or `{"lead": {...}}` qualifies leads from web forms, CSV imports, Typeform, a CRM, and similar sources (up to 500 per request).

## Scoring (0 to 100)

| Signal | Points |
|---|---|
| Title matches ICP keywords (performance, QA, SRE, engineering...) | +30 |
| Decision-maker seniority (CTO, VP, head, director, manager...) | +20 |
| Target industry (banking, fintech, e-commerce, SaaS...) | +20 |
| Company size within `minEmployees` to `maxEmployees` (50 to 10,000) | +15 |
| Target country (US, Canada) | +10 |
| Business email / LinkedIn profile / email available in Apollo | +5 each |
| Personal email domain (gmail, yahoo...) | -10 |

Grades: A is 80 or more, B is 60 or more, C is 40 or more, D is below 40. A lead qualifies when its score is at least `minScore` (default 60), it has a contact path, and its domain is not on `excludeDomains`. Duplicates in a request are removed by email, then LinkedIn URL, then Apollo ID, then name plus company. Repeat leads across runs update the existing sheet row instead of adding a new one.

The default ICP targets buyers of performance and load-testing services. Override any part per request with an `icp` object:

```json
{
  "minScore": 70,
  "icp": {
    "titleKeywords": ["marketing", "growth"],
    "industries": ["saas"],
    "minEmployees": 20,
    "maxEmployees": 500,
    "countries": ["united states"],
    "excludeDomains": ["competitor.com"]
  },
  "leads": [ ... ]
}
```

To change the defaults permanently, edit `DEFAULT_ICP` at the top of the Validate & Normalize node.

## Setup (about 15 minutes)

1. In n8n, go to Workflows, then Import from File. Import `customer-finder-error-alerts.json` first, then `customer-finder-workflow.json`.
2. Create these credentials and select them on the matching nodes (the imported placeholders say `REPLACE_ME`):
   - Lead Webhook: Header Auth with name `X-Webhook-Token` and a long random value (for example, `openssl rand -hex 32`).
   - Apollo People Search: Header Auth with name `x-api-key` and your Apollo API key. Only needed for search mode.
   - Save to Google Sheets: Google Sheets OAuth2.
   - Slack Alert: Slack API (bot needs `chat:write` and must be invited to the channel).
   - Email Digest and the error workflow: Gmail OAuth2.
3. Create a Google Sheet with a tab named `Qualified Leads` and this header row:
   `lead_key, full_name, first_name, last_name, title, company, domain, email, linkedin_url, industry, employees, location, apollo_id, score, grade, qualified, contactable, excluded, reasons, source, campaign, request_id, found_at`
   Then paste the spreadsheet ID (the long string in its URL) into the Save to Google Sheets node.
4. Change the Slack channel (`#leads`) and the email recipient on Email Digest if needed.
5. Open Workflow Settings, then set Error Workflow to "Customer Finder - Error Alerts". Save and activate both workflows.

## Testing

Local logic tests (no n8n needed):

```bash
node tests/run.js && node tests/expr.js
```

Live tests against your instance:

```bash
N8N_URL=https://your-n8n.example.com TOKEN=your-token ./tests/send-test-requests.sh inbound
N8N_URL=https://your-n8n.example.com TOKEN=your-token ./tests/send-test-requests.sh search
N8N_URL=https://your-n8n.example.com TOKEN=your-token ./tests/send-test-requests.sh invalid   # expect HTTP 400
```

Example success response:

```json
{
  "status": "ok",
  "requestId": "1234",
  "mode": "inbound",
  "summary": { "received": 4, "unique": 3, "duplicatesRemoved": 1, "qualified": 2, "rejected": 1, "minScore": 60 },
  "topLeads": [ { "name": "Dana Reyes", "title": "Director of Performance Engineering", "company": "NorthBank", "score": 100, "grade": "A" } ]
}
```

## Response codes

| Code | Meaning |
|---|---|
| 200 | Processed. Saving and alerts continue in the background. |
| 400 | Bad request body. The `details` array lists each problem. |
| 403 | Missing or wrong `X-Webhook-Token` header (rejected by n8n). |
| 502 | Apollo failed after 3 retries (check API key, plan access, rate limits). |
| 500 | Unexpected scoring error. The error workflow emails you. |

## Notes and extensions

- Apollo's search returns obfuscated last names. To get full names and emails for qualified leads, add an HTTP Request node after Keep Qualified Leads that calls Apollo's Bulk People Enrichment endpoint with `apollo_id`. That step uses Apollo credits.
- Apollo search pages hold up to 100 people. Send `"page": 2` and so on for more.
- Leads that fail the filter are counted in the response but not stored. To keep them for review, connect a second Google Sheets node to a "Rejected Leads" tab.
- Contact data is personal data. Follow CAN-SPAM, GDPR and similar rules when you reach out, and honor opt-outs.
