// OAuth callback destinations are always application origins allowed by the
// server, never a URL supplied in a Google callback or an untrusted page.
export function normalizeApplicationOrigin(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.trim());
    const local = url.protocol === 'http:' &&
      (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
    if (url.protocol !== 'https:' && !local) return null;
    if (url.username || url.password || url.search || url.hash ||
        url.pathname !== '/' || url.origin !== value.trim()) return null;
    return url.origin;
  } catch { return null; }
}

export function permittedReturnOrigin(value, allowedOrigins) {
  const normalized = normalizeApplicationOrigin(value);
  if (!normalized) return null;
  return Array.from(allowedOrigins || []).some(item =>
    normalizeApplicationOrigin(item) === normalized) ? normalized : null;
}

export function driveConsentReturnUrl({requestedOrigin, allowedOrigins, result}) {
  if (result !== 'ok' && result !== 'failed') return null;
  const preferred = permittedReturnOrigin(requestedOrigin, allowedOrigins);
  const approved = Array.from(allowedOrigins || [])
    .map(value => permittedReturnOrigin(value, allowedOrigins)).filter(Boolean);
  // When consent started from a non-browser client, choose a public HTTPS app
  // rather than an unrelated loopback address on the customer's computer.
  const origin = preferred || approved.find(value => value.startsWith('https://')) || approved[0];
  if (!origin) return null;
  const url = new URL(origin + '/');
  url.searchParams.set('open', 'settings_backup');
  url.searchParams.set('driveConsent', result);
  return url.href;
}
