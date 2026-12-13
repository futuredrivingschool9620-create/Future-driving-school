import type { ReminderType } from '@prisma/client';

const calendarDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});

// UTC midnight represents the IST calendar date in the notification unique key.
export function reminderDay(date = new Date()): Date {
  return new Date(calendarDate.format(date) + 'T00:00:00.000Z');
}

export function reminderDaysRemaining(expiry: Date, today: Date): number {
  return (reminderDay(expiry).getTime() - today.getTime()) / 86_400_000;
}

export function getReminderType(days: number): ReminderType | null {
  if (days === 15) return 'FIFTEEN_DAY';
  if (Number.isInteger(days) && days >= 1 && days <= 7) {
    return `SEVEN_DAY_${days}` as ReminderType;
  }
  return null;
}
