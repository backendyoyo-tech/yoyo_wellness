import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { createApp } from '../src/app.js';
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
  'Phase 1 HTTP and PostgreSQL integration',
  { timeout: 45_000 },
  async (context) => {
    context.after(() => db.$disconnect());
    const owner = await bootstrapAdmin(db, user);
    const server = createServer(
      createApp({
        environment: 'test',
        corsOrigins: [origin],
        mediaOrigins: [mediaOrigin],
        prisma: db,
        checkReadiness: async () => {
          await db.$queryRaw`SELECT 1`;
          return true;
        },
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
  },
);
