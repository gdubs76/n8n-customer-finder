const fs = require('fs'), path = require('path');
const src = f => fs.readFileSync(path.join(__dirname, '../src', f), 'utf8');
const run = (code, env) => new Function('$input', '$', '$execution', `return (function(){${code}})()`)(env.$input, env.$, env.$execution);
const P = JSON.parse(fs.readFileSync(path.join(__dirname, 'payloads.json')));
let fail = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const validate = body => run(src('validate.js'), { $input: { first: () => ({ json: { body, headers: {} } }) }, $execution: { id: 42 } })[0].json;

const v1 = validate(P.inbound);
ok(v1.valid && v1.mode === 'inbound' && v1.leads.length === 4, 'inbound payload validates');
const s1 = run(src('score.js'), { $: () => ({ first: () => ({ json: v1 }) }), $input: { first: () => ({ json: v1 }) } })[0].json;
console.log(JSON.stringify(s1.summary), s1.leads.map(l => `${l.full_name}:${l.score}:${l.qualified}`).join(', '));
ok(s1.summary.duplicatesRemoved === 1, 'duplicate (case-insensitive email) removed');
ok(s1.leads.find(l => l.full_name === 'Dana Reyes').qualified, 'ideal lead qualifies');
ok(!s1.leads.find(l => l.full_name === 'Chris Lee').qualified, 'poor-fit lead filtered out');

const v2 = validate(P.search);
ok(v2.valid && v2.mode === 'search' && v2.search.person_locations[0] === 'Florida, US' && v2.search.per_page === 25, 'search payload builds Apollo body');
const apollo = { people: [
  { id: 'a1', first_name: 'Morgan', last_name_obfuscated: 'Ke***y', title: 'Performance Engineering Manager', has_email: true, organization: { name: 'Sunshine Payments' } },
  { id: 'a2', first_name: 'Pat', last_name_obfuscated: 'Do***e', title: null, has_email: false, organization: { name: 'Acme' } } ] };
const s2 = run(src('score.js'), { $: () => ({ first: () => ({ json: v2 }) }), $input: { first: () => ({ json: apollo }) } })[0].json;
console.log(JSON.stringify(s2.summary), s2.leads.map(l => `${l.full_name}:${l.score}:${l.qualified}`).join(', '));
ok(s2.leads[0].qualified && !s2.leads[1].qualified, 'Apollo results scored and filtered');

const v3 = validate(P.invalid);
ok(!v3.valid && v3.errors.length === 2, 'invalid payload rejected: ' + v3.errors.join(' | '));
ok(!validate({}).valid, 'empty body rejected');
ok(!validate({ search: {}, minScore: 150 }).valid, 'out-of-range minScore rejected');
const s0 = run(src('score.js'), { $: () => ({ first: () => ({ json: v2 }) }), $input: { first: () => ({ json: { people: [] } }) } })[0].json;
ok(s0.summary.unique === 0 && Array.isArray(s0.leads), 'zero results still returns a summary');
process.exit(fail ? 1 : 0);
