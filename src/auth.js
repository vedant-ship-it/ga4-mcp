import crypto from 'node:crypto';
import { config } from './config.js';

/**
 * Service account auth (JWT bearer flow).
 *
 * No OAuth screens, no refresh tokens, no passkey prompts, nothing that can be
 * revoked out from under another integration. We sign a short-lived JWT with
 * the service account's private key and exchange it for an access token.
 */

const TOKEN_URL = 'https://oauth2.googleapis.com/token';

let cached = { token: null, expiresAt: 0 };
let inFlight = null;

function b64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function buildAssertion() {
  const now = Math.floor(Date.now() / 1000);

  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(
    JSON.stringify({
      iss: config.clientEmail,
      scope: config.scope,
      aud: TOKEN_URL,
      iat: now,
      exp: now + 3600,
    })
  );

  const signingInput = `${header}.${claims}`;

  let signature;
  try {
    signature = crypto
      .createSign('RSA-SHA256')
      .update(signingInput)
      .sign(config.privateKey);
  } catch (err) {
    throw new Error(
      'Could not sign the JWT with GA_PRIVATE_KEY. Check the key was pasted ' +
        'whole, including the BEGIN/END PRIVATE KEY lines. ' +
        `Underlying error: ${err.message}`
    );
  }

  return `${signingInput}.${b64url(signature)}`;
}

async function fetchAccessToken() {
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: buildAssertion(),
  });

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(20000),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(
      `Service account token exchange failed (${res.status}). ` +
        `Check GA_CLIENT_EMAIL and GA_PRIVATE_KEY come from the same key file. ` +
        `Response: ${text.slice(0, 400)}`
    );
  }

  const json = JSON.parse(text);
  cached = {
    token: json.access_token,
    expiresAt: Date.now() + Number(json.expires_in ?? 3600) * 1000,
  };
  return cached.token;
}

export async function getAccessToken() {
  if (cached.token && Date.now() < cached.expiresAt - 120_000) {
    return cached.token;
  }
  if (!inFlight) {
    inFlight = fetchAccessToken().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}
