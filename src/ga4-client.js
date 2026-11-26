import { getAccessToken } from './auth.js';
import { config } from './config.js';

const BASE = 'https://analyticsdata.googleapis.com/v1beta';
const ADMIN = 'https://analyticsadmin.googleapis.com/v1beta';

function describeError(status, body) {
  try {
    const json = typeof body === 'string' ? JSON.parse(body) : body;
    const err = json.error ?? json;
    let msg = err?.message ?? `HTTP ${status}`;

    if (status === 403) {
      msg +=
        '\n\nMost likely the service account has not been added as a Viewer ' +
        'on this GA4 property. Add it under Admin → Property access management.';
    }
    if (status === 400 && /keyEvents|conversions/i.test(msg)) {
      msg +=
        '\n\nThis property may use the older "conversions" metric name instead ' +
        'of "keyEvents" (or vice versa).';
    }
    return msg;
  } catch {
    return `HTTP ${status}: ${String(body).slice(0, 500)}`;
  }
}

async function call(url, { method = 'POST', body } = {}) {
  const token = await getAccessToken();

  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(config.requestTimeoutMs),
  });

  const text = await res.text();
  if (!res.ok) {
    const err = new Error(describeError(res.status, text));
    err.httpStatus = res.status;
    throw err;
  }
  return text ? JSON.parse(text) : {};
}

/** POST properties/<id>:runReport */
export function runReport(propertyId, body) {
  return call(`${BASE}/properties/${propertyId}:runReport`, { body });
}

/** POST properties/<id>:runRealtimeReport */
export function runRealtimeReport(propertyId, body) {
  return call(`${BASE}/properties/${propertyId}:runRealtimeReport`, { body });
}

/** GET properties/<id>/metadata — every dimension and metric this property has */
export function getMetadata(propertyId) {
  return call(`${BASE}/properties/${propertyId}/metadata`, { method: 'GET' });
}

/**
 * Admin API: the properties this service account can actually see.
 * Needs the analytics.readonly scope, which we already request.
 */
export function listAccountSummaries() {
  return call(`${ADMIN}/accountSummaries?pageSize=200`, { method: 'GET' });
}

/**
 * GA4 renamed the "conversions" metric to "keyEvents". Which one a property
 * accepts depends on when it was created, so try the preferred name and fall
 * back once rather than failing the whole report.
 */
export async function runReportWithConversionFallback(propertyId, body, metricNames) {
  const forced = config.forceConversionMetric;
  const order = forced ? [forced] : ['keyEvents', 'conversions'];

  let lastErr;
  for (const name of order) {
    const metrics = metricNames.map((m) =>
      m === '__CONVERSION__' ? { name } : { name: m }
    );
    try {
      return { report: await runReport(propertyId, { ...body, metrics }), metricUsed: name };
    } catch (err) {
      lastErr = err;
      if (err.httpStatus !== 400) throw err;
    }
  }
  throw lastErr;
}
