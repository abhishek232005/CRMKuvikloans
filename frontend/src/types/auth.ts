export type CurrentUser = {
  id: string;
  email: string;
  firstName?: string;
  lastName?: string | null;
  roles: string[];
  permissions: string[];
};
