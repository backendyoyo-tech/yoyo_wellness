import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const parameters = { N: 32_768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 };
const format = 'scrypt-v1';
const dummySalt = Buffer.alloc(16);
const dummyKey = Buffer.alloc(32);

function deriveKey(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, parameters, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt);
  return [format, salt.toString('base64url'), key.toString('base64url')].join(
    '$',
  );
}

export async function verifyPassword(password: string, encoded?: string) {
  const [algorithm, saltValue = '', keyValue = '', extra] = (
    encoded ?? ''
  ).split('$');
  const validFormat =
    algorithm === format &&
    saltValue.length === 22 &&
    keyValue.length === 43 &&
    extra === undefined;
  const salt = validFormat ? Buffer.from(saltValue, 'base64url') : dummySalt;
  const expected = validFormat ? Buffer.from(keyValue, 'base64url') : dummyKey;
  const key = await deriveKey(password, salt);
  return (
    expected.length === key.length &&
    timingSafeEqual(expected, key) &&
    validFormat
  );
}
