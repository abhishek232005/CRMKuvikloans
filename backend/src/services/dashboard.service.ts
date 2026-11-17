import { AppDataSource } from "../config/data-source";
import type { EntityTarget, ObjectLiteral, SelectQueryBuilder } from "typeorm";
import { ApplicationStatus, LeadStatus, QueryStatus } from "../constants/enums";
import { Customer, Lead } from "../entities/crm.entities";
import {
  Agreement,
  CreditAssessment,
  Document,
  EligibilityCheck,
  LoanApplication,
  LoanQuery,
  Sanction,
} from "../entities/lifecycle.entities";
import { AuditLog } from "../entities/work-finance.entities";
import type { DashboardRange } from "../utils/dashboard-range";
import type { AuthenticatedUser } from "./auth.service";
import { scopeCustomers, scopeLeads } from "./ownership-scope";
import { EmployeeMonthlyTarget, Role, User, UserRole } from "../entities/access.entities";
import { RecordStatus } from "../constants/enums";

type CountRow = { value: string | null; count: string };

const phaseEightStatuses = [
  ApplicationStatus.DISBURSEMENT_PENDING,
  ApplicationStatus.PART_DISBURSED,
  ApplicationStatus.FULLY_DISBURSED,
];

const inProgressStatuses = [
  ApplicationStatus.READY_TO_LOGIN,
  ApplicationStatus.LOGIN_PENDING,
  ApplicationStatus.LOGGED_IN,
  ApplicationStatus.UNDER_PROCESS,
  ApplicationStatus.QUERY,
  ApplicationStatus.DOCUMENTATION,
];

function addRange<T extends ObjectLiteral>(
  query: SelectQueryBuilder<T>,
  alias: string,
  range: DashboardRange,
) {
  return query.andWhere(
    `${alias}.created_at BETWEEN :dashboardFrom AND :dashboardTo`,
    {
      dashboardFrom: range.startsAt,
      dashboardTo: range.endsAt,
    },
  );
}

function toCount(value: string | number | undefined) {
  return Number(value ?? 0);
}

async function countCreated<T extends ObjectLiteral>(
  entity: EntityTarget<T>,
  alias: string,
  range: DashboardRange,
) {
  return addRange(
    AppDataSource.getRepository(entity).createQueryBuilder(alias),
    alias,
    range,
  ).getCount();
}

export async function getDashboardOverview(
  range: DashboardRange,
  includeAudit: boolean,
) {
  const customers = await AppDataSource.getRepository(Customer).count();
  const leads = await countCreated(Lead, "lead", range);
  const applicationsQuery = addRange(
    AppDataSource.getRepository(LoanApplication).createQueryBuilder(
      "application",
    ),
    "application",
    range,
  );
  const applications = await applicationsQuery.getCount();
  const sanctionedApplications = await addRange(
    AppDataSource.getRepository(LoanApplication).createQueryBuilder(
      "application",
    ),
    "application",
    range,
  )
    .andWhere("application.status = :sanctioned", {
      sanctioned: ApplicationStatus.SANCTIONED,
    })
    .getCount();
  const activeLeads = await addRange(
    AppDataSource.getRepository(Lead).createQueryBuilder("lead"),
    "lead",
    range,
  )
    .andWhere("lead.status NOT IN (:...inactiveStatuses)", {
      inactiveStatuses: [LeadStatus.LOST, LeadStatus.ON_HOLD],
    })
    .getCount();
  const applicationsInProgress = await addRange(
    AppDataSource.getRepository(LoanApplication).createQueryBuilder(
      "application",
    ),
    "application",
    range,
  )
    .andWhere("application.status IN (:...statuses)", {
      statuses: inProgressStatuses,
    })
    .getCount();
  const rejectedApplications = await addRange(
    AppDataSource.getRepository(LoanApplication).createQueryBuilder(
      "application",
    ),
    "application",
    range,
  )
    .andWhere("application.status = :rejected", {
      rejected: ApplicationStatus.REJECTED,
    })
    .getCount();
  const pendingQueries = await addRange(
    AppDataSource.getRepository(LoanQuery).createQueryBuilder("query"),
    "query",
    range,
  )
    .andWhere("query.status IN (:...openStatuses)", {
      openStatuses: [
        QueryStatus.OPEN,
        QueryStatus.ASSIGNED,
        QueryStatus.IN_PROGRESS,
      ],
    })
    .getCount();

  const [
    leadByStatus,
    leadBySource,
    applicationByStatus,
    applicationByProduct,
    applicationByLender,
    documentByStatus,
    queryByStatus,
    creditByStatus,
    sanctionSummary,
    funnel,
    recentActivity,
  ] = await Promise.all([
    addRange(
      AppDataSource.getRepository(Lead).createQueryBuilder("lead"),
      "lead",
      range,
    )
      .select("lead.status", "value")
      .addSelect("COUNT(*)", "count")
      .groupBy("lead.status")
      .orderBy("count", "DESC")
      .getRawMany<CountRow>(),
    addRange(
      AppDataSource.getRepository(Lead)
        .createQueryBuilder("lead")
        .leftJoin("lead.source", "source"),
      "lead",
      range,
    )
      .select("COALESCE(source.name, 'Unattributed')", "value")
      .addSelect("COUNT(*)", "count")
      .groupBy("source.name")
      .orderBy("count", "DESC")
      .getRawMany<CountRow>(),
    addRange(
      AppDataSource.getRepository(LoanApplication).createQueryBuilder(
        "application",
      ),
      "application",
      range,
    )
      .andWhere("application.status NOT IN (:...phaseEightStatuses)", {
        phaseEightStatuses,
      })
      .select("application.status", "value")
      .addSelect("COUNT(*)", "count")
      .groupBy("application.status")
      .orderBy("count", "DESC")
      .getRawMany<CountRow>(),
    addRange(
      AppDataSource.getRepository(LoanApplication)
        .createQueryBuilder("application")
        .leftJoin("application.product", "product"),
      "application",
      range,
    )
      .select("product.name", "value")
      .addSelect("COUNT(*)", "count")
      .groupBy("product.name")
      .orderBy("count", "DESC")
      .getRawMany<CountRow>(),
    addRange(
      AppDataSource.getRepository(LoanApplication)
        .createQueryBuilder("application")
        .leftJoin("application.lender", "lender"),
      "application",
      range,
    )
      .andWhere("application.lender_id IS NOT NULL")
      .select("lender.name", "name")
      .addSelect("COUNT(*)", "applications")
      .addSelect(
        "SUM(CASE WHEN application.status = :sanctioned THEN 1 ELSE 0 END)",
        "approved",
      )
      .setParameter("sanctioned", ApplicationStatus.SANCTIONED)
      .groupBy("lender.name")
      .orderBy("applications", "DESC")
      .getRawMany<{ name: string; applications: string; approved: string }>(),
    addRange(
      AppDataSource.getRepository(Document).createQueryBuilder("document"),
      "document",
      range,
    )
      .select("document.status", "value")
      .addSelect("COUNT(*)", "count")
      .groupBy("document.status")
      .orderBy("count", "DESC")
      .getRawMany<CountRow>(),
    addRange(
      AppDataSource.getRepository(LoanQuery).createQueryBuilder("query"),
      "query",
      range,
    )
      .select("query.status", "value")
      .addSelect("COUNT(*)", "count")
      .groupBy("query.status")
      .orderBy("count", "DESC")
      .getRawMany<CountRow>(),
    addRange(
      AppDataSource.getRepository(CreditAssessment).createQueryBuilder(
        "credit",
      ),
      "credit",
      range,
    )
      .select(
        "COALESCE(NULLIF(credit.credit_status, ''), 'unspecified')",
        "value",
      )
      .addSelect("COUNT(*)", "count")
      .groupBy("credit.credit_status")
      .orderBy("count", "DESC")
      .getRawMany<CountRow>(),
    addRange(
      AppDataSource.getRepository(Sanction).createQueryBuilder("sanction"),
      "sanction",
      range,
    )
      .select("COUNT(*)", "total")
      .addSelect(
        "SUM(CASE WHEN sanction.customer_accepted = 1 THEN 1 ELSE 0 END)",
        "accepted",
      )
      .getRawOne<{ total: string; accepted: string }>(),
    Promise.all([
      countCreated(Lead, "lead", range),
      countCreated(EligibilityCheck, "eligibility", range),
      countCreated(Document, "document", range),
      countCreated(LoanApplication, "application", range),
      countCreated(CreditAssessment, "credit", range),
      countCreated(LoanQuery, "query", range),
      countCreated(Sanction, "sanction", range),
      countCreated(Agreement, "agreement", range),
    ]),
    includeAudit
      ? addRange(
          AppDataSource.getRepository(AuditLog).createQueryBuilder("audit"),
          "audit",
          range,
        )
          .select([
            "audit.id AS id",
            "audit.module AS module",
            "audit.action AS action",
            "audit.entity_type AS entityType",
            "audit.created_at AS createdAt",
          ])
          .orderBy("audit.created_at", "DESC")
          .take(10)
          .getRawMany<{
            id: string;
            module: string;
            action: string;
            entityType: string;
            createdAt: Date;
          }>()
      : Promise.resolve([]),
  ]);

  const toBreakdown = (rows: CountRow[]) =>
    rows.map((row) => ({
      label: row.value ?? "Unspecified",
      count: toCount(row.count),
    }));
  const totalDocuments = documentByStatus.reduce(
    (sum: number, row: CountRow) => sum + toCount(row.count),
    0,
  );
  const queryBreakdown = toBreakdown(queryByStatus);
  const sanctionTotal = toCount(sanctionSummary?.total);
  const sanctionsAccepted = toCount(sanctionSummary?.accepted);

  return {
    range: { preset: range.preset, from: range.from, to: range.to },
    kpis: {
      customers,
      leads,
      applications,
      sanctionedApplications,
      activeLeads,
      applicationsInProgress,
      rejectedApplications,
      pendingQueries,
    },
    leadOverview: {
      byStatus: toBreakdown(leadByStatus),
      bySource: toBreakdown(leadBySource),
    },
    applicationOverview: { byStatus: toBreakdown(applicationByStatus) },
    products: toBreakdown(applicationByProduct),
    lenders: applicationByLender.map(
      (row: { name: string; applications: string; approved: string }) => ({
        name: row.name,
        applications: toCount(row.applications),
        approved: toCount(row.approved),
      }),
    ),
    documents: {
      total: totalDocuments,
      byStatus: toBreakdown(documentByStatus),
    },
    operations: {
      queries: {
        total: queryBreakdown.reduce(
          (sum: number, row: { label: string; count: number }) =>
            sum + row.count,
          0,
        ),
        byStatus: queryBreakdown,
      },
      credit: {
        total: creditByStatus.reduce(
          (sum: number, row: CountRow) => sum + toCount(row.count),
          0,
        ),
        byStatus: toBreakdown(creditByStatus),
      },
      sanctions: {
        total: sanctionTotal,
        accepted: sanctionsAccepted,
        pendingAcceptance: sanctionTotal - sanctionsAccepted,
      },
    },
    funnel: [
      ["Leads", funnel[0]],
      ["Eligibility", funnel[1]],
      ["Documents", funnel[2]],
      ["Applications", funnel[3]],
      ["Credit assessments", funnel[4]],
      ["Queries", funnel[5]],
      ["Sanctions", funnel[6]],
      ["Agreements", funnel[7]],
    ].map(([label, count]) => ({ label, count: Number(count) })),
    activity: { available: includeAudit, items: recentActivity },
  };
}

type PerformanceMonth = { month: string; startsAt: Date; endsAt: Date; previousStartsAt: Date; previousEndsAt: Date };
const KOLKATA_OFFSET_MS = 330 * 60 * 1000;
const count = async (query: SelectQueryBuilder<ObjectLiteral>) => query.getCount();
const asNumber = (value: string | number | null | undefined) => Number(value ?? 0);

export function resolvePerformanceMonth(value?: string): PerformanceMonth {
  const nowInKolkata = new Date(Date.now() + KOLKATA_OFFSET_MS);
  const month = value && /^\d{4}-\d{2}$/.test(value) ? value : nowInKolkata.toISOString().slice(0, 7);
  const [year, monthNumber] = month.split("-").map(Number);
  const kolkataMidnight = (y: number, m: number) => new Date(Date.UTC(y, m, 1) - KOLKATA_OFFSET_MS);
  const startsAt = kolkataMidnight(year, monthNumber - 1);
  const endsAt = kolkataMidnight(year, monthNumber);
  const previousStartsAt = kolkataMidnight(year, monthNumber - 2);
  return { month, startsAt, endsAt, previousStartsAt, previousEndsAt: startsAt };
}

function customerQuery(auth: AuthenticatedUser) {
  const query = AppDataSource.getRepository(Customer).createQueryBuilder("customer");
  scopeCustomers(query, auth);
  return query;
}
function leadQuery(auth: AuthenticatedUser) {
  const query = AppDataSource.getRepository(Lead).createQueryBuilder("lead").leftJoin("lead.customer", "customer");
  scopeLeads(query, auth);
  return query;
}
function during<T extends ObjectLiteral>(query: SelectQueryBuilder<T>, alias: string, startsAt: Date, endsAt: Date) {
  return query.andWhere(`${alias}.created_at >= :startsAt AND ${alias}.created_at < :endsAt`, { startsAt, endsAt });
}
function grouped<T extends ObjectLiteral>(query: SelectQueryBuilder<T>, column: string) {
  return query.select(column, "label").addSelect("COUNT(*)", "count").groupBy(column).orderBy("count", "DESC").getRawMany<{ label: string; count: string }>();
}
function progress(achieved: number, target?: number) {
  if (target === undefined || target <= 0) return { target: null, achieved, percent: null, remaining: null };
  return { target, achieved, percent: Math.min(100, Math.round((achieved / target) * 100)), remaining: Math.max(0, target - achieved) };
}
function kolkataTodayRange(now = new Date()) {
  const local = new Date(now.getTime() + KOLKATA_OFFSET_MS);
  const startsAt = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - KOLKATA_OFFSET_MS);
  return { startsAt, endsAt: new Date(startsAt.getTime() + 86_400_000) };
}

export async function getMyPerformance(auth: AuthenticatedUser, period: PerformanceMonth) {
  const monthFilter = (query: SelectQueryBuilder<any>, alias: string) => during(query, alias, period.startsAt, period.endsAt);
  const [customers, leads, createdCustomers, assignedCustomers, createdLeads, assignedLeads, newCustomers, newLeads, priorCustomers, priorLeads, customerStatus, leadStatus, unknownLeadCreators, target] = await Promise.all([
    count(customerQuery(auth)), count(leadQuery(auth)),
    count(monthFilter(customerQuery(auth).andWhere("customer.created_by_user_id = :id", { id: auth.id }), "customer")),
    count(customerQuery(auth).andWhere("customer.assigned_rm_id = :id", { id: auth.id })),
    count(monthFilter(leadQuery(auth).andWhere("lead.created_by_user_id = :id", { id: auth.id }), "lead")),
    count(leadQuery(auth).andWhere("lead.assigned_to_id = :id", { id: auth.id })),
    count(monthFilter(customerQuery(auth), "customer")), count(monthFilter(leadQuery(auth), "lead")),
    count(during(customerQuery(auth), "customer", period.previousStartsAt, period.previousEndsAt)), count(during(leadQuery(auth), "lead", period.previousStartsAt, period.previousEndsAt)),
    grouped(customerQuery(auth), "customer.lifecycle_status"), grouped(leadQuery(auth), "lead.status"),
    count(leadQuery(auth).andWhere("lead.created_by_user_id IS NULL")),
    AppDataSource.getRepository(EmployeeMonthlyTarget).findOneBy({ userId: auth.id, month: `${period.month}-01` }),
  ]);
  const weeks = await Promise.all([0, 1, 2, 3, 4].map(async index => {
    const start = new Date(period.startsAt); start.setUTCDate(start.getUTCDate() + index * 7);
    const end = index === 4 || new Date(start.getTime() + 7 * 86400000) > period.endsAt ? period.endsAt : new Date(start.getTime() + 7 * 86400000);
    return Promise.all([count(during(customerQuery(auth), "customer", start, end)), count(during(leadQuery(auth), "lead", start, end))]);
  }));
  const today = kolkataTodayRange();
  const [todayCustomers, todayLeads] = await Promise.all([count(during(customerQuery(auth), "customer", today.startsAt, today.endsAt)), count(during(leadQuery(auth), "lead", today.startsAt, today.endsAt))]);
  return {
    month: period.month,
    kpis: { customers, leads, createdCustomers, assignedCustomers, createdLeads, assignedLeads, customerChange: newCustomers - priorCustomers, leadChange: newLeads - priorLeads },
    targets: { customers: progress(createdCustomers, target?.customerTarget), leads: progress(createdLeads, target?.leadTarget) },
    customerStatus: customerStatus.map(row => ({ label: row.label, count: asNumber(row.count) })),
    leadStatus: leadStatus.map(row => ({ label: row.label, count: asNumber(row.count) })),
    trend: weeks.map(([customerCount, leadCount], index) => ({ label: `Week ${index + 1}`, customers: customerCount, leads: leadCount })),
    activity: { todayCustomers, todayLeads, monthCustomers: newCustomers, monthLeads: newLeads },
    dataQuality: { unknownLeadCreators, message: unknownLeadCreators ? "Some legacy leads have no recorded creator and are excluded from Created by Me metrics." : null },
  };
}

export async function getAdminPerformance(period: PerformanceMonth, search?: string) {
  const users = await AppDataSource.getRepository(User).createQueryBuilder("user").where("user.status = :status", { status: RecordStatus.ACTIVE }).andWhere("user.deleted_at IS NULL").andWhere(search ? "CONCAT(user.first_name, ' ', COALESCE(user.last_name, '')) LIKE :search" : "1=1", search ? { search: `%${search}%` } : {}).getMany();
  const roleRows = await AppDataSource.getRepository(UserRole).createQueryBuilder("membership").innerJoin(Role, "role", "role.id = membership.role_id").select(["membership.user_id AS userId", "role.name AS roleName"]).getRawMany<{ userId: string; roleName: string }>();
  const targetRows = await AppDataSource.getRepository(EmployeeMonthlyTarget).findBy({ month: `${period.month}-01` });
  const targetByUser = new Map(targetRows.map(row => [row.userId, row]));
  const rows = await Promise.all(users.map(async user => {
    const [customersCreated, customersAssigned, leadsCreated, leadsAssigned] = await Promise.all([
      count(during(AppDataSource.getRepository(Customer).createQueryBuilder("customer").where("customer.created_by_user_id = :id", { id: user.id }), "customer", period.startsAt, period.endsAt)),
      count(AppDataSource.getRepository(Customer).createQueryBuilder("customer").where("customer.assigned_rm_id = :id", { id: user.id })),
      count(during(AppDataSource.getRepository(Lead).createQueryBuilder("lead").where("lead.created_by_user_id = :id", { id: user.id }), "lead", period.startsAt, period.endsAt)),
      count(AppDataSource.getRepository(Lead).createQueryBuilder("lead").where("lead.assigned_to_id = :id", { id: user.id })),
    ]);
    const target = targetByUser.get(user.id);
    return { id: user.id, name: `${user.firstName} ${user.lastName ?? ""}`.trim(), role: roleRows.filter(item => item.userId === user.id).map(item => item.roleName).join(", ") || "—", customersCreated, customersAssigned, leadsCreated, leadsAssigned, customerTarget: target?.customerTarget ?? null, leadTarget: target?.leadTarget ?? null, customerAchievement: progress(customersCreated, target?.customerTarget).percent, leadAchievement: progress(leadsCreated, target?.leadTarget).percent };
  }));
  const totals = rows.reduce((sum, row) => ({ employees: sum.employees + 1, customers: sum.customers + row.customersCreated, leads: sum.leads + row.leadsCreated, customerTarget: sum.customerTarget + (row.customerTarget ?? 0), leadTarget: sum.leadTarget + (row.leadTarget ?? 0) }), { employees: 0, customers: 0, leads: 0, customerTarget: 0, leadTarget: 0 });
  return { month: period.month, summary: { ...totals, customerAchievement: totals.customerTarget ? Math.round(totals.customers / totals.customerTarget * 100) : null, leadAchievement: totals.leadTarget ? Math.round(totals.leads / totals.leadTarget * 100) : null }, employees: rows };
}

export async function setMonthlyTarget(userId: string, month: string, customerTarget: number, leadTarget: number) {
  const repository = AppDataSource.getRepository(EmployeeMonthlyTarget);
  const existing = await repository.findOneBy({ userId, month: `${month}-01` });
  return repository.save(existing ? { ...existing, customerTarget, leadTarget } : { userId, month: `${month}-01`, customerTarget, leadTarget });
}
