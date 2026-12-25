import { lazy, Suspense, type ReactElement } from 'react'
import { DriverDetailPage } from '../features/drivers/DriverDetailPage'
import { VehicleDetailPage } from '../features/fleet/VehicleDetailPage'
import { MenuPage } from '../layout/MenuPage'
import { SearchPage } from '../layout/SearchPage'
import { Navigate, createBrowserRouter, type RouteObject } from 'react-router'
import { BoardPage } from '../features/board/BoardPage'
import { CarriersPage } from '../features/carriers/CarriersPage'
import { CompaniesPage } from '../features/platform/CompaniesPage'
import { HistoryPage } from '../features/platform/HistoryPage'
import { PlatformDashboardPage } from '../features/platform/PlatformDashboardPage'
import { PlansPage } from '../features/platform/PlansPage'
import { SeatRequestsPage } from '../features/platform/SeatRequestsPage'
import { ContactsPage } from '../features/platform/ContactsPage'
import { TelegramPage } from '../features/platform/TelegramPage'
import { BoardSettingsPage } from '../features/platform/BoardSettingsPage'
import { SignupPage } from '../features/platform/SignupPage'
import { DocumentTypesPage } from '../features/doctypes/DocumentTypesPage'
import { DriversPage } from '../features/drivers/DriversPage'
import { VehiclesPage } from '../features/fleet/VehiclesPage'
import { ClientsPage } from '../features/clients/ClientsPage'
import { OrderDetailPage } from '../features/orders/pages/OrderDetailPage'
import { OrdersPage } from '../features/orders/pages/OrdersPage'
import { DashboardPage } from '../features/dashboard/DashboardPage'
import { SetupPasswordPage } from '../features/auth/SetupPasswordPage'
import { LoginPage } from '../features/auth/LoginPage'
import { TermsPage } from '../features/auth/TermsPage'
import { RegisterPage } from '../features/auth/RegisterPage'
import { RouteErrorPage } from '../features/errors/RouteErrorPage'
import { NotFoundPage } from '../features/errors/NotFoundPage'
import { RequireAccess } from '../features/errors/RequireAccess'
import { ConsignmentsPage } from '../features/consignments/pages/ConsignmentsPage'
import { ConsignmentDetailPage } from '../features/consignments/pages/ConsignmentDetailPage'
import { DocumentsPage } from '../features/documents/DocumentsPage'
import { TemplatesPage } from '../features/documents/TemplatesPage'
import { FinancePage } from '../features/finance/FinancePage'
import { InvoiceDetailPage } from '../features/finance/InvoiceDetailPage'
import { InvoiceFormPage } from '../features/finance/InvoiceFormPage'
import { FinanceSettingsPage } from '../features/finance/FinanceSettingsPage'
import { ReadyInvoicesPage } from '../features/finance/ReadyInvoicesPage'
import { ProfitPage } from '../features/finance/ProfitPage'
import { LabelsPage } from '../features/labels/LabelsPage'
import { GpsPage } from '../features/gps/GpsPage'
import { GpsSettingsPage } from '../features/gps/GpsSettingsPage'
import { DriverLayout } from '../features/driver/DriverLayout'
import { DriverRedirect, RequireDriver } from '../features/driver/Gates'
import { ProfilePage as DriverProfilePage } from '../features/driver/ProfilePage'
import { TripReportPage as DriverTripReportPage } from '../features/driver/TripReportPage'
import { TripPage as DriverTripPage } from '../features/driver/TripPage'
import { TripsPage as DriverTripsPage } from '../features/driver/TripsPage'
import { NotificationSettingsPage } from '../features/notifications/NotificationSettingsPage'
import { InspectionPage as DriverInspectionPage } from '../features/maintenance/InspectionPage'
import { MaintenancePage } from '../features/maintenance/MaintenancePage'
import { ReportsPage } from '../features/reports/ReportsPage'
import { OcrSettingsPage } from '../features/ocr/OcrSettingsPage'
import { MailPage } from '../features/mail/MailPage'
import { KnowledgePage } from '../features/knowledge/KnowledgePage'
import { MessengerPage } from '../features/messenger/MessengerPage'
import { MailSettingsPage } from '../features/mail/MailSettingsPage'
import { LoginAuditPage } from '../features/settings/audit/LoginAuditPage'
import { BrandingPage } from '../features/settings/company/BrandingPage'
import { CompanyPage } from '../features/settings/company/CompanyPage'
import { LegalEntityPage } from '../features/settings/company/LegalEntityPage'
import { DepartmentsPage } from '../features/settings/departments/DepartmentsPage'
import { HandbooksPage } from '../features/settings/handbooks/HandbooksPage'
import { ModulesPage } from '../features/settings/modules/ModulesPage'
import { NumberingPage } from '../features/settings/numbering/NumberingPage'
import { RolesPage } from '../features/settings/roles/RolesPage'
import { SettingsIndex } from '../features/settings/SettingsIndex'
import { SettingsLayout } from '../features/settings/SettingsLayout'
import { UsersPage } from '../features/settings/users/UsersPage'
import { ProfilePage } from '../features/profile/ProfilePage'
import { WelcomePage } from '../features/welcome/WelcomePage'
import { TrashPage } from '../features/trash/TrashPage'
import { PartyDetailPage } from '../features/parties/pages/PartyDetailPage'
import { TripDetailPage } from '../features/trips/pages/TripDetailPage'
import { TripsPage } from '../features/trips/pages/TripsPage'
import { AppLayout } from '../layout/AppLayout'
import { NAV, flattenNav, type NavItem } from '../layout/nav'
import { BoardPage as PocketBoardPage } from '../features/pocket/BoardPage'
import { ExpensesPage as PocketExpensesPage } from '../features/pocket/ExpensesPage'
import { NewTripPage as PocketNewTripPage } from '../features/pocket/NewTripPage'
import { SummaryPage as PocketSummaryPage } from '../features/pocket/SummaryPage'
import { VehiclePage as PocketVehiclePage } from '../features/pocket/VehiclePage'
import { PlatformMenuPage } from '../features/platform/PlatformMenuPage'
import { PlatformLayout } from '../features/platform/PlatformLayout'
import { RequirePlatform } from '../shared/auth/RequirePlatform'
import { RequireAuth } from '../shared/auth/RequireAuth'
import { Spinner } from '../shared/ui/Spinner'
import { RootRoute } from './RootRoute'

/** Редактор шаблонов тянет Tiptap: отдельный чанк, грузится только при открытии шаблона. */
const TemplateEditorPage = lazy(() => import('../features/documents/TemplateEditorPage').then((m) => ({ default: m.TemplateEditorPage })))

/** Страница «Документ» (печатная форма счёта) тянет Tiptap: отдельный чанк. */
const DocumentPage = lazy(() => import('../features/documents/DocumentPage').then((m) => ({ default: m.DocumentPage })))

const PAGES: Record<string, () => ReactElement> = {
  '/': DashboardPage,
  '/clients': ClientsPage,
  '/carriers': CarriersPage,
  '/board': BoardPage,
  '/orders': OrdersPage,
  '/consignments': ConsignmentsPage,
  '/trips': TripsPage,
  '/vehicles': VehiclesPage,
  '/drivers': DriversPage,
  '/finance': FinancePage,
  '/documents': DocumentsPage,
  '/trash': TrashPage,
  '/settings/company': CompanyPage,
  '/settings/legal-entity': LegalEntityPage,
  '/settings/branding': BrandingPage,
  '/settings/users': UsersPage,
  '/settings/departments': DepartmentsPage,
  '/settings/roles': RolesPage,
  '/settings/handbooks': HandbooksPage,
  '/settings/finance': FinanceSettingsPage,
  '/settings/audit': LoginAuditPage,
  '/settings/labels': LabelsPage,
  '/gps': GpsPage,
  '/settings/gps': GpsSettingsPage,
  '/reports': ReportsPage,
  '/maintenance': MaintenancePage,
  '/settings/ocr': OcrSettingsPage,
  '/settings/notifications': NotificationSettingsPage,
  '/mail': MailPage,
  '/messenger': MessengerPage,
  '/knowledge': KnowledgePage,
  '/settings/mail': MailSettingsPage,
  '/settings/modules': ModulesPage,
  '/settings/document-types': DocumentTypesPage,
  '/settings/numbering': NumberingPage,
  '/settings/document-templates': TemplatesPage,
}

function pageFor(item: NavItem) {
  const Page = item.path === undefined ? undefined : PAGES[item.path]
  return Page ? <Page /> : <NotFoundPage />
}

/** Маршруты: каждый пункт меню с path получает страницу под проверкой доступа; /settings ведёт на первый доступный подраздел. */
export function createRoutes(): RouteObject[] {
  const routed = flattenNav(NAV)
    .filter((item): item is NavItem & { path: string } => item.path !== undefined)
    .map((item) => ({
      path: item.path,
      element: <RequireAccess item={item}>{pageFor(item)}</RequireAccess>,
    }))
  const pages: RouteObject[] = routed.filter((r) => !r.path.startsWith('/settings/'))
  // страницы настроек живут внутри единой оболочки с боковой навигацией
  const settingsPages: RouteObject = { element: <SettingsLayout />, children: routed.filter((r) => r.path.startsWith('/settings/')) }
  // страницы заказа живут под разделом «Заказы» и наследуют его проверку доступа
  const ordersItem = flattenNav(NAV).find((item) => item.key === 'orders')
  const orderPages: RouteObject[] = ordersItem
    ? [
        { path: '/orders/new', element: <RequireAccess item={ordersItem}><Navigate to="/orders?new=1" replace /></RequireAccess> },
        { path: '/orders/:id', element: <RequireAccess item={ordersItem}><OrderDetailPage /></RequireAccess> },
      ]
    : []
  const tripsItem = flattenNav(NAV).find((item) => item.key === 'trips')
  const tripPages: RouteObject[] = tripsItem
    ? [{ path: '/trips/:id', element: <RequireAccess item={tripsItem}><TripDetailPage /></RequireAccess> }]
    : []
  // страницы машины и водителя (как в макете) живут под своими разделами
  const vehiclesItem = flattenNav(NAV).find((item) => item.key === 'vehicles')
  const vehiclePages: RouteObject[] = vehiclesItem ? [{ path: '/vehicles/:id', element: <RequireAccess item={vehiclesItem}><VehicleDetailPage /></RequireAccess> }] : []
  const driversItem = flattenNav(NAV).find((item) => item.key === 'drivers')
  const driverPages: RouteObject[] = driversItem ? [{ path: '/drivers/:id', element: <RequireAccess item={driversItem}><DriverDetailPage /></RequireAccess> }] : []
  const consignmentsItem = flattenNav(NAV).find((item) => item.key === 'consignments')
  const consignmentPages: RouteObject[] = consignmentsItem
    ? [{ path: '/consignments/:id', element: <RequireAccess item={consignmentsItem}><ConsignmentDetailPage /></RequireAccess> }]
    : []
  const partyPages: RouteObject[] = (['clients', 'carriers'] as const).flatMap((kind) => {
    const item = flattenNav(NAV).find((i) => i.key === kind)
    return item ? [{ path: `/${kind}/:id`, element: <RequireAccess item={item}><PartyDetailPage kind={kind} /></RequireAccess> }] : []
  })
  const financeItem = flattenNav(NAV).find((item) => item.key === 'finance')
  const financePages: RouteObject[] = financeItem
    ? [
        { path: '/finance/profit', element: <RequireAccess item={financeItem}><ProfitPage /></RequireAccess> },
        { path: '/finance/ready', element: <RequireAccess item={financeItem}><ReadyInvoicesPage /></RequireAccess> },
        { path: '/finance/invoices/new', element: <RequireAccess item={financeItem}><InvoiceFormPage /></RequireAccess> },
        { path: '/finance/invoices/:id/edit', element: <RequireAccess item={financeItem}><InvoiceFormPage /></RequireAccess> },
        { path: '/finance/invoices/:id', element: <RequireAccess item={financeItem}><InvoiceDetailPage /></RequireAccess> },
      ]
    : []
  // редактор шаблона документа: на всю ширину (две колонки: текст и предпросмотр), вне боковой навигации настроек
  const templatesItem = flattenNav(NAV).find((item) => item.key === 'doctemplates')
  const templatePages: RouteObject[] = templatesItem
    ? [{ path: '/settings/document-templates/:id', element: <RequireAccess item={templatesItem}><Suspense fallback={<div className="p-6"><Spinner /></div>}><TemplateEditorPage /></Suspense></RequireAccess> }]
    : []
  const documentsItem = flattenNav(NAV).find((item) => item.key === 'documents')
  const documentPages: RouteObject[] = documentsItem
    ? [{ path: '/documents/:id', element: <RequireAccess item={documentsItem}><Suspense fallback={<div className="p-6"><Spinner /></div>}><DocumentPage /></Suspense></RequireAccess> }]
    : []
  return [
    {
      element: <RootRoute />,
      errorElement: <RouteErrorPage />,
      children: [
        { path: '/login', element: <LoginPage /> },
        { path: '/login/email', element: <LoginPage email /> },
        { path: '/register', element: <RegisterPage /> },
        { path: '/terms', element: <TermsPage /> },
        { path: '/setup-password', element: <SetupPasswordPage /> },
        {
          // Центр управления платформы: отдельный контекст, свои маршруты и оболочка
          path: '/platform',
          element: <RequirePlatform />,
          children: [
            {
              element: <PlatformLayout />,
              children: [
                { index: true, element: <Navigate to="/platform/dashboard" replace /> },
                { path: 'dashboard', element: <PlatformDashboardPage /> },
                { path: 'menu', element: <PlatformMenuPage /> },
                { path: 'plans', element: <PlansPage /> },
                { path: 'companies', element: <CompaniesPage /> },
                { path: 'history', element: <HistoryPage /> },
                { path: 'telegram', element: <TelegramPage /> },
                { path: 'contacts', element: <ContactsPage /> },
                { path: 'signup', element: <SignupPage /> },
                { path: 'board', element: <BoardSettingsPage /> },
                { path: 'seats', element: <SeatRequestsPage /> },
                { path: '*', element: <NotFoundPage /> },
              ],
            },
          ],
        },
        {
          // мобильная версия водителя: своя оболочка, доступна только с правом driver.use
          path: '/driver',
          element: <RequireAuth />,
          children: [
            {
              element: <RequireDriver />,
              children: [
                {
                  element: <DriverLayout />,
                  children: [
                    { index: true, element: <DriverTripsPage /> },
                    { path: 'trips/:id', element: <DriverTripPage /> },
                    { path: 'trips/:id/report', element: <DriverTripReportPage /> },
                    { path: 'trips/:id/inspection', element: <DriverInspectionPage /> },
                    { path: 'new', element: <PocketNewTripPage /> },
                    { path: 'expenses', element: <PocketExpensesPage /> },
                    { path: 'vehicle', element: <PocketVehiclePage /> },
                    { path: 'board', element: <PocketBoardPage /> },
                    { path: 'summary', element: <PocketSummaryPage /> },
                    { path: 'profile', element: <DriverProfilePage /> },
                    { path: '*', element: <NotFoundPage /> },
                  ],
                },
              ],
            },
          ],
        },
        {
          element: <RequireAuth />,
          children: [{ element: <DriverRedirect />, children: [{ element: <AppLayout />, children: [...pages, ...orderPages, ...consignmentPages, ...tripPages, ...vehiclePages, ...driverPages, { path: '/transfers', element: <Navigate to="/trips?view=transfers" replace /> }, { path: '/ocr', element: <Navigate to="/reports?tab=docs" replace /> }, ...partyPages, ...financePages, ...templatePages, ...documentPages, settingsPages, { path: '/profile', element: <ProfilePage /> }, { path: '/menu', element: <MenuPage /> }, { path: '/search', element: <SearchPage /> }, { path: '/welcome', element: <WelcomePage /> }, { path: '/settings', element: <SettingsIndex /> }, { path: '*', element: <NotFoundPage /> }] }] }],
        },
      ],
    },
  ]
}

export function createAppRouter() {
  return createBrowserRouter(createRoutes())
}
