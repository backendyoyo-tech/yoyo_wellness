import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { createApp } from '../src/app.js';
import { hasRequiredSchema } from '../src/config/database.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { bootstrapAdmin } from '../src/modules/auth/auth.service.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl)
  throw new Error(
    'Set TEST_DATABASE_URL to a migrated disposable loopback PostgreSQL database.',
  );
const target = new URL(databaseUrl);
if (
  target.hostname !== '127.0.0.1' ||
  target.pathname !== '/yoyo_phase1_test'
) {
  throw new Error(
    'Integration tests require a dedicated yoyo_phase1_test database on loopback.',
  );
}

const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrl }),
});
const user = {
  email: 'owner@example.test',
  displayName: 'Integration administrator',
  password: 'Integration password only',
};
const origin = 'https://admin.example.test';
const mediaOrigin = 'https://media.example.test';

interface Session {
  cookie: string;
  csrf: string;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  session?: Session;
}

type ResultItem = { id: string; version: number };
type Envelope<T> = {
  success: boolean;
  data: T;
  pagination?: { total: number };
};

test(
  'Business HTTP and PostgreSQL integration',
  { timeout: 45_000 },
  async (context) => {
    context.after(() => db.$disconnect());
    const owner = await bootstrapAdmin(db, user);
    const server = createServer(
      createApp({
        environment: 'test',
        corsOrigins: [origin],
        mediaOrigins: [mediaOrigin],
        customerCrmEnabled: true,
        staffRoomsEnabled: true,
        appointmentsEnabled: true,
        prisma: db,
        checkReadiness: () => hasRequiredSchema(db, true, true, true),
      }),
    );
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    context.after(
      () => new Promise<void>((resolve) => server.close(() => resolve())),
    );
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;

    async function call(
      path: string,
      { method = 'GET', body, session, headers = {} }: RequestOptions = {},
    ) {
      return fetch(base + path, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(session
            ? { Cookie: session.cookie, 'X-CSRF-Token': session.csrf }
            : {}),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    }

    async function read<T>(
      response: Response,
      expected = 200,
    ): Promise<Envelope<T>> {
      assert.equal(response.status, expected);
      return (await response.json()) as Envelope<T>;
    }

    async function status(response: Response, expected: number) {
      assert.equal(response.status, expected);
      await response.body?.cancel();
    }

    async function login(
      email = user.email,
      password = user.password,
    ): Promise<Session> {
      const response = await call('/admin/auth/login', {
        method: 'POST',
        body: { email, password },
        headers: { Origin: origin },
      });
      const login = await read<{ csrfToken: string }>(response);
      const cookie = response.headers.get('Set-Cookie') ?? '';
      assert.match(cookie, /HttpOnly/i);
      assert.match(cookie, /SameSite=Strict/i);
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
      assert.equal(
        response.headers.get('Access-Control-Allow-Credentials'),
        'true',
      );
      return { cookie: cookie.split(';')[0] ?? '', csrf: login.data.csrfToken };
    }

    async function post<T = ResultItem>(
      path: string,
      session: Session,
      body: unknown,
    ) {
      return (
        await read<T>(await call(path, { method: 'POST', session, body }), 201)
      ).data;
    }

    let admin: Session = { cookie: '', csrf: '' };
    let branch: ResultItem = { id: '', version: 0 };
    let service: ResultItem = { id: '', version: 0 };
    let mediaId = '';
    let manager: Session = { cookie: '', csrf: '' };
    let operationsManager: Session = { cookie: '', csrf: '' };
    let outsideBranchId = '';

    await context.test(
      'authentication, session expiry, CSRF and attempt protection',
      async () => {
        await status(await call('/admin/accounts'), 401);
        await status(
          await call('/admin/auth/login', {
            method: 'POST',
            body: user,
            headers: { Origin: 'https://untrusted.example.test' },
          }),
          403,
        );
        await status(
          await call('/admin/auth/login', {
            method: 'POST',
            body: { email: user.email, password: 'incorrect' },
          }),
          401,
        );
        admin = await login();
        const session = await read<{
          admin: { id: string };
          csrfToken: string;
        }>(await call('/admin/auth/session', { session: admin }));
        assert.equal(session.data.admin.id, owner.id);
        assert.equal(session.data.csrfToken, admin.csrf);
        await status(
          await call('/admin/auth/logout', {
            method: 'POST',
            headers: { Cookie: admin.cookie },
          }),
          403,
        );
        await status(
          await call('/admin/auth/logout', { method: 'POST', session: admin }),
          204,
        );
        await status(
          await call('/admin/auth/session', { session: admin }),
          401,
        );
        admin = await login();
        await db.adminSession.updateMany({
          where: { adminId: owner.id },
          data: { expiresAt: new Date(0) },
        });
        await status(
          await call('/admin/auth/session', { session: admin }),
          401,
        );
        admin = await login();
        for (let attempt = 0; attempt < 6; attempt++) {
          await status(
            await call('/admin/auth/login', {
              method: 'POST',
              body: { email: 'absent@example.test', password: 'incorrect' },
            }),
            attempt === 5 ? 429 : 401,
          );
        }
      },
    );

    await context.test(
      'branch schedules, publication and branch-scoped RBAC',
      async () => {
        const branchInput = {
          slug: 'test-branch',
          name: 'Integration branch',
          timeZone: 'Europe/London',
          address: 'Integration fixture',
          status: 'ACTIVE',
          hours: [{ day: 1, startMinute: 600, endMinute: 720 }],
          holidays: [{ date: '2030-12-25', label: 'Integration closure' }],
        };
        branch = await post('/admin/branches', admin, branchInput);
        const hidden = await post('/admin/branches', admin, {
          ...branchInput,
          slug: 'hidden-branch',
          status: 'DRAFT',
        });
        await status(await call('/public/branches/hidden-branch'), 404);
        const visible = await read<{
          address: string;
          hours: unknown[];
          version?: number;
        }>(await call('/public/branches/test-branch'));
        assert.equal(visible.data.hours.length, 1);
        assert.equal(visible.data.version, undefined);
        await status(
          await call('/admin/branches', {
            method: 'POST',
            session: admin,
            body: {
              ...branchInput,
              slug: 'overlap',
              hours: [
                ...branchInput.hours,
                { day: 1, startMinute: 700, endMinute: 780 },
              ],
            },
          }),
          400,
        );
        await status(
          await call('/admin/branches/' + branch.id, {
            method: 'PUT',
            session: admin,
            body: { ...branchInput, version: branch.version + 1 },
          }),
          409,
        );

        const managerEmail = 'branch-manager@example.test';
        const account = await post('/admin/accounts', admin, {
          email: managerEmail,
          displayName: 'Branch manager',
          password: user.password,
          role: 'BRANCH_MANAGER',
          branchIds: [branch.id],
        });
        manager = await login(managerEmail);
        await status(await call('/admin/accounts', { session: manager }), 403);
        await status(
          await call('/admin/branches/' + hidden.id, { session: manager }),
          404,
        );
        const allowed = await read<ResultItem[]>(
          await call('/admin/branches', { session: manager }),
        );
        assert.deepEqual(
          allowed.data.map(({ id }) => id),
          [branch.id],
        );
        branch = (
          await read<ResultItem>(
            await call('/admin/branches/' + branch.id, {
              method: 'PUT',
              session: manager,
              body: {
                ...branchInput,
                version: branch.version,
                name: 'Updated integration branch',
              },
            }),
          )
        ).data;
        await status(
          await call('/admin/accounts/' + account.id, {
            method: 'PATCH',
            session: admin,
            body: {
              role: 'BRANCH_MANAGER',
              status: 'DISABLED',
              branchIds: [branch.id],
            },
          }),
          200,
        );
        await status(
          await call('/admin/auth/session', { session: manager }),
          401,
        );
      },
    );

    await context.test(
      'media and catalogue administration with public filtering',
      async () => {
        await status(
          await call('/admin/media', {
            method: 'POST',
            session: admin,
            body: {
              url: 'https://untrusted.example.test/image.jpg',
              kind: 'IMAGE',
              altText: 'Fixture',
            },
          }),
          400,
        );
        const media = await post('/admin/media', admin, {
          url: mediaOrigin + '/image.jpg',
          kind: 'IMAGE',
          altText: 'Fixture',
        });
        mediaId = media.id;
        const category = await post('/admin/services/categories', admin, {
          slug: 'test-category',
          name: 'Fixture category',
        });
        const subcategory = await post('/admin/services/categories', admin, {
          slug: 'test-subcategory',
          name: 'Fixture subcategory',
          parentId: category.id,
        });
        const input = {
          slug: 'test-service',
          name: 'Fixture service',
          description: 'Fixture description',
          categoryId: subcategory.id,
          durationMinutes: 25,
          pricing: 'FIXED',
          priceMinor: 100,
          currency: 'GBP',
          imageIds: [media.id],
          featured: true,
          variants: [
            { name: 'Fixture variant', durationMinutes: 30, priceMinor: 150 },
          ],
          addOns: [{ name: 'Fixture add-on', durationMinutes: 5 }],
          requirements: [{ code: 'fixture-room', quantity: 1 }],
          branches: [{ branchId: branch.id, priceMinor: 120, currency: 'GBP' }],
        };
        await status(
          await call('/admin/services', {
            method: 'POST',
            session: admin,
            body: { ...input, priceMinor: null },
          }),
          400,
        );
        service = await post('/admin/services', admin, input);
        await status(await call('/public/services/test-service'), 404);
        service = (
          await read<ResultItem>(
            await call('/admin/services/' + service.id, {
              method: 'PUT',
              session: admin,
              body: {
                ...input,
                version: service.version,
                details: 'Fixture details',
              },
            }),
          )
        ).data;
        service = (
          await read<ResultItem>(
            await call('/admin/services/' + service.id + '/publication', {
              method: 'POST',
              session: admin,
              body: { version: service.version, published: true },
            }),
          )
        ).data;
        const page = await read<
          Array<ResultItem & { requirements?: unknown; branches: unknown[] }>
        >(
          await call(
            '/public/services?category=test-category&branch=test-branch&featured=true',
          ),
        );
        assert.equal(page.pagination?.total, 1);
        assert.equal(page.data[0]?.id, service.id);
        assert.equal(page.data[0]?.requirements, undefined);
        assert.equal(page.data[0]?.branches.length, 1);
      },
    );

    await context.test(
      'CMS revisions, concurrent writes, publication, and public reference filtering',
      async () => {
        const draft = {
          title: 'First fixture',
          coverMediaId: mediaId,
          sections: [
            { key: 'hero', heading: 'Fixture', serviceIds: [service.id] },
          ],
        };
        let content = await post('/admin/cms', admin, {
          ...draft,
          kind: 'PAGE',
          slug: 'home',
        });
        await status(await call('/public/pages/home'), 404);
        content = (
          await read<ResultItem>(
            await call('/admin/cms/' + content.id + '/publication', {
              method: 'POST',
              session: admin,
              body: { version: content.version, published: true },
            }),
          )
        ).data;
        const writes = await Promise.all(
          ['Draft A', 'Draft B'].map((title) =>
            call('/admin/cms/' + content.id + '/draft', {
              method: 'PUT',
              session: admin,
              body: { ...draft, title, version: content.version },
            }),
          ),
        );
        assert.deepEqual(
          writes.map((response) => response.status).sort(),
          [200, 409],
        );
        for (const response of writes) await response.body?.cancel();

        const published = await read<{
          publishedRevision: {
            title: string;
            sections: { services: unknown[] }[];
          };
          version?: number;
        }>(await call('/public/pages/home'));
        assert.equal(published.data.publishedRevision.title, 'First fixture');
        assert.equal(
          published.data.publishedRevision.sections[0]?.services.length,
          1,
        );
        assert.equal(published.data.version, undefined);
        const revisions = await read<unknown[]>(
          await call('/admin/cms/' + content.id + '/revisions', {
            session: admin,
          }),
        );
        assert.equal(revisions.data.length, 2);
        await status(
          await call('/admin/services/' + service.id + '/archive', {
            method: 'POST',
            session: admin,
            body: { version: service.version },
          }),
          200,
        );
        const afterArchive = await read<{
          publishedRevision: { sections: { services: unknown[] }[] };
        }>(await call('/public/pages/home'));
        assert.equal(
          afterArchive.data.publishedRevision.sections[0]?.services.length,
          0,
        );
        await status(await call('/public/services/test-service'), 404);
        await status(
          await call('/admin/cms/' + content.id + '/publication', {
            method: 'POST',
            session: admin,
            body: { version: content.version + 1, published: false },
          }),
          200,
        );
        await status(await call('/public/pages/home'), 404);
      },
    );

    await context.test(
      'concurrent enquiry idempotency, triage, internal notes, and audit',
      async () => {
        const headers = { 'Idempotency-Key': randomUUID() };
        const body = {
          kind: 'GENERAL',
          name: 'Fixture customer',
          email: 'contact@example.test',
          message: 'Fixture message',
          branchId: branch.id,
        };
        const submissions = await Promise.all(
          [1, 2].map(() =>
            call('/public/contact', { method: 'POST', body, headers }),
          ),
        );
        assert.deepEqual(
          submissions.map((response) => response.status).sort(),
          [200, 201],
        );
        for (const response of submissions) {
          assert.deepEqual(
            (await read<{ accepted: boolean }>(response, response.status)).data,
            { accepted: true },
          );
        }
        await status(
          await call('/public/contact', {
            method: 'POST',
            headers,
            body: { ...body, message: 'Different fixture' },
          }),
          409,
        );
        await status(await call('/admin/enquiries'), 401);
        const items = await read<ResultItem[]>(
          await call('/admin/enquiries?status=NEW', { session: admin }),
        );
        assert.equal(items.pagination?.total, 1);
        const enquiry = items.data[0];
        assert.ok(enquiry);
        const path = '/admin/enquiries/' + enquiry.id;
        await status(
          await call(path, {
            method: 'PATCH',
            session: admin,
            body: {
              version: enquiry.version,
              status: 'RESOLVED',
              assignedId: owner.id,
            },
          }),
          200,
        );
        await post(path + '/notes', admin, {
          body: 'Internal integration note',
        });
        const notes = await read<unknown[]>(
          await call(path + '/notes', { session: admin }),
        );
        assert.equal(notes.data.length, 1);
        await status(await call('/public/enquiries/' + enquiry.id), 404);
        const audit = await read<{ action: string }[]>(
          await call(
            '/admin/audit-logs?target=Enquiry&targetId=' + enquiry.id,
            { session: admin },
          ),
        );
        assert.deepEqual(audit.data.map(({ action }) => action).sort(), [
          'ENQUIRY_NOTE',
          'ENQUIRY_TRIAGE',
        ]);
      },
    );

    await context.test(
      'customer permissions, versioned profiles, and ordered consent history',
      async () => {
        await status(await fetch(new URL('/health/ready', base)), 200);
        const spec = await fetch(new URL('/docs/openapi.json', base));
        assert.equal(spec.status, 200);
        assert.ok(
          (await spec.json()).paths['/api/v1/admin/customers/{id}/consents'],
        );

        await status(await call('/admin/customers'), 401);
        const supportEmail = 'customer-support@example.test';
        await post('/admin/accounts', admin, {
          email: supportEmail,
          displayName: 'Support fixture',
          password: user.password,
          role: 'CUSTOMER_SUPPORT',
        });
        const support = await login(supportEmail);
        await status(await call('/admin/customers', { session: support }), 403);

        const profile = {
          displayName: 'CRM fixture',
          email: 'CRM@example.test',
          phone: '+15550000000',
        };
        await status(
          await call('/admin/customers', {
            method: 'POST',
            session: admin,
            body: { ...profile, medicalHistory: 'unsupported fixture field' },
          }),
          400,
        );
        const customer = await post<ResultItem & { email: string }>(
          '/admin/customers',
          admin,
          profile,
        );
        assert.equal(customer.email, 'crm@example.test');
        await status(await call('/public/customers/' + customer.id), 404);
        const customerPath = '/admin/customers/' + customer.id;
        const found = await read<ResultItem[]>(
          await call('/admin/customers?search=CRM&status=ACTIVE', {
            session: admin,
          }),
        );
        assert.deepEqual(
          found.data.map(({ id }) => id),
          [customer.id],
        );
        const verifiedAt = new Date('2026-01-01T00:00:00.000Z');
        await db.customer.update({
          where: { id: customer.id },
          data: { emailVerifiedAt: verifiedAt, phoneVerifiedAt: verifiedAt },
        });

        const replacement = {
          ...profile,
          email: 'updated@example.test',
          status: 'INACTIVE',
          version: customer.version,
        };
        const { data: updated } = await read<
          ResultItem & {
            emailVerifiedAt: string | null;
            phoneVerifiedAt: string;
            status: string;
          }
        >(
          await call(customerPath, {
            method: 'PUT',
            session: admin,
            body: replacement,
          }),
        );
        assert.equal(updated.emailVerifiedAt, null);
        assert.equal(updated.phoneVerifiedAt, verifiedAt.toISOString());
        assert.equal(updated.status, 'INACTIVE');
        await status(
          await call(customerPath, {
            method: 'PUT',
            session: admin,
            body: replacement,
          }),
          409,
        );

        const consentPath = customerPath + '/consents';
        const grant = {
          version: updated.version,
          purpose: 'fixture-purpose',
          policyVersion: 'fixture-v1',
          action: 'GRANTED',
        };
        const attempts = await Promise.all(
          [1, 2].map(() =>
            call(consentPath, { method: 'POST', session: admin, body: grant }),
          ),
        );
        assert.deepEqual(
          attempts.map((response) => response.status).sort(),
          [201, 409],
        );
        const granted = attempts.find((response) => response.status === 201);
        assert.ok(granted);
        const { data: receipt } = await read<{ customerVersion: number }>(
          granted,
          201,
        );
        for (const attempt of attempts)
          if (attempt !== granted) await attempt.body?.cancel();
        await post(consentPath, admin, {
          ...grant,
          version: receipt.customerVersion,
          action: 'WITHDRAWN',
        });

        const consentHistory = await read<
          { action: string; sequence: number; recordedById: string }[]
        >(
          await call(consentPath + '?purpose=fixture-purpose', {
            session: admin,
          }),
        );
        assert.deepEqual(
          consentHistory.data.map(({ action }) => action),
          ['GRANTED', 'WITHDRAWN'],
        );
        assert.deepEqual(
          consentHistory.data.map(({ sequence }) => sequence),
          [receipt.customerVersion, receipt.customerVersion + 1],
        );
        assert.ok(
          consentHistory.data.every(
            ({ recordedById }) => recordedById === owner.id,
          ),
        );
        const audit = await read<{ action: string }[]>(
          await call(
            '/admin/audit-logs?target=Customer&targetId=' + customer.id,
            { session: admin },
          ),
        );
        assert.deepEqual(audit.data.map(({ action }) => action).sort(), [
          'CUSTOMER_CONSENT_GRANTED',
          'CUSTOMER_CONSENT_WITHDRAWN',
          'CUSTOMER_CREATE',
          'CUSTOMER_UPDATE',
        ]);
      },
    );

    await context.test(
      'staff schedules, scoped permissions, breaks, and time off',
      async () => {
        const outside = await post('/admin/branches', admin, {
          slug: 'outside-operations',
          name: 'Outside fixture branch',
          address: 'Fixture',
          timeZone: 'Europe/London',
        });
        outsideBranchId = outside.id;
        const managerEmail = 'operations-manager@example.test';
        await post('/admin/accounts', admin, {
          email: managerEmail,
          displayName: 'Operations fixture',
          password: user.password,
          role: 'BRANCH_MANAGER',
          branchIds: [branch.id],
        });
        operationsManager = await login(managerEmail);
        await status(
          await call('/admin/staff', { session: operationsManager }),
          403,
        );
        const staff = await post('/admin/staff', admin, {
          displayName: 'Scheduling fixture',
          jobTitle: 'Fixture role',
        });
        const staffPath = '/admin/staff/' + staff.id;
        const assigned = await post<{ version: number }>(
          staffPath + '/branches',
          admin,
          { branchId: branch.id },
        );
        await post(staffPath + '/branches', admin, {
          branchId: outsideBranchId,
        });
        const schedulePath = staffPath + '/branches/' + branch.id;
        await status(
          await call(staffPath + '/branches/' + outsideBranchId, {
            session: operationsManager,
          }),
          404,
        );
        const visible = await read<{ staff: { id: string } }[]>(
          await call('/admin/staff/branches/' + branch.id, {
            session: operationsManager,
          }),
        );
        assert.deepEqual(
          visible.data.map((entry) => entry.staff.id),
          [staff.id],
        );

        const schedule = {
          version: assigned.version,
          active: true,
          shifts: [
            {
              day: 1,
              startMinute: 540,
              endMinute: 720,
              breaks: [{ startMinute: 600, endMinute: 615 }],
            },
          ],
        };
        await status(
          await call(schedulePath, {
            method: 'PUT',
            session: operationsManager,
            body: {
              ...schedule,
              shifts: [
                ...schedule.shifts,
                { day: 1, startMinute: 700, endMinute: 780 },
              ],
            },
          }),
          400,
        );
        await status(
          await call(schedulePath, {
            method: 'PUT',
            session: operationsManager,
            body: {
              ...schedule,
              shifts: [
                {
                  ...schedule.shifts[0],
                  breaks: [{ startMinute: 500, endMinute: 550 }],
                },
              ],
            },
          }),
          400,
        );
        const edits = await Promise.all(
          [1, 2].map(() =>
            call(schedulePath, {
              method: 'PUT',
              session: operationsManager,
              body: schedule,
            }),
          ),
        );
        assert.deepEqual(
          edits.map((response) => response.status).sort(),
          [200, 409],
        );
        for (const edit of edits) await edit.body?.cancel();
        const saved = await read<{
          shifts: { breaks: { startMinute: number }[] }[];
        }>(await call(schedulePath, { session: operationsManager }));
        assert.equal(saved.data.shifts[0]?.breaks[0]?.startMinute, 600);

        const timeOffPath = staffPath + '/time-off';
        const timeOff = await post<{
          timeOff: { id: string };
          staffVersion: number;
        }>(timeOffPath, admin, {
          version: staff.version,
          startsAt: '2030-01-10T10:00:00+01:00',
          endsAt: '2030-01-10T12:00:00+01:00',
        });
        await status(
          await call(timeOffPath, {
            method: 'POST',
            session: admin,
            body: {
              version: timeOff.staffVersion,
              startsAt: '2030-01-10T10:30:00Z',
              endsAt: '2030-01-10T12:00:00Z',
            },
          }),
          409,
        );
        await status(
          await call(timeOffPath + '/' + timeOff.timeOff.id + '/cancel', {
            method: 'POST',
            session: admin,
            body: { version: timeOff.staffVersion },
          }),
          200,
        );
        const history = await read<
          { startsAt: string; cancelledAt: string | null }[]
        >(await call(timeOffPath, { session: admin }));
        assert.equal(history.data[0]?.startsAt, '2030-01-10T09:00:00.000Z');
        assert.ok(history.data[0]?.cancelledAt);
      },
    );

    await context.test(
      'room scope, cleaning and equipment updates, and concurrent blocks',
      async () => {
        const category = await post('/admin/rooms/categories', admin, {
          slug: 'fixture-category',
          name: 'Fixture room category',
        });
        await status(
          await call('/admin/rooms/categories', {
            method: 'POST',
            session: operationsManager,
            body: { slug: 'denied', name: 'Denied' },
          }),
          403,
        );
        const roomInput = {
          slug: 'fixture-room',
          name: 'Fixture room',
          categoryId: category.id,
          capacity: 2,
          cleaningStatus: 'NEEDS_CLEANING',
          equipment: [{ code: 'fixture-table', quantity: 2 }],
        };
        const room = await post('/admin/rooms', operationsManager, {
          ...roomInput,
          branchId: branch.id,
        });
        const outside = await post('/admin/rooms', admin, {
          ...roomInput,
          branchId: outsideBranchId,
        });
        await status(
          await call('/admin/rooms/' + outside.id, {
            session: operationsManager,
          }),
          404,
        );
        await status(
          await call('/admin/rooms', {
            method: 'POST',
            session: operationsManager,
            body: { ...roomInput, branchId: outsideBranchId, slug: 'denied' },
          }),
          404,
        );
        const visible = await read<ResultItem[]>(
          await call('/admin/rooms', { session: operationsManager }),
        );
        assert.deepEqual(
          visible.data.map(({ id }) => id),
          [room.id],
        );
        const roomPath = '/admin/rooms/' + room.id;
        const { data: updated } = await read<
          ResultItem & {
            cleaningStatus: string;
            equipment: { quantity: number }[];
          }
        >(
          await call(roomPath, {
            method: 'PUT',
            session: operationsManager,
            body: {
              ...roomInput,
              status: 'ACTIVE',
              version: room.version,
              cleaningStatus: 'READY',
              equipment: [{ code: 'fixture-table', quantity: 1 }],
            },
          }),
        );
        assert.equal(updated.cleaningStatus, 'READY');
        assert.equal(updated.equipment[0]?.quantity, 1);

        const blocks = roomPath + '/blocks';
        const maintenance = {
          version: updated.version,
          kind: 'MAINTENANCE',
          startsAt: '2030-01-10T10:00:00Z',
          endsAt: '2030-01-10T11:00:00Z',
        };
        const writes = await Promise.all(
          [1, 2].map(() =>
            call(blocks, {
              method: 'POST',
              session: operationsManager,
              body: maintenance,
            }),
          ),
        );
        assert.deepEqual(
          writes.map((response) => response.status).sort(),
          [201, 409],
        );
        const accepted = writes.find((response) => response.status === 201);
        assert.ok(accepted);
        const { data: created } = await read<{
          block: { id: string };
          roomVersion: number;
        }>(accepted, 201);
        for (const response of writes)
          if (response !== accepted) await response.body?.cancel();
        await status(
          await call(blocks, {
            method: 'POST',
            session: operationsManager,
            body: {
              ...maintenance,
              version: created.roomVersion,
              startsAt: '2030-01-10T10:30:00Z',
            },
          }),
          409,
        );
        const adjacent = await post<{ roomVersion: number }>(
          blocks,
          operationsManager,
          {
            ...maintenance,
            version: created.roomVersion,
            kind: 'CLEANING',
            startsAt: '2030-01-10T11:00:00Z',
            endsAt: '2030-01-10T12:00:00Z',
          },
        );
        await status(
          await call(blocks + '/' + created.block.id + '/cancel', {
            method: 'POST',
            session: operationsManager,
            body: { version: adjacent.roomVersion },
          }),
          200,
        );
        const history = await read<{ cancelledAt: string | null }[]>(
          await call(blocks, { session: operationsManager }),
        );
        assert.equal(history.data.length, 2);
        assert.ok(history.data[0]?.cancelledAt);
        assert.equal(history.data[1]?.cancelledAt, null);
      },
    );

    await context.test(
      'availability uses configured durations, hours, skills, breaks, and room capacity',
      async () => {
        const location = await post('/admin/branches', admin, {
          slug: 'availability-fixture',
          name: 'Availability fixture',
          address: 'Fixture',
          timeZone: 'Europe/London',
          status: 'ACTIVE',
          hours: [
            { day: 1, startMinute: 540, endMinute: 780 },
            { day: 2, startMinute: 540, endMinute: 780 },
          ],
          holidays: [{ date: '2030-01-08', label: 'Fixture closure' }],
        });
        const category = await post('/admin/services/categories', admin, {
          slug: 'availability-services',
          name: 'Availability fixture services',
        });
        const treatment = await post<
          ResultItem & { variants: { id: string }[] }
        >('/admin/services', admin, {
          slug: 'availability-service',
          name: 'Availability fixture service',
          description: 'Fixture only',
          categoryId: category.id,
          durationMinutes: 60,
          pricing: 'ON_REQUEST',
          variants: [{ name: 'Short fixture', durationMinutes: 30 }],
          branches: [{ branchId: location.id }],
          requirements: [{ code: 'fixture-equipment', quantity: 2 }],
        });
        const variantId = treatment.variants[0]?.id;
        assert.ok(variantId);
        const employee = await post('/admin/staff', admin, {
          displayName: 'Availability fixture staff',
          serviceIds: [treatment.id],
        });
        const staffPath = '/admin/staff/' + employee.id;
        const schedule = await post<{ version: number }>(
          staffPath + '/branches',
          admin,
          { branchId: location.id },
        );
        await status(
          await call(staffPath + '/branches/' + location.id, {
            method: 'PUT',
            session: admin,
            body: {
              version: schedule.version,
              active: true,
              shifts: [
                {
                  day: 1,
                  startMinute: 540,
                  endMinute: 780,
                  breaks: [{ startMinute: 600, endMinute: 630 }],
                },
              ],
            },
          }),
          200,
        );
        const unqualified = await post('/admin/staff', admin, {
          displayName: 'Unqualified fixture staff',
        });
        const unqualifiedPath = '/admin/staff/' + unqualified.id;
        const unqualifiedSchedule = await post<{ version: number }>(
          unqualifiedPath + '/branches',
          admin,
          { branchId: location.id },
        );
        await status(
          await call(unqualifiedPath + '/branches/' + location.id, {
            method: 'PUT',
            session: admin,
            body: {
              version: unqualifiedSchedule.version,
              active: true,
              shifts: [{ day: 1, startMinute: 540, endMinute: 780 }],
            },
          }),
          200,
        );

        const roomCategory = await post('/admin/rooms/categories', admin, {
          slug: 'availability-rooms',
          name: 'Availability fixture rooms',
        });
        const roomFields = {
          branchId: location.id,
          categoryId: roomCategory.id,
          cleaningStatus: 'READY',
          capacity: 2,
          slug: 'equipped-room',
          name: 'Equipped fixture room',
          equipment: [{ code: 'fixture-equipment', quantity: 2 }],
        };
        const room = await post('/admin/rooms', admin, roomFields);
        const insufficientRoom = await post('/admin/rooms', admin, {
          ...roomFields,
          slug: 'insufficient-room',
          equipment: [{ code: 'fixture-equipment', quantity: 1 }],
        });
        const dirtyRoom = await post('/admin/rooms', admin, {
          ...roomFields,
          slug: 'unclean-room',
          cleaningStatus: 'NEEDS_CLEANING',
        });

        function path(startsAt: string, filters: Record<string, string> = {}) {
          const search = new URLSearchParams({
            branchId: location.id,
            serviceId: treatment.id,
            startsAt,
            partySize: '2',
            ...filters,
          });
          return '/admin/availability/check?' + search;
        }
        async function check(
          startsAt: string,
          filters?: Record<string, string>,
        ) {
          const result = await read<{
            available: boolean;
            durationMinutes: number;
            endsAt: string;
            blockers: string[];
            eligibleStaffIds: string[];
            eligibleRoomIds: string[];
          }>(await call(path(startsAt, filters), { session: admin }));
          return result.data;
        }

        await status(await call(path('2030-01-07T09:00:00Z')), 401);
        await status(
          await call(path('2030-01-07T09:00:00Z'), {
            session: operationsManager,
          }),
          404,
        );
        await status(
          await call(path('2030-01-07T09:00:00'), { session: admin }),
          400,
        );
        assert.deepEqual((await check('2030-01-07T09:00:00Z')).blockers, [
          'SERVICE_UNPUBLISHED',
        ]);
        await status(
          await call('/admin/services/' + treatment.id + '/publication', {
            method: 'POST',
            session: admin,
            body: { version: treatment.version, published: true },
          }),
          200,
        );

        const available = await check('2030-01-07T10:00:00+01:00');
        assert.equal(available.available, true);
        assert.equal(available.endsAt, '2030-01-07T10:00:00.000Z');
        assert.deepEqual(available.eligibleStaffIds, [employee.id]);
        assert.deepEqual(available.eligibleRoomIds, [room.id]);
        assert.deepEqual((await check('2030-01-07T09:30:00Z')).blockers, [
          'NO_ELIGIBLE_STAFF',
        ]);
        const shorter = await check('2030-01-07T09:30:00Z', { variantId });
        assert.equal(shorter.durationMinutes, 30);
        assert.equal(shorter.available, true);
        assert.deepEqual(
          (await check('2030-01-07T09:00:00Z', { staffId: unqualified.id }))
            .blockers,
          ['NO_ELIGIBLE_STAFF'],
        );
        const capacityChecks: Record<string, string>[] = [
          { partySize: '3' },
          { roomId: insufficientRoom.id },
          { roomId: dirtyRoom.id },
        ];
        for (const filters of capacityChecks) {
          assert.deepEqual(
            (await check('2030-01-07T09:00:00Z', filters)).blockers,
            ['NO_ELIGIBLE_ROOM'],
          );
        }
        assert.deepEqual(
          (await check('2030-01-07T09:00:00Z', { branchId: branch.id }))
            .blockers,
          ['SERVICE_NOT_OFFERED'],
        );
        assert.deepEqual((await check('2030-01-07T08:30:00Z')).blockers, [
          'OUTSIDE_BRANCH_HOURS',
        ]);
        assert.deepEqual((await check('2030-01-08T09:00:00Z')).blockers, [
          'BRANCH_HOLIDAY',
        ]);

        const window = {
          startsAt: '2030-01-07T11:00:00Z',
          endsAt: '2030-01-07T12:00:00Z',
        };
        await post(staffPath + '/time-off', admin, {
          ...window,
          version: employee.version,
        });
        await post('/admin/rooms/' + room.id + '/blocks', admin, {
          ...window,
          version: room.version,
          kind: 'MAINTENANCE',
        });
        assert.equal(
          (await check('2030-01-07T10:30:00Z', { variantId })).available,
          true,
        );
        assert.deepEqual((await check('2030-01-07T11:00:00Z')).blockers, [
          'NO_ELIGIBLE_STAFF',
          'NO_ELIGIBLE_ROOM',
        ]);
        assert.equal((await check('2030-01-07T12:00:00Z')).available, true);
      },
    );

    await context.test(
      'appointment intake, scoped allocation, and concurrent conflicts',
      async (appointments) => {
        const hours = { day: 1, startMinute: 540, endMinute: 1080 };
        const location = await db.branch.create({
          data: {
            slug: 'booking-fixture',
            name: 'Booking fixture',
            address: 'Fixture only',
            timeZone: 'UTC',
            status: 'ACTIVE',
            hours: { create: hours },
          },
        });
        const category = await db.serviceCategory.create({
          data: { slug: 'booking-services', name: 'Booking services' },
        });
        const serviceFields = {
          slug: 'booking-fixture-service',
          name: 'Booking service fixture',
          description: 'Fixture only',
          categoryId: category.id,
          pricing: 'ON_REQUEST' as const,
          durationMinutes: 60,
        };
        const variant = { name: 'Short fixture', durationMinutes: 30 };
        const treatment = await db.service.create({
          data: {
            ...serviceFields,
            status: 'PUBLISHED',
            branches: { create: { branchId: location.id } },
            variants: { create: variant },
          },
          include: { variants: true },
        });
        const [savedVariant] = treatment.variants;
        assert.ok(savedVariant);
        const roomCategory = await db.roomCategory.create({
          data: { slug: 'booking-rooms', name: 'Booking rooms' },
        });
        const [first, second] = await Promise.all(
          ['first', 'second'].map(async (slug) => {
            const staff = await db.staffMember.create({
              data: {
                displayName: slug + ' fixture employee',
                services: { create: { serviceId: treatment.id } },
                schedules: {
                  create: { branchId: location.id, shifts: { create: hours } },
                },
              },
            });
            const room = await db.room.create({
              data: {
                branchId: location.id,
                categoryId: roomCategory.id,
                slug,
                name: slug + ' fixture room',
                capacity: 1,
                cleaningStatus: 'READY',
              },
            });
            return { staffId: staff.id, roomId: room.id };
          }),
        );
        assert.ok(first && second);

        const publicRequests = '/public/appointments/requests';
        const adminRequests = '/admin/appointments/requests';
        const time = (hhmm: string) => `2030-01-07T${hhmm}:00Z`;
        const requestBody = {
          branchId: location.id,
          serviceId: treatment.id,
          startsAt: time('15:00'),
          partySize: 1,
          contactName: 'Fixture contact',
          email: 'fixture-booking@example.test',
        };
        function submit(body: object, key?: string) {
          return call(publicRequests, {
            method: 'POST',
            body,
            headers: key ? { 'Idempotency-Key': key } : undefined,
          });
        }
        async function requestAt(hhmm: string) {
          return (
            await read<{ id: string }>(
              await submit({ ...requestBody, startsAt: time(hhmm) }),
              201,
            )
          ).data.id;
        }
        function book(id: string, body: typeof first, session = admin) {
          return call(`${adminRequests}/${id}/book`, {
            method: 'POST',
            session,
            body,
          });
        }
        type Allocation = {
          id: string;
          requestId: string;
          roomId: string;
          staffId: string;
          startsAt: string;
        };

        await status(await submit({ ...requestBody, email: null }), 400);
        await status(await submit({ ...requestBody, confirm: true }), 400);
        const key = randomUUID();
        const receipts = await Promise.all([
          submit(requestBody, key),
          submit(requestBody, key),
        ]);
        assert.deepEqual(
          receipts.map((response) => response.status).sort(),
          [200, 201],
        );
        const [receipt, replay] = await Promise.all(
          receipts.map((response) =>
            read<{ id: string; accepted: boolean }>(response, response.status),
          ),
        );
        assert.ok(receipt && replay);
        assert.deepEqual(receipt.data, { accepted: true, id: replay.data.id });
        await status(
          await submit({ ...requestBody, startsAt: time('14:00') }, key),
          409,
        );
        assert.equal(await db.appointment.count(), 0);
        const id = receipt.data.id;
        await status(await call(adminRequests), 401);
        await status(await book(id, first, operationsManager), 404);
        const requests = await read<{ id: string }[]>(
          await call(
            `${adminRequests}?state=REQUESTED&branchId=${location.id}`,
            { session: admin },
          ),
        );
        assert.equal(requests.pagination?.total, 1);
        assert.equal(requests.data[0]?.id, id);
        const [created, retried] = (
          await Promise.all([book(id, first), book(id, first)])
        ).sort((a, b) => b.status - a.status);
        assert.ok(created && retried);
        const booking = (await read<Allocation>(created, 201)).data;
        assert.equal(
          (await read<Allocation>(retried, 200)).data.id,
          booking.id,
        );
        await status(await book(id, second), 409);
        await status(
          await call(`/admin/appointments/${booking.id}`, {
            session: operationsManager,
          }),
          404,
        );
        const request = await read<{ appointment: Allocation }>(
          await call(`${adminRequests}/${id}`, { session: admin }),
        );
        assert.equal(request.data.appointment.id, booking.id);
        assert.equal(
          await db.auditEvent.count({
            where: { action: 'APPOINTMENT_ALLOCATE', targetId: booking.id },
          }),
          1,
        );

        const { staffId, roomId } = first;
        const otherRoom = { staffId, roomId: second.roomId };
        const otherStaff = { staffId: second.staffId, roomId };
        async function compete(
          early: string,
          late: string,
          competingResources: typeof first,
        ) {
          const [earlyId, lateId] = await Promise.all([
            requestAt(early),
            requestAt(late),
          ]);
          const responses = await Promise.all([
            book(earlyId, first),
            book(lateId, competingResources),
          ]);
          assert.deepEqual(
            responses.map((response) => response.status).sort(),
            [201, 409],
          );
          for (const response of responses) await response.body?.cancel();
          assert.equal(
            await db.appointment.count({
              where: { requestId: { in: [earlyId, lateId] } },
            }),
            1,
          );
        }
        await compete('11:00', '11:30', otherRoom);
        await compete('13:00', '13:30', otherStaff);

        const check = new URLSearchParams({
          branchId: location.id,
          serviceId: treatment.id,
          partySize: '1',
          startsAt: time('15:30'),
          staffId,
          roomId,
        });
        const occupied = await read<{ available: boolean; blockers: string[] }>(
          await call('/admin/availability/check?' + check, { session: admin }),
        );
        assert.equal(occupied.data.available, false);
        assert.deepEqual(occupied.data.blockers, [
          'NO_ELIGIBLE_STAFF',
          'NO_ELIGIBLE_ROOM',
        ]);

        // Exercise the database guard directly to distinguish exclusion constraints from an application precheck.
        const unallocatedId = await requestAt('15:30');
        for (const resources of [otherRoom, otherStaff]) {
          const blocked = await db.appointment.createMany({
            skipDuplicates: true,
            data: {
              requestId: unallocatedId,
              ...resources,
              createdById: owner.id,
              startsAt: time('15:30'),
              endsAt: time('16:30'),
            },
          });
          assert.equal(blocked.count, 0);
        }
        const adjacent = await requestAt('16:00');
        await status(await book(adjacent, first), 201);

        const variantRequest = await read<{ id: string }>(
          await submit({
            ...requestBody,
            startsAt: time('17:00'),
            variantId: savedVariant.id,
          }),
          201,
        );
        const edit = await read<ResultItem & { variants: { id: string }[] }>(
          await call('/admin/services/' + treatment.id, {
            method: 'PUT',
            session: admin,
            body: {
              ...serviceFields,
              version: treatment.version,
              variants: [variant],
              branches: [{ branchId: location.id }],
            },
          }),
        );
        assert.equal(edit.data.variants[0]?.id, savedVariant.id);
        await status(await book(variantRequest.data.id, first), 201);
        const allocated = await read<Allocation[]>(
          await call(`/admin/appointments?branchId=${location.id}&limit=1`, {
            session: admin,
          }),
        );
        assert.equal(allocated.pagination?.total, 5);
        assert.equal(allocated.data.length, 1);

        await appointments.test(
          'walk-ins, scoped history, and cross-channel conflicts',
          async () => {
            const adminPath = '/admin/appointments';
            const walkIns = adminPath + '/walk-ins';
            const monday = (hhmm: string) => `2030-01-14T${hhmm}:00Z`;
            const walkIn = {
              branchId: location.id,
              serviceId: treatment.id,
              startsAt: monday('15:00'),
              partySize: 1,
              contactName: 'Walk-in fixture',
              ...first,
            };
            function allocateWalkIn(
              body: object,
              submissionKey: string,
              session = admin,
            ) {
              return call(walkIns, {
                method: 'POST',
                body,
                session,
                headers: { 'Idempotency-Key': submissionKey },
              });
            }
            await status(
              await call(walkIns, { method: 'POST', body: walkIn }),
              401,
            );
            await status(
              await call(walkIns, {
                method: 'POST',
                body: walkIn,
                session: admin,
              }),
              400,
            );
            await status(
              await call(walkIns, {
                method: 'POST',
                body: walkIn,
                headers: {
                  Cookie: admin.cookie,
                  'Idempotency-Key': randomUUID(),
                },
              }),
              403,
            );
            await status(
              await allocateWalkIn(walkIn, randomUUID(), operationsManager),
              404,
            );
            await status(
              await allocateWalkIn({ ...walkIn, deposit: 100 }, randomUUID()),
              400,
            );
            await status(
              await allocateWalkIn(
                { ...walkIn, startsAt: monday('08:30') },
                randomUUID(),
              ),
              409,
            );
            assert.equal(
              await db.appointmentRequest.count({
                where: { source: 'WALK_IN' },
              }),
              0,
            );

            type WalkIn = Allocation & {
              endsAt: string;
              createdById: string;
              request: { source: string };
            };
            // A public request can use the same client key without affecting walk-in idempotency.
            const responses = (
              await Promise.all([
                allocateWalkIn(walkIn, key),
                allocateWalkIn(walkIn, key),
              ])
            ).sort((a, b) => b.status - a.status);
            const [createdWalkIn, replayedWalkIn] = responses;
            assert.ok(createdWalkIn && replayedWalkIn);
            const walkInBooking = (await read<WalkIn>(createdWalkIn, 201)).data;
            assert.deepEqual(
              (await read<WalkIn>(replayedWalkIn, 200)).data,
              walkInBooking,
            );
            assert.equal(walkInBooking.request.source, 'WALK_IN');
            assert.equal(walkInBooking.createdById, owner.id);
            await status(
              await allocateWalkIn(
                { ...walkIn, contactName: 'Different fixture' },
                key,
              ),
              409,
            );
            assert.equal(
              await db.appointmentRequest.count({
                where: { source: 'WALK_IN' },
              }),
              1,
            );
            const contact = await db.appointmentRequest.findUniqueOrThrow({
              where: { id: walkInBooking.requestId },
            });
            assert.equal(contact.email, null);
            assert.equal(contact.phone, null);
            assert.equal(
              await db.auditEvent.count({
                where: {
                  action: 'APPOINTMENT_WALK_IN_BOOK',
                  targetId: walkInBooking.id,
                },
              }),
              1,
            );

            async function raceWalkIns(
              start: string,
              overlap: string,
              competingResources: typeof first,
            ) {
              const results = await Promise.all([
                allocateWalkIn(
                  { ...walkIn, startsAt: monday(start) },
                  randomUUID(),
                ),
                allocateWalkIn(
                  {
                    ...walkIn,
                    startsAt: monday(overlap),
                    ...competingResources,
                  },
                  randomUUID(),
                ),
              ]);
              assert.deepEqual(
                results.map((result) => result.status).sort(),
                [201, 409],
              );
              for (const result of results) await result.body?.cancel();
            }
            await raceWalkIns('11:00', '11:30', otherRoom);
            await raceWalkIns('13:00', '13:30', otherStaff);
            assert.equal(
              await db.appointmentRequest.count({
                where: { source: 'WALK_IN', appointment: null },
              }),
              0,
            );
            assert.equal(
              await db.appointment.count({
                where: { request: { source: 'WALK_IN' } },
              }),
              3,
            );

            const backToBack = await read<WalkIn>(
              await allocateWalkIn(
                {
                  ...walkIn,
                  startsAt: monday('16:00'),
                  variantId: savedVariant.id,
                },
                randomUUID(),
              ),
              201,
            );
            assert.equal(backToBack.data.endsAt, '2030-01-14T16:30:00.000Z');
            const pending = await db.appointmentRequest.create({
              data: {
                ...requestBody,
                startsAt: monday('17:00'),
                durationMinutes: 60,
              },
            });
            const crossChannel = await Promise.all([
              book(pending.id, first),
              allocateWalkIn(
                { ...walkIn, startsAt: monday('17:00'), ...otherRoom },
                randomUUID(),
              ),
            ]);
            assert.deepEqual(
              crossChannel.map((response) => response.status).sort(),
              [201, 409],
            );
            for (const response of crossChannel) await response.body?.cancel();
            assert.equal(
              await db.appointment.count({
                where: { staffId, startsAt: monday('17:00') },
              }),
              1,
            );
            assert.equal(
              await db.appointmentRequest.count({
                where: { source: 'WALK_IN', appointment: null },
              }),
              0,
            );

            const walkInHistoryPath = `${adminPath}/${walkInBooking.id}/history`;
            const history = (
              await read<{
                source: string;
                events: { type: string; at: string; actorId: string | null }[];
              }>(await call(walkInHistoryPath, { session: admin }))
            ).data;
            assert.equal(history.source, 'WALK_IN');
            assert.deepEqual(
              history.events.map(({ type, actorId }) => ({ type, actorId })),
              [{ type: 'WALK_IN_ALLOCATED', actorId: owner.id }],
            );
            await status(
              await call(walkInHistoryPath, { session: operationsManager }),
              404,
            );
            await status(await call(walkInHistoryPath), 401);
            const publicHistory = (
              await read<typeof history>(
                await call(`${adminPath}/${booking.id}/history`, {
                  session: admin,
                }),
              )
            ).data;
            assert.equal(publicHistory.source, 'PUBLIC_REQUEST');
            assert.deepEqual(
              publicHistory.events.map(({ type, actorId }) => ({
                type,
                actorId,
              })),
              [
                { type: 'REQUEST_SUBMITTED', actorId: null },
                { type: 'APPOINTMENT_ALLOCATED', actorId: owner.id },
              ],
            );
            assert.ok(
              publicHistory.events[0]!.at <= publicHistory.events[1]!.at,
            );
            const query = new URLSearchParams({
              branchId: location.id,
              source: 'WALK_IN',
              startsFrom: monday('15:00'),
              startsBefore: monday('17:00'),
              order: 'desc',
              limit: '1',
            });
            const historical = await read<WalkIn[]>(
              await call(`${adminPath}?${query}`, { session: admin }),
            );
            assert.equal(historical.pagination?.total, 2);
            assert.deepEqual(
              historical.data.map(({ id }) => id),
              [backToBack.data.id],
            );
            await status(
              await call(`${adminPath}?${query}`, {
                session: operationsManager,
              }),
              404,
            );
            query.set('startsBefore', monday('15:00'));
            await status(
              await call(`${adminPath}?${query}`, { session: admin }),
              400,
            );

            const spec = await fetch(new URL('/docs/openapi.json', base));
            assert.equal(spec.status, 200);
            const document = await spec.json();
            assert.ok(document.paths[`/api/v1${adminPath}/{id}/history`].get);
            assert.ok(
              document.paths[`/api/v1${walkIns}`].post.parameters.some(
                (parameter: { name: string; required?: boolean }) =>
                  parameter.name === 'Idempotency-Key' && parameter.required,
              ),
            );
          },
        );

        await appointments.test(
          'versioned rescheduling preserves history and prevents concurrent conflicts',
          async () => {
            const path = '/admin/appointments';
            const at = (day: string, hhmm: string) => `${day}T${hhmm}:00.000Z`;
            const monday = '2030-01-21';
            const raceDay = '2030-01-28';
            type Slot = {
              staffId: string;
              roomId: string;
              startsAt: string;
              endsAt: string;
            };
            type Current = Slot & { id: string; version: number };
            type Move = {
              id: string;
              appointmentId: string;
              previous: Slot;
              next: Slot;
              version: number;
              actorId: string;
            };
            type Target = Omit<Slot, 'endsAt'> & { version: number };
            function move(
              appointmentId: string,
              body: Target,
              key = randomUUID(),
              session = admin,
            ) {
              return call(`${path}/${appointmentId}/reschedule`, {
                method: 'POST',
                body,
                session,
                headers: { 'Idempotency-Key': key },
              });
            }
            async function walkInAt(startsAt: string, resources: typeof first) {
              return (
                await read<Current>(
                  await call(path + '/walk-ins', {
                    method: 'POST',
                    session: admin,
                    headers: { 'Idempotency-Key': randomUUID() },
                    body: {
                      branchId: location.id,
                      serviceId: treatment.id,
                      partySize: 1,
                      contactName: 'Reschedule fixture',
                      startsAt,
                      ...resources,
                    },
                  }),
                  201,
                )
              ).data;
            }
            async function current(appointmentId: string) {
              return (
                await read<Current>(
                  await call(`${path}/${appointmentId}`, { session: admin }),
                )
              ).data;
            }
            async function hasAvailability(
              startsAt: string,
              resources: typeof first,
            ) {
              const query = new URLSearchParams({
                branchId: location.id,
                serviceId: treatment.id,
                startsAt,
                partySize: '1',
                ...resources,
              });
              return (
                await read<{ available: boolean }>(
                  await call('/admin/availability/check?' + query, {
                    session: admin,
                  }),
                )
              ).data.available;
            }
            async function timeline(appointmentId: string) {
              return (
                await read<{
                  version: number;
                  events: {
                    type: string;
                    allocation?: Slot;
                    previous?: Slot;
                    next?: Slot;
                  }[];
                }>(
                  await call(`${path}/${appointmentId}/history`, {
                    session: admin,
                  }),
                )
              ).data;
            }
            const baseSlot = await current(booking.id);
            assert.equal(baseSlot.version, 1);
            const choice = {
              version: baseSlot.version,
              startsAt: at(monday, '09:00'),
              ...second,
            };
            const alternative = {
              version: baseSlot.version,
              startsAt: at(monday, '10:00'),
              ...second,
            };
            await status(
              await move(booking.id, choice, randomUUID(), operationsManager),
              404,
            );
            await status(
              await call(`${path}/${booking.id}/reschedule`, {
                method: 'POST',
                session: admin,
                body: choice,
              }),
              400,
            );
            const candidates = await Promise.all([
              move(booking.id, choice),
              move(booking.id, alternative),
            ]);
            assert.deepEqual(
              candidates.map(({ status }) => status).sort(),
              [201, 409],
            );
            const selected = candidates.find(
              (candidate) => candidate.status === 201,
            );
            assert.ok(selected);
            const winner = (await read<Move>(selected, 201)).data;
            await candidates
              .find(({ status }) => status === 409)
              ?.body?.cancel();
            assert.equal(winner.version, 2);
            assert.equal(winner.previous.startsAt, baseSlot.startsAt);
            assert.equal(winner.previous.staffId, baseSlot.staffId);
            assert.equal(winner.next.roomId, second.roomId);
            assert.equal(
              (await current(booking.id)).startsAt,
              winner.next.startsAt,
            );
            assert.equal(await hasAvailability(baseSlot.startsAt, first), true);
            assert.equal(
              await hasAvailability(winner.next.startsAt, second),
              false,
            );
            await status(await book(id, first), 200);
            await status(await book(id, second), 409);
            const online = await timeline(booking.id);
            assert.deepEqual(
              online.events.map(({ type }) => type),
              [
                'REQUEST_SUBMITTED',
                'APPOINTMENT_ALLOCATED',
                'APPOINTMENT_RESCHEDULED',
              ],
            );
            assert.deepEqual(online.events[1]?.allocation, winner.previous);
            assert.deepEqual(online.events[2]?.next, winner.next);

            const original = await walkInAt(at(monday, '13:00'), first);
            const selfOverlap = {
              startsAt: at(monday, '13:30'),
              version: original.version,
              ...first,
            };
            const key = randomUUID();
            const retries = (
              await Promise.all([
                move(original.id, selfOverlap, key),
                move(original.id, selfOverlap, key),
              ])
            ).sort((a, b) => b.status - a.status);
            const [firstResponse, secondResponse] = retries;
            assert.ok(firstResponse && secondResponse);
            const change = (await read<Move>(firstResponse, 201)).data;
            assert.deepEqual(
              (await read<Move>(secondResponse, 200)).data,
              change,
            );
            assert.equal(change.actorId, owner.id);
            assert.equal(
              await db.auditEvent.count({
                where: {
                  targetId: original.id,
                  action: 'APPOINTMENT_RESCHEDULE',
                },
              }),
              1,
            );
            await status(
              await move(original.id, { ...selfOverlap, version: 2 }),
              400,
            );
            await status(
              await move(
                original.id,
                { ...selfOverlap, startsAt: at(monday, '14:00') },
                key,
              ),
              409,
            );
            await status(
              await move(original.id, {
                ...selfOverlap,
                startsAt: at(monday, '15:00'),
                version: 2,
              }),
              201,
            );
            assert.deepEqual(
              (await read<Move>(await move(original.id, selfOverlap, key), 200))
                .data,
              change,
            );
            const walkInHistory = await timeline(original.id);
            assert.equal(walkInHistory.version, 3);
            assert.deepEqual(
              walkInHistory.events.map(({ type }) => type),
              [
                'WALK_IN_ALLOCATED',
                'APPOINTMENT_RESCHEDULED',
                'APPOINTMENT_RESCHEDULED',
              ],
            );
            assert.deepEqual(
              walkInHistory.events[0]?.allocation,
              change.previous,
            );
            assert.deepEqual(walkInHistory.events[2]?.previous, change.next);

            async function competeForResource(
              oldTimes: [string, string],
              targetTimes: [string, string],
              otherResources: Pick<Slot, 'staffId' | 'roomId'>,
            ) {
              const [left, right] = await Promise.all([
                walkInAt(at(raceDay, oldTimes[0]), first),
                walkInAt(at(raceDay, oldTimes[1]), second),
              ]);
              const results = await Promise.all([
                move(left.id, {
                  version: left.version,
                  startsAt: at(raceDay, targetTimes[0]),
                  staffId,
                  roomId,
                }),
                move(right.id, {
                  version: right.version,
                  startsAt: at(raceDay, targetTimes[1]),
                  ...otherResources,
                }),
              ]);
              assert.deepEqual(
                results.map(({ status }) => status).sort(),
                [201, 409],
              );
              const loser = results[0]?.status === 409 ? left : right;
              assert.deepEqual(await current(loser.id), loser);
              assert.equal((await timeline(loser.id)).events.length, 1);
              for (const result of results) await result.body?.cancel();
            }
            await competeForResource(
              ['09:00', '10:00'],
              ['14:00', '14:30'],
              otherRoom,
            );
            await competeForResource(
              ['11:00', '12:00'],
              ['16:00', '16:30'],
              otherStaff,
            );

            // Hold a concurrent insert open so the availability snapshot passes and PostgreSQL must reject the update itself.
            const lateDay = '2030-02-04';
            const existingBooking = await walkInAt(at(lateDay, '09:00'), first);
            const blocker = await db.appointmentRequest.create({
              data: {
                ...requestBody,
                startsAt: at(lateDay, '11:00'),
                durationMinutes: 60,
              },
            });
            const signals = new EventEmitter();
            const locked = once(signals, 'locked');
            const released = once(signals, 'released');
            const holder = db.$transaction(
              async (tx) => {
                const [backend] = await tx.$queryRaw<
                  { pid: number }[]
                >`SELECT pg_backend_pid() AS pid`;
                assert.ok(backend);
                await tx.appointment.create({
                  data: {
                    requestId: blocker.id,
                    ...otherRoom,
                    createdById: owner.id,
                    startsAt: at(lateDay, '11:00'),
                    endsAt: at(lateDay, '12:00'),
                  },
                });
                signals.emit('locked', backend.pid);
                await released;
              },
              { timeout: 10_000 },
            );
            const held = await Promise.race([locked, holder]);
            assert.ok(held);
            const blockerPid = Number(held[0]);
            assert.ok(Number.isInteger(blockerPid));
            const attempted = move(existingBooking.id, {
              version: 1,
              startsAt: at(lateDay, '11:00'),
              ...first,
            });
            let blocked = false;
            try {
              for (let attempt = 0; attempt < 100 && !blocked; attempt++) {
                const [row] = await db.$queryRaw<{ blocked: boolean }[]>`
                SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE ${blockerPid}::integer = ANY(pg_blocking_pids(pid))) AS blocked`;
                blocked = row?.blocked === true;
                if (!blocked)
                  await new Promise((resolve) => setTimeout(resolve, 20));
              }
            } finally {
              signals.emit('released');
              await holder;
            }
            await status(await attempted, 409);
            assert.ok(
              blocked,
              'The attempted update reached PostgreSQL while the competing insert was uncommitted',
            );
            assert.deepEqual(
              await current(existingBooking.id),
              existingBooking,
            );
            assert.equal((await timeline(existingBooking.id)).events.length, 1);

            const spec = await fetch(new URL('/docs/openapi.json', base));
            const document = await spec.json();
            assert.ok(
              document.paths[
                `/api/v1${path}/{id}/reschedule`
              ].post.parameters.some(
                ({ name, required }: { name: string; required?: boolean }) =>
                  name === 'Idempotency-Key' && required,
              ),
            );
          },
        );

        await appointments.test(
          'appointment lifecycle validates and serializes status changes',
          async () => {
            const path = '/admin/appointments';
            const at = (hhmm: string) => `2030-02-11T${hhmm}:00.000Z`;
            type Current = {
              id: string;
              version: number;
              status: string;
              startsAt: string;
            };
            type Event = {
              id: string;
              version: number;
              previousStatus: string;
              nextStatus: string;
              actorId: string;
              at: string;
            };
            async function fixture(hhmm: string) {
              return (
                await read<Current>(
                  await call(path + '/walk-ins', {
                    method: 'POST',
                    session: admin,
                    headers: { 'Idempotency-Key': randomUUID() },
                    body: {
                      ...first,
                      branchId: location.id,
                      serviceId: treatment.id,
                      partySize: 1,
                      contactName: 'Lifecycle fixture',
                      startsAt: at(hhmm),
                    },
                  }),
                  201,
                )
              ).data;
            }
            function transition(
              bookingId: string,
              expectedVersion: number,
              next: string,
              key = randomUUID(),
              session = admin,
            ) {
              return call(`${path}/${bookingId}/transitions`, {
                method: 'POST',
                session,
                headers: { 'Idempotency-Key': key },
                body: { version: expectedVersion, status: next },
              });
            }
            function reschedule(
              booking: Current,
              hhmm: string,
              key = randomUUID(),
            ) {
              return call(`${path}/${booking.id}/reschedule`, {
                method: 'POST',
                session: admin,
                headers: { 'Idempotency-Key': key },
                body: {
                  version: booking.version,
                  startsAt: at(hhmm),
                  ...first,
                },
              });
            }
            async function current(bookingId: string) {
              return (
                await read<Current>(
                  await call(`${path}/${bookingId}`, { session: admin }),
                )
              ).data;
            }
            async function history(bookingId: string) {
              return (
                await read<{
                  status: string;
                  version: number;
                  events: (Partial<Event> & { type: string })[];
                }>(
                  await call(`${path}/${bookingId}/history`, {
                    session: admin,
                  }),
                )
              ).data;
            }

            const scheduled = await fixture('09:00');
            const bookingId = scheduled.id;
            assert.equal(scheduled.status, 'ALLOCATED');
            const moveKey = randomUUID();
            const recordedMove = (
              await read<{ id: string }>(
                await reschedule(scheduled, '10:00', moveKey),
                201,
              )
            ).data;
            const transitionPath = `${path}/${bookingId}/transitions`;
            const checkIn = { version: 2, status: 'CHECKED_IN' };
            await status(
              await call(transitionPath, { method: 'POST', body: checkIn }),
              401,
            );
            await status(
              await call(transitionPath, {
                method: 'POST',
                body: checkIn,
                headers: {
                  Cookie: admin.cookie,
                  'Idempotency-Key': randomUUID(),
                },
              }),
              403,
            );
            await status(
              await transition(
                bookingId,
                2,
                'CHECKED_IN',
                randomUUID(),
                operationsManager,
              ),
              404,
            );
            await status(
              await call(transitionPath, {
                method: 'POST',
                body: checkIn,
                session: admin,
              }),
              400,
            );
            await status(await transition(bookingId, 2, 'CANCELLED'), 400);
            await status(await transition(bookingId, 2, 'CONFIRMED'), 400);
            await status(await transition(bookingId, 2, 'IN_PROGRESS'), 409);
            await status(await transition(bookingId, 2, 'COMPLETED'), 409);
            assert.equal(
              await db.appointmentStatusChange.count({
                where: { appointmentId: bookingId },
              }),
              0,
            );

            const checkInKey = randomUUID();
            const checkIns = (
              await Promise.all([
                transition(bookingId, 2, 'CHECKED_IN', checkInKey),
                transition(bookingId, 2, 'CHECKED_IN', checkInKey),
              ])
            ).sort((first, second) => second.status - first.status);
            const [created, retried] = checkIns;
            assert.ok(created && retried);
            const checkedIn = (await read<Event>(created, 201)).data;
            assert.deepEqual((await read<Event>(retried, 200)).data, checkedIn);
            assert.equal(checkedIn.actorId, owner.id);
            assert.equal(checkedIn.previousStatus, 'ALLOCATED');
            assert.equal(checkedIn.nextStatus, 'CHECKED_IN');
            assert.equal(checkedIn.version, 3);
            await status(await transition(bookingId, 2, 'IN_PROGRESS'), 409);
            await status(
              await transition(bookingId, 2, 'NO_SHOW', checkInKey),
              409,
            );
            await status(await transition(bookingId, 3, 'NO_SHOW'), 409);
            const started = (
              await read<Event>(
                await transition(bookingId, 3, 'IN_PROGRESS'),
                201,
              )
            ).data;
            await status(await transition(bookingId, 4, 'CHECKED_IN'), 409);
            const completed = (
              await read<Event>(
                await transition(bookingId, 4, 'COMPLETED'),
                201,
              )
            ).data;
            assert.equal(started.nextStatus, 'IN_PROGRESS');
            assert.equal(completed.nextStatus, 'COMPLETED');
            assert.deepEqual(
              (
                await read<Event>(
                  await transition(bookingId, 2, 'CHECKED_IN', checkInKey),
                  200,
                )
              ).data,
              checkedIn,
            );
            assert.equal(
              (
                await read<{ id: string }>(
                  await reschedule(scheduled, '10:00', moveKey),
                  200,
                )
              ).data.id,
              recordedMove.id,
            );
            await status(await transition(bookingId, 5, 'NO_SHOW'), 409);
            const finished = await current(bookingId);
            await status(await reschedule(finished, '09:00'), 409);
            assert.equal(finished.status, 'COMPLETED');
            assert.equal(finished.startsAt, at('10:00'));
            const timeline = await history(bookingId);
            assert.equal(timeline.status, 'COMPLETED');
            assert.equal(timeline.version, 5);
            assert.deepEqual(
              timeline.events.map((event) => [
                event.type,
                event.version,
                event.nextStatus,
              ]),
              [
                ['WALK_IN_ALLOCATED', 1, undefined],
                ['APPOINTMENT_RESCHEDULED', 2, undefined],
                ['APPOINTMENT_STATUS_CHANGED', 3, 'CHECKED_IN'],
                ['APPOINTMENT_STATUS_CHANGED', 4, 'IN_PROGRESS'],
                ['APPOINTMENT_STATUS_CHANGED', 5, 'COMPLETED'],
              ],
            );
            assert.equal(
              await db.auditEvent.count({
                where: {
                  action: 'APPOINTMENT_STATUS_CHANGE',
                  targetId: bookingId,
                },
              }),
              3,
            );
            await assert.rejects(
              db.appointmentStatusChange.create({
                data: {
                  appointmentId: bookingId,
                  actorId: owner.id,
                  version: 6,
                  previousStatus: 'COMPLETED',
                  nextStatus: 'CHECKED_IN',
                  idempotencyKey: randomUUID(),
                },
              }),
              /AppointmentStatusChange_valid_transition/,
            );
            const window = new URLSearchParams({
              branchId: location.id,
              serviceId: treatment.id,
              startsAt: at('10:00'),
              partySize: '1',
              ...first,
            });
            const availability = await read<{ available: boolean }>(
              await call('/admin/availability/check?' + window, {
                session: admin,
              }),
            );
            assert.equal(availability.data.available, false);

            const missed = await fixture('11:00');
            const noShow = (
              await read<Event>(await transition(missed.id, 1, 'NO_SHOW'), 201)
            ).data;
            assert.equal(noShow.nextStatus, 'NO_SHOW');
            await status(await transition(missed.id, 2, 'CHECKED_IN'), 409);
            await status(
              await reschedule(await current(missed.id), '12:00'),
              409,
            );
            const filtered = new URLSearchParams({
              branchId: location.id,
              status: 'NO_SHOW',
              startsFrom: at('10:00'),
              startsBefore: at('12:00'),
            });
            const matches = await read<Current[]>(
              await call(`${path}?${filtered}`, { session: admin }),
            );
            assert.deepEqual(
              matches.data.map(({ id }) => id),
              [missed.id],
            );
            assert.equal((await history(missed.id)).events.length, 2);

            const contested = await fixture('13:00');
            const outcomes = (
              await Promise.all([
                transition(contested.id, 1, 'NO_SHOW'),
                transition(contested.id, 1, 'CHECKED_IN'),
              ])
            ).sort((first, second) => first.status - second.status);
            const [winner, loser] = outcomes;
            assert.ok(winner && loser);
            const winningStatus = (await read<Event>(winner, 201)).data
              .nextStatus;
            await status(loser, 409);
            assert.equal((await current(contested.id)).status, winningStatus);
            assert.equal((await history(contested.id)).events.length, 2);

            const movable = await fixture('15:00');
            const concurrent = await Promise.all([
              reschedule(movable, '16:00'),
              transition(movable.id, 1, 'CHECKED_IN'),
            ]);
            assert.deepEqual(
              concurrent.map(({ status }) => status).sort(),
              [201, 409],
            );
            const afterRace = await current(movable.id);
            assert.equal(afterRace.version, 2);
            assert.equal(
              afterRace.status,
              concurrent[1]?.status === 201 ? 'CHECKED_IN' : 'ALLOCATED',
            );
            assert.equal(
              afterRace.startsAt,
              concurrent[0]?.status === 201 ? at('16:00') : at('15:00'),
            );
            assert.equal((await history(movable.id)).events.length, 2);
            for (const response of concurrent) await response.body?.cancel();

            const spec = await fetch(new URL('/docs/openapi.json', base));
            const document = await spec.json();
            const statusEndpoint =
              document.paths[`/api/v1${path}/{id}/transitions`].post;
            assert.ok(
              statusEndpoint.parameters.some(
                ({ name, required }: { name: string; required?: boolean }) =>
                  name === 'Idempotency-Key' && required,
              ),
            );
            assert.deepEqual(
              statusEndpoint.requestBody.content['application/json'].schema
                .properties.status.enum,
              ['CHECKED_IN', 'IN_PROGRESS', 'COMPLETED', 'NO_SHOW'],
            );
          },
        );

        await appointments.test(
          'appointment notes and customer bookings respect branch scope and audit history',
          async () => {
            const bookingPath = '/admin/appointments/' + booking.id;
            const notePath = bookingPath + '/notes';
            const operatorEmail = 'booking-records-manager@example.test';
            const operator = await post('/admin/accounts', admin, {
              email: operatorEmail,
              displayName: 'Booking records fixture',
              password: user.password,
              role: 'BRANCH_MANAGER',
              branchIds: [location.id],
            });
            const scoped = await login(operatorEmail);

            const otherSite = await db.branch.findUniqueOrThrow({
              where: { slug: 'availability-fixture' },
            });
            const otherTreatment = await db.service.findUniqueOrThrow({
              where: { slug: 'availability-service' },
            });
            const otherRoom = await db.room.findUniqueOrThrow({
              where: {
                branchId_slug: {
                  branchId: otherSite.id,
                  slug: 'equipped-room',
                },
              },
            });
            const otherEmployee = await db.staffMember.findFirstOrThrow({
              where: { displayName: 'Availability fixture staff' },
            });
            type Linked = {
              id: string;
              customerId: string | null;
              version: number;
              request: { branchId: string };
            };
            const elsewhere = (
              await read<Linked>(
                await call('/admin/appointments/walk-ins', {
                  method: 'POST',
                  session: admin,
                  headers: { 'Idempotency-Key': randomUUID() },
                  body: {
                    branchId: otherSite.id,
                    serviceId: otherTreatment.id,
                    startsAt: '2030-01-07T09:00:00Z',
                    partySize: 1,
                    contactName: 'Other branch booking fixture',
                    staffId: otherEmployee.id,
                    roomId: otherRoom.id,
                  },
                }),
                201,
              )
            ).data;

            const customer = await post('/admin/customers', admin, {
              displayName: 'Booking history fixture',
              email: requestBody.email,
            });
            const otherCustomer = await post('/admin/customers', admin, {
              displayName: 'Other customer fixture',
            });
            const customerPath = '/admin/customers/' + customer.id;
            const historyPath = customerPath + '/appointments';
            const empty = await read<Linked[]>(
              await call(historyPath, { session: admin }),
            );
            assert.equal(
              empty.pagination?.total,
              0,
              'Matching contact details do not create a booking link',
            );
            await status(await call(historyPath, { session: scoped }), 404);

            function link(
              appointmentId: string,
              customerId: string | null,
              version: number,
              session = admin,
            ) {
              return call(`/admin/appointments/${appointmentId}/customer`, {
                method: 'PUT',
                body: { customerId, version },
                session,
              });
            }
            const original = (
              await read<Linked>(await call(bookingPath, { session: scoped }))
            ).data;
            await status(
              await link(booking.id, customer.id, original.version, scoped),
              403,
            );
            const local = (
              await read<Linked>(
                await link(booking.id, customer.id, original.version),
              )
            ).data;
            assert.equal(local.customerId, customer.id);
            assert.equal(local.version, original.version + 1);
            await status(
              await link(booking.id, otherCustomer.id, original.version),
              409,
            );
            const linkedElsewhere = (
              await read<Linked>(
                await link(elsewhere.id, customer.id, elsewhere.version),
              )
            ).data;
            const allBookings = await read<Linked[]>(
              await call(historyPath, { session: admin }),
            );
            assert.equal(allBookings.pagination?.total, 2);
            assert.deepEqual(
              allBookings.data.map(({ id }) => id).sort(),
              [booking.id, linkedElsewhere.id].sort(),
            );
            const scopedHistory = await read<Linked[]>(
              await call(historyPath, { session: scoped }),
            );
            assert.equal(scopedHistory.pagination?.total, 1);
            assert.deepEqual(
              scopedHistory.data.map(({ id }) => id),
              [booking.id],
            );
            assert.equal(scopedHistory.data[0]?.request.branchId, location.id);
            assert.equal(
              'email' in (scopedHistory.data[0]?.request ?? {}),
              false,
            );
            await status(
              await call(
                `${historyPath}?branchId=${elsewhere.request.branchId}`,
                { session: scoped },
              ),
              404,
            );
            await status(
              await call(historyPath, { session: operationsManager }),
              404,
            );
            await status(await call(customerPath, { session: scoped }), 403);
            await status(
              await call('/public/customers/' + customer.id + '/appointments'),
              404,
            );

            function addNote(
              body: string,
              session = scoped,
              key = randomUUID(),
            ) {
              return call(notePath, {
                method: 'POST',
                body: { body },
                session,
                headers: { 'Idempotency-Key': key },
              });
            }
            await status(await call(notePath), 401);
            await status(
              await call(notePath, { session: operationsManager }),
              404,
            );
            await status(
              await addNote('Wrong branch fixture', operationsManager),
              404,
            );
            await status(
              await call(`/admin/appointments/${elsewhere.id}/notes`, {
                session: scoped,
              }),
              404,
            );
            await status(
              await call(notePath, {
                method: 'POST',
                body: { body: 'Missing CSRF fixture' },
                headers: {
                  Cookie: scoped.cookie,
                  'Idempotency-Key': randomUUID(),
                },
              }),
              403,
            );
            await status(await addNote('   '), 400);
            const noteBody = 'Internal booking fixture note';
            const noteKey = randomUUID();
            const responses = (
              await Promise.all([
                addNote(noteBody, scoped, noteKey),
                addNote(noteBody, scoped, noteKey),
              ])
            ).sort((first, second) => second.status - first.status);
            const [created, retry] = responses;
            assert.ok(created && retry);
            const requestId = created.headers.get('X-Request-Id');
            assert.ok(requestId);
            type Note = {
              id: string;
              appointmentId: string;
              authorId: string;
              body: string;
            };
            const note = (await read<Note>(created, 201)).data;
            assert.deepEqual((await read<Note>(retry, 200)).data, note);
            assert.equal(note.appointmentId, booking.id);
            assert.equal(note.authorId, operator.id);
            assert.equal(note.body, noteBody);
            await status(
              await addNote('Different fixture content', scoped, noteKey),
              409,
            );
            const notes = await read<Note[]>(
              await call(`${notePath}?limit=1`, { session: scoped }),
            );
            assert.equal(notes.pagination?.total, 1);
            assert.deepEqual(notes.data, [note]);
            assert.equal(
              (await read<Linked>(await call(bookingPath, { session: scoped })))
                .data.version,
              local.version,
            );
            await status(
              await call(`/public/appointments/${booking.id}/notes`),
              404,
            );
            assert.equal(
              JSON.stringify(
                await read(await call(historyPath, { session: scoped })),
              ).includes(noteBody),
              false,
            );

            const removed = (
              await read<Linked>(await link(booking.id, null, local.version))
            ).data;
            assert.equal(removed.customerId, null);
            assert.equal(removed.version, local.version + 1);
            await status(await call(historyPath, { session: scoped }), 404);
            const globalHistory = await read<Linked[]>(
              await call(historyPath, { session: admin }),
            );
            assert.deepEqual(
              globalHistory.data.map(({ id }) => id),
              [elsewhere.id],
            );
            assert.deepEqual(
              (await read<Note[]>(await call(notePath, { session: scoped })))
                .data,
              [note],
            );
            const timeline = await read<{
              events: { type: string; version: number; actorId: string }[];
            }>(await call(bookingPath + '/history', { session: scoped }));
            assert.deepEqual(
              timeline.data.events
                .filter(({ type }) => type === 'APPOINTMENT_CUSTOMER_CHANGED')
                .map(({ version, actorId }) => [version, actorId]),
              [
                [local.version, owner.id],
                [removed.version, owner.id],
              ],
            );
            assert.equal(JSON.stringify(timeline).includes(noteBody), false);
            assert.equal(JSON.stringify(timeline).includes(customer.id), false);
            const changes = await db.appointmentCustomerChange.findMany({
              where: { appointmentId: booking.id },
              orderBy: { version: 'asc' },
            });
            assert.deepEqual(
              changes.map(({ previousCustomerId, nextCustomerId }) => [
                previousCustomerId,
                nextCustomerId,
              ]),
              [
                [null, customer.id],
                [customer.id, null],
              ],
            );
            type Audit = {
              action: string;
              actorId: string;
              targetId: string;
              requestId: string;
            };
            const noteAudit = await read<Audit[]>(
              await call(
                `/admin/audit-logs?target=AppointmentNote&targetId=${note.id}`,
                { session: admin },
              ),
            );
            assert.equal(noteAudit.pagination?.total, 1);
            assert.equal(noteAudit.data[0]?.action, 'APPOINTMENT_NOTE_ADD');
            assert.equal(noteAudit.data[0]?.actorId, operator.id);
            assert.equal(noteAudit.data[0]?.requestId, requestId);
            assert.equal(JSON.stringify(noteAudit).includes(noteBody), false);
            const linkAudit = await read<Audit[]>(
              await call(
                `/admin/audit-logs?target=Appointment&targetId=${booking.id}`,
                { session: admin },
              ),
            );
            assert.equal(
              linkAudit.data.filter(
                ({ action }) => action === 'APPOINTMENT_CUSTOMER_CHANGE',
              ).length,
              2,
            );
            await status(
              await call(
                `/admin/audit-logs?target=AppointmentNote&targetId=${note.id}`,
                { session: scoped },
              ),
              403,
            );
          },
        );
      },
    );
  },
);
