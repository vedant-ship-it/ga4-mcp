/**
 * Central configuration, all from environment variables.
 */

function req(name) {
  const v = process.env[name];
  if (!v || !v.trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return v.trim();
}

function opt(name, fallback = '') {
  const v = process.env[name];
  return v === undefined || v === null ? fallback : v.trim();
}

function bool(name, fallback = false) {
  const v = opt(name, '').toLowerCase();
  if (v === '') return fallback;
  return v === 'true' || v === '1' || v === 'yes';
}

/**
 * Railway stores multi-line values with literal \n sequences. The PEM key
 * needs real newlines or the crypto signer rejects it.
 */
function normalizeKey(raw) {
  return raw.replace(/\\n/g, '\n').trim();
}

/**
 * PROPERTIES maps a friendly division name to a numeric GA4 property ID:
 *   {"center":"471442703","pvt":"334851553"}
 * Adding Prime later is a variable change, not a code change.
 */
function parseProperties() {
  const raw = opt('PROPERTIES', '');
  if (!raw) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('PROPERTIES must be valid JSON, e.g. {"center":"471442703"}');
  }
  const out = {};
  for (const [name, id] of Object.entries(parsed)) {
    out[String(name).toLowerCase()] = String(id).replace(/\D/g, '');
  }
  return out;
}

const properties = parseProperties();

export const config = {
  port: Number(opt('PORT', '8080')),
  nodeEnv: opt('NODE_ENV', 'production'),

  // --- Service account ---
  clientEmail: req('GA_CLIENT_EMAIL'),
  privateKey: normalizeKey(req('GA_PRIVATE_KEY')),
  scope: 'https://www.googleapis.com/auth/analytics.readonly',

  // --- Properties ---
  properties,

  // --- Connector auth (optional bearer check) ---
  connectorToken: opt('CONNECTOR_TOKEN', ''),

  // --- Limits ---
  defaultRowLimit: Number(opt('DEFAULT_ROW_LIMIT', '50')),
  maxRowLimit: Number(opt('MAX_ROW_LIMIT', '1000')),
  requestTimeoutMs: Number(opt('REQUEST_TIMEOUT_MS', '60000')),

  // GA4 renamed "conversions" to "keyEvents". Newer properties only accept
  // keyEvents; some older ones only accept conversions. We try keyEvents and
  // fall back automatically — this flag forces one or the other if needed.
  forceConversionMetric: opt('CONVERSION_METRIC', ''),
  debug: bool('DEBUG', false),
};

/** Resolve "center" / "471442703" to a bare numeric property ID. */
export function resolveProperty(input) {
  const key = String(input ?? '').toLowerCase().trim();
  const id = config.properties[key] ?? String(input ?? '').replace(/\D/g, '');

  if (!/^\d{6,12}$/.test(id)) {
    const known = Object.keys(config.properties).join(', ') || '(none configured)';
    throw new Error(
      `Unknown property "${input}". Pass a numeric GA4 property ID or one of: ${known}`
    );
  }
  return id;
}

/** Reverse lookup for nicer output headings. */
export function propertyLabel(propertyId) {
  const hit = Object.entries(config.properties).find(([, v]) => v === propertyId);
  return hit ? hit[0] : propertyId;
}
