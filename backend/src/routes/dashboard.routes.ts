import { Router } from "express";
import * as controller from "../controllers/dashboard.controller";
import { authenticate, requirePermission, requireSuperAdmin } from "../middleware/auth.middleware";

export const dashboardRouter = Router();
dashboardRouter.use(authenticate);
dashboardRouter.get(
  "/dashboard/overview",
  requirePermission("reports.view"),
  controller.overview,
);
// The personal dashboard reports the authorised customer and lead scopes.
// A user who is allowed to view either resource may use it; the service still
// applies record ownership/team scopes and does not grant access to either API.
dashboardRouter.get(
  "/dashboard/performance/me",
  controller.mine,
);
dashboardRouter.get("/dashboard/performance/admin", requireSuperAdmin, controller.adminPerformance);
dashboardRouter.put("/dashboard/performance/targets/:userId", requireSuperAdmin, controller.updateTarget);
dashboardRouter.put("/dashboard/performance/campaign", requireSuperAdmin, controller.updateCampaign);
dashboardRouter.get('/dashboard/performance/amount', controller.amountPerformance);
dashboardRouter.put('/dashboard/performance/amount/targets/:userId', requireSuperAdmin, controller.updateAmountTarget);
dashboardRouter.put('/dashboard/performance/amount/branches/:branchId/target', requireSuperAdmin, controller.updateBranchAmountTarget);
