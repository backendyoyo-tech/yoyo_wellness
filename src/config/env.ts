import { config } from 'dotenv';
import { z } from 'zod';

const databasePlaceholder = 'YOUR_ROTATED_NEON_POSTGRESQL_CONNECTION_STRING';

const postgresUrl = z.url({ protocol: /^postgres(?:ql)?$/ }).pipe(
  z.string().refine((value) => {
    const url = new URL(value);
    const sslMode = url.searchParams.get('sslmode');

    return (
      Boolean(url.hostname && url.pathname.length > 1) &&
      (sslMode === 'require' || sslMode === 'verify-full')
    );
  }),
);

const corsOrigin = z
  .url({ protocol: /^https?$/ })
  .pipe(z.string().refine((value) => value === new URL(value).origin));

const originList = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  );

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z.union([postgresUrl, z.literal(databasePlaceholder)]),
    CORS_ORIGINS: originList.pipe(z.array(corsOrigin)),
    MEDIA_ORIGINS: originList.pipe(
      z.array(corsOrigin.refine((origin) => origin.startsWith('https://'))),
    ),
    CUSTOMER_CRM_ENABLED: z.enum(['false', 'true']).default('false'),
    STAFF_ROOMS_ENABLED: z.enum(['false', 'true']).default('false'),
    APPOINTMENTS_ENABLED: z.enum(['false', 'true']).default('false'),
  })
  .refine(
    (env) =>
      env.NODE_ENV !== 'production' || env.DATABASE_URL !== databasePlaceholder,
    { path: ['DATABASE_URL'] },
  )
  .transform((env) => ({
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    databaseUrl:
      env.DATABASE_URL === databasePlaceholder ? undefined : env.DATABASE_URL,
    corsOrigins: env.CORS_ORIGINS,
    mediaOrigins: env.MEDIA_ORIGINS,
    customerCrmEnabled: env.CUSTOMER_CRM_ENABLED === 'true',
    staffRoomsEnabled: env.STAFF_ROOMS_ENABLED === 'true',
    appointmentsEnabled: env.APPOINTMENTS_ENABLED === 'true',
  }));

export class EnvironmentError extends Error {}

export function loadEnv() {
  config({ quiet: true });
  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    const fields = new Set(result.error.issues.map((issue) => issue.path[0]));
    throw new EnvironmentError(
      `Invalid environment settings: ${[...fields].join(', ')}`,
    );
  }

  return result.data;
}
