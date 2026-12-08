import { AppDataSource } from '../config/data-source';
import { ApplicationStatus, DisbursementStatus, RecordStatus } from '../constants/enums';
import { Branch, BranchMonthlyTarget, EmployeeMonthlyTarget, Team, User } from '../entities/access.entities';
import { LoanProduct } from '../entities/crm.entities';
import { Disbursement, LoanApplication } from '../entities/lifecycle.entities';
import type { AuthenticatedUser } from './auth.service';
import { isPankaj } from './ownership-scope';
import { amountAchievement, amountPeriod } from '../utils/amount-performance-rules';
import { AppError } from '../middleware/error-handler';

const loginStatuses = [ApplicationStatus.LOGGED_IN, ApplicationStatus.UNDER_PROCESS, ApplicationStatus.QUERY, ApplicationStatus.SANCTIONED, ApplicationStatus.DOCUMENTATION, ApplicationStatus.DISBURSEMENT_PENDING, ApplicationStatus.PART_DISBURSED, ApplicationStatus.FULLY_DISBURSED, ApplicationStatus.CLOSED];
type Period = { month: string; startsAt: Date; endsAt: Date; previousStartsAt: Date; previousEndsAt: Date };
type Filters = { branchId?: string; employeeId?: string; category?: string };
const n = (value: string | number | null | undefined) => Number(value ?? 0);
const money = (value: number) => Math.round(value * 100) / 100;

export { amountPeriod };

function fullAccess(auth: AuthenticatedUser) { return auth.roles.some(role => ['super_admin', 'master_admin'].includes(role)); }

async function permittedEmployeeIds(auth: AuthenticatedUser) {
  if (fullAccess(auth)) return undefined;
  const viewer = await AppDataSource.getRepository(User).findOneBy({ id: auth.id });
  if (!viewer) return [auth.id];
  if (isPankaj(auth)) {
    const rows = await AppDataSource.getRepository(User).find({ where: { branchId: viewer.branchId, status: RecordStatus.ACTIVE } });
    return rows.map(row => row.id);
  }
  const managedTeams = await AppDataSource.getRepository(Team).findBy({ managerUserId: auth.id });
  if (!managedTeams.length) return [auth.id];
  const members = await AppDataSource.getRepository(User).createQueryBuilder('user').where('user.team_id IN (:...teamIds)', { teamIds: managedTeams.map(team => team.id) }).andWhere('user.deleted_at IS NULL').getMany();
  return [...new Set([auth.id, ...members.map(member => member.id)])];
}

/** Immutable performance owner: application creator if recorded, otherwise linked lead/customer creator for legacy rows. */
function attributionJoin(query: any) {
  return query.leftJoin('application.lead', 'lead').leftJoin('application.customer', 'customer')
    .leftJoin(User, 'owner', 'owner.id = COALESCE(application.created_by_user_id, lead.created_by_user_id, customer.created_by_user_id) AND owner.deleted_at IS NULL')
    .leftJoin(Branch, 'branch', 'branch.id = owner.branch_id AND branch.deleted_at IS NULL')
    .leftJoin('application.product', 'product');
}

function applyFilters(query: any, filters: Filters, employeeIds?: string[]) {
  if (employeeIds) query.andWhere('owner.id IN (:...employeeIds)', { employeeIds });
  if (filters.branchId) query.andWhere('branch.id = :branchId', { branchId: filters.branchId });
  if (filters.employeeId) query.andWhere('owner.id = :filterEmployeeId', { filterEmployeeId: filters.employeeId });
  if (filters.category) query.andWhere('product.category = :category', { category: filters.category });
  return query;
}

async function loginRows(period: Period, filters: Filters, employeeIds?: string[]) {
  const query = attributionJoin(AppDataSource.getRepository(LoanApplication).createQueryBuilder('application'))
    .select('owner.id', 'employeeId').addSelect("CONCAT(owner.first_name, ' ', COALESCE(owner.last_name, ''))", 'employeeName').addSelect('branch.id', 'branchId').addSelect('branch.name', 'branchName').addSelect('product.id', 'productId').addSelect('product.name', 'productName').addSelect('product.category', 'category')
    .addSelect('COUNT(DISTINCT application.id)', 'loginCount').addSelect('COALESCE(SUM(application.requested_amount), 0)', 'loginAmount')
    .where('application.created_at >= :from AND application.created_at < :to', { from: period.startsAt, to: period.endsAt }).andWhere('application.status IN (:...loginStatuses)', { loginStatuses }).andWhere('owner.id IS NOT NULL')
    .groupBy('owner.id').addGroupBy('owner.first_name').addGroupBy('owner.last_name').addGroupBy('branch.id').addGroupBy('branch.name').addGroupBy('product.id').addGroupBy('product.name').addGroupBy('product.category');
  return applyFilters(query, filters, employeeIds).getRawMany();
}

async function disbursementRows(period: Period, filters: Filters, employeeIds?: string[]) {
  const query = attributionJoin(AppDataSource.getRepository(LoanApplication).createQueryBuilder('application'))
    .innerJoin(Disbursement, 'disbursement', 'disbursement.application_id = application.id AND disbursement.deleted_at IS NULL')
    .select('owner.id', 'employeeId').addSelect("CONCAT(owner.first_name, ' ', COALESCE(owner.last_name, ''))", 'employeeName').addSelect('branch.id', 'branchId').addSelect('branch.name', 'branchName').addSelect('product.id', 'productId').addSelect('product.name', 'productName').addSelect('product.category', 'category')
    .addSelect('COUNT(DISTINCT application.id)', 'disbursementCount').addSelect('COALESCE(SUM(disbursement.amount), 0)', 'disbursementAmount')
    .where('disbursement.disbursed_at >= :from AND disbursement.disbursed_at < :to', { from: period.startsAt, to: period.endsAt })
    .andWhere('application.status = :applicationStatus', { applicationStatus: ApplicationStatus.FULLY_DISBURSED }).andWhere('disbursement.status = :disbursementStatus', { disbursementStatus: DisbursementStatus.FULLY_DISBURSED }).andWhere('owner.id IS NOT NULL')
    .andWhere('NOT EXISTS (SELECT 1 FROM disbursements duplicate WHERE duplicate.application_id = application.id AND duplicate.deleted_at IS NULL AND duplicate.status = :disbursementStatus AND (duplicate.disbursed_at > disbursement.disbursed_at OR (duplicate.disbursed_at = disbursement.disbursed_at AND duplicate.id > disbursement.id)))')
    .groupBy('owner.id').addGroupBy('owner.first_name').addGroupBy('owner.last_name').addGroupBy('branch.id').addGroupBy('branch.name').addGroupBy('product.id').addGroupBy('product.name').addGroupBy('product.category');
  return applyFilters(query, filters, employeeIds).getRawMany();
}

function combine(login: any[], disbursement: any[]) {
  const rows = new Map<string, any>();
  const set = (raw: any, disbursed: boolean) => {
    const key = `${raw.employeeId}|${raw.branchId ?? ''}|${raw.productId ?? ''}`;
    const row = rows.get(key) ?? { employeeId: raw.employeeId, employeeName: raw.employeeName, branchId: raw.branchId ?? null, branchName: raw.branchName ?? 'Unmapped', productId: raw.productId ?? null, productName: raw.productName ?? 'Unmapped product', category: raw.category ?? 'other', loginCount: 0, loginAmount: 0, disbursementCount: 0, disbursementAmount: 0 };
    if (disbursed) { row.disbursementCount += n(raw.disbursementCount); row.disbursementAmount += n(raw.disbursementAmount); } else { row.loginCount += n(raw.loginCount); row.loginAmount += n(raw.loginAmount); }
    rows.set(key, row);
  };
  login.forEach(row => set(row, false)); disbursement.forEach(row => set(row, true));
  return [...rows.values()].map(row => ({ ...row, loginAmount: money(row.loginAmount), disbursementAmount: money(row.disbursementAmount) }));
}

function achieved(amount: number, target: number | null) { return amountAchievement(amount, target); }

export async function getAmountPerformance(auth: AuthenticatedUser, period: Period, filters: Filters = {}) {
  const allowed = await permittedEmployeeIds(auth);
  if (filters.employeeId && allowed && !allowed.includes(filters.employeeId)) throw new AppError(403, 'Employee filter is outside your authorised performance scope');
  const [login, disbursed, targets, branchTargets, branches, categories] = await Promise.all([
    loginRows(period, filters, allowed), disbursementRows(period, filters, allowed),
    AppDataSource.getRepository(EmployeeMonthlyTarget).findBy({ month: `${period.month}-01` }), AppDataSource.getRepository(BranchMonthlyTarget).findBy({ month: `${period.month}-01` }),
    AppDataSource.getRepository(Branch).find({ where: { status: RecordStatus.ACTIVE } }), AppDataSource.getRepository(LoanProduct).createQueryBuilder('product').select('DISTINCT product.category', 'category').where('product.deleted_at IS NULL').getRawMany<{ category: string }>(),
  ]);
  const visibleUsersQuery = AppDataSource.getRepository(User).createQueryBuilder('user').where('user.status = :active AND user.deleted_at IS NULL', { active: RecordStatus.ACTIVE });
  if (allowed) visibleUsersQuery.andWhere('user.id IN (:...allowed)', { allowed });
  if (filters.branchId) visibleUsersQuery.andWhere('user.branch_id = :branchId', { branchId: filters.branchId });
  if (filters.employeeId) visibleUsersQuery.andWhere('user.id = :employeeId', { employeeId: filters.employeeId });
  const visibleUsers = await visibleUsersQuery.getMany();
  const visibleBranchIds = new Set(visibleUsers.map(user => user.branchId).filter((branchId): branchId is string => Boolean(branchId)));
  if (filters.branchId && !fullAccess(auth) && !visibleBranchIds.has(filters.branchId)) throw new AppError(403, 'Branch filter is outside your authorised performance scope');
  const data = combine(login, disbursed);
  const targetByEmployee = new Map(targets.map(target => [target.userId, n(target.amountTarget)]));
  const targetByBranch = new Map(branchTargets.map(target => [target.branchId, n(target.disbursementTarget)]));
  const employeeMap = new Map<string, any>();
  data.forEach(row => { const existing = employeeMap.get(row.employeeId) ?? { ...row, category: undefined, loginCount: 0, loginAmount: 0, disbursementCount: 0, disbursementAmount: 0 }; existing.loginCount += row.loginCount; existing.loginAmount += row.loginAmount; existing.disbursementCount += row.disbursementCount; existing.disbursementAmount += row.disbursementAmount; employeeMap.set(row.employeeId, existing); });
  visibleUsers.forEach(user => { if (!employeeMap.has(user.id)) employeeMap.set(user.id, { employeeId: user.id, employeeName: `${user.firstName} ${user.lastName ?? ''}`.trim(), branchId: user.branchId ?? null, branchName: branches.find(branch => branch.id === user.branchId)?.name ?? 'Unmapped', loginCount: 0, loginAmount: 0, disbursementCount: 0, disbursementAmount: 0 }); });
  const employees = [...employeeMap.values()].map(row => ({ ...row, ...achieved(row.disbursementAmount, targetByEmployee.get(row.employeeId) ?? null) }));
  const branchMap = new Map<string, any>();
  data.forEach(row => { if (!row.branchId) return; const existing = branchMap.get(row.branchId) ?? { branchId: row.branchId, branchName: row.branchName, loginCount: 0, loginAmount: 0, disbursementCount: 0, disbursementAmount: 0 }; existing.loginCount += row.loginCount; existing.loginAmount += row.loginAmount; existing.disbursementCount += row.disbursementCount; existing.disbursementAmount += row.disbursementAmount; branchMap.set(row.branchId, existing); });
  const branchPerformance = branches.filter(branch => (!filters.branchId || branch.id === filters.branchId) && (fullAccess(auth) || visibleBranchIds.has(branch.id))).map(branch => { const row = branchMap.get(branch.id) ?? { branchId: branch.id, branchName: branch.name, loginCount: 0, loginAmount: 0, disbursementCount: 0, disbursementAmount: 0 }; return { ...row, ...achieved(row.disbursementAmount, targetByBranch.get(branch.id) ?? null), employees: employees.filter(employee => employee.branchId === branch.id) }; });
  const categoryMap = new Map<string, any>(); data.forEach(row => { const existing = categoryMap.get(row.category) ?? { category: row.category, loginCount: 0, loginAmount: 0, disbursementCount: 0, disbursementAmount: 0 }; existing.loginCount += row.loginCount; existing.loginAmount += row.loginAmount; existing.disbursementCount += row.disbursementCount; existing.disbursementAmount += row.disbursementAmount; categoryMap.set(row.category, existing); });
  const productMap = new Map<string, any>(); data.forEach(row => { const key = row.productId ?? row.productName; const existing = productMap.get(key) ?? { productId: row.productId, productName: row.productName, category: row.category, loginCount: 0, loginAmount: 0, disbursementCount: 0, disbursementAmount: 0 }; existing.loginCount += row.loginCount; existing.loginAmount += row.loginAmount; existing.disbursementCount += row.disbursementCount; existing.disbursementAmount += row.disbursementAmount; productMap.set(key, existing); });
  const totals = employees.reduce((sum, row) => ({ loginCount: sum.loginCount + row.loginCount, loginAmount: sum.loginAmount + row.loginAmount, disbursementCount: sum.disbursementCount + row.disbursementCount, disbursementAmount: sum.disbursementAmount + row.disbursementAmount }), { loginCount: 0, loginAmount: 0, disbursementCount: 0, disbursementAmount: 0 });
  return { month: period.month, scope: fullAccess(auth) ? 'company' : allowed?.length === 1 ? 'self' : 'team_or_branch', totals: { ...totals, ...achieved(totals.disbursementAmount, branchPerformance.reduce((sum, branch) => sum + (branch.target ?? 0), 0) || null) }, employees, branches: branchPerformance, categories: categories.map(item => categoryMap.get(item.category) ?? { category: item.category, loginCount: 0, loginAmount: 0, disbursementCount: 0, disbursementAmount: 0 }), products: [...productMap.values()].sort((left, right) => left.productName.localeCompare(right.productName)), filters: { branches: branchPerformance.map(branch => ({ id: branch.branchId, name: branch.branchName })), employees: visibleUsers.map(user => ({ id: user.id, name: `${user.firstName} ${user.lastName ?? ''}`.trim(), branchId: user.branchId ?? null })), categories: categories.map(item => item.category) } };
}

export async function setAmountTarget(userId: string, month: string, amountTarget: number) { const repo = AppDataSource.getRepository(EmployeeMonthlyTarget); const existing = await repo.findOneBy({ userId, month: `${month}-01` }); return repo.save(existing ? { ...existing, amountTarget: amountTarget.toFixed(2) } : { userId, month: `${month}-01`, customerTarget: 0, leadTarget: 0, amountTarget: amountTarget.toFixed(2) }); }
export async function setBranchAmountTarget(branchId: string, month: string, amountTarget: number) { const repo = AppDataSource.getRepository(BranchMonthlyTarget); const existing = await repo.findOneBy({ branchId, month: `${month}-01` }); return repo.save(existing ? { ...existing, disbursementTarget: amountTarget.toFixed(2) } : { branchId, month: `${month}-01`, disbursementTarget: amountTarget.toFixed(2) }); }
