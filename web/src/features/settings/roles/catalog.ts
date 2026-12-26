/** Каталог прав: как backend/apps/core/permissions_catalog.py (разделы x 4 действия). */
export const SECTIONS = [
  'clients', 'carriers', 'orders', 'consignments', 'trips', 'finance', 'trash',
  'users', 'roles', 'company', 'handbooks', 'numbering', 'documents', 'drivers', 'fleet', 'ocr', 'knowledge',
] as const
export const ACTIONS = ['view', 'create', 'update', 'delete'] as const

/**
 * Особые права сверх сетки (как EXTRA_PERMISSIONS на бэкенде): финансы, выход рейса из «Завершён»
 * и права финансовой архитектуры (периоды, обратное датирование, настройки).
 */
export const EXTRA_CODES = [
  'finance.override_limit', 'finance.cancel_invoice', 'trips.revert_completed',
  'finance.close_period', 'finance.reopen_period', 'finance.adjust_closed', 'finance.backdate', 'finance.manage_settings',
] as const

/** Права модульной архитектуры (отдельный список, как MODULE_MANAGEMENT_PERMISSIONS на бэкенде). */
export const MODULE_CODES = ['company.manage_modules'] as const

/** Право передач груза (отдельный список, как TRANSFER_PERMISSIONS на бэкенде). */
export const TRANSFER_CODES = ['consignments.transfer'] as const

/** Право журнала аудита и входов (отдельный список, как AUDIT_PERMISSIONS на бэкенде). */
export const AUDIT_CODES = ['audit.view'] as const

/** Право управления метками (как LABEL_PERMISSIONS на бэкенде). */
export const LABEL_CODES = ['labels.manage'] as const

/** Права почты (как MAIL_PERMISSIONS на бэкенде). */
export const MAIL_CODES = ['mail.view', 'mail.send', 'mail.manage_account', 'mail.own_only'] as const

/** Коды-ограничения: сужают доступ, поэтому выдать их можно, даже не имея самому (как MAIL_RESTRICTION_PERMISSIONS на бэкенде). */
export const RESTRICTION_CODES: readonly string[] = ['mail.own_only']

/** Право внутреннего мессенджера (как MESSENGER_PERMISSIONS на бэкенде). */
export const MESSENGER_CODES = ['messenger.use'] as const

/** Права разделов вне сетки: карта, распознавание, уведомления, приложение водителя, доска. */
export const SECTION_EXTRA_CODES = ['gps.view', 'gps.manage', 'ocr.manage', 'notifications.manage', 'driver.use', 'board.view', 'board.publish'] as const

export const ALL_CODES: string[] = [...SECTIONS.flatMap((s) => ACTIONS.map((a) => `${s}.${a}`)), ...EXTRA_CODES, ...MODULE_CODES, ...TRANSFER_CODES, ...AUDIT_CODES, ...LABEL_CODES, ...MAIL_CODES, ...SECTION_EXTRA_CODES, ...MESSENGER_CODES]
