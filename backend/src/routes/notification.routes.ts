import { Router } from 'express';
import { authenticate } from '../middleware/auth.middleware';
import { requireNotificationAdmin } from '../middleware/notification-access.middleware';
import * as notifications from '../controllers/notification.controller';
import { sendWhatsAppTest } from '../controllers/whatsapp-test.controller';

export const notificationRouter = Router();
notificationRouter.use(authenticate, requireNotificationAdmin);
notificationRouter.get('/notifications', notifications.listMyNotifications);
notificationRouter.patch('/notifications/:id/read', notifications.markNotificationRead);
notificationRouter.post('/notifications/test-whatsapp', sendWhatsAppTest);
