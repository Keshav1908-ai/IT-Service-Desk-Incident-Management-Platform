import { useAuth, PERM } from "@/lib/auth";
import AdminDashboard from "./AdminDashboard";
import EmployeeDashboard from "./EmployeeDashboard";
import EngineerDashboard from "./EngineerDashboard";
import ManagerDashboard from "./ManagerDashboard";

/** Each role lands on the dashboard that matches its job; data comes from role-specific endpoints. */
export default function DashboardPage() {
  const { can } = useAuth();
  if (can(PERM.DASHBOARD_ADMIN)) return <AdminDashboard />;
  if (can(PERM.DASHBOARD_MANAGER)) return <ManagerDashboard />;
  if (can(PERM.DASHBOARD_ENGINEER)) return <EngineerDashboard />;
  return <EmployeeDashboard />;
}
