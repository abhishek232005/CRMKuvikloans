import { createHash } from 'node:crypto';

/** Shared MySQL advisory-lock namespace for CRM and Calling Customer creation. */
export function customerIdentityLockName(type: 'mobile' | 'email', value: string) {
  return `crm-customer-${createHash('sha256').update(`${type}:${value}`).digest('hex').slice(0, 48)}`;
}
