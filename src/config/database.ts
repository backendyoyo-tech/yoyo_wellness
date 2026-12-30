import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

export async function hasRequiredSchema(
  prisma: PrismaClient,
  customerCrmEnabled = false,
  staffRoomsEnabled = false,
  appointmentsEnabled = false,
) {
  const result = await prisma.$queryRaw<{ ready: boolean }[]>`
    SELECT to_regclass('"AdminAccount"') IS NOT NULL
      AND to_regclass('"CmsContent"') IS NOT NULL
      AND to_regclass('"Enquiry"') IS NOT NULL
      AND (NOT ${customerCrmEnabled} OR (
        to_regclass('"Customer"') IS NOT NULL AND to_regclass('"CustomerConsentEvent"') IS NOT NULL
      ))
      AND (NOT ${staffRoomsEnabled || appointmentsEnabled} OR (
        to_regclass('"StaffMember"') IS NOT NULL AND to_regclass('"StaffBranchSchedule"') IS NOT NULL
        AND to_regclass('"Room"') IS NOT NULL AND to_regclass('"RoomBlock"') IS NOT NULL
      ))
      AND (NOT ${appointmentsEnabled} OR (
        to_regclass('"AppointmentRequest"') IS NOT NULL AND to_regclass('"Appointment"') IS NOT NULL
        AND to_regclass('"AppointmentReschedule"') IS NOT NULL
        AND to_regclass('"AppointmentStatusChange"') IS NOT NULL
        AND to_regclass('"AppointmentNote"') IS NOT NULL
        AND to_regclass('"AppointmentCustomerChange"') IS NOT NULL
        AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('"Appointment"') AND attname = 'customerId' AND NOT attisdropped)
        AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('"Appointment"') AND attname = 'status' AND NOT attisdropped)
        AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('"Appointment"') AND attname = 'version' AND NOT attisdropped)
        AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('"AppointmentRequest"') AND attname = 'source' AND NOT attisdropped)
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('"Appointment"') AND conname = 'Appointment_staff_no_overlap' AND contype = 'x')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('"Appointment"') AND conname = 'Appointment_room_no_overlap' AND contype = 'x')
      )) AS ready`;
  return result[0]?.ready === true;
}

export function createDatabase(
  databaseUrl: string | undefined,
  customerCrmEnabled = false,
  staffRoomsEnabled = false,
  appointmentsEnabled = false,
) {
  const prisma = databaseUrl ? createPrismaClient(databaseUrl) : undefined;

  return {
    client: prisma,
    async checkConnection() {
      if (!prisma) {
        return false;
      }

      try {
        return await hasRequiredSchema(
          prisma,
          customerCrmEnabled,
          staffRoomsEnabled,
          appointmentsEnabled,
        );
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
