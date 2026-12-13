import * as cron from 'node-cron';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { formatDateIN } from '../utils/dateHelpers.js';
import { NotificationService } from './notification.service.js';
import { WhatsAppService } from './whatsapp.service.js';
import { SmsService } from './sms.service.js';
import { getReminderType, reminderDay, reminderDaysRemaining } from '../utils/reminderSchedule.js';

export class SchedulerService {
  private static task: cron.ScheduledTask | null = null;

  /**
   * Start the daily expiry check scheduler.
   */
  static start() {
    if (!env.SCHEDULER_ENABLED) {
      console.log('📅 Scheduler disabled via SCHEDULER_ENABLED=false');
      return;
    }

    const cronExpr = env.SCHEDULER_CRON;
    console.log(`📅 Starting expiry check scheduler: ${cronExpr} (${env.TIMEZONE})`);

    this.task = cron.schedule(cronExpr, async () => {
      console.log(`\n🔔 [${new Date().toISOString()}] Running daily expiry check...`);
      try {
        await this.runExpiryCheck();
        console.log('✅ Daily expiry check completed');
      } catch (error) {
        console.error('❌ Scheduler error:', error);
      }
    }, {
      timezone: env.TIMEZONE,
    });

    console.log('✅ Scheduler started');
  }

  /**
   * Stop the scheduler.
   */
  static stop() {
    if (this.task) {
      this.task.stop();
      this.task = null;
      console.log('🛑 Scheduler stopped');
    }
  }

  /**
   * Run expiry check manually (also called by cron).
   */
  static async runExpiryCheck() {
    const today = reminderDay();

    // Get all active, current documents
    const documents = await prisma.document.findMany({
      where: {
        isActive: true,
        isCurrent: true,
        customer: { isActive: true },
        OR: [
          { vehicleId: null },
          { vehicle: { isActive: true } },
        ],
      },
      include: {
        customer: {
          select: {
            id: true,
            firstName: true,
            secondName: true,
            phoneNumber: true,
            vehicleNumber: true,
            isActive: true,
          },
        },
        vehicle: {
          select: {
            id: true,
            vehicleNumber: true,
            vehicleType: true,
            status: true,
            isActive: true,
          },
        },
      },
    });

    let notificationsCreated = 0;
    let notificationsSent = 0;
    let skipped = 0;

    for (const doc of documents) {
      // Skip if customer is inactive or vehicle is inactive
      if (!doc.customer || !doc.customer.isActive || (doc.vehicle && !doc.vehicle.isActive)) {
        skipped++;
        continue;
      }

      const daysRemaining = reminderDaysRemaining(doc.endDate, today);
      const reminderTypeStr = getReminderType(daysRemaining);

      // Auto-update vehicle status to Expired if document is expired
      if (daysRemaining <= 0 && doc.vehicleId && doc.vehicle?.status !== 'Expired') {
        try {
          await prisma.vehicle.update({
            where: { id: doc.vehicleId },
            data: { status: 'Expired' },
          });
        } catch {}
      }

      // Only process documents that need reminders
      if (!reminderTypeStr) {
        continue;
      }

      const customerName = `${doc.customer.firstName} ${doc.customer.secondName || ''}`.trim();
      const targetVehicleNumber = doc.vehicle?.vehicleNumber || doc.customer.vehicleNumber || 'Vehicle';

      // Build notification message
      const message = this.buildMessage(
        customerName,
        doc.documentName,
        targetVehicleNumber,
        daysRemaining,
        formatDateIN(doc.endDate)
      );

      // Create notification record
      const notification = await NotificationService.createNotification({
        customerId: doc.customerId,
        vehicleId: doc.vehicleId || undefined,
        documentId: doc.id,
        customerName,
        phoneNumber: doc.customer.phoneNumber,
        vehicleNumber: targetVehicleNumber,
        documentType: doc.documentName,
        originalExpiryDate: doc.endDate,
        currentExpiryDate: doc.endDate,
        reminderType: reminderTypeStr,
        message,
        calendarDay: today,
      });

      if (!notification) {
        skipped++;
        continue;
      }

      notificationsCreated++;

      // Try to send via WhatsApp or SMS
      try {
        let sent = false;
        let failureReason = 'Delivery failed';

        if (env.WHATSAPP_ENABLED) {
          const daysStr =
            daysRemaining === 0 ? '0 days (TODAY)'
            : daysRemaining === 1 ? '1 day (TOMORROW)'
            : daysRemaining > 1 ? `${daysRemaining} days`
            : `EXPIRED (${Math.abs(daysRemaining)} days ago)`;

          const params = [
            customerName,
            targetVehicleNumber,
            doc.documentName || 'Document',
            formatDateIN(doc.endDate),
            daysStr
          ];

          const result = await WhatsAppService.sendTemplate(
            doc.customer.phoneNumber,
            env.WHATSAPP_TEMPLATE_NAME,
            params,
            true
          );
          failureReason = result.error || failureReason;
          if (result.success) {
            await NotificationService.markSent(notification.id, result.messageId);
            sent = true;
            notificationsSent++;
          }
        }

        if (!sent && env.SMS_ENABLED) {
          const result = await SmsService.sendSMS(
            doc.customer.phoneNumber,
            message
          );
          failureReason = result.error || failureReason;
          if (result.success) {
            await NotificationService.markSent(notification.id, result.messageId);
            sent = true;
            notificationsSent++;
          }
        }

        if (!sent && (env.WHATSAPP_ENABLED || env.SMS_ENABLED)) {
          await NotificationService.markFailed(notification.id, failureReason);
        }

        // If no provider is enabled, mark as sent (logged only)
        if (!env.WHATSAPP_ENABLED && !env.SMS_ENABLED) {
          await NotificationService.markSent(notification.id, 'local-log');
          notificationsSent++;
          console.log(`  📧 [LOG] ${customerName} | ${doc.documentName} | ${daysRemaining} days | ${reminderTypeStr}`);
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Unknown error';
        await NotificationService.markFailed(notification.id, msg);
        console.error(`  ❌ Failed to send notification for ${customerName}: ${msg}`);
      }
    }

    console.log(`  📊 Summary: ${notificationsCreated} created, ${notificationsSent} sent, ${skipped} skipped`);
    return {
      totalDocumentsScanned: documents.length,
      notificationsCreated,
      notificationsSent,
      skipped,
    };
  }

  /**
   * Build notification message.
   */
  private static buildMessage(
    customerName: string,
    documentType: string,
    vehicleNumber: string,
    daysRemaining: number,
    expiryDate: string
  ): string {
    const daysStr = daysRemaining === 0 ? '0 days (TODAY)' : daysRemaining === 1 ? '1 day (TOMORROW)' : `${daysRemaining} days`;

    return `MD MUBARAK (RTO 55)

Future Driving School – Renewal Reminder

Dear ${customerName},

This is a reminder regarding your vehicle ${vehicleNumber}.

📄 DOCUMENT: ${documentType}
📅 EXPIRY DATE: ${expiryDate}
⚠️ DAYS REMAINING: ${daysStr}

Please arrange for renewal before the expiry date.

📞 FOR RENEWAL / ASSISTANCE:
Future Driving School 
8317370659 / 9620463722 
                                                                   
Thank you for choosing Future Driving School.`;
  }
}
