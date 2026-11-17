import type { RequestHandler } from 'express';
import { z } from 'zod';
import { AppDataSource } from '../config/data-source';
import { Branch, Role, User } from '../entities/access.entities';
import { CustomerActivity, CustomerDocument, CustomerNote } from '../entities/customer-management.entities';
import { Campaign, Customer, CustomerEnquiryKey, Lead, LeadSource, LoanProduct } from '../entities/crm.entities';
import { Disbursement, LoanApplication } from '../entities/lifecycle.entities';
import { AuditLog, FollowUp, Task } from '../entities/work-finance.entities';
import { ApplicationStatus, AuditAction, CustomerLifecycleStatus, DisbursementStatus, LeadStatus, RecordStatus } from '../constants/enums';
import { AppError } from '../middleware/error-handler';
import { nextBusinessId } from '../services/business-id.service';
import { normalizeFinancialProfile } from '../services/customer-profile.service';
import { decryptField, encryptField, maskSensitive } from '../utils/field-crypto';
import { CUSTOMER_FOLLOW_UP_STATUSES, CUSTOMER_LOAN_TYPES, customerCreateInput, customerInput, customerUpdateInput } from '../validation/customer.validation';
import { notifyAuditViewersSafely, ownershipPeople, requireAccessibleCustomer, scopeCustomers } from '../services/customer-ownership.service';
import { isPankaj, PANKAJ_VISIBLE_EMPLOYEE_EMAILS, scopeLeads } from '../services/ownership-scope';
import { queueWhatsAppEvent } from '../services/whatsapp-notification.service';
import { FULLY_DISBURSEMENT_FILTER, resolveCustomerStatusFilter } from '../utils/customer-status-filter';

const statuses = Object.values(CustomerLifecycleStatus);
const customerListStatuses = [...statuses, FULLY_DISBURSEMENT_FILTER] as unknown as [string, ...string[]];
const customerCurrentStatuses = [...new Set(Object.values(CUSTOMER_FOLLOW_UP_STATUSES).flat())] as [string, ...string[]];
const normalizeMobile = (value: string) => value.replace(/\D/g, '');
const decimal = (value?: number) => value === undefined ? undefined : value.toFixed(2);

function safeCustomer(customer: Customer) {
  let pan: string | null = null;
  if (customer.panEncrypted) { try { pan = maskSensitive(decryptField(customer.panEncrypted)); } catch { pan = null; } }
  return { ...customer, preferredLoanType: customer.preferredLoanType ?? customer.preferredProduct?.name, pan, panEncrypted: undefined, aadhaar: customer.aadhaarLastFour ? `XXXX XXXX ${customer.aadhaarLastFour}` : null };
}
async function audit(userId: string | undefined, action: AuditAction, customerId: string, changed: Record<string, unknown>, previous?: Record<string, unknown>) { const savedAudit = await AppDataSource.getRepository(AuditLog).save({ userId, action, module: 'customers', entityType: 'Customer', entityId: customerId, oldValue: previous, newValue: changed }); if (!userId) return; const customer = await AppDataSource.getRepository(Customer).findOneBy({ id: customerId }); if (!customer) return; const label = action === AuditAction.CREATE ? 'Created' : action === AuditAction.ASSIGN ? 'Assigned/Reassigned' : action === AuditAction.STATUS_CHANGE ? 'Status Changed' : action === AuditAction.UPDATE ? 'Updated' : action; await AppDataSource.transaction(manager => queueWhatsAppEvent(manager, { module: 'Customer', entityId: customerId, action: label, performedById: userId, customerName: customer.fullName, audit: savedAudit, details: { ...(previous ? { 'Old Value → New Value': `${JSON.stringify(previous)} → ${JSON.stringify(changed)}` } : {}), ...changed } })); }
async function activity(customerId: string, type: string, description: string, createdById?: string, isSystem = true) { await AppDataSource.getRepository(CustomerActivity).save({ customerId, type, description, createdById, isSystem }); }
async function validateAssignment(branchId?: string, userId?: string) { if (!userId) return; if (!branchId) throw new AppError(400, 'A branch is required when assigning an employee'); const user = await AppDataSource.getRepository(User).findOneBy({ id: userId }); if (!user || user.status !== RecordStatus.ACTIVE || user.branchId !== branchId) throw new AppError(400, 'Assigned employee must be active and belong to the selected branch'); }
async function duplicateCheck(mobile: string, email?: string, excludeId?: string) { const repo = AppDataSource.getRepository(Customer); const mobileQuery = repo.createQueryBuilder('customer').where("REPLACE(REPLACE(REPLACE(customer.mobile, '-', ''), ' ', ''), '+', '') = :mobile", { mobile: normalizeMobile(mobile) }).andWhere('customer.lifecycle_status != :inactive', { inactive: CustomerLifecycleStatus.INACTIVE }).andWhere('customer.deleted_at IS NULL'); if (excludeId) mobileQuery.andWhere('customer.id != :excludeId', { excludeId }); if (await mobileQuery.getOne()) throw new AppError(409, 'A customer with this mobile number already exists'); if (email) { const emailQuery = repo.createQueryBuilder('customer').where('LOWER(customer.email) = :email', { email: email.toLowerCase() }).andWhere('customer.lifecycle_status != :inactive', { inactive: CustomerLifecycleStatus.INACTIVE }).andWhere('customer.deleted_at IS NULL'); if (excludeId) emailQuery.andWhere('customer.id != :excludeId', { excludeId }); if (await emailQuery.getOne()) throw new AppError(409, 'A customer with this email already exists'); } }
const DUPLICATE_ENQUIRY_MESSAGE = 'This customer already has an enquiry for this product.';
async function hasDuplicateEnquiry(mobile: string, productKey: string, excludeId?: string) {
  const query = AppDataSource.getRepository(Customer).createQueryBuilder('customer')
    .where("REGEXP_REPLACE(customer.mobile, '[^0-9]', '') = :mobile", { mobile: normalizeMobile(mobile) })
    .andWhere('COALESCE(customer.preferred_loan_type, customer.preferred_product_id) = :productKey', { productKey });
  if (excludeId) query.andWhere('customer.id != :excludeId', { excludeId });
  return query.getExists();
}
export const checkDuplicateEnquiry: RequestHandler = async (req, res, next) => {
  try {
    const { mobile, productKey } = z.object({ mobile: z.string().regex(/^\d{10}$/), productKey: z.enum(CUSTOMER_LOAN_TYPES) }).parse(req.query);
    res.json({ success: true, data: { duplicate: await hasDuplicateEnquiry(mobile, productKey) } });
  } catch (error) { next(error); }
};
async function validateIntakeReferences(data: { preferredProductId?: string | null; preferredLoanType?: typeof CUSTOMER_LOAN_TYPES[number]; sourceId?: string; campaignId?: string; loanPurpose?: string }, userId?: string) {
  const [product, source, campaign, owner] = await Promise.all([
    data.preferredProductId ? AppDataSource.getRepository(LoanProduct).findOneBy({ id: data.preferredProductId, status: RecordStatus.ACTIVE }) : undefined,
    data.sourceId ? AppDataSource.getRepository(LeadSource).findOneBy({ id: data.sourceId, status: RecordStatus.ACTIVE }) : undefined,
    data.campaignId ? AppDataSource.getRepository(Campaign).findOneBy({ id: data.campaignId }) : undefined,
    userId ? AppDataSource.getRepository(User).findOneBy({ id: userId }) : undefined,
  ]);
  if (data.preferredProductId && !product) throw new AppError(400, 'Loan product must be active');
  if (data.preferredLoanType === 'Other' && !data.loanPurpose?.trim()) throw new AppError(400, 'Enter the custom loan type');
  if (data.preferredLoanType && product && product.name !== data.preferredLoanType) throw new AppError(400, 'Loan product does not match the selected customer loan type');
  if (data.sourceId && !source) throw new AppError(400, 'Lead source must be active');
  if (data.campaignId && !campaign) throw new AppError(400, 'Campaign not found');
  if (userId && (!owner || owner.status !== RecordStatus.ACTIVE)) throw new AppError(403, 'The authenticated lead owner must be active');
}
const leadSyncFields = ['preferredProductId', 'preferredLoanType', 'requestedLoanAmount', 'remark'];

/** Applies the same scoped-view policy to detail and nested Customer routes. */
export const ensureCustomerAccess: RequestHandler = async (req, _res, next) => {
  try {
    const customer = await requireAccessibleCustomer(String(req.params.id), req.auth);
    if (!customer) {
      const exists = await AppDataSource.getRepository(Customer).existsBy({ id: String(req.params.id) });
      throw new AppError(exists ? 403 : 404, exists ? 'You do not have access to this customer' : 'Customer not found');
    }
    next();
  } catch (error) { next(error); }
};

export const customerOwnership: RequestHandler = async (req, res, next) => {
  try {
    const customer = await requireAccessibleCustomer(String(req.params.id), req.auth);
    if (!customer) throw new AppError(404, 'Customer not found');
    const [people, assignment] = await Promise.all([
      ownershipPeople([customer.createdByUserId, customer.assignedRmId]),
      AppDataSource.getRepository(AuditLog).findOne({ where: { module: 'customers', entityType: 'Customer', entityId: customer.id, action: AuditAction.ASSIGN }, order: { createdAt: 'DESC' } }),
    ]);
    res.json({ success: true, data: {
      createdBy: customer.createdByUserId ? people.get(customer.createdByUserId) ?? null : null,
      assignedTo: customer.assignedRmId ? people.get(customer.assignedRmId) ?? null : null,
      assignedAt: assignment?.createdAt ?? null,
      lifecycleStatus: customer.lifecycleStatus,
      createdAt: customer.createdAt,
    } });
  } catch (error) { next(error); }
};

export const customerAuditHistory: RequestHandler = async (req, res, next) => {
  try {
    const customerId = String(req.params.id);
    const records = await AppDataSource.getRepository(AuditLog).find({ where: { module: 'customers', entityType: 'Customer', entityId: customerId }, order: { createdAt: 'DESC' } });
    const people = await ownershipPeople(records.map(record => record.userId));
    res.json({ success: true, data: records.map(record => ({ id: record.id, action: record.action, createdAt: record.createdAt, performedBy: record.userId ? people.get(record.userId) ?? null : null, oldValue: record.oldValue, newValue: record.newValue })) });
  } catch (error) { next(error); }
};

export const listCustomers: RequestHandler = async (req, res, next) => {
  try {
    const query = z.object({
      page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20), search: z.string().optional(),
      lifecycleStatus: z.enum(customerListStatuses).optional(), status: z.enum(customerListStatuses).optional(), currentStatus: z.enum(customerCurrentStatuses).optional(), city: z.string().optional(),
      assignedRmId: z.string().uuid().optional(), assignedToUserId: z.string().uuid().optional(), assignedToRole: z.string().max(120).optional(), employeeUserId: z.string().uuid().optional(),
      createdByUserId: z.string().uuid().optional(), createdByRole: z.string().max(120).optional(), sourceId: z.string().uuid().optional(), loanTypeId: z.string().uuid().optional(),
      createdFrom: z.string().date().optional(), createdTo: z.string().date().optional(), minAmount: z.coerce.number().nonnegative().optional(), maxAmount: z.coerce.number().nonnegative().optional(),
    }).superRefine((value, context) => {
      if (value.lifecycleStatus && value.status && value.lifecycleStatus !== value.status) context.addIssue({ code: z.ZodIssueCode.custom, message: 'Conflicting status filters' });
      if (value.currentStatus && (value.lifecycleStatus || value.status)) context.addIssue({ code: z.ZodIssueCode.custom, message: 'Conflicting status filters' });
      if (value.assignedRmId && value.assignedToUserId && value.assignedRmId !== value.assignedToUserId) context.addIssue({ code: z.ZodIssueCode.custom, message: 'Conflicting assignee filters' });
    }).parse(req.query);
    const qb = AppDataSource.getRepository(Customer).createQueryBuilder('customer')
      .leftJoinAndSelect('customer.createdBy', 'createdBy').leftJoinAndSelect('customer.assignedRm', 'assignedRm')
      .leftJoinAndSelect('customer.branch', 'branch').leftJoinAndSelect('customer.source', 'source');
    scopeCustomers(qb, req.auth);
    if (query.search) qb.andWhere('(customer.full_name LIKE :search OR customer.business_id LIKE :search OR customer.mobile LIKE :search OR customer.email LIKE :search)', { search: `%${query.search}%` });
    const statusFilter = resolveCustomerStatusFilter(query.lifecycleStatus ?? query.status, query.currentStatus);
    if (statusFilter) qb.andWhere(`${statusFilter.field} = :statusValue`, { statusValue: statusFilter.value });
    if (query.city) qb.andWhere('customer.city = :city', { city: query.city });
    if (query.assignedRmId ?? query.assignedToUserId) qb.andWhere('customer.assigned_rm_id = :assignedRmId', { assignedRmId: query.assignedRmId ?? query.assignedToUserId });
    if (query.createdByUserId) qb.andWhere('customer.created_by_user_id = :createdByUserId', { createdByUserId: query.createdByUserId });
    if (query.employeeUserId) qb.andWhere('(customer.created_by_user_id = :employeeUserId OR customer.assigned_rm_id = :employeeUserId)', { employeeUserId: query.employeeUserId });
    if (query.sourceId) qb.andWhere('customer.source_id = :sourceId', { sourceId: query.sourceId });
    if (query.loanTypeId) qb.andWhere('customer.preferred_product_id = :loanTypeId', { loanTypeId: query.loanTypeId });
    if (query.createdByRole) qb.innerJoin('user_roles', 'creatorMembership', 'creatorMembership.user_id = customer.created_by_user_id').innerJoin('roles', 'creatorRole', 'creatorRole.id = creatorMembership.role_id AND creatorRole.name = :createdByRole', { createdByRole: query.createdByRole });
    if (query.assignedToRole) qb.innerJoin('user_roles', 'assigneeMembership', 'assigneeMembership.user_id = customer.assigned_rm_id').innerJoin('roles', 'assigneeRole', 'assigneeRole.id = assigneeMembership.role_id AND assigneeRole.name = :assignedToRole', { assignedToRole: query.assignedToRole });
    if (query.createdFrom) qb.andWhere('customer.created_at >= :createdFrom', { createdFrom: query.createdFrom });
    if (query.createdTo) qb.andWhere('customer.created_at < DATE_ADD(:createdTo, INTERVAL 1 DAY)', { createdTo: query.createdTo });
    if (query.minAmount !== undefined) qb.andWhere('customer.requested_loan_amount >= :minAmount', { minAmount: query.minAmount });
    if (query.maxAmount !== undefined) qb.andWhere('customer.requested_loan_amount <= :maxAmount', { maxAmount: query.maxAmount });
    const [data, total] = await qb.distinct(true).orderBy('customer.createdAt', 'DESC').skip((query.page - 1) * query.limit).take(query.limit).getManyAndCount();
    const people = await ownershipPeople(data.flatMap(customer => [customer.createdByUserId, customer.assignedRmId]));
    res.json({ success: true, data: data.map(customer => ({ ...safeCustomer(customer), ownership: { createdBy: customer.createdByUserId ? people.get(customer.createdByUserId) ?? null : null, assignedTo: customer.assignedRmId ? people.get(customer.assignedRmId) ?? null : null } })), pagination: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) } });
  } catch (error) { next(error); }
};
export const customerStats: RequestHandler = async (req, res, next) => { try { const query = AppDataSource.getRepository(Customer).createQueryBuilder('customer').select('customer.lifecycle_status', 'status').addSelect('COUNT(*)', 'count').groupBy('customer.lifecycle_status'); scopeCustomers(query, req.auth); const rows = await query.getRawMany<{ status: CustomerLifecycleStatus; count: string }>(); const count = (status: CustomerLifecycleStatus) => Number(rows.find(row => row.status === status)?.count ?? 0); res.json({ success: true, data: { total: rows.reduce((sum, row) => sum + Number(row.count), 0), active: count(CustomerLifecycleStatus.ACTIVE), new: count(CustomerLifecycleStatus.NEW), loanProcessing: count(CustomerLifecycleStatus.LOAN_PROCESSING), loanDisbursed: count(CustomerLifecycleStatus.LOAN_DISBURSED), loanCompleted: count(CustomerLifecycleStatus.LOAN_COMPLETED) } }); } catch (error) { next(error); } };
export const createCustomer: RequestHandler = async (req, res, next) => {
  try {
    const data = customerCreateInput.parse(req.body);
    if (data.intakeLeadId !== undefined) throw new AppError(400, 'Intake lead is generated by the server');
    if (data.assignedRmId && !req.auth?.permissions.includes('customers.assign')) throw new AppError(403, 'You do not have permission to assign a customer');
    await validateAssignment(data.branchId, data.assignedRmId);
    const matchingProduct = await AppDataSource.getRepository(LoanProduct).findOneBy({ name: data.preferredLoanType, status: RecordStatus.ACTIVE });
    const preferredProductId = data.preferredProductId ?? matchingProduct?.id;
    if (await hasDuplicateEnquiry(data.mobile, data.preferredLoanType)) throw new AppError(409, DUPLICATE_ENQUIRY_MESSAGE);
    await validateIntakeReferences({ ...data, preferredProductId }, req.auth?.id);
    const { pan, lifecycleStatus, remark, intakeLeadId: _ignoredIntakeLead, ...fields } = data;
    const financial = normalizeFinancialProfile(data);
    const { customer, lead } = await AppDataSource.transaction(async manager => {
      const customer = await manager.getRepository(Customer).save(manager.getRepository(Customer).create({
        ...fields, preferredProductId, ...financial, netReceipt: decimal(data.netReceipt), existingEmi: decimal(data.existingEmi), email: data.email?.toLowerCase(), panEncrypted: encryptField(pan) ?? undefined,
        requestedLoanAmount: decimal(data.requestedLoanAmount),
        lifecycleStatus: (lifecycleStatus as CustomerLifecycleStatus | undefined) ?? CustomerLifecycleStatus.ASSIGNED, createdByUserId: req.auth?.id,
        businessId: await nextBusinessId(manager, 'customer'),
      }));
      await manager.getRepository(CustomerEnquiryKey).save(manager.getRepository(CustomerEnquiryKey).create({
        customerId: customer.id,
        normalizedMobile: normalizeMobile(customer.mobile),
        productKey: data.preferredLoanType,
      }));
      const lead = await manager.getRepository(Lead).save(manager.getRepository(Lead).create({
        businessId: await nextBusinessId(manager, 'lead'), customerId: customer.id, productId: preferredProductId, createdByUserId: req.auth?.id, assignedToId: req.auth?.id,
        status: LeadStatus.ASSIGNED, requiredAmount: decimal(data.requestedLoanAmount),
        snapshot: remark?.trim() ? { notes: remark.trim() } : undefined,
      }));
      customer.intakeLeadId = lead.id;
      await manager.getRepository(Customer).save(customer);
      await manager.getRepository(CustomerActivity).save([
        { customerId: customer.id, type: 'CUSTOMER_CREATED', description: 'Customer profile created', createdById: req.auth?.id, isSystem: true },
        { customerId: customer.id, type: 'INTAKE_LEAD_CREATED', description: 'Customer intake lead created', createdById: req.auth?.id, isSystem: true },
      ]);
      const [customerAudit] = await manager.getRepository(AuditLog).save([
        { userId: req.auth?.id, action: AuditAction.CREATE, module: 'customers', entityType: 'Customer', entityId: customer.id, newValue: { lifecycleStatus: customer.lifecycleStatus, createdByUserId: req.auth?.id, intakeLeadId: lead.id } },
        { userId: req.auth?.id, action: AuditAction.CREATE, module: 'leads', entityType: 'Lead', entityId: lead.id, newValue: { customerId: customer.id, sourceId: lead.sourceId, campaignId: lead.campaignId, productId: lead.productId, status: lead.status } },
      ]);
      await queueWhatsAppEvent(manager, { module: 'Customer', entityId: customer.id, action: 'Created', performedById: req.auth!.id, customerName: customer.fullName, audit: customerAudit, details: { Status: customer.lifecycleStatus } });
      return { customer, lead };
    });
    await notifyAuditViewersSafely('Customer created', `${customer.fullName} was created.`);
    res.status(201).json({ success: true, message: 'Customer created successfully', data: safeCustomer(customer) });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ER_DUP_ENTRY' && 'message' in error && String(error.message).includes('UQ_customers_enquiry_mobile_product')) return next(new AppError(409, DUPLICATE_ENQUIRY_MESSAGE));
    next(error);
  }
};
export const updateCustomer: RequestHandler = async (req, res, next) => {
  try {
    const data = customerUpdateInput.parse(req.body);
    if (data.assignedRmId !== undefined || data.branchId !== undefined) throw new AppError(400, 'Use the customer assignment endpoint to change assignment');
    if (data.lifecycleStatus !== undefined) throw new AppError(400, 'Use the customer status endpoint to change status');
    const customer = await requireAccessibleCustomer(String(req.params.id), req.auth);
    if (!customer) throw new AppError(404, 'Customer not found');
    if (data.mobile || data.email) await duplicateCheck(data.mobile ?? customer.mobile, data.email ?? customer.email, customer.id);
    const { pan, remark, intakeLeadId, lifecycleStatus: _ignoredLifecycle, ...fields } = data;
    const financial = normalizeFinancialProfile(data);
    const matchingProduct = data.preferredLoanType ? await AppDataSource.getRepository(LoanProduct).findOneBy({ name: data.preferredLoanType, status: RecordStatus.ACTIVE }) : undefined;
    const preferredProductId = data.preferredLoanType !== undefined ? matchingProduct?.id ?? null : data.preferredProductId;
    await validateIntakeReferences({ preferredProductId, preferredLoanType: data.preferredLoanType, loanPurpose: data.loanPurpose });
    const syncRequested = leadSyncFields.some(field => field in data);
    const saved = await AppDataSource.transaction(async manager => {
      if (!customer.intakeLeadId && syncRequested) {
        if (intakeLeadId) {
          const selected = await manager.getRepository(Lead).findOneBy({ id: intakeLeadId, customerId: customer.id });
          if (!selected) throw new AppError(400, 'Select a lead that belongs to this customer');
          customer.intakeLeadId = selected.id;
        } else {
          const related = await manager.getRepository(Lead).find({ where: { customerId: customer.id }, order: { createdAt: 'DESC' }, take: 2 });
          if (related.length === 1) customer.intakeLeadId = related[0].id;
          if (related.length > 1) throw new AppError(409, 'Select the existing intake lead before updating loan details');
        }
      }
      Object.assign(customer, fields, financial, {
        ...(data.preferredLoanType !== undefined ? { preferredProductId: preferredProductId ?? null } : {}),
        ...(data.netReceipt !== undefined ? { netReceipt: decimal(data.netReceipt) } : {}),
        ...(data.existingEmi !== undefined ? { existingEmi: decimal(data.existingEmi) } : {}),
        email: data.email?.toLowerCase() ?? customer.email,
        ...(pan ? { panEncrypted: encryptField(pan) ?? undefined } : {}),
        ...(data.requestedLoanAmount !== undefined ? { requestedLoanAmount: decimal(data.requestedLoanAmount) } : {}),
      });
      await manager.getRepository(Customer).save(customer);
      let lead: Lead | null = null;
      if (customer.intakeLeadId && syncRequested) {
        lead = await manager.getRepository(Lead).findOneBy({ id: customer.intakeLeadId, customerId: customer.id });
        if (!lead) throw new AppError(409, 'The linked intake lead is unavailable');
        if (data.preferredLoanType !== undefined || data.preferredProductId !== undefined) lead.productId = preferredProductId ?? null;
        if (data.requestedLoanAmount !== undefined) lead.requiredAmount = decimal(data.requestedLoanAmount);
        if (remark !== undefined) lead.snapshot = { ...(lead.snapshot ?? {}), ...(remark.trim() ? { notes: remark.trim() } : { notes: '' }) };
        await manager.getRepository(Lead).save(lead);
      }
      return { customer, lead };
    });
    const changedFields = Object.keys(data).filter(key => !['pan', 'aadhaarLastFour'].includes(key));
    await activity(customer.id, 'CUSTOMER_UPDATED', 'Customer profile updated', req.auth?.id);
    await audit(req.auth?.id, AuditAction.UPDATE, customer.id, { changedFields });
    if (saved.lead) await AppDataSource.getRepository(AuditLog).save({ userId: req.auth?.id, action: AuditAction.UPDATE, module: 'leads', entityType: 'Lead', entityId: saved.lead.id, newValue: { changedFields: leadSyncFields.filter(field => field in data) } });
    res.json({ success: true, message: 'Customer updated successfully', data: safeCustomer(saved.customer) });
  } catch (error) { next(error); }
};
export const deactivateCustomer: RequestHandler = async (req, res, next) => { try { const customer = await requireAccessibleCustomer(String(req.params.id), req.auth); if (!customer) throw new AppError(404, 'Customer not found'); const previousStatus = customer.lifecycleStatus; customer.lifecycleStatus = CustomerLifecycleStatus.INACTIVE; await AppDataSource.getRepository(Customer).save(customer); await activity(customer.id, 'CUSTOMER_DEACTIVATED', 'Customer deactivated', req.auth?.id); await audit(req.auth?.id, AuditAction.DELETE, customer.id, { lifecycleStatus: CustomerLifecycleStatus.INACTIVE }, { lifecycleStatus: previousStatus }); await notifyAuditViewersSafely('Customer deactivated', `${customer.fullName} was deactivated.`); res.json({ success: true, message: 'Customer deactivated successfully' }); } catch (error) { next(error); } };

const safeDocument = (association: CustomerDocument) => ({ id: association.id, documentType: association.documentType, verificationStatus: association.verificationStatus, rejectionReason: association.rejectionReason, createdAt: association.createdAt, document: association.document ? { id: association.document.id, businessId: association.document.businessId, originalFileName: association.document.originalFileName, mimeType: association.document.mimeType, sizeBytes: association.document.sizeBytes, status: association.document.status, versionNumber: association.document.versionNumber, createdAt: association.document.createdAt } : undefined });
export const getCustomer: RequestHandler = async (req, res, next) => { try { const id = String(req.params.id); const customer = await AppDataSource.getRepository(Customer).findOne({ where: { id }, relations: ['assignedRm', 'branch', 'source', 'campaign', 'preferredProduct', ...(isPankaj(req.auth) ? [] : ['intakeLead'])] }); if (!customer) throw new AppError(404, 'Customer not found'); if (req.auth?.id) await AppDataSource.getRepository(AuditLog).save({ userId: req.auth.id, action: AuditAction.VIEW, module: 'customers', entityType: 'Customer', entityId: id }); const loans = isPankaj(req.auth) ? [] : await AppDataSource.getRepository(LoanApplication).find({ where: { customerId: id }, relations: ['product', 'lender'], order: { createdAt: 'DESC' } }); const leadsQuery = AppDataSource.getRepository(Lead).createQueryBuilder('lead').leftJoinAndSelect('lead.source', 'source').leftJoinAndSelect('lead.campaign', 'campaign').leftJoinAndSelect('lead.product', 'product').leftJoinAndSelect('lead.assignedTo', 'assignedTo').leftJoin('lead.customer', 'customer').where('lead.customer_id = :id', { id }); scopeLeads(leadsQuery, req.auth); const leadsPromise = leadsQuery.orderBy('lead.createdAt', 'DESC').getMany(); const [leads, documents, tasks, followUps, activities, notes] = await Promise.all([leadsPromise, AppDataSource.getRepository(CustomerDocument).find({ where: { customerId: id }, relations: ['document'], order: { createdAt: 'DESC' } }), AppDataSource.getRepository(Task).find({ where: { customerId: id }, relations: ['assignedTo'], order: { createdAt: 'DESC' } }), AppDataSource.getRepository(FollowUp).find({ where: { customerId: id }, order: { scheduledAt: 'DESC' } }), AppDataSource.getRepository(CustomerActivity).find({ where: { customerId: id }, relations: ['createdBy'], order: { createdAt: 'DESC' } }), AppDataSource.getRepository(CustomerNote).find({ where: { customerId: id }, relations: ['createdBy'], order: { createdAt: 'DESC' } })]); const disbursements = loans.length ? await AppDataSource.getRepository(Disbursement).createQueryBuilder('disbursement').where('disbursement.application_id IN (:...ids)', { ids: loans.map(loan => loan.id) }).andWhere('disbursement.status IN (:...statuses)', { statuses: [DisbursementStatus.PART_DISBURSED, DisbursementStatus.FULLY_DISBURSED] }).getMany() : []; const active = loans.filter(loan => ![ApplicationStatus.DRAFT, ApplicationStatus.REJECTED, ApplicationStatus.WITHDRAWN, ApplicationStatus.CLOSED].includes(loan.status)); const approvedStatuses = [ApplicationStatus.SANCTIONED, ApplicationStatus.DOCUMENTATION, ApplicationStatus.DISBURSEMENT_PENDING, ApplicationStatus.PART_DISBURSED, ApplicationStatus.FULLY_DISBURSED, ApplicationStatus.CLOSED]; const loanSummary = { totalLoans: loans.length, activeLoans: active.length, completedLoans: loans.filter(loan => loan.status === ApplicationStatus.CLOSED).length, requestedAmount: loans.filter(loan => loan.status !== ApplicationStatus.WITHDRAWN).reduce((sum, loan) => sum + Number(loan.requestedAmount), 0), approvedAmount: loans.filter(loan => approvedStatuses.includes(loan.status)).reduce((sum, loan) => sum + Number(loan.approvedAmount ?? 0), 0), rejectedAmount: loans.filter(loan => loan.status === ApplicationStatus.REJECTED).reduce((sum, loan) => sum + Number(loan.requestedAmount), 0), rejectedLoans: loans.filter(loan => loan.status === ApplicationStatus.REJECTED).length, disbursedAmount: disbursements.reduce((sum, item) => sum + Number(item.amount), 0) }; res.json({ success: true, data: { customer: safeCustomer(customer), loanSummary, loans, leads, documents: documents.map(safeDocument), tasks, followUps, activities, notes } }); } catch (error) { next(error); } };
export const listCustomerLoans: RequestHandler = async (req, res, next) => { try { const customerId = String(req.params.id); if (!await AppDataSource.getRepository(Customer).existsBy({ id: customerId })) throw new AppError(404, 'Customer not found'); const loans = await AppDataSource.getRepository(LoanApplication).find({ where: { customerId }, relations: ['product', 'lender'], order: { createdAt: 'DESC' } }); res.json({ success: true, data: loans }); } catch (error) { next(error); } };
export const listActivities: RequestHandler = async (req, res, next) => { try { const data = await AppDataSource.getRepository(CustomerActivity).find({ where: { customerId: String(req.params.id) }, relations: ['createdBy'], order: { createdAt: 'DESC' } }); res.json({ success: true, data }); } catch (error) { next(error); } };
export const addActivity: RequestHandler = async (req, res, next) => { try { const data = z.object({ type: z.enum(['CALL', 'WHATSAPP', 'EMAIL', 'MEETING', 'NOTE']), description: z.string().min(2).max(2000) }).parse(req.body); const customerId = String(req.params.id); if (!await AppDataSource.getRepository(Customer).existsBy({ id: customerId })) throw new AppError(404, 'Customer not found'); const record = await AppDataSource.getRepository(CustomerActivity).save({ customerId, ...data, createdById: req.auth?.id, isSystem: false }); res.status(201).json({ success: true, data: record }); } catch (error) { next(error); } };
export const listNotes: RequestHandler = async (req, res, next) => { try { const data = await AppDataSource.getRepository(CustomerNote).find({ where: { customerId: String(req.params.id) }, relations: ['createdBy'], order: { createdAt: 'DESC' } }); res.json({ success: true, data }); } catch (error) { next(error); } };
export const addNote: RequestHandler = async (req, res, next) => { try { const note = z.object({ note: z.string().min(2).max(5000) }).parse(req.body).note; const customerId = String(req.params.id); if (!await AppDataSource.getRepository(Customer).existsBy({ id: customerId })) throw new AppError(404, 'Customer not found'); const record = await AppDataSource.getRepository(CustomerNote).save({ customerId, note, createdById: req.auth?.id }); await activity(customerId, 'NOTE', 'Internal note added', req.auth?.id, false); res.status(201).json({ success: true, data: record }); } catch (error) { next(error); } };
export const listDocuments: RequestHandler = async (req, res, next) => { try { const data = await AppDataSource.getRepository(CustomerDocument).find({ where: { customerId: String(req.params.id) }, relations: ['document'], order: { createdAt: 'DESC' } }); res.json({ success: true, data: data.map(safeDocument) }); } catch (error) { next(error); } };
export const setLifecycleStatus: RequestHandler = async (req, res, next) => { try { const lifecycleStatus = z.object({ lifecycleStatus: z.enum(statuses as [string, ...string[]]) }).parse(req.body).lifecycleStatus as CustomerLifecycleStatus; const customer = await requireAccessibleCustomer(String(req.params.id), req.auth); if (!customer) throw new AppError(404, 'Customer not found'); const previousStatus = customer.lifecycleStatus; if (previousStatus === lifecycleStatus) return res.json({ success: true, data: safeCustomer(customer) }); customer.lifecycleStatus = lifecycleStatus; await AppDataSource.getRepository(Customer).save(customer); await activity(customer.id, 'STATUS_CHANGED', `Customer lifecycle changed from ${previousStatus} to ${lifecycleStatus}`, req.auth?.id); await audit(req.auth?.id, AuditAction.STATUS_CHANGE, customer.id, { lifecycleStatus }, { lifecycleStatus: previousStatus }); await notifyAuditViewersSafely('Customer status changed', `${customer.fullName} status changed from ${previousStatus} to ${lifecycleStatus}.`); res.json({ success: true, data: safeCustomer(customer) }); } catch (error) { next(error); } };
export const assignCustomer: RequestHandler = async (req, res, next) => { try { const { branchId, assignedRmId } = z.object({ branchId: z.string().uuid(), assignedRmId: z.string().uuid() }).parse(req.body); await validateAssignment(branchId, assignedRmId); const customer = await requireAccessibleCustomer(String(req.params.id), req.auth); if (!customer) throw new AppError(404, 'Customer not found'); const previous = { branchId: customer.branchId, assignedRmId: customer.assignedRmId }; customer.branchId = branchId; customer.assignedRmId = assignedRmId; await AppDataSource.getRepository(Customer).save(customer); await activity(customer.id, previous.assignedRmId ? 'REASSIGNED' : 'ASSIGNED', 'Customer assignment updated', req.auth?.id); await audit(req.auth?.id, AuditAction.ASSIGN, customer.id, { branchId, assignedRmId }, previous); await notifyAuditViewersSafely(previous.assignedRmId ? 'Customer reassigned' : 'Customer assigned', `${customer.fullName} assignment was updated.`); res.json({ success: true, data: safeCustomer(customer) }); } catch (error) { next(error); } };
export const customerReferenceData: RequestHandler = async (req, res, next) => {
  try {
    const users = await AppDataSource.getRepository(User).find({ where: { status: RecordStatus.ACTIVE }, select: ['id', 'firstName', 'lastName', 'email', 'branchId'] });
    res.json({ success: true, data: {
      branches: await AppDataSource.getRepository(Branch).find({ where: { status: RecordStatus.ACTIVE } }),
      users: isPankaj(req.auth) ? users.filter(user => PANKAJ_VISIBLE_EMPLOYEE_EMAILS.includes(user.email.toLowerCase())) : users,
      roles: await AppDataSource.getRepository(Role).find({ where: { status: RecordStatus.ACTIVE }, select: ['id', 'name'] }),
      sources: await AppDataSource.getRepository(LeadSource).find({ where: { status: RecordStatus.ACTIVE } }),
      products: await AppDataSource.getRepository(LoanProduct).find({ where: { status: RecordStatus.ACTIVE }, order: { name: 'ASC' } }),
      campaigns: await AppDataSource.getRepository(Campaign).find({ order: { name: 'ASC' } }),
    } });
  } catch (error) { next(error); }
};
