import { z } from 'zod';
import { version } from './http.js';

export const operationalStatus = z.enum(['ACTIVE', 'INACTIVE']);
export const versionInput = z.strictObject({ version });

const timestamp = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value));
export const timeWindowFields = {
  startsAt: timestamp,
  endsAt: timestamp,
  version,
};
export const validTimeWindow = ({
  startsAt,
  endsAt,
}: {
  startsAt: Date;
  endsAt: Date;
}) => startsAt < endsAt;

export function overlappingWindow({
  startsAt,
  endsAt,
}: {
  startsAt: Date;
  endsAt: Date;
}) {
  return {
    cancelledAt: null,
    startsAt: { lt: endsAt },
    endsAt: { gt: startsAt },
  };
}
