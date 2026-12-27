import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const HEALTH_URL = 'http://127.0.0.1:4577/api/v1/health';
const CLOUD_TRANSPORT = 'cloud-webhook-configured';

function isHealthy(health) {
  return health?.ok === true && health.workspace === 'lobnan_main' &&
    health.database === 'connected' && health.authMode === 'users';
}

async function readLocalHealth(remainingMs) {
  const response = await fetch(HEALTH_URL, {
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(Math.max(1, Math.min(5000, Math.ceil(remainingMs)))),
  });
  if (!response.ok) throw new Error('HEALTH_REQUEST_FAILED');
  return response.json();
}

// The health flag is set by the hub only after the cloud probe and Telegram
// setWebhook both succeed. Read-only polling never changes bot or sync state.
export async function waitForUpdateReadiness({
  expectWebhook = false,
  timeoutMs = 180000,
  pollMs = 5000,
  readHealth = readLocalHealth,
  now = () => performance.now(),
  delay = sleep,
} = {}) {
  if (!(timeoutMs > 0 && pollMs > 0)) throw new Error('INVALID_READINESS_TIMEOUT');
  const deadline = now() + timeoutMs;
  let health = null;
  do {
    try {
      health = await readHealth(Math.max(1, deadline - now()));
    } catch {
      health = null;
    }
    if (isHealthy(health)) {
      if (health.telegramTransport === CLOUD_TRANSPORT) {
        return { health, webhookStatus: 'confirmed' };
      }
      if (!expectWebhook) return { health, webhookStatus: 'not-required' };
    }
    const remaining = deadline - now();
    if (remaining <= 0) break;
    await delay(Math.min(pollMs, remaining));
  } while (now() < deadline);

  if (!isHealthy(health)) throw new Error('SERVER_HEALTH_NOT_CONFIRMED');
  // A temporary cloud outage must not turn a healthy server update into a
  // failure, stop existing background retries, or encourage another restart.
  return { health, webhookStatus: 'pending' };
}

async function main() {
  const expectWebhook = process.argv.includes('--expect-webhook');
  console.log(expectWebhook
    ? 'Waiting for server health and Telegram webhook confirmation (up to 180 seconds)...'
    : 'Waiting for server health...');
  try {
    const { health, webhookStatus } = await waitForUpdateReadiness({ expectWebhook });
    console.log(JSON.stringify(health, null, 2));
    console.log('SERVER_UPDATE_HEALTHY');
    if (webhookStatus === 'confirmed') {
      console.log('WEBHOOK ACTIVE AND VERIFIED');
    } else if (webhookStatus === 'pending') {
      console.warn('WEBHOOK_PENDING: Server is healthy; webhook is not yet confirmed. Existing background retries remain enabled. Do not restart solely for this warning.');
    } else {
      console.log('WEBHOOK_NOT_REQUIRED: No existing cloud webhook configuration detected.');
    }
  } catch {
    console.error('SERVER_HEALTH_NOT_CONFIRMED');
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
