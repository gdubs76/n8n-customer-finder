import json, uuid, pathlib
here = pathlib.Path(__file__).parent
out = here.parent
def uid(): return str(uuid.uuid4())
def cond(left, right, typ, op, single=False):
    c = {"id": uid(), "leftValue": left, "rightValue": right, "operator": {"type": typ, "operation": op}}
    if single: c["operator"]["singleValue"] = True
    return c
def conds(*cs):
    return {"options": {"caseSensitive": True, "leftValue": "", "typeValidation": "loose", "version": 2},
            "conditions": list(cs), "combinator": "and"}
JSON_HDR = {"responseHeaders": {"entries": [{"name": "Content-Type", "value": "application/json"}]}}
RETRY = {"retryOnFail": True, "maxTries": 3, "waitBetweenTries": 5000}

nodes = [
 {"name": "Lead Webhook", "type": "n8n-nodes-base.webhook", "typeVersion": 2, "position": [0, 300],
  "webhookId": uid(),
  "parameters": {"httpMethod": "POST", "path": "customer-finder", "authentication": "headerAuth",
                 "responseMode": "responseNode", "options": {}},
  "credentials": {"httpHeaderAuth": {"id": "REPLACE_ME", "name": "Customer Finder Webhook Token"}}},
 {"name": "Validate & Normalize", "type": "n8n-nodes-base.code", "typeVersion": 2, "position": [220, 300],
  "parameters": {"mode": "runOnceForAllItems", "language": "javaScript", "jsCode": (here/"validate.js").read_text()}},
 {"name": "Valid Request?", "type": "n8n-nodes-base.if", "typeVersion": 2.2, "position": [440, 300],
  "parameters": {"conditions": conds(cond("={{ $json.valid }}", "", "boolean", "true", True)), "options": {}}},
 {"name": "Respond 400 Bad Request", "type": "n8n-nodes-base.respondToWebhook", "typeVersion": 1.1, "position": [660, 520],
  "parameters": {"respondWith": "json", "responseCode": 400,
    "responseBody": "={{ JSON.stringify({ error: 'validation_error', message: 'The request body is invalid.', details: $json.errors, requestId: $json.requestId }) }}",
    "options": JSON_HDR}},
 {"name": "Search Mode?", "type": "n8n-nodes-base.if", "typeVersion": 2.2, "position": [660, 200],
  "parameters": {"conditions": conds(cond("={{ $json.mode }}", "search", "string", "equals")), "options": {}}},
 {"name": "Apollo People Search", "type": "n8n-nodes-base.httpRequest", "typeVersion": 4.2, "position": [880, 100],
  "parameters": {"method": "POST", "url": "https://api.apollo.io/api/v1/mixed_people/api_search",
    "authentication": "genericCredentialType", "genericAuthType": "httpHeaderAuth",
    "sendHeaders": True, "headerParameters": {"parameters": [{"name": "Content-Type", "value": "application/json"}, {"name": "Cache-Control", "value": "no-cache"}]},
    "sendBody": True, "specifyBody": "json", "jsonBody": "={{ JSON.stringify($json.search) }}",
    "options": {"timeout": 30000}},
  "credentials": {"httpHeaderAuth": {"id": "REPLACE_ME", "name": "Apollo API Key (x-api-key)"}},
  "onError": "continueErrorOutput", **RETRY},
 {"name": "Respond 502 Upstream Error", "type": "n8n-nodes-base.respondToWebhook", "typeVersion": 1.1, "position": [1100, -60],
  "parameters": {"respondWith": "json", "responseCode": 502,
    "responseBody": "={{ JSON.stringify({ error: 'upstream_error', message: 'The lead search provider did not respond successfully. Try again later.', requestId: $('Validate & Normalize').first().json.requestId }) }}",
    "options": JSON_HDR}},
 {"name": "Score & Qualify", "type": "n8n-nodes-base.code", "typeVersion": 2, "position": [1100, 220],
  "parameters": {"mode": "runOnceForAllItems", "language": "javaScript", "jsCode": (here/"score.js").read_text()},
  "onError": "continueErrorOutput"},
 {"name": "Respond 500 Internal Error", "type": "n8n-nodes-base.respondToWebhook", "typeVersion": 1.1, "position": [1320, 420],
  "parameters": {"respondWith": "json", "responseCode": 500,
    "responseBody": "={{ JSON.stringify({ error: 'internal_error', message: 'Lead scoring failed. The team has been notified.', requestId: $('Validate & Normalize').first().json.requestId }) }}",
    "options": JSON_HDR}},
 {"name": "Respond 200 Results", "type": "n8n-nodes-base.respondToWebhook", "typeVersion": 1.1, "position": [1320, 40],
  "parameters": {"respondWith": "json", "responseCode": 200,
    "responseBody": "={{ JSON.stringify({ status: 'ok', requestId: $json.requestId, mode: $json.mode, summary: $json.summary, topLeads: $json.leads.filter(l => l.qualified).slice(0, 10).map(l => ({ name: l.full_name, title: l.title, company: l.company, score: l.score, grade: l.grade })) }) }}",
    "options": JSON_HDR}},
 {"name": "Split Leads", "type": "n8n-nodes-base.splitOut", "typeVersion": 1, "position": [1320, 220],
  "parameters": {"fieldToSplitOut": "leads", "options": {}}},
 {"name": "Keep Qualified Leads", "type": "n8n-nodes-base.filter", "typeVersion": 2.2, "position": [1540, 220],
  "parameters": {"conditions": conds(
      cond("={{ $json.qualified }}", "", "boolean", "true", True),
      cond("={{ $json.score }}", "={{ $('Validate & Normalize').first().json.minScore }}", "number", "gte"),
      cond("={{ $json.excluded }}", "", "boolean", "false", True)), "options": {}}},
 {"name": "Save to Google Sheets", "type": "n8n-nodes-base.googleSheets", "typeVersion": 4.5, "position": [1760, 220],
  "parameters": {"operation": "appendOrUpdate",
    "documentId": {"__rl": True, "mode": "id", "value": "REPLACE_WITH_SPREADSHEET_ID"},
    "sheetName": {"__rl": True, "mode": "name", "value": "Qualified Leads"},
    "columns": {"mappingMode": "autoMapInputData", "value": {}, "matchingColumns": ["lead_key"], "schema": []},
    "options": {}},
  "credentials": {"googleSheetsOAuth2Api": {"id": "REPLACE_ME", "name": "Google Sheets account"}},
  **RETRY},
 {"name": "Bundle for Alerts", "type": "n8n-nodes-base.aggregate", "typeVersion": 1, "position": [1980, 220],
  "parameters": {"aggregate": "aggregateAllItemData", "destinationFieldName": "leads", "options": {}}},
 {"name": "Slack Alert", "type": "n8n-nodes-base.slack", "typeVersion": 2.2, "position": [2200, 120],
  "parameters": {"select": "channel", "channelId": {"__rl": True, "mode": "name", "value": "#leads"},
    "text": "={{ `*${$json.leads.length} new qualified lead(s)* from ${$('Validate & Normalize').first().json.source} (request ${$('Validate & Normalize').first().json.requestId})\\n` + $json.leads.slice(0, 15).map(l => `- *${l.full_name || 'Unknown'}*, ${l.title || 'n/a'} at ${l.company || 'n/a'} | score ${l.score} (${l.grade})${l.email ? ' | ' + l.email : ''}`).join('\\n') + ($json.leads.length > 15 ? `\\n...and ${$json.leads.length - 15} more in the sheet.` : '') }}",
    "otherOptions": {"includeLinkToWorkflow": False}},
  "credentials": {"slackApi": {"id": "REPLACE_ME", "name": "Slack account"}},
  **RETRY},
 {"name": "Email Digest", "type": "n8n-nodes-base.gmail", "typeVersion": 2.1, "position": [2200, 320],
  "parameters": {"sendTo": "gwesson76@gmail.com",
    "subject": "={{ `Customer Finder: ${$json.leads.length} new qualified lead(s)` }}",
    "emailType": "html",
    "message": "={{ '<h3>New qualified leads</h3><table border=\"1\" cellpadding=\"6\" cellspacing=\"0\" style=\"border-collapse:collapse;font-family:Arial,sans-serif;font-size:13px\"><tr style=\"background:#f0f0f0\"><th>Name</th><th>Title</th><th>Company</th><th>Score</th><th>Email / LinkedIn</th><th>Why</th></tr>' + $json.leads.map(l => { const e = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\\x22/g, '&quot;').replace(/'/g, '&#39;'); return `<tr><td>${e(l.full_name)}</td><td>${e(l.title)}</td><td>${e(l.company)}</td><td>${e(l.score)} (${e(l.grade)})</td><td>${e(l.email || l.linkedin_url || 'enrich via Apollo')}</td><td>${e(l.reasons)}</td></tr>`; }).join('') + '</table>' }}",
    "options": {"appendAttribution": False}},
  "credentials": {"gmailOAuth2": {"id": "REPLACE_ME", "name": "Gmail account"}},
  **RETRY},
 {"name": "Sticky Note", "type": "n8n-nodes-base.stickyNote", "typeVersion": 1, "position": [-40, -140],
  "parameters": {"width": 640, "height": 260, "content": "## Customer Finder\nPOST /webhook/customer-finder with header auth.\n\n- `{\"search\": {...}}` finds prospects in Apollo (People API Search, 0 credits).\n- `{\"leads\": [...]}` qualifies inbound leads (forms, CSV, CRM).\n\nLeads are scored 0-100 against the ICP, de-duplicated, filtered by `minScore` (default 60), upserted to Google Sheets on `lead_key`, then sent to Slack and email. The caller gets a JSON summary right away.\n\nSet the Error Workflow in Workflow Settings to **Customer Finder - Error Alerts**."}},
]
for n in nodes: n["id"] = uid()

def c(*targets): return [[{"node": t, "type": "main", "index": 0} for t in grp] for grp in targets]
connections = {
 "Lead Webhook": {"main": c(["Validate & Normalize"])},
 "Validate & Normalize": {"main": c(["Valid Request?"])},
 "Valid Request?": {"main": c(["Search Mode?"], ["Respond 400 Bad Request"])},
 "Search Mode?": {"main": c(["Apollo People Search"], ["Score & Qualify"])},
 "Apollo People Search": {"main": c(["Score & Qualify"], ["Respond 502 Upstream Error"])},
 "Score & Qualify": {"main": c(["Respond 200 Results", "Split Leads"], ["Respond 500 Internal Error"])},
 "Split Leads": {"main": c(["Keep Qualified Leads"])},
 "Keep Qualified Leads": {"main": c(["Save to Google Sheets"])},
 "Save to Google Sheets": {"main": c(["Bundle for Alerts"])},
 "Bundle for Alerts": {"main": c(["Slack Alert", "Email Digest"])},
}
wf = {"name": "Customer Finder - Lead Generation", "nodes": nodes, "connections": connections,
      "settings": {"executionOrder": "v1", "saveManualExecutions": True}, "pinData": {}, "active": False}
(out/"customer-finder-workflow.json").write_text(json.dumps(wf, indent=2))

err_nodes = [
 {"name": "Error Trigger", "type": "n8n-nodes-base.errorTrigger", "typeVersion": 1, "position": [0, 0], "parameters": {}},
 {"name": "Email Failure Alert", "type": "n8n-nodes-base.gmail", "typeVersion": 2.1, "position": [240, 0],
  "parameters": {"sendTo": "gwesson76@gmail.com",
    "subject": "={{ `n8n failure: ${$json.workflow.name}` }}", "emailType": "html",
    "message": "={{ `<p><b>Workflow:</b> ${$json.workflow.name}</p><p><b>Failed node:</b> ${$json.execution.lastNodeExecuted || 'unknown'}</p><p><b>Error:</b> ${($json.execution.error && $json.execution.error.message) || 'n/a'}</p><p><a href=\"${$json.execution.url || ''}\">Open execution</a></p>` }}",
    "options": {"appendAttribution": False}},
  "credentials": {"gmailOAuth2": {"id": "REPLACE_ME", "name": "Gmail account"}}, **RETRY},
]
for n in err_nodes: n["id"] = uid()
ew = {"name": "Customer Finder - Error Alerts", "nodes": err_nodes,
      "connections": {"Error Trigger": {"main": c(["Email Failure Alert"])}},
      "settings": {"executionOrder": "v1"}, "pinData": {}, "active": False}
(out/"customer-finder-error-alerts.json").write_text(json.dumps(ew, indent=2))
print("ok")
