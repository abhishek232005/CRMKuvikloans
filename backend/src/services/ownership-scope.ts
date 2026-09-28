import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import type { AuthenticatedUser } from './auth.service';

export function scopeCustomers<T extends ObjectLiteral>(query: SelectQueryBuilder<T>, auth?: AuthenticatedUser) {
  if (auth && !auth.permissions.includes('customers.view_all') && !auth.roles.some(role => ['super_admin', 'master_admin'].includes(role))) query.andWhere(`(customer.created_by_user_id = :viewerId OR customer.assigned_rm_id = :viewerId OR EXISTS (SELECT 1 FROM users teamMember INNER JOIN teams team ON team.id = teamMember.team_id AND team.deleted_at IS NULL WHERE team.manager_user_id = :viewerId AND (teamMember.id = customer.created_by_user_id OR teamMember.id = customer.assigned_rm_id)))`, { viewerId: auth.id });
  return query;
}

export function scopeLeads<T extends ObjectLiteral>(query: SelectQueryBuilder<T>, auth?: AuthenticatedUser) {
  if (auth && !auth.permissions.includes('leads.view_all') && !auth.roles.some(role => ['super_admin', 'master_admin'].includes(role))) query.andWhere(`(lead.assigned_to_id = :viewerId OR customer.created_by_user_id = :viewerId OR customer.assigned_rm_id = :viewerId OR EXISTS (SELECT 1 FROM lead_shares leadShare WHERE leadShare.lead_id = lead.id AND leadShare.deleted_at IS NULL AND (leadShare.shared_by_id = :viewerId OR leadShare.shared_to_id = :viewerId)) OR EXISTS (SELECT 1 FROM users teamMember INNER JOIN teams team ON team.id = teamMember.team_id AND team.deleted_at IS NULL WHERE team.manager_user_id = :viewerId AND (teamMember.id = lead.assigned_to_id OR teamMember.id = customer.created_by_user_id OR teamMember.id = customer.assigned_rm_id)))`, { viewerId: auth.id });
  return query;
}

export function scopeApplications<T extends ObjectLiteral>(query: SelectQueryBuilder<T>, auth?: AuthenticatedUser) {
  if (auth && !auth.permissions.includes('applications.view_all') && !auth.roles.some(role => ['super_admin', 'master_admin'].includes(role))) query.andWhere(`(application.assigned_rm_id = :viewerId OR customer.created_by_user_id = :viewerId OR customer.assigned_rm_id = :viewerId OR EXISTS (SELECT 1 FROM users teamMember INNER JOIN teams team ON team.id = teamMember.team_id AND team.deleted_at IS NULL WHERE team.manager_user_id = :viewerId AND (teamMember.id = application.assigned_rm_id OR teamMember.id = customer.created_by_user_id OR teamMember.id = customer.assigned_rm_id)))`, { viewerId: auth.id });
  return query;
}
