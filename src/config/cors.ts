import cors from 'cors';

export function createCors(allowedOrigins: readonly string[]) {
  return cors({ origin: [...allowedOrigins], credentials: true });
}
