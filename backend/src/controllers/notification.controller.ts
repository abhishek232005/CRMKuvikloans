import type { RequestHandler } from 'express';
import { AppDataSource } from '../config/data-source';
import { Notification } from '../entities/work-finance.entities';
import { AppError } from '../middleware/error-handler';

const safeNotification = (notification: Notification) => ({
  id: notification.id,
  title: notification.title,
  body: notification.body,
  isRead: notification.isRead,
  readAt: notification.readAt ?? null,
  createdAt: notification.createdAt,
});

export const listMyNotifications: RequestHandler = async (req, res, next) => {
  try {
    const data = await AppDataSource.getRepository(Notification).find({
      where: { userId: req.auth!.id }, order: { createdAt: 'DESC' }, take: 30,
    });
    res.json({ success: true, data: data.map(safeNotification) });
  } catch (error) { next(error); }
};

export const markNotificationRead: RequestHandler = async (req, res, next) => {
  try {
    const notification = await AppDataSource.getRepository(Notification).findOneBy({ id: String(req.params.id), userId: req.auth!.id });
    if (!notification) throw new AppError(404, 'Notification not found');
    if (!notification.isRead) { notification.isRead = true; notification.readAt = new Date(); await AppDataSource.getRepository(Notification).save(notification); }
    res.json({ success: true, data: safeNotification(notification) });
  } catch (error) { next(error); }
};
