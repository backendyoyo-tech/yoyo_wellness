import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

export function createDatabase(databaseUrl: string | undefined) {
  const prisma = databaseUrl ? createPrismaClient(databaseUrl) : undefined;

  return {
    async checkConnection() {
      if (!prisma) {
        return false;
      }

      try {
        await prisma.$queryRaw`SELECT 1`;
        return true;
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
