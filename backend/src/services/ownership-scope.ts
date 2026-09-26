import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import type { AuthenticatedUser } from './auth.service';

export function scopeCustomers<T extends ObjectLiteral>(query: SelectQueryBuilder<T>, auth?: AuthenticatedUser) {
  if (auth && !auth.permissions.includes('customers.view_all') && !auth.roles.includes('super_admin')) query.andWhere('(customer.created_by_user_id = :viewerId OR customer.assigned_rm_id = :viewerId)', { viewerId: auth.id });
  return query;
}

export function scopeLeads<T extends ObjectLiteral>(query: SelectQueryBuilder<T>, auth?: AuthenticatedUser) {
  if (auth && !auth.permissions.includes('leads.view_all') && !auth.roles.includes('super_admin')) query.andWhere('(lead.assigned_to_id = :viewerId OR customer.created_by_user_id = :viewerId OR customer.assigned_rm_id = :viewerId)', { viewerId: auth.id });
  return query;
}

export function scopeApplications<T extends ObjectLiteral>(query: SelectQueryBuilder<T>, auth?: AuthenticatedUser) {
  if (auth && !auth.permissions.includes('applications.view_all') && !auth.roles.includes('super_admin')) query.andWhere('(application.assigned_rm_id = :viewerId OR customer.created_by_user_id = :viewerId OR customer.assigned_rm_id = :viewerId)', { viewerId: auth.id });
  return query;
}
