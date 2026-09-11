import type { AvailabilityQuery, FreeBusySlot, TimeSlot, WorkingHoursRule } from '../core/types';

interface Interval {
  startMs: number;
  endMs: number;
}

function mergeIntervals(intervals: Interval[]): Interval[] {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a.startMs - b.startMs);
  const merged: Interval[] = [sorted[0]];

  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i];
    const last = merged[merged.length - 1];

    if (current.startMs <= last.endMs) {
      last.endMs = Math.max(last.endMs, current.endMs);
    } else {
      merged.push({ ...current });
    }
  }

  return merged;
}

function subtractIntervals(base: Interval, blockedList: Interval[]): Interval[] {
  let freeList: Interval[] = [base];

  for (const block of blockedList) {
    const nextFree: Interval[] = [];
    for (const f of freeList) {
      // No overlap
      if (block.endMs <= f.startMs || block.startMs >= f.endMs) {
        nextFree.push(f);
        continue;
      }

      // Left remaining piece
      if (block.startMs > f.startMs) {
        nextFree.push({ startMs: f.startMs, endMs: block.startMs });
      }

      // Right remaining piece
      if (block.endMs < f.endMs) {
        nextFree.push({ startMs: block.endMs, endMs: f.endMs });
      }
    }
    freeList = nextFree;
  }

  return freeList;
}

/**
 * Generates working windows in milliseconds for the given date range and working hours config
 */
function generateWorkingWindows(
  startRangeMs: number,
  endRangeMs: number,
  rules: WorkingHoursRule[]
): Interval[] {
  const windows: Interval[] = [];
  const startDate = new Date(startRangeMs);
  const endDate = new Date(endRangeMs);

  // Iterate day by day in UTC
  const curr = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), startDate.getUTCDate()));
  const endLimit = new Date(Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate(), 23, 59, 59, 999));

  while (curr.getTime() <= endLimit.getTime()) {
    const jsDay = curr.getUTCDay();
    const isoDay = jsDay === 0 ? 7 : jsDay; // 1 = Monday .. 7 = Sunday

    for (const rule of rules) {
      if (rule.dayOfWeek === isoDay) {
        const wStart = Date.UTC(
          curr.getUTCFullYear(),
          curr.getUTCMonth(),
          curr.getUTCDate(),
          rule.startHour,
          rule.startMinute,
          0
        );
        const wEnd = Date.UTC(
          curr.getUTCFullYear(),
          curr.getUTCMonth(),
          curr.getUTCDate(),
          rule.endHour,
          rule.endMinute,
          0
        );

        const clampedStart = Math.max(wStart, startRangeMs);
        const clampedEnd = Math.min(wEnd, endRangeMs);

        if (clampedStart < clampedEnd) {
          windows.push({ startMs: clampedStart, endMs: clampedEnd });
        }
      }
    }

    curr.setUTCDate(curr.getUTCDate() + 1);
  }

  return mergeIntervals(windows);
}

/**
 * Calculates available discrete TimeSlots based on busy events, working hours, and buffer times
 */
export function calculateFreeSlots(query: AvailabilityQuery): TimeSlot[] {
  const startRangeMs = new Date(query.startRange).getTime();
  const endRangeMs = new Date(query.endRange).getTime();

  if (startRangeMs >= endRangeMs || query.slotDurationMinutes <= 0) {
    return [];
  }

  const bufferBeforeMs = (query.bufferBeforeMinutes || 0) * 60 * 1000;
  const bufferAfterMs = (query.bufferAfterMinutes || 0) * 60 * 1000;

  // 1. Expand busy slots by buffers
  const blockedIntervals: Interval[] = (query.busySlots || []).map((b) => ({
    startMs: new Date(b.start).getTime() - bufferBeforeMs,
    endMs: new Date(b.end).getTime() + bufferAfterMs,
  }));

  const mergedBlocked = mergeIntervals(blockedIntervals);

  // 2. Determine base working windows
  const workingWindows = query.workingHours && query.workingHours.length > 0
    ? generateWorkingWindows(startRangeMs, endRangeMs, query.workingHours)
    : [{ startMs: startRangeMs, endMs: endRangeMs }];

  // 3. Subtract blocked intervals from each working window
  const availableIntervals: Interval[] = [];
  for (const window of workingWindows) {
    const free = subtractIntervals(window, mergedBlocked);
    availableIntervals.push(...free);
  }

  // 4. Slice available intervals into discrete slotDuration slots
  const slotDurationMs = query.slotDurationMinutes * 60 * 1000;
  const slots: TimeSlot[] = [];

  for (const interval of availableIntervals) {
    let curr = interval.startMs;
    while (curr + slotDurationMs <= interval.endMs) {
      const slotEnd = curr + slotDurationMs;
      slots.push({
        start: new Date(curr).toISOString(),
        end: new Date(slotEnd).toISOString(),
      });
      curr = slotEnd;
    }
  }

  return slots;
}

/**
 * Finds mutual free slots where ALL participants have overlapping availability
 */
export function intersectAvailabilities(attendeeSlots: TimeSlot[][]): TimeSlot[] {
  if (attendeeSlots.length === 0) return [];
  if (attendeeSlots.length === 1) return [...attendeeSlots[0]];

  let common = [...attendeeSlots[0]];

  for (let i = 1; i < attendeeSlots.length; i++) {
    const currentAttendee = attendeeSlots[i];
    common = common.filter((slot) =>
      currentAttendee.some((c) => c.start === slot.start && c.end === slot.end)
    );
    if (common.length === 0) break;
  }

  return common;
}
