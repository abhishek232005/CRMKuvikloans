import { Router } from 'express';
import { authenticate } from '../middleware/auth.middleware';
import * as notifications from '../controllers/notification.controller';

export const notificationRouter = Router();
notificationRouter.use(authenticate);
notificationRouter.get('/notifications', notifications.listMyNotifications);
notificationRouter.patch('/notifications/:id/read', notifications.markNotificationRead);
