import { z } from 'zod';
import {
  distinct,
  email,
  phone,
  slug,
  title,
  version,
} from '../../common/utils/http.js';

const timeZone = z
  .string()
  .max(100)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value });
      return /^[A-Za-z][A-Za-z0-9_+/-]*$/.test(value);
    } catch {
      return false;
    }
  });

const hours = z
  .array(
    z.strictObject({
      day: z.number().int().min(0).max(6),
      startMinute: z.number().int().min(0).max(1439),
      endMinute: z.number().int().min(1).max(1440),
    }),
  )
  .max(70)
  .refine((entries) => {
    const sorted = [...entries].sort(
      (first, second) =>
        first.day - second.day || first.startMinute - second.startMinute,
    );
    return sorted.every((entry, index) => {
      const previous = sorted[index - 1];
      return (
        entry.startMinute < entry.endMinute &&
        (previous?.day !== entry.day || previous.endMinute <= entry.startMinute)
      );
    });
  });

const holidays = z
  .array(z.strictObject({ date: z.iso.date(), label: title }))
  .max(366)
  .refine((entries) => distinct(entries, ({ date }) => date));

export const branchInput = z.strictObject({
  name: title,
  slug,
  timeZone,
  address: z.string().trim().min(1).max(500),
  email: email.nullable().default(null),
  phone: phone.nullable().default(null),
  status: z.enum(['DRAFT', 'ACTIVE', 'INACTIVE']).default('DRAFT'),
  hours: hours.default([]),
  holidays: holidays.default([]),
});

export const branchUpdate = branchInput.extend({ version });
