import bcrypt from 'bcrypt';
import { AppDataSource } from '../config/data-source';
import { RecordStatus } from '../constants/enums';
import { Permission, Role, RolePermission, User, UserRole } from '../entities/access.entities';
import { legacyEmployeeEmail } from '../services/employee-email';

const employees = [
  ['Kunal', 'Reniwal', 'kunalreniwal@kuvikloans.com'], ['Deepanshi', 'Reniwal', 'deepanshireniwal@kuvikloans.com'], ['Vivek K', 'Pandey', 'vivekkpandey@kuvikloans.com'], ['Pankaj', 'Kumawat', 'pankaj.kumawat@kuvikloans.com'], ['Radha', 'Koli', 'radha.koli@kuvikloans.com'], ['Sahil', 'Sain', 'sahil.sain@kuvikloans.com'], ['Disha', 'Sanwariya', 'disha.sanwariya@kuvikloans.com'], ['Anil', '', 'anil@kuvikloans.com'], ['Fardeen', 'Khan', 'fardeen@kuvikloans.com'], ['Jyoti', 'Mishra', 'jyoti@kuvikloans.com'], ['Divya', 'Nawal', 'divya@kuvikloans.com'], ['Tamanna', 'Ojwani', 'tamnnaojwani@kuvikloans.com'],
] as const;
const employeePermissions = ['customers.view', 'customers.create', 'customers.update', 'leads.view', 'leads.create', 'leads.update', 'leads.share', 'applications.view', 'applications.create', 'applications.update', 'documents.view', 'documents.upload'];

async function seedEmployees() {
  await AppDataSource.initialize();
  try {
    await AppDataSource.transaction(async manager => {
      const roles = manager.getRepository(Role);
      let role = await roles.findOneBy({ code: 'sales_executive' });
      if (!role) role = await roles.save({ code: 'sales_executive', name: 'Sales Executive', status: RecordStatus.ACTIVE });
      const permissionRepo = manager.getRepository(Permission);
      for (const code of employeePermissions) {
        let permission = await permissionRepo.findOneBy({ code });
        if (!permission) permission = await permissionRepo.save({ code, module: code.split('.')[0], name: code });
        await manager.createQueryBuilder().insert().into(RolePermission).values({ roleId: role.id, permissionId: permission.id }).orIgnore().execute();
      }
      const userRepo = manager.getRepository(User);
      for (const [firstName, lastName, rawEmail] of employees) {
        const email = rawEmail.toLowerCase();
        let user = await userRepo.findOneBy({ email })
          ?? await userRepo.findOneBy({ email: legacyEmployeeEmail(email) ?? '' });
        if (!user) user = await userRepo.save({ email, firstName, lastName: lastName || undefined, passwordHash: await bcrypt.hash('Kuvik@1234', 12), status: RecordStatus.ACTIVE });
        await manager.createQueryBuilder().insert().into(UserRole).values({ userId: user.id, roleId: role.id }).orIgnore().execute();
      }
    });
    const emails = employees.map(([, , email]) => email.toLowerCase());
    const users = await AppDataSource.getRepository(User).findBy(emails.map(email => ({ email })));
    console.info(`Employee seed complete: ${users.length}/${employees.length} accounts present; existing accounts were preserved.`);
  } finally {
    await AppDataSource.destroy();
  }
}

seedEmployees().catch((error: unknown) => { console.error('Employee seed failed:', error); process.exitCode = 1; });
