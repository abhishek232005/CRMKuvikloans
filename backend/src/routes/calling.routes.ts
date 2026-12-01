import { Router } from 'express';
import * as controller from '../controllers/calling-campaign.controller';
import { authenticate } from '../middleware/auth.middleware';
import { CALLING_PERMISSION } from '../constants/calling-permissions';
import { requireCallingDashboardAccess, requireCallingPermission } from '../middleware/calling-auth.middleware';
import multer from 'multer';
import { extname } from 'node:path';
import { CALLING_IMPORT_MAX_BYTES } from '../services/calling-import-parser';
import * as importController from '../controllers/calling-import.controller';
import * as workflowController from '../controllers/calling-workflow.controller';
import { mapCallingUploadError } from '../controllers/calling-import.controller';
import { AppError } from '../middleware/error-handler';
import * as callController from '../controllers/calling-call.controller';
import * as reportController from '../controllers/calling-report.controller';

export const callingRouter = Router();
const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: CALLING_IMPORT_MAX_BYTES, files: 1, fields: 4, parts: 5 },
  fileFilter: (_req, file, callback) => {
    const extension = extname(file.originalname).toLowerCase();
    if (!['.xlsx', '.csv'].includes(extension)) return callback(new AppError(415, 'Only .xlsx and .csv files are supported'));
    callback(null, true); 
  },
});
const singleImportFile: import('express').RequestHandler = (req, res, next) => {
  importUpload.single('file')(req, res, error => error ? next(mapCallingUploadError(error)) : next());
};
callingRouter.use(authenticate);
callingRouter.get('/calling/teams', requireCallingPermission(CALLING_PERMISSION.CAMPAIGNS_MANAGE), controller.teamsForManagement);
callingRouter.get('/calling/campaigns', requireCallingPermission(CALLING_PERMISSION.CAMPAIGNS_VIEW), controller.list);
callingRouter.post('/calling/campaigns', requireCallingPermission(CALLING_PERMISSION.CAMPAIGNS_MANAGE), controller.create);
callingRouter.get('/calling/campaigns/:id', requireCallingPermission(CALLING_PERMISSION.CAMPAIGNS_VIEW), controller.details);
callingRouter.put('/calling/campaigns/:id', requireCallingPermission(CALLING_PERMISSION.CAMPAIGNS_MANAGE), controller.update);
callingRouter.patch('/calling/campaigns/:id/status', requireCallingPermission(CALLING_PERMISSION.CAMPAIGNS_MANAGE), controller.status);
callingRouter.put('/calling/campaigns/:id/teams', requireCallingPermission(CALLING_PERMISSION.CAMPAIGNS_MANAGE), controller.teams);
callingRouter.post('/calling/campaigns/:id/assignments', requireCallingPermission(CALLING_PERMISSION.ASSIGN), workflowController.assign);
callingRouter.get('/calling/campaigns/:id/customers', requireCallingPermission(CALLING_PERMISSION.ASSIGN), workflowController.campaignCustomers);
callingRouter.get('/calling/customers', requireCallingPermission(CALLING_PERMISSION.ASSIGN), workflowController.customers);
callingRouter.get('/calling/campaigns/:id/assignable-employees', requireCallingPermission(CALLING_PERMISSION.ASSIGN), workflowController.assignableEmployees);
callingRouter.post('/calling/assignments/:assignmentId/reassign', requireCallingPermission(CALLING_PERMISSION.REASSIGN), workflowController.reassign);
callingRouter.get('/calling/queue', requireCallingPermission(CALLING_PERMISSION.QUEUE_VIEW), workflowController.queue);
callingRouter.get('/calling/campaigns/:campaignId/progress/me', requireCallingPermission(CALLING_PERMISSION.PROGRESS_MANAGE), workflowController.progress);
callingRouter.post('/calling/campaigns/:campaignId/progress/me/pause', requireCallingPermission(CALLING_PERMISSION.PROGRESS_MANAGE), workflowController.pause);
callingRouter.post('/calling/campaigns/:campaignId/progress/me/resume', requireCallingPermission(CALLING_PERMISSION.PROGRESS_MANAGE), workflowController.resume);
callingRouter.post('/calling/assignments/:assignmentId/attempts', requireCallingPermission(CALLING_PERMISSION.ATTEMPTS_CREATE), callController.start);
callingRouter.patch('/calling/attempts/:attemptId/result', requireCallingPermission(CALLING_PERMISSION.ATTEMPTS_CREATE), callController.result);
callingRouter.get('/calling/campaign-customers/:campaignCustomerId/attempts', requireCallingPermission(CALLING_PERMISSION.HISTORY_VIEW), callController.history);
callingRouter.get('/calling/callbacks', requireCallingPermission(CALLING_PERMISSION.CALLBACKS_MANAGE), callController.callbacks);
callingRouter.get('/calling/reports/team-dashboard', requireCallingDashboardAccess, reportController.teamDashboard);
callingRouter.get('/calling/reports/performance', requireCallingPermission(CALLING_PERMISSION.REPORTS_VIEW), reportController.performance);
callingRouter.get('/calling/reports/performance.xlsx', requireCallingPermission(CALLING_PERMISSION.REPORTS_EXPORT), reportController.exportPerformance);
callingRouter.post('/calling/imports', requireCallingPermission(CALLING_PERMISSION.IMPORT), singleImportFile, importController.upload);
callingRouter.get('/calling/campaigns/:id/imports', requireCallingPermission(CALLING_PERMISSION.IMPORT), importController.history);
callingRouter.get('/calling/campaigns/:id/imports/:batchId', requireCallingPermission(CALLING_PERMISSION.IMPORT), importController.batchDetails);
callingRouter.post('/calling/campaigns/:id/imports/:batchId/preview', requireCallingPermission(CALLING_PERMISSION.IMPORT), importController.preview);
callingRouter.post('/calling/campaigns/:id/imports/:batchId/commit', requireCallingPermission(CALLING_PERMISSION.IMPORT), importController.commit);
