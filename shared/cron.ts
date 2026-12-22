import type { ScheduleFrequency } from './types';

function parseCronField(field: string, min: number, max: number): Set<number> {
  const result = new Set<number>();
  const parts = field.split(',');

  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) throw new Error(`Empty cron segment in "${field}"`);

    const [rangePart, stepPart] = trimmed.split('/');
    const step = stepPart ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step < 1) {
      throw new Error(`Invalid cron step "${stepPart}"`);
    }

    let start = min;
    let end = max;

    if (rangePart === '*') {
      start = min;
      end = max;
    } else if (rangePart.includes('-')) {
      const [s, e] = rangePart.split('-').map(Number);
      if (!Number.isInteger(s) || !Number.isInteger(e) || s < min || e > max || s > e) {
        throw new Error(`Invalid cron range "${rangePart}" (allowed ${min}-${max})`);
      }
      start = s;
      end = e;
    } else {
      const val = Number(rangePart);
      if (!Number.isInteger(val) || val < min || val > max) {
        throw new Error(`Invalid cron value "${rangePart}" (allowed ${min}-${max})`);
      }
      start = val;
      end = stepPart ? max : val;
    }

    for (let v = start; v <= end; v += step) {
      result.add(v);
    }
  }

  return result;
}

export interface ParsedCron {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
}

export function parseCronExpression(expr: string): ParsedCron {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new Error('Cron expression must have exactly 5 fields: minute hour day month weekday');
  }
  return {
    minutes: parseCronField(fields[0], 0, 59),
    hours: parseCronField(fields[1], 0, 23),
    daysOfMonth: parseCronField(fields[2], 1, 31),
    months: parseCronField(fields[3], 1, 12),
    daysOfWeek: parseCronField(fields[4], 0, 6),
  };
}

export function validateCronExpression(expr: string): { valid: boolean; error?: string } {
  try {
    parseCronExpression(expr);
    return { valid: true };
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : 'Invalid cron expression' };
  }
}

function getZonedParts(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
} {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone || 'UTC',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    weekday: 'short',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  let hour = Number(map.hour);
  if (hour === 24) hour = 0;
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour,
    minute: Number(map.minute),
    weekday: weekdayMap[map.weekday] ?? 0,
  };
}

export function frequencyToCron(frequency: ScheduleFrequency, customCron?: string | null): string | null {
  switch (frequency) {
    case 'every_minute':
      return '* * * * *';
    case 'hourly':
      return '0 * * * *';
    case 'daily':
      return '0 9 * * *';
    case 'weekly':
      return '0 9 * * 1';
    case 'cron':
      return customCron?.trim() || null;
    case 'once':
    default:
      return null;
  }
}

export function computeNextRunAt(
  frequency: ScheduleFrequency,
  options: {
    cronExpression?: string | null;
    runAt?: string | null;
    timezone?: string;
    fromDate?: Date;
  }
): string | null {
  const now = options.fromDate ? new Date(options.fromDate.getTime()) : new Date();
  const tz = options.timezone || 'UTC';

  if (frequency === 'once') {
    if (!options.runAt) return null;
    const target = new Date(options.runAt);
    if (isNaN(target.getTime())) return null;
    return target.getTime() > now.getTime() ? target.toISOString() : null;
  }

  const expr = frequencyToCron(frequency, options.cronExpression);
  if (!expr) return null;

  let parsed: ParsedCron;
  try {
    parsed = parseCronExpression(expr);
  } catch {
    return null;
  }

  // Advance to the start of the next minute
  const cursor = new Date(now.getTime());
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);

  // Search up to 366 days ahead (527,040 minutes max)
  const limit = now.getTime() + 366 * 24 * 60 * 60 * 1000;
  let iterations = 0;

  while (cursor.getTime() <= limit && iterations < 550000) {
    iterations++;
    let parts;
    try {
      parts = getZonedParts(cursor, tz);
    } catch {
      parts = getZonedParts(cursor, 'UTC');
    }

    if (!parsed.months.has(parts.month)) {
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      cursor.setUTCHours(0, 0, 0, 0);
      continue;
    }
    if (!parsed.daysOfMonth.has(parts.day) || !parsed.daysOfWeek.has(parts.weekday)) {
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      cursor.setUTCHours(0, 0, 0, 0);
      continue;
    }
    if (!parsed.hours.has(parts.hour)) {
      cursor.setUTCMinutes(0, 0, 0);
      cursor.setUTCHours(cursor.getUTCHours() + 1);
      continue;
    }
    if (parsed.minutes.has(parts.minute)) {
      return cursor.toISOString();
    }
    cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);
  }

  return null;
}

export function isValidTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function describeSchedule(
  frequency: ScheduleFrequency,
  cronExpression?: string | null,
  runAt?: string | null
): string {
  switch (frequency) {
    case 'once':
      return runAt ? `Once at ${new Date(runAt).toLocaleString()}` : 'Run once';
    case 'every_minute':
      return 'Every minute';
    case 'hourly':
      return 'Every hour (at :00)';
    case 'daily':
      return 'Daily at 09:00';
    case 'weekly':
      return 'Weekly on Monday at 09:00';
    case 'cron':
      return cronExpression ? `Cron: ${cronExpression}` : 'Custom cron';
  }
}
