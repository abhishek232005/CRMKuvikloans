import type { RequestHandler } from "express";
import { z } from "zod";
import { AppDataSource } from "../config/data-source";
import {
  Campaign,
  Customer,
  Lead,
  LeadShare,
  LeadSource,
  LoanProduct,
} from "../entities/crm.entities";
import {
  Permission,
  Role,
  RolePermission,
  User,
  UserRole,
} from "../entities/access.entities";
import { ApplicationStatus, AuditAction, DisbursementStatus, LeadStatus, RecordStatus } from "../constants/enums";
import { Disbursement, LoanApplication } from '../entities/lifecycle.entities';
import { nextBusinessId } from "../services/business-id.service";
import { onlyCrmCustomers } from "../services/crm-customer-scope";
import { AppError } from "../middleware/error-handler";
import { AuditLog } from "../entities/work-finance.entities";
import {
  requireAccessibleCustomer,
  requireAccessibleLead,
  scopeCustomers,
  scopeLeads,
} from "../services/customer-ownership.service";
import { PANKAJ_VISIBLE_EMPLOYEE_EMAILS } from "../services/ownership-scope";
import { queueWhatsAppEvent } from "../services/whatsapp-notification.service";
import { writeCrmExcelExport } from "../services/crm-excel-export";
import {
  CUSTOMER_FOLLOW_UP_STATUSES,
  leadFollowUpUpdateInput,
} from "../validation/customer.validation";

const leadInput = z.object({
  customerId: z.string().uuid(),
  sourceId: z.string().uuid().optional(),
  campaignId: z.string().uuid().optional(),
  productId: z.string().uuid().optional(),
  assignedToId: z.string().uuid().optional(),
  requiredAmount: z.coerce.number().positive(),
  status: z.nativeEnum(LeadStatus).optional(),
  notes: z.string().max(3000).optional(),
  productData: z
    .record(
      z.string(),
      z.union([
        z.string().max(1000),
        z.number(),
        z.boolean(),
        z.array(z.string().max(200)),
      ]),
    )
    .optional(),
  sourceDetails: z.object({
    branchName: z.string().trim().min(1).max(180).optional(),
    dsaName: z.string().trim().min(1).max(180).optional(),
    employeeId: z.string().uuid().optional(),
    employeeName: z.string().trim().min(1).max(180).optional(),
  }).optional(),
});
const optionalUuid = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.string().uuid().optional(),
);
const optionalStatus = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.nativeEnum(LeadStatus).optional(),
);
const listInput = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().optional(),
  status: optionalStatus,
  currentStatus: z
    .enum([...new Set(Object.values(CUSTOMER_FOLLOW_UP_STATUSES).flat())] as [
      string,
      ...string[],
    ])
    .optional(),
  customerId: optionalUuid,
  sourceId: optionalUuid,
  productId: optionalUuid,
  assignedToId: optionalUuid,
});
const shareInput = z.object({ sharedToId: z.string().uuid() });
const revokedLeadAccessMessage =
  "Access Denied: You no longer have access to this Lead because the Lead owner has revoked sharing permission. Please contact the Lead owner or your administrator if you need access.";
export const ensureLeadAccess: RequestHandler = async (req, _res, next) => {
  try {
    const leadId = String(req.params.id);
    const lead = await requireAccessibleLead(leadId, req.auth);
    if (!lead) {
      const revokedShare = req.auth?.id
        ? await AppDataSource.getRepository(LeadShare).findOne({
            where: { leadId, sharedToId: req.auth.id },
            withDeleted: true,
          })
        : null;
      if (revokedShare?.deletedAt)
        throw new AppError(403, revokedLeadAccessMessage, {
          code: "LEAD_SHARING_REVOKED",
        });
      throw new AppError(403, "You do not have access to this lead");
    }
    next();
  } catch (error) {
    next(error);
  }
};
async function validateReferences(data: z.infer<typeof leadInput>) {
  const customer = await AppDataSource.getRepository(Customer).findOneBy({
    id: data.customerId,
  });
  if (!customer) throw new AppError(404, "Customer not found");
  if (
    data.sourceId &&
    !(await AppDataSource.getRepository(LeadSource).existsBy({
      id: data.sourceId,
    }))
  )
    throw new AppError(400, "Lead source not found");
  if (
    data.campaignId &&
    !(await AppDataSource.getRepository(Campaign).existsBy({
      id: data.campaignId,
    }))
  )
    throw new AppError(400, "Campaign not found");
  if (
    data.productId &&
    !(await AppDataSource.getRepository(LoanProduct).existsBy({
      id: data.productId,
    }))
  )
    throw new AppError(400, "Loan product not found");
  if (data.assignedToId) {
    const user = await AppDataSource.getRepository(User).findOneBy({
      id: data.assignedToId,
    });
    if (!user || user.status !== RecordStatus.ACTIVE)
      throw new AppError(400, "Assigned employee must be active");
  }
  if (data.sourceId) {
    const source = await AppDataSource.getRepository(LeadSource).findOneBy({ id: data.sourceId });
    const details = data.sourceDetails;
    if (source?.name === "Branch" && !details?.branchName?.trim()) throw new AppError(400, "Branch name is required for this lead source");
    if (source?.name === "DSA" && !details?.dsaName?.trim()) throw new AppError(400, "DSA name is required for this lead source");
    if (source?.name === "Employee") {
      if (!details?.employeeId) throw new AppError(400, "Select an active employee for this lead source");
      const employee = await AppDataSource.getRepository(User).findOneBy({ id: details.employeeId, status: RecordStatus.ACTIVE });
      if (!employee) throw new AppError(400, "Employee must be active");
    }
  }
}
async function auditLead(
  userId: string | undefined,
  action: AuditAction,
  leadId: string,
  changes: Record<string, unknown>,
) {
  const savedAudit = await AppDataSource.getRepository(AuditLog).save({
    userId,
    action,
    module: "leads",
    entityType: "Lead",
    entityId: leadId,
    newValue: changes,
  });
  if (!userId) return;
  const lead = await AppDataSource.getRepository(Lead).findOne({
    where: { id: leadId },
    relations: ["customer"],
  });
  if (!lead) return;
  const label =
    changes.action === "shared"
      ? "Shared"
      : action === AuditAction.CREATE
        ? "Created"
        : action === AuditAction.ASSIGN
          ? "Assigned/Reassigned"
          : action === AuditAction.STATUS_CHANGE
            ? "Status Changed"
            : action === AuditAction.UPDATE
              ? "Updated"
              : action;
  const details: Record<string, unknown> = { ...changes };
  for (const [idKey, labelKey] of [
    ["sharedToId", "Shared To"],
    ["assignedToId", "Assigned To"],
    ["previousAssignedToId", "Previously Assigned To"],
  ] as const) {
    const targetId = changes[idKey];
    if (typeof targetId === "string") {
      const target = await AppDataSource.getRepository(User).findOneBy({
        id: targetId,
      });
      if (target)
        details[labelKey] =
          `${target.firstName} ${target.lastName ?? ""}`.trim();
    }
  }
  if (typeof changes.sharedById === "string") {
    const actor = await AppDataSource.getRepository(User).findOneBy({
      id: changes.sharedById,
    });
    if (actor)
      details["Shared By"] =
        `${actor.firstName} ${actor.lastName ?? ""}`.trim();
  }
  if (typeof changes.assignedById === "string") {
    const actor = await AppDataSource.getRepository(User).findOneBy({
      id: changes.assignedById,
    });
    if (actor)
      details["Assigned By"] =
        `${actor.firstName} ${actor.lastName ?? ""}`.trim();
  }
  if (typeof changes.assignedToId === "string") {
    const target = await AppDataSource.getRepository(User).findOneBy({
      id: changes.assignedToId,
    });
    const previous =
      typeof changes.previousAssignedToId === "string"
        ? await AppDataSource.getRepository(User).findOneBy({
            id: changes.previousAssignedToId,
          })
        : undefined;
    if (target)
      details["Old Value → New Value"] =
        `${previous ? `${previous.firstName} ${previous.lastName ?? ""}`.trim() : "Unassigned"} → ${`${target.firstName} ${target.lastName ?? ""}`.trim()}`;
  }
  await AppDataSource.transaction((manager) =>
    queueWhatsAppEvent(manager, {
      module: "Lead",
      entityId: lead.id,
      action: label,
      performedById: userId,
      customerName: lead.customer?.fullName ?? "",
      audit: savedAudit,
      details,
    }),
  );
}
export const listLeads: RequestHandler = async (req, res, next) => {
  try {
    const q = listInput.parse(req.query);
    const qb = AppDataSource.getRepository(Lead)
      .createQueryBuilder("lead")
      .leftJoinAndSelect("lead.customer", "customer")
      .leftJoinAndSelect("lead.source", "source")
      .leftJoinAndSelect("lead.campaign", "campaign")
      .leftJoinAndSelect("lead.product", "product")
      .leftJoinAndSelect("lead.assignedTo", "assignedTo");
    scopeLeads(qb, req.auth);
    if (q.search)
      qb.andWhere(
        "(lead.business_id LIKE :search OR customer.full_name LIKE :search OR customer.mobile LIKE :search)",
        { search: `%${q.search}%` },
      );
    if (q.currentStatus)
      qb.andWhere("COALESCE(JSON_UNQUOTE(JSON_EXTRACT(lead.snapshot, '$.enquiry.currentStatus')), customer.current_status) = :currentStatus", {
        currentStatus: q.currentStatus,
      });
    for (const [column, value] of Object.entries({
      "lead.status": q.status,
      "lead.customer_id": q.customerId,
      "lead.source_id": q.sourceId,
      "lead.product_id": q.productId,
      "lead.assigned_to_id": q.assignedToId,
    }))
      if (value)
        qb.andWhere(`${column} = :${column.replace(".", "_")}`, {
          [column.replace(".", "_")]: value,
        });
    const [data, total] = await qb
      .orderBy("lead.createdAt", "DESC")
      .addOrderBy("lead.id", "DESC")
      .skip((q.page - 1) * q.limit)
      .take(q.limit)
      .getManyAndCount();
    res.json({
      success: true,
      data: data.map((lead) => ({
        ...lead,
        currentStatus: (lead.snapshot?.enquiry as Record<string, unknown> | undefined)?.currentStatus ?? lead.customer?.currentStatus ?? null,
      })),
      pagination: {
        page: q.page,
        limit: q.limit,
        total,
        totalPages: Math.ceil(total / q.limit),
      },
    });
  } catch (e) {
    next(e);
  }
};
export const exportLeads: RequestHandler = async (req, res, next) => {
  try {
    const q = listInput.omit({ page: true, limit: true }).parse(req.query);
    const qb = AppDataSource.getRepository(Lead).createQueryBuilder('lead')
      .leftJoin('lead.customer', 'customer').leftJoin('lead.source', 'source')
      .leftJoin('lead.campaign', 'campaign').leftJoin('lead.product', 'product').leftJoin('lead.assignedTo', 'assignedTo')
      .select('lead.businessId', 'businessId').addSelect('customer.fullName', 'customerName')
      .addSelect('customer.mobile', 'mobile').addSelect('source.name', 'sourceName')
      .addSelect('campaign.name', 'campaignName').addSelect('product.name', 'productName')
      .addSelect('lead.requiredAmount', 'requiredAmount').addSelect('lead.status', 'status')
      .addSelect("COALESCE(JSON_UNQUOTE(JSON_EXTRACT(lead.snapshot, '$.enquiry.currentStatus')), customer.current_status)", 'currentStatus')
      .addSelect('lead.createdAt', 'createdAt').addSelect('assignedTo.firstName', 'assignedFirstName')
      .addSelect('assignedTo.lastName', 'assignedLastName');
    scopeLeads(qb, req.auth);
    if (q.search) qb.andWhere('(lead.business_id LIKE :search OR customer.full_name LIKE :search OR customer.mobile LIKE :search)', { search: `%${q.search}%` });
    if (q.currentStatus) qb.andWhere("COALESCE(JSON_UNQUOTE(JSON_EXTRACT(lead.snapshot, '$.enquiry.currentStatus')), customer.current_status) = :currentStatus", { currentStatus: q.currentStatus });
    for (const [column, value] of Object.entries({ 'lead.status': q.status, 'lead.customer_id': q.customerId, 'lead.source_id': q.sourceId, 'lead.product_id': q.productId, 'lead.assigned_to_id': q.assignedToId })) {
      if (value) qb.andWhere(`${column} = :${column.replace('.', '_')}`, { [column.replace('.', '_')]: value });
    }
    qb.orderBy('lead.createdAt', 'DESC').addOrderBy('lead.id', 'DESC');
    await writeCrmExcelExport(res, 'Leads_Export.xlsx', 'Leads', [
      { header: 'Lead ID', key: 'businessId', width: 20, text: true }, { header: 'Customer', key: 'customerName', width: 28 },
      { header: 'Mobile', key: 'mobile', width: 20, text: true }, { header: 'Source', key: 'sourceName', width: 24 },
      { header: 'Campaign', key: 'campaignName', width: 24 }, { header: 'Product', key: 'productName', width: 26 },
      { header: 'Required Amount', key: 'requiredAmount', width: 20 }, { header: 'Status', key: 'status', width: 20 },
      { header: 'Current Status', key: 'currentStatus', width: 26 }, { header: 'Created Date', key: 'createdAt', width: 18, date: true },
      { header: 'Assigned To', key: 'assignedFirstName', width: 22 }, { header: 'Assigned To Last Name', key: 'assignedLastName', width: 24 },
    ], await qb.stream() as AsyncIterable<Record<string, unknown>>);
  } catch (error) { next(error); }
};
export const createLead: RequestHandler = async (req, res, next) => {
  try {
    const data = leadInput.parse(req.body);
    const customer = await requireAccessibleCustomer(data.customerId, req.auth);
    if (!customer)
      throw new AppError(403, "You do not have access to this customer");
    if (data.assignedToId && !req.auth?.permissions.includes("leads.assign"))
      throw new AppError(403, "You do not have permission to assign a lead");
    if (!req.auth?.permissions.includes("leads.assign"))
      data.assignedToId = req.auth?.id;
    await validateReferences(data);
    const { notes, productData, sourceDetails, ...leadData } = data;
    const lead = await AppDataSource.transaction(async (manager) =>
      manager
        .getRepository(Lead)
        .save({
          ...leadData,
          createdByUserId: req.auth?.id,
          requiredAmount: data.requiredAmount.toFixed(2),
          businessId: await nextBusinessId(manager, "lead"),
          snapshot:
            notes || productData || sourceDetails
              ? {
                  ...(notes ? { notes } : {}),
                  ...(productData ? { productData } : {}),
                  ...(sourceDetails ? { sourceDetails } : {}),
                }
              : undefined,
        }),
    );
    await auditLead(req.auth?.id, AuditAction.CREATE, lead.id, {
      status: lead.status,
      customerId: lead.customerId,
    });
    res
      .status(201)
      .json({
        success: true,
        message: "Lead created successfully",
        data: lead,
      });
  } catch (e) {
    next(e);
  }
};
export const getLead: RequestHandler = async (req, res, next) => {
  try {
    const lead = await requireAccessibleLead(String(req.params.id), req.auth);
    if (!lead) throw new AppError(403, "You do not have access to this lead");
    const loaded = await AppDataSource.getRepository(Lead).findOne({
      where: { id: String(req.params.id) },
      relations: ["customer", "source", "campaign", "product", "assignedTo"],
    });
    if (!loaded) throw new AppError(404, "Lead not found");
    if (req.auth?.id)
      await AppDataSource.getRepository(AuditLog).save({
        userId: req.auth.id,
        action: AuditAction.VIEW,
        module: "leads",
        entityType: "Lead",
        entityId: lead.id,
      });
    Object.assign(lead, loaded);
    const [shares, auditHistory] = await Promise.all([
      AppDataSource.getRepository(LeadShare).find({
        where: { leadId: lead.id },
        withDeleted: true,
        relations: ["sharedBy", "sharedTo"],
        order: { createdAt: "DESC" },
      }),
      req.auth?.permissions.includes("audit.view")
        ? AppDataSource.getRepository(AuditLog).find({
            where: { module: "leads", entityType: "Lead", entityId: lead.id },
            order: { createdAt: "DESC" },
          })
        : Promise.resolve(undefined),
    ]);
    res.json({
      success: true,
      data: {
        ...lead,
        currentStatus: (loaded.snapshot?.enquiry as Record<string, unknown> | undefined)?.currentStatus ?? loaded.customer?.currentStatus ?? null,
        shares: shares.map((share) => ({
          id: share.id,
          leadId: share.leadId,
          sharedBy: {
            id: share.sharedBy.id,
            firstName: share.sharedBy.firstName,
            lastName: share.sharedBy.lastName,
            email: share.sharedBy.email,
          },
          sharedTo: {
            id: share.sharedTo.id,
            firstName: share.sharedTo.firstName,
            lastName: share.sharedTo.lastName,
            email: share.sharedTo.email,
          },
          createdAt: share.createdAt,
          revokedAt: share.deletedAt ?? null,
        })),
        auditHistory,
      },
    });
  } catch (e) {
    next(e);
  }
};
export const listLeadShares: RequestHandler = async (req, res, next) => {
  try {
    const shares = await AppDataSource.getRepository(LeadShare).find({
      where: { leadId: String(req.params.id) },
      withDeleted: true,
      relations: ["sharedBy", "sharedTo"],
      order: { createdAt: "DESC" },
    });
    res.json({
      success: true,
      data: shares.map((share) => ({
        id: share.id,
        leadId: share.leadId,
        sharedBy: {
          id: share.sharedBy.id,
          firstName: share.sharedBy.firstName,
          lastName: share.sharedBy.lastName,
          email: share.sharedBy.email,
        },
        sharedTo: {
          id: share.sharedTo.id,
          firstName: share.sharedTo.firstName,
          lastName: share.sharedTo.lastName,
          email: share.sharedTo.email,
        },
        createdAt: share.createdAt,
        revokedAt: share.deletedAt ?? null,
      })),
    });
  } catch (e) {
    next(e);
  }
};
export const listShareableEmployees: RequestHandler = async (
  req,
  res,
  next,
) => {
  try {
    const users = await AppDataSource.getRepository(User)
      .createQueryBuilder("user")
      .innerJoin(UserRole, "membership", "membership.user_id = user.id")
      .innerJoin(
        Role,
        "role",
        "role.id = membership.role_id AND role.code NOT IN ('super_admin', 'master_admin')",
      )
      .innerJoin(
        RolePermission,
        "rolePermission",
        "rolePermission.role_id = role.id",
      )
      .innerJoin(
        Permission,
        "permission",
        "permission.id = rolePermission.permission_id AND permission.code = 'leads.view'",
      )
      .where("user.status = :status", { status: RecordStatus.ACTIVE })
      .andWhere("user.deleted_at IS NULL")
      .andWhere("user.id != :requesterId", { requesterId: req.auth!.id })
      .select(["user.id", "user.firstName", "user.lastName", "user.email"])
      .distinct(true)
      .orderBy("user.firstName", "ASC")
      .addOrderBy("user.lastName", "ASC")
      .getMany();
    res.json({ success: true, data: users });
  } catch (e) {
    next(e);
  }
};
export const shareLead: RequestHandler = async (req, res, next) => {
  try {
    const { sharedToId } = shareInput.parse(req.body);
    const leadId = String(req.params.id);
    const sharedById = req.auth!.id;
    if (sharedToId === sharedById)
      throw new AppError(400, "You cannot share a lead with yourself");
    const target = await AppDataSource.getRepository(User)
      .createQueryBuilder("user")
      .innerJoin(UserRole, "membership", "membership.user_id = user.id")
      .innerJoin(
        Role,
        "role",
        "role.id = membership.role_id AND role.code NOT IN ('super_admin', 'master_admin')",
      )
      .innerJoin(
        RolePermission,
        "rolePermission",
        "rolePermission.role_id = role.id",
      )
      .innerJoin(
        Permission,
        "permission",
        "permission.id = rolePermission.permission_id AND permission.code = 'leads.view'",
      )
      .where("user.id = :id", { id: sharedToId })
      .andWhere("user.status = :status", { status: RecordStatus.ACTIVE })
      .andWhere("user.deleted_at IS NULL")
      .getOne();
    if (!target)
      throw new AppError(
        400,
        "Lead can only be shared with an active employee",
      );
    const repo = AppDataSource.getRepository(LeadShare);
    const existing = await repo.findOne({
      where: { leadId, sharedToId },
      withDeleted: true,
    });
    if (existing && !existing.deletedAt)
      throw new AppError(
        409,
        "This lead is already shared with the selected employee",
      );
    let share: LeadShare;
    try {
      share = await AppDataSource.transaction(async (manager) => {
        const transactionRepo = manager.getRepository(LeadShare);
        if (existing) {
          await transactionRepo.restore(existing.id);
          await transactionRepo.update(existing.id, { sharedById });
          return transactionRepo.findOneByOrFail({ id: existing.id });
        }
        return transactionRepo.save({ leadId, sharedById, sharedToId });
      });
    } catch (error) {
      const dbError = error as {
        code?: string;
        driverError?: { code?: string };
      };
      if (
        dbError.code === "ER_DUP_ENTRY" ||
        dbError.driverError?.code === "ER_DUP_ENTRY"
      )
        throw new AppError(
          409,
          "This lead is already shared with the selected employee",
        );
      throw error;
    }
    await auditLead(sharedById, AuditAction.UPDATE, leadId, {
      sharedById,
      sharedToId,
      action: "shared",
    });
    res
      .status(201)
      .json({
        success: true,
        message: "Lead shared successfully",
        data: {
          id: share.id,
          leadId,
          sharedById,
          sharedToId,
          createdAt: share.createdAt,
        },
      });
  } catch (e) {
    next(e);
  }
};
export const revokeLeadShare: RequestHandler = async (req, res, next) => {
  try {
    const leadId = String(req.params.id);
    const lead = await AppDataSource.getRepository(Lead).findOneBy({
      id: leadId,
    });
    if (!lead) throw new AppError(404, "Lead not found");
    if (lead.assignedToId !== req.auth!.id)
      throw new AppError(
        403,
        "Only the assigned Lead owner can revoke sharing access",
      );
    const share = await AppDataSource.getRepository(LeadShare).findOneBy({
      id: String(req.params.shareId),
      leadId,
    });
    if (!share) throw new AppError(404, "Active lead share not found");
    await AppDataSource.getRepository(LeadShare).softDelete(share.id);
    await auditLead(req.auth!.id, AuditAction.UPDATE, leadId, {
      action: "share_revoked",
      sharedToId: share.sharedToId,
    });
    res.json({
      success: true,
      message: "Lead sharing revoked",
      data: {
        id: share.id,
        leadId,
        sharedToId: share.sharedToId,
        revokedAt: new Date(),
      },
    });
  } catch (e) {
    next(e);
  }
};
export const updateLead: RequestHandler = async (req, res, next) => {
  try {
    const data = leadInput.partial().parse(req.body);
    if (
      data.assignedToId !== undefined &&
      !req.auth?.permissions.includes("leads.assign")
    )
      throw new AppError(403, "You do not have permission to assign a lead");
    const lead = await AppDataSource.getRepository(Lead).findOneBy({
      id: String(req.params.id),
    });
    if (!lead) throw new AppError(404, "Lead not found");
    const previousAssignedToId = lead.assignedToId;
    const assigneeChanged =
      data.assignedToId !== undefined &&
      data.assignedToId !== previousAssignedToId;
    const candidate = {
      ...lead,
      ...data,
      sourceDetails: data.sourceDetails ?? lead.snapshot?.sourceDetails as z.infer<typeof leadInput>["sourceDetails"],
    } as z.infer<typeof leadInput>;
    const linkedCustomerUnchanged = candidate.customerId === lead.customerId;
    if (
      !linkedCustomerUnchanged &&
      !(await requireAccessibleCustomer(candidate.customerId, req.auth))
    )
      throw new AppError(403, "You do not have access to this customer");
    await validateReferences(candidate);
    const { notes, productData, sourceDetails, ...leadData } = data;
    Object.assign(
      lead,
      leadData,
      data.requiredAmount !== undefined
        ? { requiredAmount: data.requiredAmount.toFixed(2) }
        : {},
      notes !== undefined || productData !== undefined || sourceDetails !== undefined
        ? {
            snapshot: {
              ...(lead.snapshot ?? {}),
              ...(notes !== undefined ? { notes } : {}),
              ...(productData !== undefined ? { productData } : {}),
              ...(sourceDetails !== undefined ? { sourceDetails } : {}),
            },
          }
        : {},
    );
    await AppDataSource.getRepository(Lead).save(lead);
    if (assigneeChanged && req.auth?.id) {
      await auditLead(req.auth.id, AuditAction.ASSIGN, lead.id, {
        assignedById: req.auth.id,
        previousAssignedToId,
        assignedToId: data.assignedToId,
      });
    } else {
      await auditLead(req.auth?.id, AuditAction.UPDATE, lead.id, {
        changedFields: Object.keys(data).filter(
          (key) => key !== "notes" && key !== "productData",
        ),
      });
    }
    res.json({
      success: true,
      message: "Lead updated successfully",
      data: lead,
    });
  } catch (e) {
    next(e);
  }
};
/** Update only the linked customer's workflow fields for an owner or an explicit share recipient. */
export const updateLeadFollowUp: RequestHandler = async (req, res, next) => {
  try {
    const lead = await requireAccessibleLead(String(req.params.id), req.auth);
    if (!lead) throw new AppError(403, "You do not have access to this lead");
    const isSharedRecipient = Boolean(
      await AppDataSource.getRepository(LeadShare).findOneBy({
        leadId: lead.id,
        sharedToId: req.auth!.id,
      }),
    );
    if (!isSharedRecipient && !req.auth?.permissions.includes("leads.update")) {
      throw new AppError(
        403,
        "You can update these fields only for a lead shared with you",
      );
    }
    if (!lead.customerId)
      throw new AppError(400, "This lead has no linked customer");
    const data = leadFollowUpUpdateInput.extend({
      actualDisbursedAmount: z.coerce.number().positive().optional(),
      disbursedAt: z.coerce.date().optional(),
    }).parse(req.body);
    const customer = await AppDataSource.getRepository(Customer).findOneBy({
      id: lead.customerId,
    });
    if (!customer) throw new AppError(404, "Linked customer not found");
    const enquiry = (lead.snapshot?.enquiry as Record<string, unknown> | undefined) ?? {};
    const previous = {
      followUpType: enquiry.followUpType ?? customer.followUpType,
      currentStatus: enquiry.currentStatus ?? customer.currentStatus,
    };
    const isFullyDisbursed = data.currentStatus === 'Fully Disbursement';
    if (isFullyDisbursed && !data.actualDisbursedAmount) throw new AppError(400, 'Enter the actual fully disbursed amount');
    const actualDisbursedAmount = data.actualDisbursedAmount;
    await AppDataSource.transaction(async manager => {
      lead.snapshot = { ...(lead.snapshot ?? {}), enquiry: { ...enquiry, followUpType: data.followUpType, currentStatus: data.currentStatus } };
      await manager.getRepository(Lead).save(lead);
      if (isFullyDisbursed) {
        if (!lead.productId) throw new AppError(400, 'A loan product is required before recording a disbursement');
        const existing = await manager.getRepository(Disbursement).createQueryBuilder('disbursement')
          .innerJoin(LoanApplication, 'application', 'application.id = disbursement.application_id')
          .where('application.lead_id = :leadId', { leadId: lead.id })
          .andWhere('application.deleted_at IS NULL AND disbursement.deleted_at IS NULL')
          .andWhere('disbursement.status = :status', { status: DisbursementStatus.FULLY_DISBURSED })
          .getOne();
        if (existing) {
          if (Number(existing.amount) !== actualDisbursedAmount) throw new AppError(409, 'A fully disbursed amount is already recorded for this lead; update it from the application record');
        } else {
          const application = await manager.getRepository(LoanApplication).save({
            businessId: await nextBusinessId(manager, 'application'), customerId: lead.customerId!, leadId: lead.id,
            productId: lead.productId!, assignedRmId: lead.assignedToId,
            // Financial credit never follows reassignment: preserve the lead's immutable creator.
            createdByUserId: lead.createdByUserId,
            requestedAmount: Number(lead.requiredAmount ?? actualDisbursedAmount).toFixed(2), approvedAmount: actualDisbursedAmount!.toFixed(2),
            status: ApplicationStatus.FULLY_DISBURSED,
          });
          const disbursement = await manager.getRepository(Disbursement).save({
            businessId: await nextBusinessId(manager, 'disbursement'), applicationId: application.id,
            amount: actualDisbursedAmount!.toFixed(2), disbursedAt: data.disbursedAt ?? new Date(), status: DisbursementStatus.FULLY_DISBURSED,
          });
          await manager.getRepository(AuditLog).save([
            { userId: req.auth?.id, action: AuditAction.CREATE, module: 'applications', entityType: 'LoanApplication', entityId: application.id, newValue: { source: 'lead_follow_up', leadId: lead.id, status: application.status } },
            { userId: req.auth?.id, action: AuditAction.CREATE, module: 'applications', entityType: 'Disbursement', entityId: disbursement.id, newValue: { source: 'lead_follow_up', amount: disbursement.amount, status: disbursement.status } },
          ]);
        }
      }
      await manager.getRepository(AuditLog).save({ userId: req.auth?.id, action: AuditAction.STATUS_CHANGE, module: 'leads', entityType: 'Lead', entityId: lead.id, newValue: { followUpType: { from: previous.followUpType ?? null, to: data.followUpType }, currentStatus: { from: previous.currentStatus ?? null, to: data.currentStatus } } });
    });
    res.json({
      success: true,
      message: "Lead follow-up updated successfully",
      data: { leadId: lead.id, ...data },
    });
  } catch (error) {
    next(error);
  }
};
export const assignLead: RequestHandler = async (req, res, next) => {
  try {
    const assignedToId = z
      .object({ assignedToId: z.string().uuid() })
      .parse(req.body).assignedToId;
    const lead = await AppDataSource.getRepository(Lead).findOneBy({
      id: String(req.params.id),
    });
    if (!lead) throw new AppError(404, "Lead not found");
    await validateReferences({
      ...lead,
      assignedToId,
      requiredAmount: Number(lead.requiredAmount),
    } as z.infer<typeof leadInput>);
    lead.assignedToId = assignedToId;
    lead.status = LeadStatus.ASSIGNED;
    await AppDataSource.getRepository(Lead).save(lead);
    await auditLead(req.auth?.id, AuditAction.ASSIGN, lead.id, {
      assignedToId,
      status: lead.status,
    });
    res.json({
      success: true,
      message: "Lead assigned successfully",
      data: lead,
    });
  } catch (e) {
    next(e);
  }
};
export const updateLeadStatus: RequestHandler = async (req, res, next) => {
  try {
    const status = z
      .object({ status: z.nativeEnum(LeadStatus) })
      .parse(req.body).status;
    const lead = await AppDataSource.getRepository(Lead).findOneBy({
      id: String(req.params.id),
    });
    if (!lead) throw new AppError(404, "Lead not found");
    lead.status = status;
    await AppDataSource.getRepository(Lead).save(lead);
    await auditLead(req.auth?.id, AuditAction.STATUS_CHANGE, lead.id, {
      status,
    });
    res.json({
      success: true,
      message: "Lead status updated successfully",
      data: lead,
    });
  } catch (e) {
    next(e);
  }
};
export const referenceData: RequestHandler = async (req, res, next) => {
  try {
    const leadId = z.string().uuid().optional().parse(req.query.leadId);
    const customersQuery = AppDataSource.getRepository(Customer)
      .createQueryBuilder("customer")
      .select([
        "customer.id",
        "customer.businessId",
        "customer.fullName",
        "customer.mobile",
      ])
      .orderBy("customer.fullName", "ASC");
    onlyCrmCustomers(customersQuery);
    scopeCustomers(customersQuery, req.auth);
    const leadsQuery = AppDataSource.getRepository(Lead)
      .createQueryBuilder("lead")
      .leftJoin("lead.customer", "customer")
      .select([
        "lead.id",
        "lead.businessId",
        "lead.customerId",
        "lead.productId",
        "lead.requiredAmount",
      ]);
    scopeLeads(leadsQuery, req.auth);
    const [scopedCustomers, leads] = await Promise.all([
      customersQuery.getMany(),
      leadsQuery.getMany(),
    ]);
    let customers = scopedCustomers;
    if (leadId) {
      const linkedLead = await requireAccessibleLead(leadId, req.auth);
      if (!linkedLead)
        throw new AppError(403, "You do not have access to this lead");
      if (
        !customers.some((customer) => customer.id === linkedLead.customerId) &&
        req.auth?.email.toLowerCase() !== "pankaj.kumawat@kuvikloans.com"
      ) {
        const linkedCustomer = await AppDataSource.getRepository(
          Customer,
        ).findOne({
          where: { id: linkedLead.customerId },
          select: ["id", "businessId", "fullName", "mobile"],
        });
        if (linkedCustomer) customers = [...customers, linkedCustomer];
      }
    }
    const users = await AppDataSource.getRepository(User).find({
      where: { status: RecordStatus.ACTIVE },
      select: ["id", "firstName", "lastName", "email"],
    });
    const visibleUsers =
      req.auth?.email.toLowerCase() === "pankaj.kumawat@kuvikloans.com"
        ? users.filter((user) =>
            PANKAJ_VISIBLE_EMPLOYEE_EMAILS.includes(user.email.toLowerCase()),
          )
        : users;
    res.json({
      success: true,
      data: {
        customers,
        leads,
        users: visibleUsers,
        products: await AppDataSource.getRepository(LoanProduct).find({
          where: { status: RecordStatus.ACTIVE },
          order: { name: "ASC" },
        }),
        leadSources: await AppDataSource.getRepository(LeadSource).find({
          where: { status: RecordStatus.ACTIVE },
          order: { name: "ASC" },
        }),
        campaigns: await AppDataSource.getRepository(Campaign).find({
          order: { name: "ASC" },
        }),
      },
    });
  } catch (error) {
    next(error);
  }
};
