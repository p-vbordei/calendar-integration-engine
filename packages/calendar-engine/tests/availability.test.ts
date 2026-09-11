import { describe, expect, test } from 'bun:test';
import {
  calculateFreeSlots,
  intersectAvailabilities,
} from '../src/availability/slot-calculator';
import type { AvailabilityQuery, TimeSlot } from '../src/core/types';

describe('Availability & Slot Calculator', () => {
  test('should generate free slots inside working hours when no busy slots exist', () => {
    // 2026-09-15 is Tuesday (dayOfWeek = 2)
    const query: AvailabilityQuery = {
      startRange: '2026-09-15T00:00:00.000Z',
      endRange: '2026-09-15T23:59:59.000Z',
      slotDurationMinutes: 60,
      workingHours: [
        {
          dayOfWeek: 2, // Tuesday
          startHour: 9,
          startMinute: 0,
          endHour: 12,
          endMinute: 0,
        },
      ],
      busySlots: [],
    };

    const slots = calculateFreeSlots(query);
    expect(slots.length).toBe(3);
    expect(slots[0]).toEqual({
      start: '2026-09-15T09:00:00.000Z',
      end: '2026-09-15T10:00:00.000Z',
    });
    expect(slots[1]).toEqual({
      start: '2026-09-15T10:00:00.000Z',
      end: '2026-09-15T11:00:00.000Z',
    });
    expect(slots[2]).toEqual({
      start: '2026-09-15T11:00:00.000Z',
      end: '2026-09-15T12:00:00.000Z',
    });
  });

  test('should exclude busy slots and respect buffer times', () => {
    const query: AvailabilityQuery = {
      startRange: '2026-09-15T09:00:00.000Z',
      endRange: '2026-09-15T13:00:00.000Z',
      slotDurationMinutes: 30,
      bufferBeforeMinutes: 15,
      bufferAfterMinutes: 15,
      workingHours: [
        {
          dayOfWeek: 2,
          startHour: 10,
          startMinute: 0,
          endHour: 13,
          endMinute: 0,
        },
      ],
      busySlots: [
        {
          start: '2026-09-15T11:00:00.000Z',
          end: '2026-09-15T12:00:00.000Z',
        },
      ],
    };

    const slots = calculateFreeSlots(query);
    // Blocked: 10:45 to 12:15
    // Available: 10:00 - 10:45 -> [10:00-10:30]
    // Available: 12:15 - 13:00 -> [12:15-12:45]
    expect(slots.length).toBe(2);
    expect(slots[0].start).toBe('2026-09-15T10:00:00.000Z');
    expect(slots[0].end).toBe('2026-09-15T10:30:00.000Z');
    expect(slots[1].start).toBe('2026-09-15T12:15:00.000Z');
    expect(slots[1].end).toBe('2026-09-15T12:45:00.000Z');
  });

  test('should intersect slots among multiple attendees', () => {
    const s1: TimeSlot = { start: '2026-09-15T10:00:00.000Z', end: '2026-09-15T10:30:00.000Z' };
    const s2: TimeSlot = { start: '2026-09-15T11:00:00.000Z', end: '2026-09-15T11:30:00.000Z' };
    const s3: TimeSlot = { start: '2026-09-15T14:00:00.000Z', end: '2026-09-15T14:30:00.000Z' };

    const attendeeA = [s1, s2, s3];
    const attendeeB = [s1, s3];
    const attendeeC = [s1, s2];

    const common = intersectAvailabilities([attendeeA, attendeeB, attendeeC]);
    expect(common.length).toBe(1);
    expect(common[0]).toEqual(s1);
  });
});
