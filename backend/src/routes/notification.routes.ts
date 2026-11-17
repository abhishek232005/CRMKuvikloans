import { Router } from 'express';
import { authenticate } from '../middleware/auth.middleware';
import { requireNotificationAdmin } from '../middleware/notification-access.middleware';
import * as notifications from '../controllers/notification.controller';
import { sendWhatsAppTest } from '../controllers/whatsapp-test.controller';

export const notificationRouter = Router();
// This router is mounted at /api/v1 alongside every other protected module.
// Keep the notification-admin guard on notification endpoints only; a router-
// wide guard here would incorrectly reject unrelated routes such as dashboards.
notificationRouter.get('/notifications', authenticate, requireNotificationAdmin, notifications.listMyNotifications);
notificationRouter.patch('/notifications/:id/read', authenticate, requireNotificationAdmin, notifications.markNotificationRead);
notificationRouter.post('/notifications/test-whatsapp', authenticate, requireNotificationAdmin, sendWhatsAppTest);
