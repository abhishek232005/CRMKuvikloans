import type { RequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from '../middleware/error-handler';
import { getCallingDashboardReport } from '../services/calling-dashboard-report.service';
import { getCallingPerformance } from '../services/calling-report.service';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, 'Expected a valid calendar date');
const dashboardFilters = z.object({
  campaignId: z.string().uuid().optional(),
  employeeId: z.string().uuid().optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
}).strict();

export const teamDashboard: RequestHandler = async (req, res, next) => {
  try { res.json({ success: true, data: await getCallingDashboardReport(req.auth!, dashboardFilters.parse(req.query)) }); }
  catch (error) { next(error); }
};

export const performance: RequestHandler = async (req, res, next) => {
  try { res.json({ success: true, data: await getCallingPerformance(req.auth!) }); }
  catch (error) { next(error); }
};

export const exportPerformance: RequestHandler = async (req, res, next) => {
  try {
    const filters = dashboardFilters.parse(req.query);
    const report = await getCallingDashboardReport(req.auth!, filters);
    const customerCalls = report.customerCalls ?? [];
    if (report.employees.length > 10000) throw new AppError(413, 'Performance report exceeds the export limit');
    if (customerCalls.length > 10000) throw new AppError(413, 'Customer call detail report exceeds the export limit');
    const ExcelJS = require('exceljs-hardened');
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Calling Performance');
    sheet.columns = [
      { width: 28 }, { width: 24 }, { width: 32 }, { width: 38 }, { width: 30 },
      { width: 20 }, { width: 18 }, { width: 18 }, { width: 22 }, { width: 26 }, { width: 18 }, { width: 14 }, { width: 18 },
    ];
    sheet.addRow(['Calling Dashboard Performance']);
    sheet.addRow(['Filter', 'Value']);
    sheet.addRow(['Campaign', filters.campaignId ? report.campaigns.find(campaign => campaign.id === filters.campaignId)?.name ?? filters.campaignId : 'All authorized campaigns']);
    sheet.addRow(['Employee', filters.employeeId ?? 'All employees']);
    sheet.addRow(['From', filters.from ?? 'All dates']);
    sheet.addRow(['To', filters.to ?? 'All dates']);
    sheet.addRow([]);
    sheet.addRow(['Summary metric', 'Value']);
    sheet.addRow(['Total imported customers', report.summary.totalImportedCustomers]);
    sheet.addRow(['Total assigned customers', report.summary.totalAssignedCustomers]);
    sheet.addRow(['Calls recorded', report.summary.totalCallsRecorded]);
    sheet.addRow(['Connected calls', report.summary.connectedCalls]);
    sheet.addRow(['Interested customers', report.summary.interestedCustomers]);
    sheet.addRow(['Not interested customers', report.summary.notInterestedCustomers]);
    sheet.addRow(['Pending calls', report.summary.pendingCalls]);
    sheet.addRow(['Upcoming callbacks', report.summary.upcomingCallbacks]);
    sheet.addRow([]);
    sheet.addRow(['Campaign ID', 'Campaign code', 'Campaign', 'Employee ID', 'Employee', 'Assigned customers', 'Calls completed', 'Connected calls', 'Interested customers', 'Not interested customers', 'Pending calls', 'Callbacks', 'Completion %']);
    for (const row of report.employees) sheet.addRow([
      row.campaignId, row.campaignCode, row.campaignName, row.employeeId, row.employeeName, row.assignedCustomers,
      row.callsCompleted, row.connectedCalls, row.interestedCustomers, row.notInterestedCustomers, row.pendingCalls,
      row.callbackCount, row.completionPercent,
    ]);
    for (const rowNumber of [1, 2, 8, 18]) sheet.getRow(rowNumber).font = { bold: true };
    const details = workbook.addWorksheet('Customer Call Details');
    details.columns = [{ width: 28 }, { width: 28 }, { width: 22 }, { width: 18 }, { width: 20 }, { width: 25 }, { width: 24 }, { width: 22 }, { width: 24 }, { width: 50 }];
    details.addRow(['Customer', 'Mobile', 'Campaign', 'Campaign Code', 'Employee', 'Call Date / Time', 'Connection Status', 'Outcome', 'Callback Date / Time', 'Previous Remarks']);
    for (const row of customerCalls) details.addRow([
      row.customerName, row.mobile, row.campaignName, row.campaignCode, row.employeeName, row.callDateTime,
      row.connectionStatus ?? '', row.outcome ?? '', row.callbackAt ?? '', row.remarks ?? '',
    ]);
    details.getRow(1).font = { bold: true };
    details.views = [{ state: 'frozen', ySplit: 1 }];
    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="calling-performance.xlsx"');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(Buffer.from(buffer));
  } catch (error) { next(error); }
};
