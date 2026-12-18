import type { RequestHandler } from 'express';
import { In, type SelectQueryBuilder } from 'typeorm';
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
import type { AuthenticatedUser } from '../services/auth.service';
import { queueWhatsAppEvent } from '../services/whatsapp-notification.service';
import { FULLY_DISBURSEMENT_FILTER, resolveCustomerStatusFilter } from '../utils/customer-status-filter';
import { customerIdentityLockName } from '../utils/customer-identity-lock';
import { onlyCrmCustomers } from '../services/crm-customer-scope';
import { writeCrmExcelExport } from '../services/crm-excel-export';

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
async function acquireIdentityLocks(queryRunner: import('typeorm').QueryRunner, mobile: string, email?: string) {
  const lockNames = [customerIdentityLockName('mobile', normalizeMobile(mobile)), ...(email ? [customerIdentityLockName('email', email.trim().toLowerCase())] : [])].sort();
  const acquired: string[] = [];
  for (const name of lockNames) {
    const result = await queryRunner.query('SELECT GET_LOCK(?, 15) AS acquired', [name]);
    if (Number(result[0]?.acquired) !== 1) {
      for (const held of acquired.reverse()) await queryRunner.query('SELECT RELEASE_LOCK(?)', [held]);
      throw new AppError(503, 'Customer enquiry is being processed. Please retry shortly.');
    }
    acquired.push(name);
  }
  return async () => { for (const name of acquired.reverse()) await queryRunner.query('SELECT RELEASE_LOCK(?)', [name]); };
}
async function findCustomerByIdentity(manager: import('typeorm').EntityManager, mobile: string, email?: string) {
  const repo = manager.getRepository(Customer);
  const byMobile = await repo.createQueryBuilder('customer')
    .where("REGEXP_REPLACE(customer.mobile, '[^0-9]', '') = :mobile", { mobile: normalizeMobile(mobile) })
    .orderBy('customer.createdAt', 'DESC').addOrderBy('customer.updatedAt', 'DESC').getOne();
  if (byMobile) return byMobile;
  return email ? repo.createQueryBuilder('customer')
    .where('LOWER(TRIM(customer.email)) = :email', { email: email.trim().toLowerCase() })
    .orderBy('customer.createdAt', 'DESC').addOrderBy('customer.updatedAt', 'DESC').getOne() : null;
}
async function canReuseCustomerIdentity(customerId: string, auth?: AuthenticatedUser, manager: import('typeorm').EntityManager = AppDataSource.manager) {
  if (!auth) return false;
  if (!isPankaj(auth) && (auth.permissions.includes('customers.view_all') || auth.roles.some(role => ['super_admin', 'master_admin'].includes(role)))) return true;
  const isManager = auth.roles.some(role => role.includes('manager') || role === 'business_head');
  if (!isPankaj(auth) && !isManager && auth.roles.includes('sales_executive') && auth.permissions.includes('customers.create')) return true;
  const query = manager.getRepository(Customer).createQueryBuilder('customer').where('customer.id = :customerId', { customerId });
  scopeCustomers(query, auth);
  return query.getExists();
}
async function findRelatedCustomerIds(manager: import('typeorm').EntityManager, customer: Pick<Customer, 'mobile' | 'email'>) {
  const mobile = normalizeMobile(customer.mobile);
  const email = customer.email?.trim().toLowerCase();
  const query = manager.getRepository(Customer).createQueryBuilder('relatedCustomer')
    .select('relatedCustomer.id', 'id')
    .where('relatedCustomer.deleted_at IS NULL')
    .andWhere('(REGEXP_REPLACE(relatedCustomer.mobile, \'[^0-9]\', \'\') = :mobile OR (:email IS NOT NULL AND LOWER(TRIM(relatedCustomer.email)) = :email))', { mobile, email: email || null });
  const rows = await query.getRawMany<{ id: string }>();
  return [...new Set(rows.map(row => row.id))];
}
function groupCustomerIdentities(query: SelectQueryBuilder<Customer>, auth?: AuthenticatedUser) {
  let duplicateVisibility = '';
  const duplicateParams: Record<string, unknown> = {};
  if (isPankaj(auth)) {
    duplicateVisibility = `AND (duplicateCustomer.created_by_user_id = :duplicatePankajId OR duplicateCustomer.assigned_rm_id = :duplicatePankajId OR EXISTS (SELECT 1 FROM users duplicateOwner WHERE duplicateOwner.deleted_at IS NULL AND LOWER(duplicateOwner.email) IN (:...duplicateVisibleOwners) AND duplicateOwner.id IN (duplicateCustomer.created_by_user_id, duplicateCustomer.assigned_rm_id))) AND NOT EXISTS (SELECT 1 FROM users duplicateExcluded WHERE LOWER(duplicateExcluded.email) IN (:...duplicateExcludedOwners) AND duplicateExcluded.id IN (duplicateCustomer.created_by_user_id, duplicateCustomer.assigned_rm_id))`;
    Object.assign(duplicateParams, { duplicatePankajId: auth!.id, duplicateVisibleOwners: PANKAJ_VISIBLE_EMPLOYEE_EMAILS, duplicateExcludedOwners: ['vivekadmin@gmail.com', 'kunalreniwal@kuvikloans.com'] });
  } else if (auth && !auth.permissions.includes('customers.view_all') && !auth.roles.some(role => ['super_admin', 'master_admin'].includes(role))) {
    duplicateVisibility = `AND (duplicateCustomer.created_by_user_id = :duplicateViewerId OR duplicateCustomer.assigned_rm_id = :duplicateViewerId OR EXISTS (SELECT 1 FROM users duplicateTeamMember INNER JOIN teams duplicateTeam ON duplicateTeam.id = duplicateTeamMember.team_id AND duplicateTeam.deleted_at IS NULL WHERE duplicateTeam.manager_user_id = :duplicateViewerId AND (duplicateTeamMember.id = duplicateCustomer.created_by_user_id OR duplicateTeamMember.id = duplicateCustomer.assigned_rm_id)))`;
    duplicateParams.duplicateViewerId = auth.id;
  }
  return query.andWhere(`NOT EXISTS (SELECT 1 FROM customers duplicateCustomer WHERE duplicateCustomer.deleted_at IS NULL AND duplicateCustomer.id <> customer.id AND (REGEXP_REPLACE(duplicateCustomer.mobile, '[^0-9]', '') = REGEXP_REPLACE(customer.mobile, '[^0-9]', '') OR (NULLIF(TRIM(duplicateCustomer.email), '') IS NOT NULL AND LOWER(TRIM(duplicateCustomer.email)) = LOWER(TRIM(customer.email)))) AND (duplicateCustomer.created_at > customer.created_at OR (duplicateCustomer.created_at = customer.created_at AND duplicateCustomer.id > customer.id)) ${duplicateVisibility})`, duplicateParams);
}
function scopeCustomerList(query: SelectQueryBuilder<Customer>, auth?: AuthenticatedUser) {
  if (!auth || !auth.permissions.includes('leads.view') || isPankaj(auth) || auth.permissions.includes('customers.view_all') || auth.roles.some(role => ['super_admin', 'master_admin'].includes(role))) return scopeCustomers(query, auth);
  return query.andWhere(`(customer.created_by_user_id = :viewerId OR customer.assigned_rm_id = :viewerId OR EXISTS (SELECT 1 FROM users customerTeamMember INNER JOIN teams customerTeam ON customerTeam.id = customerTeamMember.team_id AND customerTeam.deleted_at IS NULL WHERE customerTeam.manager_user_id = :viewerId AND (customerTeamMember.id = customer.created_by_user_id OR customerTeamMember.id = customer.assigned_rm_id)) OR EXISTS (SELECT 1 FROM leads visibleLead WHERE visibleLead.customer_id = customer.id AND visibleLead.deleted_at IS NULL AND (visibleLead.created_by_user_id = :viewerId OR visibleLead.assigned_to_id = :viewerId OR EXISTS (SELECT 1 FROM lead_shares visibleLeadShare WHERE visibleLeadShare.lead_id = visibleLead.id AND visibleLeadShare.deleted_at IS NULL AND (visibleLeadShare.shared_by_id = :viewerId OR visibleLeadShare.shared_to_id = :viewerId)) OR EXISTS (SELECT 1 FROM users leadTeamMember INNER JOIN teams leadTeam ON leadTeam.id = leadTeamMember.team_id AND leadTeam.deleted_at IS NULL WHERE leadTeam.manager_user_id = :viewerId AND (leadTeamMember.id = visibleLead.created_by_user_id OR leadTeamMember.id = visibleLead.assigned_to_id)))))`, { viewerId: auth.id });
}
async function hasDuplicateEnquiry(manager: import('typeorm').EntityManager, mobile: string, productKey: string, customerId?: string, productId?: string) {
  const normalizedMobile = normalizeMobile(mobile);
  const keyExists = await manager.getRepository(CustomerEnquiryKey).existsBy({ normalizedMobile, productKey });
  if (keyExists) return true;
  if (!customerId) return false;
  const leadQuery = manager.getRepository(Lead).createQueryBuilder('lead').where('lead.customer_id = :customerId', { customerId });
  if (productId) leadQuery.andWhere('lead.product_id = :productId', { productId });
  else leadQuery.andWhere("JSON_UNQUOTE(JSON_EXTRACT(lead.snapshot, '$.enquiry.productKey')) = :productKey", { productKey });
  return leadQuery.getExists();
}
export const checkDuplicateEnquiry: RequestHandler = async (req, res, next) => {
  try {
    const { mobile, email, productKey } = z.object({ mobile: z.string().regex(/^\d{10}$/), email: z.string().email().optional(), productKey: z.enum(CUSTOMER_LOAN_TYPES) }).parse(req.query);
    const product = await AppDataSource.getRepository(LoanProduct).findOneBy({ name: productKey, status: RecordStatus.ACTIVE });
    const customer = await findCustomerByIdentity(AppDataSource.manager, mobile, email);
    res.json({ success: true, data: { duplicate: await hasDuplicateEnquiry(AppDataSource.manager, mobile, productKey, customer?.id, product?.id), customerId: customer?.id ?? null } });
  } catch (error) { next(error); }
};
export const findCustomerIdentity: RequestHandler = async (req, res, next) => {
  try {
    const { mobile, email } = z.object({ mobile: z.string().regex(/^\d{10}$/).optional(), email: z.string().email().max(180).optional() })
      .refine(value => Boolean(value.mobile || value.email), { message: 'Enter a mobile number or email address' }).parse(req.query);
    const customer = await findCustomerByIdentity(AppDataSource.manager, mobile ?? '', email);
    if (!customer || !await canReuseCustomerIdentity(customer.id, req.auth)) return res.json({ success: true, data: { customer: null } });
    res.json({ success: true, data: { customer: { id: customer.id, businessId: customer.businessId, fullName: customer.fullName, mobile: customer.mobile, email: customer.email ?? null } } });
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
const leadSyncFields = ['preferredProductId', 'preferredLoanType', 'requestedLoanAmount', 'remark', 'leadSourceType', 'employeeName', 'channelName', 'onlineSourceName'];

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
export const ensureCustomerDetailAccess: RequestHandler = async (req, _res, next) => {
  try {
    const customerId = String(req.params.id);
    if (await requireAccessibleCustomer(customerId, req.auth)) return next();
    const visibleLead = AppDataSource.getRepository(Lead).createQueryBuilder('lead')
      .leftJoin('lead.customer', 'customer').where('lead.customer_id = :customerId', { customerId });
    scopeLeads(visibleLead, req.auth);
    if (await visibleLead.getExists()) return next();
    const exists = await AppDataSource.getRepository(Customer).existsBy({ id: customerId });
    next(new AppError(exists ? 403 : 404, exists ? 'You do not have access to this customer' : 'Customer not found'));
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
    const customer = await AppDataSource.getRepository(Customer).findOneBy({ id: customerId });
    if (!customer) throw new AppError(404, 'Customer not found');
    const relatedIds = await findRelatedCustomerIds(AppDataSource.manager, customer);
    const relatedCustomersQuery = AppDataSource.getRepository(Customer).createQueryBuilder('customer').select('customer.id', 'id').where('customer.id IN (:...relatedIds)', { relatedIds });
    scopeCustomers(relatedCustomersQuery, req.auth);
    const relatedCustomerIds = (await relatedCustomersQuery.getRawMany<{ id: string }>()).map(row => row.id);
    if (!relatedCustomerIds.includes(customerId)) relatedCustomerIds.push(customerId);
    const records = await AppDataSource.getRepository(AuditLog).find({ where: { module: 'customers', entityType: 'Customer', entityId: In(relatedCustomerIds) }, order: { createdAt: 'DESC' } });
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
    onlyCrmCustomers(qb);
    scopeCustomerList(qb, req.auth);
    groupCustomerIdentities(qb, req.auth);
    if (query.search) qb.andWhere('(customer.full_name LIKE :search OR customer.business_id LIKE :search OR customer.mobile LIKE :search OR customer.email LIKE :search)', { search: `%${query.search}%` });
    const statusFilter = resolveCustomerStatusFilter(query.lifecycleStatus ?? query.status, query.currentStatus);
    if (statusFilter) qb.andWhere(`${statusFilter.field} = :statusValue`, { statusValue: statusFilter.value });
    if (query.city) qb.andWhere('customer.city = :city', { city: query.city });
    if (query.assignedRmId ?? query.assignedToUserId) qb.andWhere('customer.assigned_rm_id = :assignedRmId', { assignedRmId: query.assignedRmId ?? query.assignedToUserId });
    if (query.createdByUserId) qb.andWhere('customer.created_by_user_id = :createdByUserId', { createdByUserId: query.createdByUserId });
    if (query.employeeUserId) qb.andWhere('(customer.created_by_user_id = :employeeUserId OR customer.assigned_rm_id = :employeeUserId)', { employeeUserId: query.employeeUserId });
    if (query.sourceId) qb.andWhere('customer.source_id = :sourceId', { sourceId: query.sourceId });
    if (query.loanTypeId) qb.andWhere(req.auth?.permissions.includes('leads.view')
      ? `(customer.preferred_product_id = :loanTypeId OR EXISTS (SELECT 1 FROM leads productLead WHERE productLead.customer_id IN (SELECT productCustomer.id FROM customers productCustomer WHERE productCustomer.deleted_at IS NULL AND (REGEXP_REPLACE(productCustomer.mobile, '[^0-9]', '') = REGEXP_REPLACE(customer.mobile, '[^0-9]', '') OR (NULLIF(TRIM(productCustomer.email), '') IS NOT NULL AND LOWER(TRIM(productCustomer.email)) = LOWER(TRIM(customer.email))))) AND productLead.product_id = :loanTypeId AND productLead.deleted_at IS NULL))`
      : 'customer.preferred_product_id = :loanTypeId', { loanTypeId: query.loanTypeId });
    if (query.createdByRole) qb.innerJoin('user_roles', 'creatorMembership', 'creatorMembership.user_id = customer.created_by_user_id').innerJoin('roles', 'creatorRole', 'creatorRole.id = creatorMembership.role_id AND creatorRole.name = :createdByRole', { createdByRole: query.createdByRole });
    if (query.assignedToRole) qb.innerJoin('user_roles', 'assigneeMembership', 'assigneeMembership.user_id = customer.assigned_rm_id').innerJoin('roles', 'assigneeRole', 'assigneeRole.id = assigneeMembership.role_id AND assigneeRole.name = :assignedToRole', { assignedToRole: query.assignedToRole });
    if (query.createdFrom) qb.andWhere('customer.created_at >= :createdFrom', { createdFrom: query.createdFrom });
    if (query.createdTo) qb.andWhere('customer.created_at < DATE_ADD(:createdTo, INTERVAL 1 DAY)', { createdTo: query.createdTo });
    if (query.minAmount !== undefined) qb.andWhere('customer.requested_loan_amount >= :minAmount', { minAmount: query.minAmount });
    if (query.maxAmount !== undefined) qb.andWhere('customer.requested_loan_amount <= :maxAmount', { maxAmount: query.maxAmount });
    if (req.auth?.permissions.includes('leads.view')) qb.addSelect(subQuery => subQuery.select('MAX(recentLead.created_at)').from(Lead, 'recentLead').where('recentLead.customer_id = customer.id').andWhere('recentLead.deleted_at IS NULL'), 'latestEnquiryAt');
    else qb.addSelect('customer.created_at', 'latestEnquiryAt');
    const [data, total] = await qb.distinct(true).orderBy('latestEnquiryAt', 'DESC').addOrderBy('customer.createdAt', 'DESC').skip((query.page - 1) * query.limit).take(query.limit).getManyAndCount();
    const people = await ownershipPeople(data.flatMap(customer => [customer.createdByUserId, customer.assignedRmId]));
    const relatedGroups = req.auth?.permissions.includes('leads.view') ? await Promise.all(data.map(customer => findRelatedCustomerIds(AppDataSource.manager, customer))) : data.map(customer => [customer.id]);
    const customerIds = [...new Set(relatedGroups.flat())];
    const canonicalCustomerById = new Map<string, string>();
    data.forEach((customer, index) => relatedGroups[index].forEach(relatedId => canonicalCustomerById.set(relatedId, customer.id)));
    const latestLeadQuery = AppDataSource.getRepository(Lead).createQueryBuilder('lead')
      .leftJoinAndSelect('lead.product', 'product').leftJoinAndSelect('lead.assignedTo', 'assignedTo').leftJoinAndSelect('lead.createdBy', 'createdBy').leftJoin('lead.customer', 'customer');
    if (customerIds.length) latestLeadQuery.where('lead.customer_id IN (:...customerIds)', { customerIds }).andWhere('lead.deleted_at IS NULL');
    scopeLeads(latestLeadQuery, req.auth);
    const latestLeads = customerIds.length ? await latestLeadQuery
      .orderBy('lead.createdAt', 'DESC').addOrderBy('lead.id', 'DESC').getMany() : [];
    const leadsByCustomer = new Map<string, Lead[]>();
    for (const lead of latestLeads) {
      const canonicalCustomerId = lead.customerId ? canonicalCustomerById.get(lead.customerId) : undefined;
      if (!canonicalCustomerId) continue;
      const customerLeads = leadsByCustomer.get(canonicalCustomerId) ?? [];
      customerLeads.push(lead);
      leadsByCustomer.set(canonicalCustomerId, customerLeads);
    }
    res.json({ success: true, data: data.map(customer => {
      const canViewLeads = req.auth?.permissions.includes('leads.view');
      const enquiries = canViewLeads ? (leadsByCustomer.get(customer.id) ?? []).map(lead => {
        const enquiry = lead.snapshot?.enquiry as Record<string, unknown> | undefined;
        return { id: lead.id, businessId: lead.businessId, productKey: enquiry?.productKey, product: lead.product ? { id: lead.product.id, name: lead.product.name } : null, status: lead.status, createdAt: lead.createdAt, currentStatus: enquiry?.currentStatus ?? null, createdBy: lead.createdBy ? { id: lead.createdBy.id, firstName: lead.createdBy.firstName, lastName: lead.createdBy.lastName } : null, assignedTo: lead.assignedTo ? { id: lead.assignedTo.id, firstName: lead.assignedTo.firstName, lastName: lead.assignedTo.lastName } : null };
      }) : [];
      return { ...safeCustomer(customer), enquiries, latestEnquiry: enquiries[0] ?? null, ownership: { createdBy: customer.createdByUserId ? people.get(customer.createdByUserId) ?? null : null, assignedTo: customer.assignedRmId ? people.get(customer.assignedRmId) ?? null : null } };
    }), pagination: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) } });
  } catch (error) { next(error); }
};

export const exportCustomers: RequestHandler = async (req, res, next) => {
  try {
    const filters = z.object({
      search: z.string().max(200).optional(),
      lifecycleStatus: z.enum(customerListStatuses).optional(),
      status: z.enum(customerListStatuses).optional(),
      currentStatus: z.enum(customerCurrentStatuses).optional(),
      employeeUserId: z.string().uuid().optional(),
    }).superRefine((value, context) => {
      if (value.lifecycleStatus && value.status && value.lifecycleStatus !== value.status) context.addIssue({ code: z.ZodIssueCode.custom, message: 'Conflicting status filters' });
      if (value.currentStatus && (value.lifecycleStatus || value.status)) context.addIssue({ code: z.ZodIssueCode.custom, message: 'Conflicting status filters' });
    }).parse(req.query);
    const query = AppDataSource.getRepository(Customer).createQueryBuilder('customer')
      .leftJoin('customer.source', 'source').leftJoin('customer.campaign', 'campaign')
      .leftJoin('customer.preferredProduct', 'preferredProduct').leftJoin('customer.assignedRm', 'assignedRm')
      .select('customer.businessId', 'businessId').addSelect('customer.fullName', 'fullName')
      .addSelect('customer.mobile', 'mobile').addSelect('customer.alternateMobile', 'alternateMobile')
      .addSelect('customer.email', 'email').addSelect('customer.lifecycleStatus', 'lifecycleStatus')
      .addSelect('customer.currentStatus', 'currentStatus').addSelect('customer.dob', 'dob')
      .addSelect('customer.gender', 'gender').addSelect('customer.city', 'city').addSelect('customer.state', 'state')
      .addSelect('customer.employmentType', 'employmentType').addSelect('customer.leadSourceType', 'leadSourceType')
      .addSelect('source.name', 'sourceName').addSelect('campaign.name', 'campaignName')
      .addSelect('preferredProduct.name', 'productName').addSelect('customer.preferredLoanType', 'preferredLoanType')
      .addSelect('customer.requestedLoanAmount', 'requestedLoanAmount').addSelect('customer.monthlyIncome', 'monthlyIncome')
      .addSelect('customer.createdAt', 'createdAt').addSelect('assignedRm.firstName', 'assignedFirstName')
      .addSelect('assignedRm.lastName', 'assignedLastName');
    onlyCrmCustomers(query);
    scopeCustomerList(query, req.auth);
    groupCustomerIdentities(query, req.auth);
    if (filters.search) query.andWhere('(customer.full_name LIKE :search OR customer.business_id LIKE :search OR customer.mobile LIKE :search OR customer.email LIKE :search)', { search: `%${filters.search}%` });
    const statusFilter = resolveCustomerStatusFilter(filters.lifecycleStatus ?? filters.status, filters.currentStatus);
    if (statusFilter) query.andWhere(`${statusFilter.field} = :statusValue`, { statusValue: statusFilter.value });
    if (filters.employeeUserId) query.andWhere('(customer.created_by_user_id = :employeeUserId OR customer.assigned_rm_id = :employeeUserId)', { employeeUserId: filters.employeeUserId });
    query.orderBy('customer.createdAt', 'DESC').addOrderBy('customer.id', 'DESC');
    const rows = await query.stream() as AsyncIterable<Record<string, unknown>>;
    await writeCrmExcelExport(res, 'Customers_Export.xlsx', 'Customers', [
      { header: 'Customer ID', key: 'businessId', width: 20, text: true }, { header: 'Name', key: 'fullName', width: 28 },
      { header: 'Mobile', key: 'mobile', width: 20, text: true }, { header: 'Alternate Mobile', key: 'alternateMobile', width: 20, text: true },
      { header: 'Email', key: 'email', width: 32 }, { header: 'Lifecycle Status', key: 'lifecycleStatus', width: 22 },
      { header: 'Current Status', key: 'currentStatus', width: 26 }, { header: 'Date of Birth', key: 'dob', width: 18, date: true },
      { header: 'Gender', key: 'gender', width: 14 }, { header: 'City', key: 'city', width: 20 }, { header: 'State', key: 'state', width: 20 },
      { header: 'Employment Type', key: 'employmentType', width: 22 }, { header: 'Lead Source Type', key: 'leadSourceType', width: 20 },
      { header: 'Source', key: 'sourceName', width: 22 }, { header: 'Campaign', key: 'campaignName', width: 24 },
      { header: 'Preferred Product', key: 'productName', width: 24 }, { header: 'Preferred Loan Type', key: 'preferredLoanType', width: 24 },
      { header: 'Requested Loan Amount', key: 'requestedLoanAmount', width: 24 }, { header: 'Monthly Income', key: 'monthlyIncome', width: 20 },
      { header: 'Created Date', key: 'createdAt', width: 18, date: true }, { header: 'Assigned To', key: 'assignedFirstName', width: 22 },
      { header: 'Assigned To Last Name', key: 'assignedLastName', width: 24 },
    ], rows);
  } catch (error) { next(error); }
};
export const customerStats: RequestHandler = async (req, res, next) => { try { const query = AppDataSource.getRepository(Customer).createQueryBuilder('customer').select('customer.lifecycle_status', 'status').addSelect('COUNT(*)', 'count').groupBy('customer.lifecycle_status'); onlyCrmCustomers(query); scopeCustomerList(query, req.auth); groupCustomerIdentities(query, req.auth); const rows = await query.getRawMany<{ status: CustomerLifecycleStatus; count: string }>(); const count = (status: CustomerLifecycleStatus) => Number(rows.find(row => row.status === status)?.count ?? 0); res.json({ success: true, data: { total: rows.reduce((sum, row) => sum + Number(row.count), 0), active: count(CustomerLifecycleStatus.ACTIVE), new: count(CustomerLifecycleStatus.NEW), loanProcessing: count(CustomerLifecycleStatus.LOAN_PROCESSING), loanDisbursed: count(CustomerLifecycleStatus.LOAN_DISBURSED), loanCompleted: count(CustomerLifecycleStatus.LOAN_COMPLETED) } }); } catch (error) { next(error); } };
export const createCustomer: RequestHandler = async (req, res, next) => {
  try {
    const data = customerCreateInput.parse(req.body);
    if (data.intakeLeadId !== undefined) throw new AppError(400, 'Intake lead is generated by the server');
    if (data.assignedRmId && !req.auth?.permissions.includes('customers.assign')) throw new AppError(403, 'You do not have permission to assign a customer');
    await validateAssignment(data.branchId, data.assignedRmId);
    const matchingProduct = await AppDataSource.getRepository(LoanProduct).findOneBy({ name: data.preferredLoanType, status: RecordStatus.ACTIVE });
    const preferredProductId = data.preferredProductId ?? matchingProduct?.id;
    await validateIntakeReferences({ ...data, preferredProductId }, req.auth?.id);
    const { pan, lifecycleStatus, remark, intakeLeadId: _ignoredIntakeLead, ...fields } = data;
    const financial = normalizeFinancialProfile(data);
    const queryRunner = AppDataSource.createQueryRunner();
    await queryRunner.connect();
    let releaseLocks: (() => Promise<void>) | undefined;
    let customer: Customer;
    let lead: Lead;
    let reusedCustomer = false;
    try {
      releaseLocks = await acquireIdentityLocks(queryRunner, data.mobile, data.email);
      await queryRunner.startTransaction();
      const manager = queryRunner.manager;
      customer = (await findCustomerByIdentity(manager, data.mobile, data.email))!;
      if (customer && !await canReuseCustomerIdentity(customer.id, req.auth, manager)) throw new AppError(403, 'You do not have permission to reuse this customer profile');
      reusedCustomer = Boolean(customer);
      if (await hasDuplicateEnquiry(manager, data.mobile, data.preferredLoanType, customer?.id, preferredProductId)) throw new AppError(409, DUPLICATE_ENQUIRY_MESSAGE);
      if (!customer) {
        customer = await manager.getRepository(Customer).save(manager.getRepository(Customer).create({
          ...fields, preferredProductId, ...financial, netReceipt: decimal(data.netReceipt), existingEmi: decimal(data.existingEmi), email: data.email?.trim().toLowerCase(), panEncrypted: encryptField(pan) ?? undefined,
          requestedLoanAmount: decimal(data.requestedLoanAmount),
          lifecycleStatus: (lifecycleStatus as CustomerLifecycleStatus | undefined) ?? CustomerLifecycleStatus.ASSIGNED, createdByUserId: req.auth?.id,
          businessId: await nextBusinessId(manager, 'customer'),
        }));
      }
      const enquiryDetails = {
        productKey: data.preferredLoanType,
        preferredLoanType: data.preferredLoanType,
        followUpType: data.followUpType,
        currentStatus: data.currentStatus,
        loanPurpose: data.loanPurpose,
        employmentType: data.employmentType,
        professionalType: data.professionalType,
        registrationNumber: data.registrationNumber,
        organizationName: data.organizationName,
        designation: data.designation,
        workLocation: data.workLocation,
        businessAddress: data.businessAddress,
        businessVintageMonths: data.businessVintageMonths,
        netReceipt: decimal(data.netReceipt),
        existingEmi: decimal(data.existingEmi),
        monthlyIncome: decimal(data.monthlyIncome),
        annualIncome: decimal(data.annualIncome),
        existingLoans: decimal(data.existingLoans),
        creditCardOutstanding: decimal(data.creditCardOutstanding),
        gstDetails: data.gstDetails,
        msmeDetails: data.msmeDetails,
        bankingRelationship: data.bankingRelationship,
        itrDetails: data.itrDetails,
        requestedLoanAmount: decimal(data.requestedLoanAmount),
        loanTenureMonths: data.loanTenureMonths,
        leadSourceType: data.leadSourceType,
        employeeName: data.employeeName,
        channelName: data.channelName,
        onlineSourceName: data.onlineSourceName,
        sourceId: data.sourceId,
        campaignId: data.campaignId,
        remark: remark?.trim() || undefined,
      };
      lead = await manager.getRepository(Lead).save(manager.getRepository(Lead).create({
        businessId: await nextBusinessId(manager, 'lead'), customerId: customer.id, sourceId: data.sourceId, campaignId: data.campaignId,
        productId: preferredProductId, createdByUserId: req.auth?.id, assignedToId: data.assignedRmId ?? req.auth?.id,
        status: LeadStatus.ASSIGNED, requiredAmount: decimal(data.requestedLoanAmount),
        snapshot: { ...(remark?.trim() ? { notes: remark.trim() } : {}), enquiry: enquiryDetails },
      }));
      try {
        await manager.getRepository(CustomerEnquiryKey).save(manager.getRepository(CustomerEnquiryKey).create({
          customerId: customer.id, normalizedMobile: normalizeMobile(data.mobile), productKey: data.preferredLoanType,
        }));
      } catch (error) {
        const keyError = error && typeof error === 'object' && 'driverError' in error && error.driverError && typeof error.driverError === 'object' ? error.driverError : error;
        const isLegacyOneKeyPerCustomerConstraint = keyError && typeof keyError === 'object' && 'code' in keyError && keyError.code === 'ER_DUP_ENTRY' && 'message' in keyError && String(keyError.message).includes('UQ_customer_enquiry_key_customer');
        if (!isLegacyOneKeyPerCustomerConstraint) throw error;
        // Older databases still have a unique customer_id index. The Lead query
        // plus the transaction-scoped identity lock remains the duplicate guard
        // until the forward migration removes that obsolete one-key constraint.
      }
      if (!customer.intakeLeadId) {
        customer.intakeLeadId = lead.id;
        await manager.getRepository(Customer).save(customer);
      }
      if (reusedCustomer) {
        await manager.getRepository(CustomerActivity).save({ customerId: customer.id, type: 'PRODUCT_ENQUIRY_CREATED', description: `${data.preferredLoanType} enquiry created`, createdById: req.auth?.id, isSystem: true });
      } else {
        await manager.getRepository(CustomerActivity).save([
          { customerId: customer.id, type: 'CUSTOMER_CREATED', description: 'Customer profile created', createdById: req.auth?.id, isSystem: true },
          { customerId: customer.id, type: 'INTAKE_LEAD_CREATED', description: 'Customer intake lead created', createdById: req.auth?.id, isSystem: true },
        ]);
      }
      const audits = await manager.getRepository(AuditLog).save([
        ...(!reusedCustomer ? [{ userId: req.auth?.id, action: AuditAction.CREATE, module: 'customers', entityType: 'Customer', entityId: customer.id, newValue: { lifecycleStatus: customer.lifecycleStatus, createdByUserId: req.auth?.id, intakeLeadId: lead.id } }] : []),
        { userId: req.auth?.id, action: AuditAction.CREATE, module: 'leads', entityType: 'Lead', entityId: lead.id, newValue: { customerId: customer.id, sourceId: lead.sourceId, campaignId: lead.campaignId, productId: lead.productId, status: lead.status, reusedCustomer } },
      ]);
      const leadAudit = audits[audits.length - 1];
      await queueWhatsAppEvent(manager, { module: 'Lead', entityId: lead.id, action: 'Created', performedById: req.auth!.id, customerName: customer.fullName, audit: leadAudit, details: { Product: data.preferredLoanType, 'Customer ID': customer.businessId } });
      await queryRunner.commitTransaction();
    } catch (error) {
      if (queryRunner.isTransactionActive) await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      if (releaseLocks) await releaseLocks();
      await queryRunner.release();
    }
    if (!reusedCustomer) await notifyAuditViewersSafely('Customer created', `${customer!.fullName} was created.`);
    res.status(201).json({ success: true, message: reusedCustomer ? 'Product enquiry created for existing customer' : 'Customer and product enquiry created successfully', data: { ...safeCustomer(customer!), leadId: lead!.id, leadBusinessId: lead!.businessId, reusedCustomer } });
  } catch (error) {
    const dbError = error && typeof error === 'object' && 'driverError' in error && error.driverError && typeof error.driverError === 'object' ? error.driverError : error;
    if (dbError && typeof dbError === 'object' && 'code' in dbError && dbError.code === 'ER_DUP_ENTRY' && 'message' in dbError && String(dbError.message).includes('UQ_customer_enquiry_mobile_product')) return next(new AppError(409, DUPLICATE_ENQUIRY_MESSAGE));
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
        if (['leadSourceType', 'employeeName', 'channelName', 'onlineSourceName'].some(field => field in data)) {
          const enquiry = (lead.snapshot?.enquiry as Record<string, unknown> | undefined) ?? {};
          lead.snapshot = { ...(lead.snapshot ?? {}), enquiry: {
            ...enquiry,
            ...(data.leadSourceType !== undefined ? { leadSourceType: data.leadSourceType } : {}),
            ...(data.employeeName !== undefined ? { employeeName: data.employeeName } : {}),
            ...(data.channelName !== undefined ? { channelName: data.channelName } : {}),
            ...(data.onlineSourceName !== undefined ? { onlineSourceName: data.onlineSourceName } : {}),
          } };
        }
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
export const getCustomer: RequestHandler = async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const customer = await AppDataSource.getRepository(Customer).findOne({ where: { id }, relations: ['assignedRm', 'branch', 'source', 'campaign', 'preferredProduct', ...(isPankaj(req.auth) ? [] : ['intakeLead'])] });
    if (!customer) throw new AppError(404, 'Customer not found');
    const relatedCustomerIds = await findRelatedCustomerIds(AppDataSource.manager, customer);
    const accessibleCustomersQuery = AppDataSource.getRepository(Customer).createQueryBuilder('customer').select('customer.id', 'id').where('customer.id IN (:...relatedCustomerIds)', { relatedCustomerIds });
    scopeCustomers(accessibleCustomersQuery, req.auth);
    const accessibleCustomerIds = (await accessibleCustomersQuery.getRawMany<{ id: string }>()).map(row => row.id);
    if (!accessibleCustomerIds.includes(id)) accessibleCustomerIds.push(id);
    if (req.auth?.id) await AppDataSource.getRepository(AuditLog).save({ userId: req.auth.id, action: AuditAction.VIEW, module: 'customers', entityType: 'Customer', entityId: id });
    const loansPromise = isPankaj(req.auth) ? Promise.resolve([]) : AppDataSource.getRepository(LoanApplication).find({ where: { customerId: In(accessibleCustomerIds) }, relations: ['product', 'lender'], order: { createdAt: 'DESC' } });
    const leadsQuery = AppDataSource.getRepository(Lead).createQueryBuilder('lead').leftJoinAndSelect('lead.source', 'source').leftJoinAndSelect('lead.campaign', 'campaign').leftJoinAndSelect('lead.product', 'product').leftJoinAndSelect('lead.assignedTo', 'assignedTo').leftJoinAndSelect('lead.createdBy', 'createdBy').leftJoin('lead.customer', 'customer').where('lead.customer_id IN (:...relatedCustomerIds)', { relatedCustomerIds });
    scopeLeads(leadsQuery, req.auth);
    const leadsPromise = leadsQuery.orderBy('lead.createdAt', 'DESC').addOrderBy('lead.id', 'DESC').getMany().then(leads => leads.map(lead => ({ ...lead, currentStatus: (lead.snapshot?.enquiry as Record<string, unknown> | undefined)?.currentStatus ?? null })));
    const [leads, loans, documents, tasks, followUps, activities, notes] = await Promise.all([
      leadsPromise,
      loansPromise,
      AppDataSource.getRepository(CustomerDocument).find({ where: { customerId: In(accessibleCustomerIds) }, relations: ['document'], order: { createdAt: 'DESC' } }),
      AppDataSource.getRepository(Task).find({ where: { customerId: In(accessibleCustomerIds) }, relations: ['assignedTo'], order: { createdAt: 'DESC' } }),
      AppDataSource.getRepository(FollowUp).find({ where: { customerId: In(accessibleCustomerIds) }, order: { scheduledAt: 'DESC' } }),
      AppDataSource.getRepository(CustomerActivity).find({ where: { customerId: In(accessibleCustomerIds) }, relations: ['createdBy'], order: { createdAt: 'DESC' } }),
      AppDataSource.getRepository(CustomerNote).find({ where: { customerId: In(accessibleCustomerIds) }, relations: ['createdBy'], order: { createdAt: 'DESC' } }),
    ]);
    const leadAuditLogs = req.auth?.permissions.includes('audit.view') && leads.length
      ? await AppDataSource.getRepository(AuditLog).find({ where: { module: 'leads', entityType: 'Lead', entityId: In(leads.map(lead => lead.id)) }, order: { createdAt: 'DESC' } })
      : [];
    const leadsWithHistory = leads.map(lead => ({ ...lead, auditHistory: leadAuditLogs.filter(item => item.entityId === lead.id).map(item => ({ id: item.id, action: item.action, createdAt: item.createdAt, newValue: item.newValue })) }));
    const disbursements = loans.length ? await AppDataSource.getRepository(Disbursement).createQueryBuilder('disbursement').where('disbursement.application_id IN (:...ids)', { ids: loans.map(loan => loan.id) }).andWhere('disbursement.status IN (:...statuses)', { statuses: [DisbursementStatus.PART_DISBURSED, DisbursementStatus.FULLY_DISBURSED] }).getMany() : [];
    const active = loans.filter(loan => ![ApplicationStatus.DRAFT, ApplicationStatus.REJECTED, ApplicationStatus.WITHDRAWN, ApplicationStatus.CLOSED].includes(loan.status));
    const approvedStatuses = [ApplicationStatus.SANCTIONED, ApplicationStatus.DOCUMENTATION, ApplicationStatus.DISBURSEMENT_PENDING, ApplicationStatus.PART_DISBURSED, ApplicationStatus.FULLY_DISBURSED, ApplicationStatus.CLOSED];
    const loanSummary = { totalLoans: loans.length, activeLoans: active.length, completedLoans: loans.filter(loan => loan.status === ApplicationStatus.CLOSED).length, requestedAmount: loans.filter(loan => loan.status !== ApplicationStatus.WITHDRAWN).reduce((sum, loan) => sum + Number(loan.requestedAmount), 0), approvedAmount: loans.filter(loan => approvedStatuses.includes(loan.status)).reduce((sum, loan) => sum + Number(loan.approvedAmount ?? 0), 0), rejectedAmount: loans.filter(loan => loan.status === ApplicationStatus.REJECTED).reduce((sum, loan) => sum + Number(loan.requestedAmount), 0), rejectedLoans: loans.filter(loan => loan.status === ApplicationStatus.REJECTED).length, disbursedAmount: disbursements.reduce((sum, item) => sum + Number(item.amount), 0) };
    res.json({ success: true, data: { customer: safeCustomer(customer), loanSummary, loans, leads: leadsWithHistory, documents: documents.map(safeDocument), tasks, followUps, activities, notes } });
  } catch (error) { next(error); }
};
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
