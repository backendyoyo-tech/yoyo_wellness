import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  branchLocalSpans,
  coversSpans,
  workingIntervals,
} from '../src/modules/availability/local-window.js';

function spans(start: string, end: string, timeZone: string) {
  return branchLocalSpans(new Date(start), new Date(end), timeZone);
}

test('availability projects an elapsed service across a branch-local midnight', () => {
  const coverage = spans(
    '2026-01-05T18:15:00Z',
    '2026-01-05T19:00:00Z',
    'Asia/Kolkata',
  );
  assert.deepEqual(coverage, [
    { date: '2026-01-05', day: 1, startMinute: 1425, endMinute: 1440 },
    { date: '2026-01-06', day: 2, startMinute: 0, endMinute: 30 },
  ]);
  assert.equal(
    coversSpans(
      [
        { day: 1, startMinute: 1425, endMinute: 1440 },
        { day: 2, startMinute: 0, endMinute: 15 },
        { day: 2, startMinute: 15, endMinute: 30 },
      ],
      coverage,
    ),
    true,
  );
  assert.equal(
    coversSpans([{ day: 1, startMinute: 1425, endMinute: 1440 }], coverage),
    false,
  );
});

test('availability respects the skipped and repeated minutes at daylight-saving changes', () => {
  const spring = spans(
    '2026-03-29T00:30:00Z',
    '2026-03-29T01:30:00Z',
    'Europe/London',
  );
  assert.deepEqual(spring, [
    { date: '2026-03-29', day: 0, startMinute: 30, endMinute: 60 },
    { date: '2026-03-29', day: 0, startMinute: 120, endMinute: 150 },
  ]);
  assert.equal(
    coversSpans(
      [
        { day: 0, startMinute: 30, endMinute: 60 },
        { day: 0, startMinute: 120, endMinute: 150 },
      ],
      spring,
    ),
    true,
  );
  const autumn = spans(
    '2026-10-25T00:30:00Z',
    '2026-10-25T01:30:00Z',
    'Europe/London',
  );
  assert.deepEqual(autumn, [
    { date: '2026-10-25', day: 0, startMinute: 90, endMinute: 120 },
    { date: '2026-10-25', day: 0, startMinute: 60, endMinute: 90 },
  ]);
  assert.equal(
    coversSpans([{ day: 0, startMinute: 90, endMinute: 120 }], autumn),
    false,
  );
});

test('staff work intervals exclude breaks and respect an exact end boundary', () => {
  const hours = workingIntervals([
    {
      day: 1,
      startMinute: 540,
      endMinute: 780,
      breaks: [{ startMinute: 600, endMinute: 630 }],
    },
  ]);
  assert.equal(
    coversSpans(
      hours,
      spans('2026-01-05T09:00:00Z', '2026-01-05T10:00:00Z', 'UTC'),
    ),
    true,
  );
  assert.equal(
    coversSpans(
      hours,
      spans('2026-01-05T09:00:01Z', '2026-01-05T10:00:01Z', 'UTC'),
    ),
    false,
  );
  assert.equal(
    coversSpans(
      hours,
      spans('2026-01-05T10:30:00Z', '2026-01-05T11:00:00Z', 'UTC'),
    ),
    true,
  );
});
