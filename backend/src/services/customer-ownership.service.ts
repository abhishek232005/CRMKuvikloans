import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import { AppDataSource } from '../config/data-source';
import { Permission, Role, RolePermission, User, UserRole } from '../entities/access.entities';
import { Customer } from '../entities/crm.entities';
import { Notification } from '../entities/work-finance.entities';
import type { AuthenticatedUser } from './auth.service';

export type OwnershipPerson = {
  id: string;
  name: string;
  roles: string[];
};

export function scopeCustomers<T extends ObjectLiteral>(query: SelectQueryBuilder<T>, auth?: AuthenticatedUser) {
  if (auth && !auth.permissions.includes('customers.view_all')) {
    query.andWhere('(customer.created_by_user_id = :viewerId OR customer.assigned_rm_id = :viewerId)', { viewerId: auth.id });
  }
  return query;
}

export async function ownershipPeople(userIds: Array<string | undefined>) {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  if (!ids.length) return new Map<string, OwnershipPerson>();
  const [users, memberships, roles] = await Promise.all([
    AppDataSource.getRepository(User).findByIds(ids),
    AppDataSource.getRepository(UserRole).createQueryBuilder('membership').where('membership.user_id IN (:...ids)', { ids }).getMany(),
    AppDataSource.getRepository(Role).find(),
  ]);
  const roleNames = new Map(roles.map(role => [role.id, role.name]));
  return new Map(users.map(user => [user.id, {
    id: user.id,
    name: `${user.firstName} ${user.lastName ?? ''}`.trim(),
    roles: memberships.filter(item => item.userId === user.id).map(item => roleNames.get(item.roleId)).filter((name): name is string => Boolean(name)),
  }]));
}

/** Creates only per-user, in-app notifications for active oversight users. */
export async function notifyAuditViewers(title: string, body: string) {
  const users = await AppDataSource.getRepository(User).createQueryBuilder('user')
    .innerJoin(UserRole, 'userRole', 'userRole.user_id = user.id')
    .innerJoin(RolePermission, 'rolePermission', 'rolePermission.role_id = userRole.role_id')
    .innerJoin(Permission, 'permission', 'permission.id = rolePermission.permission_id')
    .where('permission.code = :permission', { permission: 'audit.view' })
    .andWhere("user.status = 'active'")
    .andWhere('user.deleted_at IS NULL')
    .select('user.id', 'id')
    .distinct(true)
    .getRawMany<{ id: string }>();
  if (users.length) await AppDataSource.getRepository(Notification).insert(users.map(user => ({ userId: user.id, title, body })));
}

/** Notifications are a side effect; they must not turn a committed CRM write into a failed API response. */
export async function notifyAuditViewersSafely(title: string, body: string) {
  try {
    await notifyAuditViewers(title, body);
  } catch (error) {
    console.error('Unable to create audit viewer notifications:', error);
  }
}

export async function requireAccessibleCustomer(id: string, auth?: AuthenticatedUser) {
  const query = AppDataSource.getRepository(Customer).createQueryBuilder('customer').where('customer.id = :id', { id });
  scopeCustomers(query, auth);
  return query.getOne();
}
