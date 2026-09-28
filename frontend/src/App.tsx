import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { AppLayout } from "./layouts/AppLayout";
import {
  DashboardPage,
  RolesPage,
  SettingsPage,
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
  return user?.roles.includes("sales_executive") && !user.roles.some(role => ['super_admin', 'master_admin'].includes(role))
    ? <Navigate to="/customers" replace />
    : <Outlet />;
}
function AdminSettingsOnly() {
  const { user } = useAuth();
  return user?.roles.some(role => ['super_admin', 'master_admin'].includes(role)) ? <Outlet /> : <Navigate to="/customers" replace />;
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
            <Route path="/customers" element={<CustomersPage />} />
            <Route path="/customers/new" element={<NewCustomerPage />} />
            <Route path="/customers/:id/edit" element={<EditCustomerPage />} />
            <Route path="/customers/:id" element={<CustomerDetailPage />} />
            <Route path="/leads" element={<LeadsPage />} />
            <Route path="/leads/new" element={<NewLeadPage />} />
            <Route path="/leads/:id/edit" element={<EditLeadPage />} />
            <Route path="/leads/:id" element={<LeadDetailPage />} />
            <Route element={<AdminModulesOnly />}>
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/applications" element={<ApplicationsPage />} />
            <Route path="/applications/new" element={<NewApplicationPage />} />
            <Route path="/applications/:id/edit" element={<EditApplicationPage />} />
            <Route path="/applications/:id" element={<ApplicationDetailPage />} />
            <Route path="/products" element={<ProductsPage />} />
            <Route path="/products/new" element={<NewProductPage />} />
            <Route path="/products/:id" element={<ProductDetailPage />} />
            <Route path="/lenders" element={<LendersPage />} />
            <Route path="/lenders/new" element={<NewLenderPage />} />
            <Route path="/lenders/:id" element={<LenderDetailPage />} />
            <Route path="/eligibility" element={<EligibilityPage />} />
            <Route path="/documents" element={<DocumentsPage />} />
            <Route path="/users" element={<UsersPage />} />
            <Route path="/roles" element={<RolesPage />} />
            </Route>
            <Route element={<AdminSettingsOnly />}>
              <Route path="/settings" element={<SettingsPage />} />
            </Route>
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </AuthProvider>
  );
}
