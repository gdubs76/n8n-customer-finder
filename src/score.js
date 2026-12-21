// Score & Qualify — runs once for all items.
// Normalizes Apollo results or inbound leads into one schema, scores them
// against the ICP, de-duplicates, and flags which ones qualify.
const ctx = $('Validate & Normalize').first().json;
const icp = ctx.icp;
const lc = v => (v === undefined || v === null) ? '' : String(v).toLowerCase().trim();
const str = v => (v === undefined || v === null) ? '' : String(v).trim();
const has = (list, text) => list.some(k => k && text.includes(k));

function fromApollo(p) {
  const org = p.organization || {};
  return {
    first_name: str(p.first_name),
    last_name: str(p.last_name || p.last_name_obfuscated),
    title: str(p.title),
    email: str(p.email),
    has_email: p.has_email === true || !!p.email,
    linkedin_url: str(p.linkedin_url),
    company: str(org.name),
    website: str(org.website_url || org.primary_domain),
    industry: str(org.industry),
    employees: org.estimated_num_employees ?? null,
    city: str(p.city), state: str(p.state), country: str(p.country),
    apollo_id: str(p.id),
    prefiltered: true // Apollo already filtered on size / location / seniority
  };
}

function fromInbound(l) {
  let first = str(l.first_name || l.firstName);
  let last = str(l.last_name || l.lastName);
  const full = str(l.full_name || l.name);
  if (!first && full) { const parts = full.split(/\s+/); first = parts.shift(); last = last || parts.join(' '); }
  const emp = l.employees ?? l.company_size ?? l.employee_count;
  return {
    first_name: first, last_name: last,
    title: str(l.title || l.job_title),
    email: lc(l.email),
    has_email: !!l.email,
    linkedin_url: str(l.linkedin_url || l.linkedin),
    company: str(l.company || l.company_name),
    website: str(l.website || l.domain),
    industry: str(l.industry),
    employees: (emp === undefined || emp === null || emp === '') ? null : Number(String(emp).replace(/[^0-9.]/g, '')) || null,
    city: str(l.city), state: str(l.state), country: str(l.country),
    apollo_id: '',
    prefiltered: false
  };
}

const raw = ctx.mode === 'search'
  ? (($input.first().json.people) || []).map(fromApollo)
  : (ctx.leads || []).map(fromInbound);

const seen = new Set();
const leads = [];
let duplicates = 0;

for (const lead of raw) {
  const emailDomain = lead.email.includes('@') ? lead.email.split('@')[1] : '';
  const webDomain = lc(lead.website).replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
  const domain = webDomain || (icp.freeEmailDomains.includes(emailDomain) ? '' : emailDomain);

  const lead_key = lead.email
    || (lead.linkedin_url && lc(lead.linkedin_url).replace(/\/+$/, ''))
    || (lead.apollo_id && `apollo:${lead.apollo_id}`)
    || `${lc(lead.first_name)}|${lc(lead.last_name)}|${lc(lead.company)}`;
  if (seen.has(lead_key)) { duplicates++; continue; }
  seen.add(lead_key);

  const title = lc(lead.title);
  const reasons = [];
  let score = 0;

  if (has(icp.titleKeywords, title)) { score += 30; reasons.push('title fits ICP'); }
  if (has(icp.seniorityKeywords, title)) { score += 20; reasons.push('decision-maker seniority'); }

  const industry = lc(lead.industry);
  if (industry && has(icp.industries, industry)) { score += 20; reasons.push('target industry'); }
  else if (!industry && lead.prefiltered) { score += 10; reasons.push('industry unknown (search-filtered)'); }

  const emp = Number(lead.employees);
  if (Number.isFinite(emp) && emp > 0) {
    if (emp >= icp.minEmployees && emp <= icp.maxEmployees) { score += 15; reasons.push('company size in range'); }
  } else if (lead.prefiltered) { score += 15; reasons.push('size matched search filter'); }

  const country = lc(lead.country);
  if (country && icp.countries.includes(country)) { score += 10; reasons.push('target geography'); }
  else if (!country && lead.prefiltered) { score += 5; }

  const freeEmail = icp.freeEmailDomains.includes(emailDomain);
  if (lead.email && !freeEmail) { score += 5; reasons.push('business email'); }
  if (freeEmail) { score -= 10; reasons.push('personal email domain'); }
  if (!lead.email && lead.has_email) { score += 5; reasons.push('email available via enrichment'); }
  if (lead.linkedin_url) { score += 5; reasons.push('LinkedIn profile'); }

  score = Math.max(0, Math.min(100, score));
  const excluded = !!domain && icp.excludeDomains.some(d => domain === d || domain.endsWith('.' + d));
  if (excluded) reasons.push('excluded domain');
  const contactable = !!(lead.email || lead.linkedin_url || lead.has_email);
  const qualified = !excluded && contactable && score >= ctx.minScore;
  const grade = score >= 80 ? 'A' : score >= 60 ? 'B' : score >= 40 ? 'C' : 'D';

  leads.push({
    lead_key,
    full_name: [lead.first_name, lead.last_name].filter(Boolean).join(' '),
    first_name: lead.first_name,
    last_name: lead.last_name,
    title: lead.title,
    company: lead.company,
    domain,
    email: lead.email,
    linkedin_url: lead.linkedin_url,
    industry: lead.industry,
    employees: Number.isFinite(emp) && emp > 0 ? emp : '',
    location: [lead.city, lead.state, lead.country].filter(Boolean).join(', '),
    apollo_id: lead.apollo_id,
    score,
    grade,
    qualified,
    contactable,
    excluded,
    reasons: reasons.join('; '),
    source: ctx.source,
    campaign: ctx.campaign,
    request_id: ctx.requestId,
    found_at: ctx.receivedAt
  });
}

leads.sort((a, b) => b.score - a.score);
const qualifiedCount = leads.filter(l => l.qualified).length;

return [{
  json: {
    requestId: ctx.requestId,
    mode: ctx.mode,
    summary: {
      received: raw.length,
      unique: leads.length,
      duplicatesRemoved: duplicates,
      qualified: qualifiedCount,
      rejected: leads.length - qualifiedCount,
      minScore: ctx.minScore
    },
    leads
  }
}];
