import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import type { AuthenticatedUser } from './auth.service';

const PANKAJ_EMAIL = 'pankaj.kumawat@kuvikloans.com';
// Match the active employee accounts in the CRM database. Several legacy seed
// emails used personal/misspelled domains, which silently hid these employees.
export const PANKAJ_VISIBLE_EMPLOYEE_EMAILS = [
  'jyoti@kuvikloans.com',
  'tamnnaojwani@kuvikloans.com',
  'radha.koli@kuvikloans.com',
  'anil@kuvikloans.com',
  'divya@kuvikloans.com',
  'sahil.sain@kuvikloans.com',
  'disha.sanwariya@kuvikloans.com',
  'fardeen@kuvikloans.com',
];
export const isPankaj = (auth?: AuthenticatedUser) => auth?.email?.toLowerCase() === PANKAJ_EMAIL;

function scopePankajOwners<T extends ObjectLiteral>(query: SelectQueryBuilder<T>, ownershipExpressions: string[], pankajId: string) {
  query.andWhere(`(${ownershipExpressions.map(expression => `(${expression} = :pankajUserId OR EXISTS (SELECT 1 FROM users allowedOwner WHERE allowedOwner.deleted_at IS NULL AND LOWER(allowedOwner.email) IN (:...pankajVisibleEmployees) AND allowedOwner.id = ${expression}))`).join(' OR ')})`, { pankajUserId: pankajId, pankajVisibleEmployees: PANKAJ_VISIBLE_EMPLOYEE_EMAILS });
  return query;
}

export function scopeCustomers<T extends ObjectLiteral>(query: SelectQueryBuilder<T>, auth?: AuthenticatedUser) {
  if (isPankaj(auth)) {
    scopePankajOwners(query, ['customer.created_by_user_id', 'customer.assigned_rm_id'], auth!.id);
    query.andWhere(`NOT EXISTS (SELECT 1 FROM users excludedDirector WHERE LOWER(excludedDirector.email) IN (:...pankajExcludedDirectors) AND excludedDirector.id IN (customer.created_by_user_id, customer.assigned_rm_id))`, { pankajExcludedDirectors: ['vivekadmin@gmail.com', 'kunalreniwal@kuvikloans.com'] });
    return query;
  }
  if (auth && !auth.permissions.includes('customers.view_all') && !auth.roles.some(role => ['super_admin', 'master_admin'].includes(role))) query.andWhere(`(customer.created_by_user_id = :viewerId OR customer.assigned_rm_id = :viewerId OR EXISTS (SELECT 1 FROM users teamMember INNER JOIN teams team ON team.id = teamMember.team_id AND team.deleted_at IS NULL WHERE team.manager_user_id = :viewerId AND (teamMember.id = customer.created_by_user_id OR teamMember.id = customer.assigned_rm_id)))`, { viewerId: auth.id });
  return query;
}

export function scopeLeads<T extends ObjectLiteral>(query: SelectQueryBuilder<T>, auth?: AuthenticatedUser) {
  if (isPankaj(auth)) {
    scopePankajOwners(query, ['lead.assigned_to_id', 'customer.created_by_user_id', 'customer.assigned_rm_id'], auth!.id);
    query.andWhere(`NOT EXISTS (SELECT 1 FROM users excludedDirector WHERE LOWER(excludedDirector.email) IN (:...pankajExcludedDirectors) AND excludedDirector.id IN (lead.assigned_to_id, customer.created_by_user_id, customer.assigned_rm_id))`, { pankajExcludedDirectors: ['vivekadmin@gmail.com', 'kunalreniwal@kuvikloans.com'] });
    return query;
  }
  if (auth && !auth.permissions.includes('leads.view_all') && !auth.roles.some(role => ['super_admin', 'master_admin'].includes(role))) query.andWhere(`(lead.assigned_to_id = :viewerId OR customer.created_by_user_id = :viewerId OR customer.assigned_rm_id = :viewerId OR EXISTS (SELECT 1 FROM lead_shares leadShare WHERE leadShare.lead_id = lead.id AND leadShare.deleted_at IS NULL AND (leadShare.shared_by_id = :viewerId OR leadShare.shared_to_id = :viewerId)) OR EXISTS (SELECT 1 FROM users teamMember INNER JOIN teams team ON team.id = teamMember.team_id AND team.deleted_at IS NULL WHERE team.manager_user_id = :viewerId AND (teamMember.id = lead.assigned_to_id OR teamMember.id = customer.created_by_user_id OR teamMember.id = customer.assigned_rm_id)))`, { viewerId: auth.id });
  return query;
}


export function scopeApplications<T extends ObjectLiteral>(query: SelectQueryBuilder<T>, auth?: AuthenticatedUser) {
  if (auth && !auth.permissions.includes('applications.view_all') && !auth.roles.some(role => ['super_admin', 'master_admin'].includes(role))) query.andWhere(`(application.assigned_rm_id = :viewerId OR customer.created_by_user_id = :viewerId OR customer.assigned_rm_id = :viewerId OR EXISTS (SELECT 1 FROM users teamMember INNER JOIN teams team ON team.id = teamMember.team_id AND team.deleted_at IS NULL WHERE team.manager_user_id = :viewerId AND (teamMember.id = application.assigned_rm_id OR teamMember.id = customer.created_by_user_id OR teamMember.id = customer.assigned_rm_id)))`, { viewerId: auth.id });
  return query;
}
