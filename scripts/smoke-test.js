// Read-only check that a deployed backend is wired correctly. It signs in once and only makes GET requests.
// It never prints passwords or tokens.
//
//   API_URL=https://your-service.onrender.com/api/v1 \
//   FRONTEND_ORIGIN=https://yourapp.vercel.app \
//   SMOKE_EMAIL=you@church.org SMOKE_PASSWORD='...' \
//   npm run smoke-test
//
// Run it with the Pastor / Super Admin account first (it holds every permission), then with the
// Accountant General, a user admin and a shepherd: a 403 for a role that should not see something is
// shown as "not allowed", which is the correct answer for that role.

const API = (process.env.API_URL ?? '').replace(/\/$/, '');
const ORIGIN = process.env.FRONTEND_ORIGIN ?? '';
const EMAIL = process.env.SMOKE_EMAIL ?? '';
const PASSWORD = process.env.SMOKE_PASSWORD ?? '';

if (!API || !EMAIL || !PASSWORD) {
  console.error('Set API_URL, SMOKE_EMAIL and SMOKE_PASSWORD (and FRONTEND_ORIGIN to test CORS). See the top of this file.');
  process.exit(2);
}

let failures = 0;
const line = (state, name, detail = '') => {
  if (state === 'FAIL') failures += 1;
  console.log(`${state.padEnd(11)} ${name}${detail ? `  ${detail}` : ''}`);
};

async function request(path, { method = 'GET', body, token, headers = {} } = {}) {
  const started = Date.now();
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000), // a sleeping free Render service can take almost a minute to wake
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    // not JSON
  }
  return { status: response.status, json, headers: response.headers, ms: Date.now() - started };
}

// 1. The server is up and sees its database.
const health = await request('/health').catch((error) => ({ status: 0, json: null, error }));
if (health.status === 200 && health.json?.data?.database?.status === 'connected') line('PASS', 'server and database', `${health.ms} ms`);
else line('FAIL', 'server and database', health.error ? health.error.message : `status ${health.status}, database ${health.json?.data?.database?.status ?? 'unknown'}`);

// 2. The browser will be allowed to call it from the frontend address (CORS).
if (ORIGIN) {
  const preflight = await request('/auth/login', { method: 'OPTIONS', headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,authorization' } }).catch(() => ({ status: 0, headers: new Headers() }));
  const allowed = preflight.headers.get('access-control-allow-origin');
  if (allowed === ORIGIN) line('PASS', 'CORS allows the frontend address', ORIGIN);
  else line('FAIL', 'CORS allows the frontend address', `server answered "${allowed ?? 'nothing'}"; set CORS_ORIGIN on Render to exactly ${ORIGIN}`);
} else {
  line('SKIPPED', 'CORS', 'set FRONTEND_ORIGIN to check it');
}

// 3. Sign in and read the profile.
const login = await request('/auth/login', { method: 'POST', body: { email: EMAIL, password: PASSWORD } }).catch((error) => ({ status: 0, json: null, error }));
const token = login.json?.data?.accessToken;
if (login.status === 200 && token) line('PASS', 'sign in', `${login.ms} ms`);
else {
  line('FAIL', 'sign in', login.error ? login.error.message : `status ${login.status}: ${login.json?.message ?? 'no message'}`);
  console.log('\nCannot continue without signing in.');
  process.exit(1);
}
const me = await request('/auth/me', { token });
const user = me.json?.data?.user ?? me.json?.data;
if (me.status === 200 && user?.email) line('PASS', 'who am I', `${user.email}; roles: ${[].concat(user.roles ?? user.role ?? []).join(', ') || 'none shown'}`);
else line('FAIL', 'who am I', `status ${me.status}`);

// 4. Every screen's data call, read only. 403 means "this role may not see it" and is fine.
const checks = [
  ['people', '/people?limit=1'], ['shepherds', '/shepherds?limit=1'], ['user accounts', '/users?limit=1'], ['church structure', '/organisation/units'], ['financial rules', '/finance/rules'], ['parish payment accounts', '/finance/payment-accounts'], ['unmatched payments', '/finance/unmatched-payments'], ['sign-in log', '/audit/sign-ins'], ['audit log', '/audit'],
  ['payments', '/finance/payments?limit=1'], ['unpaid months', '/finance/arrears'], ['my earnings', '/finance/earnings/me'],
  ['payment account (mine)', '/finance/my-payment-account'], ['monthly report', `/finance/reports/monthly?period=${new Date().toISOString().slice(0, 7)}`],
  ['payout timetable', '/payouts/schedule'], ['failed transfers', '/payouts/problems'], ['corrections', '/corrections'],
  ['called payments', '/levies'], ['called payment options', '/levies/options'], ['notifications', '/notifications'],
];
for (const [name, path] of checks) {
  const result = await request(path, { token }).catch((error) => ({ status: 0, error }));
  if (result.status === 200 && result.json?.success !== false) line('PASS', name, `${result.ms} ms`);
  else if (result.status === 403) line('NOT ALLOWED', name, 'this account may not see it');
  else line('FAIL', name, result.error ? result.error.message : `status ${result.status}: ${result.json?.message ?? ''}`);
}

console.log(failures ? `\n${failures} check(s) FAILED.` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
