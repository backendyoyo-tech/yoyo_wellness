import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

export function createDatabase(databaseUrl: string | undefined) {
  const prisma = databaseUrl ? createPrismaClient(databaseUrl) : undefined;

  return {
    client: prisma,
    async checkConnection() {
      if (!prisma) {
        return false;
      }

      try {
        const result = await prisma.$queryRaw<{ ready: boolean }[]>`
          SELECT to_regclass('"AdminAccount"') IS NOT NULL
            AND to_regclass('"CmsContent"') IS NOT NULL
            AND to_regclass('"Enquiry"') IS NOT NULL AS ready`;
        return result[0]?.ready === true;
      } catch {
        return false;
      }
    },
    async disconnect() {
      await prisma?.$disconnect();
    },
  };
}

function createPrismaClient(databaseUrl: string) {
  const url = new URL(databaseUrl);
  url.searchParams.set('sslmode', 'verify-full');

  const adapter = new PrismaPg(
    {
      connectionString: url.toString(),
      enableChannelBinding: true,
      connectionTimeoutMillis: 10_000,
      query_timeout: 5_000,
    },
    {
      onPoolError: () => {
        console.error(JSON.stringify({ event: 'database_pool_error' }));
      },
    },
  );

  return new PrismaClient({ adapter });
}
