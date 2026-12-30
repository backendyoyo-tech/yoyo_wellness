import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/app.js';

type AppOptions = Parameters<typeof createApp>[0];

async function startTestApp(
  context: TestContext,
  overrides: Partial<AppOptions> = {},
) {
  const server = createServer(
    createApp({
      environment: 'test',
      corsOrigins: [],
      checkReadiness: async () => true,
      ...overrides,
    }),
  );

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(
    () => new Promise<void>((resolve) => server.close(() => resolve())),
  );

  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test('liveness responds without using the database', async (context) => {
  const base = await startTestApp(context, {
    checkReadiness: async () => {
      assert.fail('Liveness must work independently of the readiness check');
    },
  });
  const response = await fetch(`${base}/health/live`);

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), {
    success: true,
    data: { status: 'live' },
  });
});

test('readiness returns 503 during an outage and recovers to 200', async (context) => {
  let connected = false;
  const base = await startTestApp(context, {
    checkReadiness: async () => connected,
  });
  const unavailable = await fetch(`${base}/health/ready`);

  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await unavailable.json(), {
    success: false,
    error: { code: 'NOT_READY', message: 'Service is not ready.' },
  });

  connected = true;
  const available = await fetch(`${base}/health/ready`);
  assert.equal(available.status, 200);
  assert.deepEqual(await available.json(), {
    success: true,
    data: { status: 'ready' },
  });
});

test('the API exposes the version and applies its production CORS allowlist', async (context) => {
  const origin = 'https://app.example.com';
  const base = await startTestApp(context, {
    environment: 'production',
    corsOrigins: [origin],
  });
  const allowed = await fetch(`${base}/api/v1`, {
    headers: { Origin: origin },
  });

  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get('access-control-allow-origin'), origin);
  assert.equal(allowed.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(allowed.headers.get('x-powered-by'), null);
  assert.match(allowed.headers.get('x-request-id') ?? '', /^[a-f0-9-]{36}$/);
  assert.deepEqual(await allowed.json(), {
    success: true,
    data: { name: 'YOYO WELLNESS API', version: 'v1' },
  });

  const denied = await fetch(`${base}/api/v1`, {
    headers: { Origin: 'https://other.example' },
  });
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
  await denied.body?.cancel();

  const docs = await fetch(`${base}/docs/`);
  assert.equal(docs.status, 404);
  await docs.body?.cancel();
});

test('unknown routes and async errors return a safe JSON response', async (context) => {
  const base = await startTestApp(context, {
    checkReadiness: async () => {
      throw new Error('internal database diagnostic');
    },
  });
  const missing = await fetch(`${base}/unknown`);
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), {
    success: false,
    error: { code: 'NOT_FOUND', message: 'Route not found.' },
  });

  const failed = await fetch(`${base}/health/ready`);
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), {
    success: false,
    error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' },
  });
});

test('malformed and oversized JSON use the centralized error format', async (context) => {
  const base = await startTestApp(context);
  const headers = { 'Content-Type': 'application/json' };
  const malformed = await fetch(`${base}/api/v1`, {
    method: 'POST',
    headers,
    body: '{',
  });
  assert.equal(malformed.status, 400);
  assert.deepEqual(await malformed.json(), {
    success: false,
    error: { code: 'INVALID_REQUEST', message: 'Invalid request.' },
  });

  const oversized = await fetch(`${base}/api/v1`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ value: 'x'.repeat(103_000) }),
  });
  assert.equal(oversized.status, 413);
  assert.deepEqual(await oversized.json(), {
    success: false,
    error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body too large.' },
  });
});

test('Swagger UI and its OpenAPI document are available in test mode', async (context) => {
  const base = await startTestApp(context);
  const ui = await fetch(`${base}/docs/`);
  assert.equal(ui.status, 200);
  assert.match(await ui.text(), /swagger-ui-bundle\.js/);

  const init = await fetch(`${base}/docs/swagger-ui-init.js`);
  assert.equal(init.status, 200);
  assert.match(await init.text(), /\/docs\/openapi\.json/);

  const spec = await fetch(`${base}/docs/openapi.json`);
  assert.equal(spec.status, 200);
  const document = await spec.json();
  assert.equal(document.openapi, '3.0.3');
  assert.equal(document.paths['/api/v1/admin/customers'], undefined);
  assert.equal(
    document.paths['/api/v1/admin/customers/{id}/appointments'],
    undefined,
  );
  assert.equal(document.paths['/api/v1/admin/staff'], undefined);
  assert.equal(document.paths['/api/v1/admin/rooms'], undefined);
  assert.equal(document.paths['/api/v1/admin/availability/check'], undefined);
  assert.equal(
    document.paths['/api/v1/public/appointments/requests'],
    undefined,
  );
  assert.equal(
    document.paths['/api/v1/admin/appointments/requests/{id}/book'],
    undefined,
  );
  assert.equal(
    document.paths['/api/v1/admin/appointments/walk-ins'],
    undefined,
  );
  assert.equal(
    document.paths['/api/v1/admin/appointments/{id}/history'],
    undefined,
  );
  assert.equal(
    document.paths['/api/v1/admin/appointments/{id}/reschedule'],
    undefined,
  );
  assert.equal(
    document.paths['/api/v1/admin/appointments/{id}/transitions'],
    undefined,
  );
  assert.equal(
    document.paths['/api/v1/admin/appointments/{id}/notes'],
    undefined,
  );
  assert.equal(
    document.paths['/api/v1/admin/appointments/{id}/customer'],
    undefined,
  );
  for (const path of [
    '/api/v1',
    '/api/v1/admin/auth/login',
    '/api/v1/admin/cms/{id}/draft',
    '/api/v1/admin/enquiries/{id}/notes',
    '/api/v1/public/services/{slug}',
    '/health/live',
    '/health/ready',
  ])
    assert.ok(document.paths[path]);
});

test('OpenAPI exposes booking history only when both appointments and CRM are enabled', async (context) => {
  const cases = [
    { appointmentsEnabled: true, customerCrmEnabled: false },
    { appointmentsEnabled: false, customerCrmEnabled: true },
    { appointmentsEnabled: true, customerCrmEnabled: true },
  ];
  for (const flags of cases) {
    const base = await startTestApp(context, flags);
    const response = await fetch(`${base}/docs/openapi.json`);
    assert.equal(response.status, 200);
    const { paths } = await response.json();
    const bothEnabled = flags.appointmentsEnabled && flags.customerCrmEnabled;
    assert.equal(
      Boolean(paths['/api/v1/admin/appointments/{id}/notes']?.post),
      flags.appointmentsEnabled,
    );
    assert.equal(
      Boolean(paths['/api/v1/admin/customers/{id}/appointments']?.get),
      bothEnabled,
    );
    assert.equal(
      Boolean(paths['/api/v1/admin/appointments/{id}/customer']?.put),
      bothEnabled,
    );
  }
});
