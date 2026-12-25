from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.urls import include, path
from rest_framework.routers import SimpleRouter

from apps.billing.api import (
    AdminPlanViewSet,
    PlanListView,
    PlatformCatalogView,
    PlatformCompaniesView,
    PlatformCompanyView,
    PlatformDashboardView,
    PlatformHistoryView,
    PlatformSeatRequestsView,
    PlatformSubscriptionViewSet,
    SeatRequestView,
    SubscriptionView,
    UsageView,
)
from apps.board import api as board_api
from apps.core.api import egov as egov_api
from apps.core.api import messenger_auth as entry_api
from apps.core.api import signup as signup_api
from apps.core.api.auth import (
    LoginView,
    LogoutView,
    MeView,
    PasswordChangeView,
    PasswordSetupView,
    PlatformOtpView,
    RefreshView,
    SwitchCompanyView,
    TotpSetupView,
    TotpView,
)
from apps.core.api.branding import CompanyBrandingView, PublicBrandingView
from apps.core.api.comments import CommentDetailView, SubjectCommentsView
from apps.core.api.company import CompanySettingsView
from apps.core.api.document_types import DocumentTypeViewSet
from apps.core.api.labels import LabelViewSet, SubjectLabelsView
from apps.core.api.legal_entity import LegalEntityView, LegalEntityViewSet
from apps.core.api.modules import (
    ActivityProfilesView,
    ApplyProfileView,
    CompanyActivityView,
    CompanyModulesView,
    ModuleDisableView,
    ModuleEnableView,
)
from apps.core.api.platform_session import PlatformSessionView
from apps.core.api.profile import InterfaceView, MyLoginsView, ProfileView
from apps.core.api.roles import DepartmentViewSet, RoleViewSet
from apps.core.api.session import SessionView
from apps.core.api.setup import CompanySetupDismissView, CompanySetupView
from apps.core.api.trash import TrashEmptyView, TrashListView, TrashPurgeView, TrashRestoreView
from apps.core.api.users import MembershipViewSet
from apps.core.audit.api import AuditLogViewSet
from apps.core.handbooks.api import HandbookValueViewSet, HandbookViewSet
from apps.core.numbering.api import NumberingRuleViewSet
from apps.core.views import health
from apps.documents.api.capabilities import CapabilitiesView, KindsView
from apps.documents.api.issued import IssuedViewSet
from apps.documents.api.templates import TemplateViewSet
from apps.drivers import pocket
from apps.drivers.api import DriverDocumentViewSet, DriverRemindersView, DriverViewSet
from apps.drivers.mobile import MeView as DriverMeView
from apps.drivers.mobile import PendingReportsView as DriverPendingReportsView
from apps.drivers.mobile import ReportArchiveView as DriverReportArchiveView
from apps.drivers.mobile import ReportDetailView as DriverReportDetailView
from apps.drivers.mobile import ReportImageView as DriverReportImageView
from apps.drivers.mobile import ReportListView as DriverReportListView
from apps.drivers.mobile import ReportTypesView as DriverReportTypesView
from apps.drivers.mobile import TripActionView as DriverTripActionView
from apps.drivers.mobile import TripDetailView as DriverTripDetailView
from apps.drivers.mobile import TripListView as DriverTripListView
from apps.finance.api.admin import (
    CarrierExpenseView,
    EngineView,
    FinanceSettingsView,
    MigrationIssueResolveView,
    MigrationView,
    OrderFinanceView,
    PeriodReopenView,
    PeriodsView,
    StatusMappingView,
    TripFinanceView,
)
from apps.finance.api.fx import (
    CarrierDebtsExportView,
    ClientDebtsExportView,
    FxDifferencesView,
    FxRevaluationLinesView,
    FxRevaluationsView,
    FxRevaluationView,
)
from apps.finance.api.invoices import InvoiceViewSet
from apps.finance.api.ledger import ExpenseViewSet, IncomeViewSet
from apps.finance.api.operations import OperationsExportView, OperationsView
from apps.finance.api.payments import PaymentViewSet
from apps.finance.api.rates import RateViewSet
from apps.finance.api.reconcile import OrderReconcileView
from apps.finance.api.reports import CarrierDebtsView, ClientDebtsView, SummaryView
from apps.finance.api.trips import TripExpenseLinesView
from apps.fleet import api_inspections as insp_api
from apps.fleet import api_maintenance as maint_api
from apps.fleet import api_photos as photo_api
from apps.fleet import api_tires as tire_api
from apps.fleet.api import (
    FleetSettingsView,
    FuelFillViewSet,
    InsuranceViewSet,
    MileageViewSet,
    RemindersView,
    ServiceRecordViewSet,
    VehicleDocumentViewSet,
    VehicleViewSet,
)
from apps.forwarding.address_api import PartyAddressViewSet
from apps.forwarding.api import CarrierViewSet, ClientViewSet
from apps.forwarding.consignments.api import ConsignmentViewSet
from apps.forwarding.contracts_api import ContractViewSet
from apps.forwarding.dashboard import DashboardSummaryView
from apps.forwarding.dashboard_board import DashboardLogisticsView
from apps.forwarding.finance_lines.api import OrderServiceViewSet, ServiceTemplateViewSet
from apps.forwarding.global_search import GlobalSearchView
from apps.forwarding.loads_plan import DashboardLoadsPlanView
from apps.forwarding.order_documents_api import OrderDocumentViewSet
from apps.forwarding.orders.api import OrderViewSet
from apps.forwarding.party_api import CarrierVehicleViewSet, ContactViewSet
from apps.forwarding.requisites_api import BankAccountViewSet
from apps.forwarding.tracking.api import TransferViewSet
from apps.forwarding.trips.api import TripViewSet
from apps.gps.api import AccountTestView as GpsAccountTestView
from apps.gps.api import AccountView as GpsAccountView
from apps.gps.api import EventViewSet as GpsEventViewSet
from apps.gps.api import FuelCheckView as GpsFuelCheckView
from apps.gps.api import GeofenceViewSet as GpsGeofenceViewSet
from apps.gps.api import RefreshView as GpsRefreshView
from apps.gps.api import SyncView as GpsSyncView
from apps.gps.api import UnitViewSet as GpsUnitViewSet
from apps.gps.api import WialonWebhookView as GpsWebhookView
from apps.knowledge.api import ArticleViewSet
from apps.mail.api import AccountViewSet as MailAccountViewSet
from apps.mail.api import DocumentSendsView as MailDocumentSendsView
from apps.mail.api import MessageViewSet as MailMessageViewSet
from apps.mail.api import RecipientsView as MailRecipientsView
from apps.mail.api import StatusView as MailStatusView
from apps.mail.api import TemplateViewSet as MailTemplateViewSet
from apps.mail.api import UploadViewSet as MailUploadViewSet
from apps.messenger import api as messenger_api
from apps.notifications import api as notifications_api
from apps.ocr.api import CronPurgeView as OcrCronPurgeView
from apps.ocr.api import DocTypeViewSet as OcrDocTypeViewSet
from apps.ocr.api import DocumentViewSet as OcrDocumentViewSet
from apps.ocr.api import SettingsTestView as OcrSettingsTestView
from apps.ocr.api import SettingsView as OcrSettingsView
from apps.reports import api as reports_api
from apps.reports import api_money as money_api
from apps.reports import dashboard_cards, profit_month
from apps.reports.currency_fix import ReportCurrencyView

router = SimpleRouter()
router.register("roles", RoleViewSet, basename="role")
router.register("company/legal-entities", LegalEntityViewSet, basename="legal-entity")
router.register("departments", DepartmentViewSet, basename="department")
router.register("users", MembershipViewSet, basename="user")
router.register("handbooks", HandbookViewSet, basename="handbook")
router.register("numbering", NumberingRuleViewSet, basename="numbering")
router.register("audit", AuditLogViewSet, basename="audit")
router.register("labels", LabelViewSet, basename="label")
router.register("ocr/documents", OcrDocumentViewSet, basename="ocr-document")
router.register("ocr/doc-types", OcrDocTypeViewSet, basename="ocr-doc-type")
router.register("gps/units", GpsUnitViewSet, basename="gps-unit")
router.register("gps/geofences", GpsGeofenceViewSet, basename="gps-geofence")
router.register("gps/events", GpsEventViewSet, basename="gps-event")
router.register("knowledge/articles", ArticleViewSet, basename="knowledge-article")
router.register("mail/templates", MailTemplateViewSet, basename="mail-template")
router.register("mail/messages", MailMessageViewSet, basename="mail-message")
router.register("mail/accounts", MailAccountViewSet, basename="mail-account")
router.register("mail/uploads", MailUploadViewSet, basename="mail-upload")
router.register("handbook-values", HandbookValueViewSet, basename="handbook-value")
router.register("clients", ClientViewSet, basename="client")
router.register("carriers", CarrierViewSet, basename="carrier")
router.register("bank-accounts", BankAccountViewSet, basename="bank-account")
router.register("contracts", ContractViewSet, basename="contract")
router.register("order-documents", OrderDocumentViewSet, basename="order-document")
router.register("orders", OrderViewSet, basename="order")
router.register("addresses", PartyAddressViewSet, basename="party-address")
router.register("contacts", ContactViewSet, basename="party-contact")
router.register("carrier-vehicles", CarrierVehicleViewSet, basename="carrier-vehicle")
router.register("service-templates", ServiceTemplateViewSet, basename="service-template")
router.register("order-lines", OrderServiceViewSet, basename="order-line")
router.register("consignments", ConsignmentViewSet, basename="consignment")
router.register("trips", TripViewSet, basename="trip")
router.register("transfers", TransferViewSet, basename="transfer")
router.register("platform/plans", AdminPlanViewSet, basename="platform-plan")
router.register(
    "platform/subscriptions",
    PlatformSubscriptionViewSet,
    basename="platform-subscription",
)
router.register("document-types", DocumentTypeViewSet, basename="document-type")
router.register("drivers", DriverViewSet, basename="driver")
router.register("driver-documents", DriverDocumentViewSet, basename="driver-document")
router.register("vehicles", VehicleViewSet, basename="vehicle")
router.register("vehicle-documents", VehicleDocumentViewSet, basename="vehicle-document")
router.register("insurances", InsuranceViewSet, basename="insurance")
router.register("mileage", MileageViewSet, basename="mileage")
router.register("service-records", ServiceRecordViewSet, basename="service-record")
router.register("fuel-fills", FuelFillViewSet, basename="fuel-fill")
router.register("finance/invoices", InvoiceViewSet, basename="finance-invoice")
router.register("finance/payments", PaymentViewSet, basename="finance-payment")
router.register("finance/rates", RateViewSet, basename="finance-rate")
router.register("finance/incomes", IncomeViewSet, basename="finance-income")
router.register("finance/expenses", ExpenseViewSet, basename="finance-expense")
router.register("documents/templates", TemplateViewSet, basename="document-template")
router.register("documents/issued", IssuedViewSet, basename="document-issued")


urlpatterns = [
    path("api/health/", health),
    path("api/notifications/", notifications_api.NotificationListView.as_view()),
    path("api/notifications/unread-count/", notifications_api.UnreadCountView.as_view()),
    path("api/notifications/read-all/", notifications_api.ReadView.as_view()),
    path("api/notifications/<int:pk>/read/", notifications_api.ReadView.as_view()),
    path("api/notifications/preferences/", notifications_api.PreferenceView.as_view()),
    path("api/notifications/rules/", notifications_api.RulesView.as_view()),
    path("api/notifications/telegram/", notifications_api.TelegramLinkView.as_view()),
    path("api/notifications/cron/reminders/", notifications_api.CronRemindersView.as_view()),
    path("api/platform/telegram/", notifications_api.PlatformTelegramView.as_view()),
    path("api/telegram/webhook/<str:secret>/", notifications_api.TelegramWebhookView.as_view()),
    path("api/ocr/settings/", OcrSettingsView.as_view()),
    path("api/ocr/settings/test/", OcrSettingsTestView.as_view()),
    path("api/ocr/cron/purge/", OcrCronPurgeView.as_view()),
    path("api/ocr/documents/<int:pk>/file/", OcrDocumentViewSet.as_view({"get": "file"})),
    path("api/gps/account/", GpsAccountView.as_view()),
    path("api/gps/account/test/", GpsAccountTestView.as_view()),
    path("api/gps/sync/", GpsSyncView.as_view()),
    path("api/gps/refresh/", GpsRefreshView.as_view()),
    path("api/gps/fuel-check/", GpsFuelCheckView.as_view()),
    path("api/gps/wialon/webhook/<int:company_id>/<str:secret>/", GpsWebhookView.as_view()),
    path("api/mail/recipients/", MailRecipientsView.as_view()),
    path("api/mail/document-sends/", MailDocumentSendsView.as_view()),
    path("api/mail/status/", MailStatusView.as_view()),
    path("api/messenger/users/", messenger_api.UsersView.as_view()),
    path("api/messenger/unread/", messenger_api.UnreadView.as_view()),
    path("api/messenger/conversations/", messenger_api.ConversationsView.as_view()),
    path("api/messenger/conversations/<int:pk>/", messenger_api.ConversationView.as_view()),
    path("api/messenger/conversations/<int:pk>/messages/", messenger_api.MessagesView.as_view()),
    path("api/messenger/conversations/<int:pk>/read/", messenger_api.ReadView.as_view()),
    path("api/messenger/conversations/<int:pk>/members/", messenger_api.MembersView.as_view()),
    path("api/messenger/conversations/<int:pk>/leave/", messenger_api.LeaveView.as_view()),
    path(
        "api/messenger/conversations/<int:pk>/flags/",
        messenger_api.FlagsView.as_view(),
    ),
    path(
        "api/messenger/conversations/<int:pk>/members/<int:user_id>/",
        messenger_api.MemberView.as_view(),
    ),
    path("api/messenger/conversations/<int:pk>/pinned/", messenger_api.PinnedView.as_view()),
    path(
        "api/messenger/conversations/<int:pk>/messages/<int:message_id>/",
        messenger_api.MessageView.as_view(),
    ),
    path(
        "api/messenger/conversations/<int:pk>/messages/<int:message_id>/react/",
        messenger_api.ReactView.as_view(),
    ),
    path(
        "api/messenger/conversations/<int:pk>/messages/<int:message_id>/pin/",
        messenger_api.PinView.as_view(),
    ),
    path(
        "api/messenger/conversations/<int:pk>/messages/<int:message_id>/forward/",
        messenger_api.ForwardView.as_view(),
    ),
    path(
        "api/messenger/conversations/<int:pk>/messages/<int:message_id>/thread/",
        messenger_api.ThreadView.as_view(),
    ),
    path("api/messenger/search/", messenger_api.SearchView.as_view()),
    path("api/search/", GlobalSearchView.as_view()),
    path("api/labels/subjects/<str:kind>/<int:pk>/", SubjectLabelsView.as_view()),
    path("api/comments/<str:kind>/<int:pk>/", SubjectCommentsView.as_view()),
    path("api/comments/<str:kind>/<int:pk>/<int:comment_id>/", CommentDetailView.as_view()),
    path("api/fleet/reminders/", RemindersView.as_view()),
    path("api/drivers/reminders/", DriverRemindersView.as_view()),
    path("api/driver/me/", DriverMeView.as_view()),
    path("api/driver/reports/", DriverReportListView.as_view()),
    path("api/driver/reports/pending/", DriverPendingReportsView.as_view()),
    path("api/driver/report-types/", DriverReportTypesView.as_view()),
    path("api/pocket/meta/", pocket.MetaView.as_view()),
    path("api/pocket/trips/", pocket.QuickTripView.as_view()),
    path("api/pocket/trips/recent/", pocket.RecentTripsView.as_view()),
    path("api/pocket/expenses/", pocket.ExpenseView.as_view()),
    path("api/pocket/expenses/receipt/", pocket.ReceiptView.as_view()),
    path("api/pocket/expenses/<int:pk>/", pocket.ExpenseDetailView.as_view()),
    path("api/pocket/vehicle/", pocket.VehicleView.as_view()),
    path("api/pocket/vehicle/service/", pocket.ServiceView.as_view()),
    path("api/pocket/summary/", pocket.SummaryView.as_view()),
    path("api/driver/reports/<int:pk>/", DriverReportDetailView.as_view()),
    path("api/driver/reports/<int:pk>/archive/", DriverReportArchiveView.as_view()),
    path("api/driver/reports/<int:pk>/image/", DriverReportImageView.as_view()),
    path("api/driver/trips/", DriverTripListView.as_view()),
    path("api/driver/trips/<int:pk>/", DriverTripDetailView.as_view()),
    path("api/driver/trips/<int:pk>/report/", reports_api.DriverReportView.as_view()),
    path("api/driver/trips/<int:pk>/report/submit/", reports_api.DriverReportSubmitView.as_view()),
    path("api/driver/trips/<int:pk>/report/chat/", reports_api.DriverReportChatView.as_view()),
    path(
        "api/driver/trips/<int:pk>/report/documents/",
        reports_api.DriverReportDocumentsView.as_view(),
    ),
    path(
        "api/driver/trips/<int:pk>/report/documents/<int:doc_id>/",
        reports_api.DriverReportDocumentView.as_view(),
    ),
    path("api/trip-reports/", reports_api.ReportListView.as_view()),
    path("api/maintenance/overview/", maint_api.OverviewView.as_view()),
    path("api/maintenance/rules/", maint_api.RulesView.as_view()),
    path("api/maintenance/rules/<int:pk>/", maint_api.RuleDetailView.as_view()),
    path("api/maintenance/rules/<int:pk>/complete/", maint_api.RuleCompleteView.as_view()),
    path("api/maintenance/repairs/", maint_api.RepairsView.as_view()),
    path("api/maintenance/repairs/<int:pk>/", maint_api.RepairDetailView.as_view()),
    path("api/maintenance/repairs/<int:pk>/parts/", maint_api.RepairPartsView.as_view()),
    path("api/maintenance/suppliers/", maint_api.SuppliersView.as_view()),
    path("api/maintenance/suppliers/<int:pk>/", maint_api.SupplierDetailView.as_view()),
    path("api/maintenance/parts/", maint_api.PartsView.as_view()),
    path("api/maintenance/parts/<int:pk>/", maint_api.PartDetailView.as_view()),
    path("api/maintenance/parts/<int:pk>/movements/", maint_api.PartMovementsView.as_view()),
    path("api/inspections/", insp_api.InspectionListView.as_view()),
    path("api/inspections/checklist/", insp_api.ChecklistView.as_view()),
    path("api/inspections/<int:pk>/", insp_api.InspectionDetailView.as_view()),
    path("api/driver/inspection/", insp_api.DriverInspectionView.as_view()),
    path("api/tires/", tire_api.TiresView.as_view()),
    path("api/tires/settings/", tire_api.TireSettingsView.as_view()),
    path("api/tires/vehicle/<int:pk>/", tire_api.VehicleTiresView.as_view()),
    path("api/tires/<int:pk>/", tire_api.TireDetailView.as_view()),
    path("api/tires/<int:pk>/<str:action>/", tire_api.TireActionView.as_view()),
    path("api/fleet/photos/", photo_api.PhotosView.as_view()),
    path("api/fleet/photos/<int:pk>/", photo_api.PhotoDetailView.as_view()),
    path("api/driver/inspection/photos/", photo_api.DriverInspectionPhotosView.as_view()),
    path("api/driver/breakdown/", maint_api.BreakdownView.as_view()),
    path("api/trip-costs/", money_api.TripCostsView.as_view()),
    path("api/trips/<int:pk>/money/", money_api.TripMoneyView.as_view()),
    path("api/payroll/", money_api.PayrollView.as_view()),
    path("api/driver-payouts/", money_api.PayoutsView.as_view()),
    path("api/driver-payouts/<int:pk>/", money_api.PayoutDetailView.as_view()),
    path("api/driver-rates/", money_api.RatesView.as_view()),
    path("api/driver-advances/", money_api.AdvancesView.as_view()),
    path("api/driver-advances/<int:pk>/", money_api.AdvanceDetailView.as_view()),
    path("api/driver-rating/", money_api.RatingView.as_view()),
    path("api/driver-rating/settings/", money_api.ReportingSettingsView.as_view()),
    path("api/trip-reports/currency/", ReportCurrencyView.as_view()),
    path("api/trip-reports/form/", reports_api.ReportFormView.as_view()),
    path("api/trip-reports/<int:pk>/", reports_api.ReportDetailView.as_view()),
    path("api/trip-reports/<int:pk>/review/", reports_api.ReportReviewView.as_view()),
    path("api/trip-reports/<int:pk>/archive/", reports_api.ReportArchiveView.as_view()),
    path("api/trip-reports/<int:pk>/fix/", reports_api.ReportFixView.as_view()),
    path("api/trip-reports/<int:pk>/to-expenses/", reports_api.ReportToExpensesView.as_view()),
    path("api/driver/trips/<int:pk>/action/", DriverTripActionView.as_view()),
    path("api/fleet/settings/", FleetSettingsView.as_view()),
    path("api/documents/capabilities/", CapabilitiesView.as_view()),
    path("api/documents/kinds/", KindsView.as_view()),
    path("api/finance/debts/clients/export/", ClientDebtsExportView.as_view()),
    path("api/finance/debts/carriers/export/", CarrierDebtsExportView.as_view()),
    path("api/finance/debts/clients/", ClientDebtsView.as_view()),
    path("api/finance/debts/carriers/", CarrierDebtsView.as_view()),
    path("api/finance/summary/", SummaryView.as_view()),
    path("api/finance/reconcile/", OrderReconcileView.as_view()),
    path("api/finance/operations/", OperationsView.as_view()),
    path("api/finance/operations/export/", OperationsExportView.as_view()),
    path("api/finance/operations/fx-differences/", FxDifferencesView.as_view()),
    path("api/finance/fx-revaluations/<int:pk>/lines/", FxRevaluationLinesView.as_view()),
    path("api/finance/fx-revaluations/<int:pk>/", FxRevaluationView.as_view()),
    path("api/finance/fx-revaluations/", FxRevaluationsView.as_view()),
    path("api/finance/trips/<int:pk>/expense-lines/", TripExpenseLinesView.as_view()),
    path("api/finance/trips/<int:pk>/carrier-expense/", CarrierExpenseView.as_view()),
    path("api/finance/engine/", EngineView.as_view()),
    path("api/finance/settings/status-mapping/", StatusMappingView.as_view()),
    path("api/finance/settings/", FinanceSettingsView.as_view()),
    path("api/finance/periods/<int:pk>/reopen/", PeriodReopenView.as_view()),
    path("api/finance/periods/", PeriodsView.as_view()),
    path("api/finance/migration/issues/<int:pk>/resolve/", MigrationIssueResolveView.as_view()),
    path("api/finance/migration/", MigrationView.as_view()),
    path("api/orders/<int:pk>/finance/", OrderFinanceView.as_view()),
    path("api/trips/<int:pk>/finance/", TripFinanceView.as_view()),
    path("api/auth/login/", LoginView.as_view()),
    path("api/auth/signup/", signup_api.SignupView.as_view()),
    path("api/auth/egov/", egov_api.EgovStartView.as_view()),
    path("api/auth/egov/check/", egov_api.EgovCheckView.as_view()),
    path("api/auth/egov/run/", egov_api.EgovRunView.as_view()),
    path("api/auth/messenger/", entry_api.MessengerStartView.as_view()),
    path("api/auth/messenger/check/", entry_api.MessengerCheckView.as_view()),
    path("api/auth/terms/", entry_api.TermsView.as_view()),
    path("api/whatsapp/webhook/", entry_api.WhatsAppWebhookView.as_view()),
    path("api/platform/whatsapp/", entry_api.PlatformWhatsAppView.as_view()),
    path("api/platform/contacts/", entry_api.PlatformContactsView.as_view()),
    path("api/platform/contacts/<int:pk>/", entry_api.PlatformContactView.as_view()),
    path("api/platform/contacts/export/", entry_api.PlatformContactsExportView.as_view()),
    path("api/platform/signup/", signup_api.PlatformSignupView.as_view()),
    path("api/platform/board/", board_api.PlatformBoardView.as_view()),
    path("api/platform/board/cities/", board_api.PlatformCitiesView.as_view()),
    path("api/platform/board/cities/<int:pk>/", board_api.PlatformCityView.as_view()),
    path("api/board/cities/", board_api.CitiesView.as_view()),
    path("api/board/listings/", board_api.ListingsView.as_view()),
    path("api/board/listings/<int:pk>/contact/", board_api.ContactOpenView.as_view()),
    path("api/board/listings/<int:pk>/add-carrier/", board_api.AddCarrierView.as_view()),
    path("api/board/mine/", board_api.MineView.as_view()),
    path("api/board/suggest/", board_api.SuggestView.as_view()),
    path("api/board/mine/<int:pk>/extend/", board_api.MineActionView.as_view(action="extend")),
    path("api/board/mine/<int:pk>/withdraw/", board_api.MineActionView.as_view(action="withdraw")),
    path("api/auth/refresh/", RefreshView.as_view()),
    path("api/auth/switch-company/", SwitchCompanyView.as_view()),
    path("api/auth/me/", MeView.as_view()),
    path("api/auth/logout/", LogoutView.as_view()),
    path("api/auth/password-setup/", PasswordSetupView.as_view()),
    path("api/auth/totp/", TotpView.as_view()),
    path("api/auth/totp/setup/", TotpSetupView.as_view()),
    path("api/auth/password/", PasswordChangeView.as_view()),
    path("api/session/", SessionView.as_view()),
    path("api/platform/session/", PlatformSessionView.as_view()),
    path("api/platform/otp/", PlatformOtpView.as_view()),
    path("api/billing/subscription/", SubscriptionView.as_view()),
    path("api/billing/seat-requests/", SeatRequestView.as_view()),
    path("api/platform/seat-requests/", PlatformSeatRequestsView.as_view()),
    path("api/platform/seat-requests/<int:pk>/", PlatformSeatRequestsView.as_view()),
    path("api/profile/", ProfileView.as_view()),
    path("api/profile/logins/", MyLoginsView.as_view()),
    path("api/profile/interface/", InterfaceView.as_view()),
    path("api/billing/plans/", PlanListView.as_view()),
    path("api/billing/usage/", UsageView.as_view()),
    path("api/platform/catalog/", PlatformCatalogView.as_view()),
    path("api/platform/dashboard/", PlatformDashboardView.as_view()),
    path("api/platform/companies/", PlatformCompaniesView.as_view()),
    path("api/platform/companies/<int:pk>/", PlatformCompanyView.as_view()),
    path("api/platform/history/", PlatformHistoryView.as_view()),
    path("api/company/modules/apply-profile/", ApplyProfileView.as_view()),
    path("api/company/modules/<slug:code>/enable/", ModuleEnableView.as_view()),
    path("api/company/modules/<slug:code>/disable/", ModuleDisableView.as_view()),
    path("api/company/modules/", CompanyModulesView.as_view()),
    path("api/activity-profiles/", ActivityProfilesView.as_view()),
    path("api/company/activity/", CompanyActivityView.as_view()),
    path("api/company/settings/", CompanySettingsView.as_view()),
    path("api/company/setup/", CompanySetupView.as_view()),
    path("api/company/setup/dismiss/", CompanySetupDismissView.as_view()),
    path("api/company/legal-entity/", LegalEntityView.as_view()),
    path("api/company/branding/", CompanyBrandingView.as_view()),
    path("api/branding/", PublicBrandingView.as_view()),
    path("api/dashboard/summary/", DashboardSummaryView.as_view()),
    path("api/dashboard/logistics/", DashboardLogisticsView.as_view()),
    path("api/dashboard/loads-plan/", DashboardLoadsPlanView.as_view()),
    path("api/dashboard/profit/", profit_month.ProfitView.as_view()),
    path("api/dashboard/profit-months/", profit_month.ProfitMonthsView.as_view()),
    path("api/dashboard/fleet-money/", dashboard_cards.FleetMoneyView.as_view()),
    path("api/dashboard/fuel/", dashboard_cards.FuelView.as_view()),
    path("api/dashboard/docs/", dashboard_cards.DocsView.as_view()),
    path("api/trash/", TrashListView.as_view()),
    path("api/trash/empty/", TrashEmptyView.as_view()),
    path("api/trash/<str:code>/<str:pk>/", TrashPurgeView.as_view()),
    path("api/trash/<str:code>/<str:pk>/restore/", TrashRestoreView.as_view()),
    path("api/", include(router.urls)),
]

# Логотипы с локального диска: только в разработке (DEBUG); в продакшене - прокси/S3 (этап 5)
if settings.ADMIN_ENABLED:
    urlpatterns.insert(0, path("admin/", admin.site.urls))

urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
