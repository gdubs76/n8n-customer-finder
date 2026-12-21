// Validate & Normalize — runs once for all items.
// Accepts either { search: {...} } (find new prospects via Apollo)
// or { leads: [...] } / { lead: {...} } (inbound leads from forms, CSV, CRM, etc.)
const req = $input.first().json;
const body = (req && typeof req.body === 'object' && req.body) || {};
const errors = [];

// Default Ideal Customer Profile (ICP). Override per request with body.icp.
// Defaults target buyers of performance / load-testing services.
const DEFAULT_ICP = {
  titleKeywords: ['performance', 'qa', 'quality', 'test', 'sre', 'reliability', 'devops', 'platform', 'engineering', 'cto', 'technology'],
  seniorityKeywords: ['chief', 'cto', 'vp', 'vice president', 'head', 'director', 'principal', 'lead', 'manager'],
  industries: ['financial services', 'banking', 'fintech', 'insurance', 'e-commerce', 'retail', 'saas', 'software', 'healthcare', 'information technology'],
  minEmployees: 50,
  maxEmployees: 10000,
  countries: ['united states', 'us', 'usa', 'canada'],
  excludeDomains: [],
  freeEmailDomains: ['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'aol.com', 'icloud.com', 'proton.me', 'protonmail.com']
};

const icpIn = (body.icp && typeof body.icp === 'object') ? body.icp : {};
const icp = { ...DEFAULT_ICP };
for (const k of Object.keys(DEFAULT_ICP)) {
  if (icpIn[k] === undefined) continue;
  if (Array.isArray(DEFAULT_ICP[k])) {
    if (!Array.isArray(icpIn[k])) { errors.push(`icp.${k} must be an array`); continue; }
    icp[k] = icpIn[k].map(v => String(v).toLowerCase().trim()).filter(Boolean);
  } else {
    const n = Number(icpIn[k]);
    if (!Number.isFinite(n) || n < 0) { errors.push(`icp.${k} must be a non-negative number`); continue; }
    icp[k] = n;
  }
}

let minScore = 60;
if (body.minScore !== undefined) {
  const n = Number(body.minScore);
  if (!Number.isFinite(n) || n < 0 || n > 100) errors.push('minScore must be a number from 0 to 100');
  else minScore = n;
}

let mode = null;
let leads = [];
let search = null;

if (body.search !== undefined) {
  if (!body.search || typeof body.search !== 'object' || Array.isArray(body.search)) {
    errors.push('"search" must be an object');
  } else {
    mode = 'search';
    const s = body.search;
    const arr = (v, fallback) => Array.isArray(v) ? v.map(String).filter(Boolean) : (typeof v === 'string' && v ? [v] : fallback);
    const perPage = Math.min(100, Math.max(1, parseInt(s.perPage ?? s.per_page ?? 25, 10) || 25));
    const page = Math.max(1, parseInt(s.page ?? 1, 10) || 1);
    search = {
      person_titles: arr(s.titles ?? s.person_titles, ['performance engineering', 'quality assurance', 'site reliability', 'vp engineering', 'director of engineering', 'cto']),
      include_similar_titles: s.includeSimilarTitles !== false,
      person_seniorities: arr(s.seniorities ?? s.person_seniorities, ['c_suite', 'vp', 'head', 'director', 'manager']),
      organization_num_employees_ranges: arr(s.employeeRanges ?? s.organization_num_employees_ranges, [`${icp.minEmployees},${icp.maxEmployees}`]),
      per_page: perPage,
      page
    };
    const optional = {
      person_locations: arr(s.personLocations ?? s.person_locations, null),
      organization_locations: arr(s.companyLocations ?? s.organization_locations, null),
      q_organization_domains_list: arr(s.domains ?? s.q_organization_domains_list, null),
      organization_industries: arr(s.industries ?? s.organization_industries, null)
    };
    for (const [k, v] of Object.entries(optional)) if (v && v.length) search[k] = v;
    if (typeof s.keywords === 'string' && s.keywords.trim()) search.q_keywords = s.keywords.trim();
  }
} else if (Array.isArray(body.leads) || (body.lead && typeof body.lead === 'object')) {
  mode = 'inbound';
  leads = Array.isArray(body.leads) ? body.leads : [body.lead];
  if (leads.length === 0) errors.push('"leads" must contain at least one lead');
  if (leads.length > 500) errors.push('Send at most 500 leads per request');
  leads.slice(0, 500).forEach((l, i) => {
    if (!l || typeof l !== 'object' || Array.isArray(l)) { errors.push(`leads[${i}] must be an object`); return; }
    const hasName = l.first_name || l.firstName || l.name || l.full_name;
    if (!l.email && !l.linkedin_url && !l.linkedin && !(hasName && (l.company || l.company_name))) {
      errors.push(`leads[${i}] needs an email, a linkedin_url, or a name plus company`);
    }
    if (l.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(l.email))) errors.push(`leads[${i}].email is not a valid email address`);
  });
} else {
  errors.push('Provide either "search" (object) to find prospects, or "leads" (array) / "lead" (object) to qualify inbound leads');
}

return [{
  json: {
    valid: errors.length === 0,
    errors: errors.slice(0, 20),
    mode,
    requestId: String($execution.id),
    receivedAt: new Date().toISOString(),
    source: typeof body.source === 'string' ? body.source.slice(0, 100) : (mode === 'search' ? 'apollo' : 'webhook'),
    campaign: typeof body.campaign === 'string' ? body.campaign.slice(0, 100) : '',
    minScore,
    icp,
    search,
    leads
  }
}];
