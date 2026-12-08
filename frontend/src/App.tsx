import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { AppLayout } from "./layouts/AppLayout";
import {
  DashboardPage,
  RolesPage,
  SettingsPage,
  TeamPerformancePage,
  UsersPage,
} from "./pages/AdminPages";
import {
  ForgotPasswordPage,
  LoginPage,
  ResetPasswordPage,
} from "./pages/AuthPages";
import {
  CustomerDetailPage,
  CustomersPage,
  EditCustomerPage,
  EditLeadPage,
  LeadDetailPage,
  LeadsPage,
  NewCustomerPage,
  NewLeadPage,
} from "./pages/CrmPages";
import {
  DocumentsPage,
  EligibilityPage,
  LenderDetailPage,
  LendersPage,
  NewLenderPage,
  NewProductPage,
  ProductDetailPage,
  ProductsPage,
} from "./pages/CatalogPages";
import {
  ApplicationDetailPage,
  ApplicationsPage,
  EditApplicationPage,
  NewApplicationPage,
} from "./pages/ApplicationPages";
import { CallingPage } from "./pages/CallingPage";



function Protected() {
  const { user, loading } = useAuth();
  if (loading)
    return (
      <main className="grid min-h-screen place-items-center">Loading…</main>
    );
  return user ? <Outlet /> : <Navigate to="/login" replace />;
}
function AdminModulesOnly() {
  const { user } = useAuth();
  if (user?.email.toLowerCase() === "pankaj.kumawat@kuvikloans.com") return <Navigate to="/customers" replace />;
  return user?.roles.includes("sales_executive") && !user.roles.some(role => ['super_admin', 'master_admin'].includes(role))
    ? <Navigate to="/customers" replace />
    : <Outlet />;
}
function AdminSettingsOnly() {
  const { user } = useAuth();
  if (user?.email.toLowerCase() === "pankaj.kumawat@kuvikloans.com") return <Navigate to="/customers" replace />;
  return user?.roles.some(role => ['super_admin', 'master_admin'].includes(role)) ? <Outlet /> : <Navigate to="/customers" replace />;
}
function PermissionOnly({ permission, children }: { permission: string; children: React.ReactNode }) {
  const { can } = useAuth();
  if (can(permission)) return <>{children}</>;
  const destination = can('customers.view') ? '/dashboard'
    : can('leads.view') ? '/leads'
    : can('applications.view') ? '/applications'
    : can('products.manage') ? '/products'
    : can('lenders.manage') ? '/lenders'
    : can('documents.view') ? '/documents'
    : can('eligibility.view') ? '/eligibility'
    : can('users.view') ? '/users'
    : can('roles.view') ? '/roles'
    : '/login';
  return <Navigate to={destination} replace />;
}
function CallingAccessOnly() {
  const { can } = useAuth();
  const permitted = ['calling.campaigns.view', 'calling.queue.view', 'calling.assign', 'calling.reports.view', 'calling.callbacks.manage', 'calling.history.view'].some(can);
  return permitted ? <CallingPage /> : <Navigate to="/dashboard" replace />;
}
function DefaultRouteRedirect() {
  const { user } = useAuth();
  const { can } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  const destination = can('customers.view') ? '/dashboard'
    : can('leads.view') ? '/leads'
    : can('applications.view') ? '/applications'
    : can('products.manage') ? '/products'
    : can('lenders.manage') ? '/lenders'
    : can('documents.view') ? '/documents'
    : can('eligibility.view') ? '/eligibility'
    : can('users.view') ? '/users'
    : can('roles.view') ? '/roles'
    : '/login';
  return <Navigate to={destination} replace />;
}
export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route element={<Protected />}>
          <Route element={<AppLayout />}>
            <Route path="/customers" element={<PermissionOnly permission="customers.view"><CustomersPage /></PermissionOnly>} />
            <Route path="/customers/new" element={<PermissionOnly permission="customers.create"><NewCustomerPage /></PermissionOnly>} />
            <Route path="/customers/:id/edit" element={<PermissionOnly permission="customers.update"><EditCustomerPage /></PermissionOnly>} />
            <Route path="/customers/:id" element={<PermissionOnly permission="customers.view"><CustomerDetailPage /></PermissionOnly>} />
            <Route path="/leads" element={<PermissionOnly permission="leads.view"><LeadsPage /></PermissionOnly>} />
            <Route path="/leads/new" element={<PermissionOnly permission="leads.create"><NewLeadPage /></PermissionOnly>} />
            <Route path="/leads/:id/edit" element={<PermissionOnly permission="leads.update"><EditLeadPage /></PermissionOnly>} />
            <Route path="/leads/:id" element={<PermissionOnly permission="leads.view"><LeadDetailPage /></PermissionOnly>} />
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/calling" element={<CallingAccessOnly />} />
            <Route element={<AdminModulesOnly />}>
            <Route path="/applications" element={<PermissionOnly permission="applications.view"><ApplicationsPage /></PermissionOnly>} />
            <Route path="/applications/new" element={<PermissionOnly permission="applications.create"><NewApplicationPage /></PermissionOnly>} />
            <Route path="/applications/:id/edit" element={<PermissionOnly permission="applications.update"><EditApplicationPage /></PermissionOnly>} />
            <Route path="/applications/:id" element={<PermissionOnly permission="applications.view"><ApplicationDetailPage /></PermissionOnly>} />
            <Route path="/products" element={<PermissionOnly permission="products.manage"><ProductsPage /></PermissionOnly>} />
            <Route path="/products/new" element={<PermissionOnly permission="products.manage"><NewProductPage /></PermissionOnly>} />
            <Route path="/products/:id" element={<PermissionOnly permission="products.manage"><ProductDetailPage /></PermissionOnly>} />
            <Route path="/lenders" element={<PermissionOnly permission="lenders.manage"><LendersPage /></PermissionOnly>} />
            <Route path="/lenders/new" element={<PermissionOnly permission="lenders.manage"><NewLenderPage /></PermissionOnly>} />
            <Route path="/lenders/:id" element={<PermissionOnly permission="lenders.manage"><LenderDetailPage /></PermissionOnly>} />
            <Route path="/eligibility" element={<PermissionOnly permission="eligibility.view"><EligibilityPage /></PermissionOnly>} />
            <Route path="/documents" element={<PermissionOnly permission="documents.view"><DocumentsPage /></PermissionOnly>} />
            <Route path="/users" element={<PermissionOnly permission="users.view"><UsersPage /></PermissionOnly>} />
            <Route path="/roles" element={<PermissionOnly permission="roles.view"><RolesPage /></PermissionOnly>} />
            </Route>
            <Route element={<AdminSettingsOnly />}>
              <Route path="/team-performance" element={<TeamPerformancePage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Route>
          </Route>
        </Route>
        <Route path="*" element={<DefaultRouteRedirect />} />
      </Routes>
    </AuthProvider>
  );
}
