import { z } from 'zod';
import {
  distinct,
  id,
  pageQuery,
  title,
  version,
} from '../../common/utils/http.js';
import {
  operationalStatus,
  timeWindowFields,
  validTimeWindow,
} from '../../common/utils/scheduling.js';

const serviceIds = z
  .array(id)
  .max(100)
  .refine((entries) => distinct(entries, (entry) => entry));
export const staffInput = z.strictObject({
  displayName: title,
  jobTitle: title.nullable().default(null),
  status: operationalStatus.default('ACTIVE'),
  serviceIds: serviceIds.default([]),
});
export const staffUpdate = staffInput.extend({
  version,
  status: operationalStatus,
});
export const staffFilters = pageQuery
  .extend({
    status: operationalStatus.optional(),
    search: z.string().trim().min(1).max(120).optional(),
  })
  .strict();
export const staffAssignmentInput = z.strictObject({ branchId: id });

const minutes = {
  startMinute: z.number().int().min(0).max(1439),
  endMinute: z.number().int().min(1).max(1440),
};
const breakInput = z.strictObject(minutes);
const shiftInput = z
  .strictObject({
    day: z.number().int().min(0).max(6),
    ...minutes,
    breaks: z.array(breakInput).max(20).default([]),
  })
  .refine((shift) => {
    const breaks = [...shift.breaks].sort(
      (a, b) => a.startMinute - b.startMinute,
    );
    return (
      shift.startMinute < shift.endMinute &&
      breaks.every((pause, index) => {
        const previous = breaks[index - 1];
        return (
          pause.startMinute >= shift.startMinute &&
          pause.endMinute <= shift.endMinute &&
          pause.startMinute < pause.endMinute &&
          (!previous || previous.endMinute <= pause.startMinute)
        );
      })
    );
  });

export const scheduleInput = z
  .strictObject({
    version,
    active: z.boolean(),
    shifts: z.array(shiftInput).max(70),
  })
  .refine(({ shifts }) => {
    const ordered = [...shifts].sort(
      (a, b) => a.day - b.day || a.startMinute - b.startMinute,
    );
    return ordered.every((shift, index) => {
      const previous = ordered[index - 1];
      return (
        !previous ||
        previous.day !== shift.day ||
        previous.endMinute <= shift.startMinute
      );
    });
  });

export const timeOffInput = z
  .strictObject(timeWindowFields)
  .refine(validTimeWindow);
