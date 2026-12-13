import assert from 'node:assert/strict';
import test from 'node:test';
import { getReminderType, reminderDay, reminderDaysRemaining } from '../src/utils/reminderSchedule.ts';

test('one 15-day reminder and exactly seven daily reminders per expiry', () => {
  const days = Array.from({ length: 90 }, (_, i) => 30 - i);
  assert.deepEqual(days.filter(day => getReminderType(day)), [15, 7, 6, 5, 4, 3, 2, 1]);
  assert.equal(getReminderType(15), 'FIFTEEN_DAY');
  for (let day = 1; day <= 7; day++) assert.equal(getReminderType(day), 'SEVEN_DAY_' + day);
});

test('both jobs use the date in India across midnight and year boundaries', () => {
  const expiry = new Date('2027-01-01T00:00:00Z');
  const lastDay = reminderDay(new Date('2026-12-31T18:29:59Z'));
  const expired = reminderDay(new Date('2026-12-31T18:30:00Z'));
  assert.equal(lastDay.toISOString(), '2026-12-31T00:00:00.000Z');
  assert.equal(reminderDaysRemaining(expiry, lastDay), 1);
  assert.equal(reminderDaysRemaining(expiry, expired), 0);
});

test('overlapping desktop and cloud runs send only once and still mark expired vehicles', async () => {
  Object.assign(process.env, {
    NODE_ENV: 'test', DATABASE_URL: 'postgresql://invalid/test',
    JWT_ACCESS_SECRET: 'x'.repeat(32), JWT_REFRESH_SECRET: 'y'.repeat(32),
    WHATSAPP_ENABLED: 'true', WHATSAPP_API_TOKEN: 'mock', WHATSAPP_PHONE_NUMBER_ID: 'mock',
    WHATSAPP_API_URL: 'https://example.invalid', SMS_ENABLED: 'false', CRON_SECRET: 'mock',
  });
  const docs = [1, 0, -2].map((days, i) => ({
    id: 'document-' + i, customerId: 'customer', vehicleId: 'vehicle-' + i,
    documentName: 'Insurance', endDate: new Date(+reminderDay() + days * 86400000),
    customer: { id: 'customer', firstName: 'Test', phoneNumber: '000', isActive: true },
    vehicle: { id: 'vehicle-' + i, vehicleNumber: 'TEST', status: 'Active', isActive: true },
  }));
  let record;
  const expired = new Set();
  globalThis.prisma = {
    document: { findMany: async () => docs },
    vehicle: { update: async ({ where }) => expired.add(where.id) },
    notification: {
      findFirst: async () => record && { ...record },
      create: async ({ data }) => {
        assert.equal(data.documentId, 'document-0');
        if (record) throw Object.assign(new Error('duplicate'), { code: 'P2002' });
        record = { ...data, id: 'notification' };
        return record;
      },
      updateMany: async ({ where, data }) => {
        assert.deepEqual(where.OR, [
          { notificationStatus: 'FAILED' },
          { notificationStatus: 'PENDING', cancellationReason: { not: null } },
        ]);
        if (record.notificationStatus !== 'FAILED') return { count: 0 };
        Object.assign(record, data);
        return { count: 1 };
      },
      update: async ({ data }) => Object.assign(record, data),
    },
  };
  let sends = 0;
  const pending = [];
  globalThis.fetch = async (url) => {
    if (url.includes('message_templates')) return Response.json({ data: [
      { name: 'future_driving_school', status: 'APPROVED', language: 'en' },
    ] });
    assert.ok(url.endsWith('/messages'));
    sends++;
    await new Promise(resolve => pending.push(resolve));
    return Response.json({ messages: [{ id: 'mock' }] });
  };
  const { SchedulerService } = await import('../src/services/scheduler.service.ts');
  const { default: cron } = await import('../../api/cron/insurance-reminders.ts');
  const runCloud = () => cron({ headers: { authorization: 'Bearer mock' }, method: 'GET' }, {
    status(code) { assert.equal(code, 200); return this; },
    json(summary) { return summary; },
  });
  for (const initialStatus of [undefined, 'FAILED']) {
    if (initialStatus) record.notificationStatus = initialStatus;
    const desktop = SchedulerService.runExpiryCheck();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(pending.length, 1);
    assert.equal((await runCloud()).notificationsSent, 0);
    pending.pop()();
    assert.equal((await desktop).notificationsSent, 1);
  }
  assert.equal(sends, 2);
  assert.deepEqual([...expired].sort(), ['vehicle-1', 'vehicle-2']);
  assert.equal((await runCloud()).notificationsSent, 0);
  assert.equal((await SchedulerService.runExpiryCheck()).notificationsSent, 0);
  assert.equal(sends, 2);
});
