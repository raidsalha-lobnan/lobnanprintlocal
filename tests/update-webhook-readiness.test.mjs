import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { waitForUpdateReadiness } from '../scripts/wait-for-update-readiness.mjs';

const healthy = { ok: true, workspace: 'lobnan_main', database: 'connected', authMode: 'users', telegramTransport: 'polling' };
const active = { ...healthy, telegramTransport: 'cloud-webhook-configured' };

function simulate(sequence, options = {}) {
  let clock = 0;
  let reads = 0;
  const delays = [];
  const result = waitForUpdateReadiness({
    expectWebhook: true,
    ...options,
    now: () => clock,
    delay: async ms => { delays.push(ms); clock += ms; },
    readHealth: async budget => {
      assert.ok(budget > 0);
      const next = sequence[Math.min(reads++, sequence.length - 1)];
      if (next instanceof Error) throw next;
      return next;
    },
  });
  return { result, delays, time: () => clock, reads: () => reads };
}

test('healthy server waits for delayed Telegram handshake and stops immediately on confirmation', async () => {
  const s = simulate([...Array(12).fill(healthy), active]);
  assert.deepEqual(await s.result, { health: active, webhookStatus: 'confirmed' });
  assert.equal(s.time(), 60000);
  assert.equal(s.reads(), 13);
  assert.ok(s.delays.every(ms => ms === 5000));
});

test('already confirmed webhook requires no waiting', async () => {
  const s = simulate([active]);
  assert.equal((await s.result).webhookStatus, 'confirmed');
  assert.equal(s.time(), 0);
});

test('temporary API and database failures cannot falsely confirm a webhook', async () => {
  const s = simulate([new Error('offline'), { ...active, database: 'unreachable' }, { ...active, workspace: 'other' }, { ...active, authMode: 'legacy' }, active]);
  assert.equal((await s.result).webhookStatus, 'confirmed');
  assert.equal(s.time(), 20000);
});

test('cloud outage after successful server restart yields a nonfatal pending result within 180 seconds', async () => {
  const s = simulate([healthy]);
  assert.deepEqual(await s.result, { health: healthy, webhookStatus: 'pending' });
  assert.equal(s.time(), 180000);
  assert.equal(s.reads(), 36);
});

test('a server without existing webhook configuration does not wait for Telegram', async () => {
  const s = simulate([healthy], { expectWebhook: false });
  assert.equal((await s.result).webhookStatus, 'not-required');
  assert.equal(s.time(), 0);
});

test('database failure at deadline stays a genuine update readiness error', async () => {
  const s = simulate([healthy, { ...active, database: 'unreachable' }]);
  await assert.rejects(s.result, /SERVER_HEALTH_NOT_CONFIRMED/);
  assert.equal(s.time(), 180000);
});

test('unreachable API remains a genuine error even without an expected webhook', async () => {
  const s = simulate([new Error('offline')], { expectWebhook: false });
  await assert.rejects(s.result, /SERVER_HEALTH_NOT_CONFIRMED/);
  assert.equal(s.time(), 180000);
});

test('canonical PowerShell preserves existing webhook expectation and runs readiness check only after successful restart', () => {
  const script = readFileSync(new URL('../scripts/update-all-versions.ps1', import.meta.url), 'utf8');
  assert.match(script, /Test-Path -LiteralPath 'D:\\LobnanData\\private\\telegram-webhook-secret\.dpapi'/);
  assert.match(script, /\$before\.telegramTransport -eq 'cloud-webhook-configured'/);
  assert.match(script, /Assert-Exit 'RESTART_FAILED'[\s\S]+wait-for-update-readiness\.mjs[\s\S]+--expect-webhook[\s\S]+Assert-Exit 'SERVER_READINESS_FAILED'/);
  assert.doesNotMatch(script, /deleteWebhook|drop_pending_updates|WEBHOOK_TRANSPORT_NOT_CONFIGURED/);
});
