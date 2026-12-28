import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  csrfToken,
  sessionDigest,
  verifyCsrf,
} from '../src/modules/auth/auth.service.js';
import { hashPassword, verifyPassword } from '../src/modules/auth/password.js';
import { branchInput } from '../src/modules/branches/branches.validation.js';
import { draftInput } from '../src/modules/cms/cms.validation.js';

test('password verification uses a salted, versioned hash', async () => {
  const password = 'unit fixture passphrase';
  const [first, second] = await Promise.all([
    hashPassword(password),
    hashPassword(password),
  ]);
  assert.match(first, /^scrypt-v1\$/);
  assert.notEqual(first, second);
  assert.equal(await verifyPassword(password, first), true);
  assert.equal(
    await verifyPassword('different fixture passphrase', first),
    false,
  );
  assert.equal(await verifyPassword(password, 'malformed'), false);
});

test('CSRF tokens are bound to one session independently of the session digest', () => {
  const first = 'first-session-fixture';
  const second = 'second-session-fixture';
  assert.notEqual(csrfToken(first), sessionDigest(first));
  assert.equal(verifyCsrf(first, csrfToken(first)), true);
  assert.equal(verifyCsrf(second, csrfToken(first)), false);
  assert.equal(verifyCsrf(first, undefined), false);
});

test('branch opening hours permit adjacent intervals and reject overlap', () => {
  const branch = {
    slug: 'fixture',
    name: 'Fixture',
    address: 'Fixture address',
    timeZone: 'UTC',
  };
  const first = { day: 1, startMinute: 540, endMinute: 600 };
  assert.equal(
    branchInput.safeParse({
      ...branch,
      hours: [first, { day: 1, startMinute: 600, endMinute: 660 }],
    }).success,
    true,
  );
  assert.equal(
    branchInput.safeParse({
      ...branch,
      hours: [first, { day: 1, startMinute: 599, endMinute: 660 }],
    }).success,
    false,
  );
  assert.equal(
    branchInput.safeParse({ ...branch, timeZone: 'invalid-zone' }).success,
    false,
  );
});

test('CMS calls to action accept clean HTTPS and site-relative links', () => {
  function validate(ctaUrl: string) {
    return draftInput.safeParse({
      title: 'Fixture',
      sections: [{ key: 'hero', ctaLabel: 'Fixture link', ctaUrl }],
    }).success;
  }
  assert.equal(validate('/book'), true);
  assert.equal(validate('https://example.test/book'), true);
  assert.equal(validate('//example.test/book'), false);
  assert.equal(validate('/\\example.test/book'), false);
  assert.equal(validate('javascript:void(0)'), false);
});
