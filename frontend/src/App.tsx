import type React from 'react'
import { useHashRoute, type PageId } from './hooks/useHashRoute'
import { LiveDataProvider } from './hooks/useLiveData'
import { AppLayout } from './layouts/AppLayout'
import { AnalyticsPage } from './pages/AnalyticsPage'
import { IncidentsPage } from './pages/IncidentsPage'
import { LiveMonitoringPage } from './pages/LiveMonitoringPage'
import { OverviewPage } from './pages/OverviewPage'
import { ReportsPage } from './pages/ReportsPage'
import { SettingsPage } from './pages/SettingsPage'
import { SimulationPage } from './pages/SimulationPage'

export default function App() {
  const [page, navigate] = useHashRoute()
  const pages: Record<PageId, React.ReactNode> = {
    overview: <OverviewPage onNavigate={navigate} />,
    live: <LiveMonitoringPage />,
    analytics: <AnalyticsPage tab="analytics" onNavigate={navigate} />,
    congestion: <AnalyticsPage tab="congestion" onNavigate={navigate} />,
    priority: <AnalyticsPage tab="priority" onNavigate={navigate} />,
    simulation: <SimulationPage />,
    evaluation: <AnalyticsPage tab="evaluation" onNavigate={navigate} />,
    incidents: <IncidentsPage />,
    reports: <ReportsPage />,
    settings: <SettingsPage />,
  }
  return (
    <LiveDataProvider>
      <AppLayout page={page} onNavigate={navigate}>
        {pages[page]}
      </AppLayout>
    </LiveDataProvider>
  )
}
