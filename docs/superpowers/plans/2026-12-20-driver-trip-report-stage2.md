# Единый отчёт водителя: этап 2 (экран водителя) Implementation Plan

> Исполнение: inline (как этап 1), затем одна независимая проверка ветки.

**Goal:** «Отчёт по рейсу» у водителя - один экран: фото листа, чеки, проверка (сомнительное
сверху, правка, «Верно»), вопросы формы, «Сдать»; метки отчёта на рейсах, плашка и счётчик
несданных; после «Завершить» - сразу экран отчёта; вкладка «Отчёт» убрана.

**Spec:** `docs/superpowers/specs/2026-12-20-driver-trip-report-design.md` (разделы «водитель»,
«чтобы не забыл»). API этапа 1: `docs/superpowers/plans/2026-12-20-driver-trip-report-stage1.md`.

## Global Constraints
- Водительское приложение - мобильный вид (одно представление); тексты ru и kk с одинаковыми
  ключами, правка json только точечно (не json.dump).
- Офлайн: фото отчёта без связи ставится в очередь и уходит с `client_id` = id элемента.
- Скриншоты экрана водителя - Playwright, открыть и проверить.

## Task 1: Бэкенд - статус отчёта на рейсе, несданные, «Верно»
- `trip_card(trip)` + `report_status`: `none|draft|submitted|accepted|rejected` (нет отчёта -
  `none`); список рейсов - `prefetch_related("reports")`, без N+1.
- `GET /api/driver/reports/pending/` -> `{"count": int, "trip_id": int|null}`: завершённые
  (COMPLETED) рейсы водителя за 60 дней, где отчёт не подан или возвращён; `trip_id` - самый ранний.
- `ReportLine.driver_confirmed` (bool, в миграцию reports 0003 - не выкачена); элемент строки
  `confirmed`; `line_json` отдаёт; сверка `flagged` не выдаётся для подтверждённых.
- Тесты: `test_trip_card_report_status`, `test_pending_reports_count`, `test_driver_confirms_flag`.

## Task 2: Фронт - типы, API, очередь
- `reports/types.ts`: `ReportLine` + `source, read_value, flags, driver_edited, driver_confirmed`;
  `Report` + `documents, sheet_header, checks`; `ReportDocument`.
- `reports/api.ts`: `uploadReportDocument(trip, file, name, docType, clientId?)`,
  `deleteReportDocument(trip, docId)`, `getPendingReports()`.
- Очередь: вид `reportPhoto {tripId, docType, name, blob}` -> `uploadReportDocument(..., item.id)`.
- `driver/types.ts`: `DriverTrip.report_status`.

## Task 3: Экран «Отчёт по рейсу»
- Шаг 1 «Отчётный лист» (тип с handler `sheet`), шаг 2 «Чеки» (handler `receipt`; нет типа - шаг
  скрыт): список фото (нажатие - просмотр, корзина - убрать с подтверждением), кнопка снять/выбрать.
  Перед загрузкой несохранённые правки сохраняются (PUT), потом фото; ответ заменяет состояние.
- Шаг 3 «Проверка»: сводка шапки (одометр, топливо, моточасы, наличные - только чтение);
  «Проверьте» - строки с `flags` без `confirmed`: причина, поля, «Верно»; ниже все строки;
  у исправленных - «было X». Ручное добавление - свёрнуто («Добавить вручную»).
- Вопросы формы и «Сохранить» / «Сдать» как сейчас; после сдачи - просмотр.
- Состояние «только что завершён» (`?done=1`): баннер «Рейс завершён. Сфотографируйте отчётный
  лист» и ссылка «Позже».
- Тест `Driver.test.tsx`/новый: загрузка листа показывает строки и сомнения; «Верно» уходит в PUT.

## Task 4: Рейсы, меню, переход после завершения
- `TripCard` - метка отчёта (только для завершённых и для статусов кроме `none`/`draft` у
  незавершённых): красная «Сдать отчёт», жёлтая «Возвращён», серая «На проверке», зелёная «Принят».
- `TripsPage` - плашка «Не сдано отчётов: N» -> `/driver/trips/<trip_id>/report`.
- Нижнее меню: вкладка «Отчёт» убрана (маршрут `/driver/report` тоже); на «Рейсы» - красная цифра
  `count`.
- `TripPage`: кнопка «Отчёт по рейсу» с меткой статуса; успешное «Завершить» ->
  `/driver/trips/<id>/report?done=1`.
- Тесты: метка на карточке, плашка, переход после завершения, нет вкладки «Отчёт».
- HANDOFF, скриншоты, коммит, пуш.
