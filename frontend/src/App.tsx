import { Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./shared/auth/AuthContext";
import { AuthPage } from "./shared/auth/AuthPage";
import { RoleGuard } from "./shared/auth/RoleGuard";
import { CitizenHelper } from "./apps/citizen/CitizenHelper";
import { CitizenHome } from "./apps/citizen/CitizenHome";
import { CitizenIncidentRoom } from "./apps/citizen/CitizenIncidentRoom";
import { CitizenLayout } from "./apps/citizen/CitizenLayout";
import { CitizenReport } from "./apps/citizen/CitizenReport";
import { CitizenSafety } from "./apps/citizen/CitizenSafety";
import { DashboardHelpers } from "./apps/dashboard/DashboardHelpers";
import { DashboardIntelligence } from "./apps/dashboard/DashboardIntelligence";
import { DashboardLayout } from "./apps/dashboard/DashboardLayout";
import { DashboardMap } from "./apps/dashboard/DashboardMap";
import { DashboardOverview } from "./apps/dashboard/DashboardOverview";
import { DashboardRelay } from "./apps/dashboard/DashboardRelay";
import { DashboardReports } from "./apps/dashboard/DashboardReports";
import { DashboardTimeline } from "./apps/dashboard/DashboardTimeline";
import { LandingPage } from "./apps/landing/LandingPage";

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/auth" element={<AuthPage defaultMode="login" />} />
        <Route path="/login" element={<AuthPage defaultMode="login" />} />
        <Route path="/signup" element={<AuthPage defaultMode="signup" />} />

        {/* Experience 1: Structurally separate Mobile Citizen App */}
        <Route path="/citizen" element={<CitizenLayout />}>
          <Route index element={<CitizenHome />} />
          <Route path="report" element={<CitizenReport />} />
          <Route path="incident" element={<CitizenIncidentRoom />} />
          <Route
            path="helper"
            element={
              <RoleGuard
                allowedRoles={["helper", "coordinator"]}
                areaLabel="Volunteer Helper Workspace"
              >
                <CitizenHelper />
              </RoleGuard>
            }
          />
          <Route path="safety" element={<CitizenSafety />} />
        </Route>

        {/* Experience 2: Structurally separate Desktop Coordination Dashboard */}
        <Route
          path="/dashboard"
          element={
            <RoleGuard
              allowedRoles={["coordinator"]}
              areaLabel="Desktop Coordination Dashboard"
            >
              <DashboardLayout />
            </RoleGuard>
          }
        >
          <Route index element={<DashboardOverview />} />
          <Route path="map" element={<DashboardMap />} />
          <Route path="reports" element={<DashboardReports />} />
          <Route path="intelligence" element={<DashboardIntelligence />} />
          <Route path="timeline" element={<DashboardTimeline />} />
          <Route path="relay" element={<DashboardRelay />} />
          <Route path="helpers" element={<DashboardHelpers />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  );
}
