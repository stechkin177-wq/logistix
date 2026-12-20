# Единый отчёт водителя: этап 1 (данные и API) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Отчёт по рейсу принимает фото листа и чеков; прочитанное Gemini становится строками отчёта
с флагами; водитель правит строки, прочитанное сохраняется; при сдаче считаются автосверки; расход
в учёт попадает только через отчёт.

**Architecture:** Документы (`ocr.ScannedDocument`) привязываются к `reports.TripReport` полем
`trip_report`. Строки листа строятся существующим `ocr.expenses_transfer.proposed_lines(doc)` и
сохраняются как `ReportLine(source="sheet")`. Автосверки - чистая функция `reports.checks.run(report)`.
Экранов в этом этапе нет (этап 2 - водитель, этап 3 - офис).

**Tech Stack:** Django 5, DRF, Postgres RLS (TenantModel), pytest.

**Spec:** `docs/superpowers/specs/2026-12-20-driver-trip-report-design.md`

## Global Constraints

- Миграции только добавляют поля; старые отчёты/строки не меняются (новые поля по умолчанию:
  `source="manual"`, пустые JSON).
- Перенос в учёт - единственный путь `reports.services.transfer_to_expenses`; для листа,
  привязанного к отчёту, `POST /api/ocr/documents/<id>/to-expenses/` отвечает 400.
- Прочитанное Gemini (`read_value`) никогда не перезаписывается правкой водителя.
- Тексты ошибок - по-русски. `ruff check` чистый; `config/urls.py` не форматировать `ruff format`.
- Тесты бэкенда: `PYTHONPATH=/tmp/sc` (патч DNS), команда из HANDOFF.

## Review Focus

- Повторная загрузка того же листа (офлайн-очередь, `client_id`) не плодит строки - тест в Task 3.
- Водитель пересъёмкой удаляет лист - строки этого листа исчезают, ручные остаются - Task 3.
- Отчёт уже на проверке/принят - фото и правки отклоняются 400 - Task 3.
- Лист без шапки/без сумм (А4 от руки, частично прочитан) - пустые строки не создаются, сверки
  без данных молчат, а не падают - Task 2 и Task 4.
- Чужой рейс/чужой документ - 404 - Task 3.

---

### Task 1: Поля данных

**Files:**
- Modify: `backend/apps/reports/models.py`, `backend/apps/ocr/models.py`
- Create: `backend/apps/reports/migrations/0003_sheet_lines.py`, `backend/apps/ocr/migrations/0008_scanned_trip_report.py` (через `makemigrations`)
- Test: `backend/apps/reports/tests/test_sheet_report.py`

**Interfaces:**
- Produces:
  - `ReportLine.source: CharField(8, choices manual|sheet, default "manual")`, `source_doc: FK ocr.ScannedDocument null SET_NULL related_name="+"`, `source_path: CharField(120, blank)`, `read_value: JSONField(default=dict)` (`{"amount","liters","spent_on","currency"}` как прочитано), `flags: JSONField(default=list)` (причины-строки), `driver_edited: BooleanField(default=False)`; константы `ReportLine.MANUAL`, `ReportLine.SHEET`.
  - `TripReport.sheet_header: JSONField(default=dict)`, `TripReport.checks: JSONField(default=list)`.
  - `ReportingSettings.auto_accept: BooleanField(default=False)`.
  - `ScannedDocument.trip_report: FK reports.TripReport null SET_NULL related_name="documents"`.

- [ ] **Step 1:** тест `test_new_fields_defaults`: создать отчёт и ручную строку через `PUT` (как в `test_reports.py`), проверить `source=="manual"`, `read_value=={}`, `flags==[]`, `driver_edited is False`, `report.checks==[]`.
- [ ] **Step 2:** запустить - FAIL (нет полей).
- [ ] **Step 3:** добавить поля, `makemigrations reports -n sheet_lines`, `makemigrations ocr -n scanned_trip_report`; CheckConstraint `reportline_source_valid`.
- [ ] **Step 4:** тест PASS; `pytest apps/reports apps/ocr` зелёный.
- [ ] **Step 5:** commit.

### Task 2: Строки и шапка из листа

**Files:**
- Create: `backend/apps/reports/sheet.py`
- Test: `backend/apps/reports/tests/test_sheet_report.py`

**Interfaces:**
- Consumes: `ocr.expenses_transfer.proposed_lines(doc) -> list[{key,title,category,amount,currency,date}]`.
- Produces:
  - `attach_sheet(report: TripReport, doc: ScannedDocument) -> None` - привязывает `doc.trip_report`, удаляет строки с `source_doc=doc`, создаёт `ReportLine(source="sheet", source_doc=doc, source_path=key, kind="fuel" если category=="FUEL", liters из raw по пути, note=title, read_value=..., flags=причины из doc.sheet["flags"] по путям, начинающимся с key)`; обновляет `report.sheet_header` из `raw["header"]`, `raw["cash_received"]`, `raw["cash_remaining"]` (ключи как в gemini: `start_odometer_km`, `end_odometer_km`, `remaining_fuel_tractor_l`, `remaining_fuel_reefer_l`, `reefer_engine_hours`, `cash_received`, `cash_remaining`; пустые не пишутся; несколько листов - сливаются, последний выигрывает по ключу).
  - `detach_doc(report, doc) -> None` - удаляет строки `source_doc=doc`, отвязывает документ, пересобирает `sheet_header` из оставшихся листов.

- [ ] **Step 1:** тесты (doc создаётся напрямую `ScannedDocument.objects.create(..., sheet={...})` в `tenant_context`):
  - `test_attach_sheet_builds_lines_with_flags`: лист с `fuel_tractor=[{date:"18.11",liters:"120",amount:"37355",currency:"KZT"}]`, `expenses={"KZT":[{description:"Платная дорога",amount:"2500"}]}`, `flags={"fuel_tractor[0].liters":["цифра нечёткая"]}` -> 2 строки; топливная `kind=="fuel"`, `liters==120`, `flags==["цифра нечёткая"]`, `read_value["amount"]=="37355.00"`; вторая `category.code=="ROAD"`.
  - `test_attach_twice_is_idempotent`: второй `attach_sheet` того же doc -> по-прежнему 2 строки.
  - `test_header_merged`: `raw.header.end_odometer_km=512300`, `cash_received={"KZT":200000}` -> `sheet_header=={"end_odometer_km":512300,"cash_received":{"KZT":200000}}`.
  - `test_empty_sheet_no_lines`: `raw={}` -> 0 строк, `sheet_header=={}`.
  - `test_detach_keeps_manual_lines`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** реализовать `reports/sheet.py`; валюта/категория - через `HandbookValue` (как `services._handbook`); строка без валюты в справочнике пропускается.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** commit.

### Task 3: API водителя: фото в отчёте, правка строк листа

**Files:**
- Modify: `backend/apps/reports/api.py`, `backend/apps/reports/services.py`, `backend/config/urls.py`
- Test: `backend/apps/reports/tests/test_sheet_report.py`

**Interfaces:**
- Consumes: Task 2 `attach_sheet`, `detach_doc`; `ocr_services.scan(data, content_type, name, doc_type, user, **extra)`, `ocr_services.read_upload(upload)`, `ocr_services.doc_type_or_none(code, for_driver=True)`.
- Produces:
  - `POST /api/driver/trips/<pk>/report/documents/` multipart `file`, `doc_type`, `client_id?` -> 201 `report_json`. Создаёт документ (source=driver_app, driver, trip, vehicle, route), `trip_report=report`; если `handler=="sheet"` и статус done -> `attach_sheet`. Повтор с тем же `client_id` -> 200 без новых строк.
  - `DELETE /api/driver/trips/<pk>/report/documents/<doc_id>/` -> 200 `report_json` (`detach_doc`; сам документ офис видит дальше).
  - `report_json` дополняется: `documents: [{id, doc_type, doc_type_name, status, has_file, flags_count}]`, `sheet_header`, `checks`; `line_json` - `id, source, read_value, flags, driver_edited`.
  - `services.save_draft(lines=...)`: элемент может нести `id`. Элемент с `id` существующей строки
    обновляет её на месте (у строки листа source/source_doc/source_path/read_value/flags не меняются,
    `driver_edited = значения отличаются от read_value`); элемент без `id` - новая ручная строка;
    строки отчёта, чьих `id` нет в запросе, удаляются (водитель убрал строку).
  - Любое изменение отчёта не в `EDITABLE` -> 400 «Отчёт уже отправлен на проверку».

- [ ] **Step 1:** тесты (`fake_ocr` + monkeypatch `ocr.services._read_sheet`, кладущий фиксированный `doc.sheet`):
  - `test_driver_uploads_sheet_lines_appear`
  - `test_same_client_id_no_duplicates`
  - `test_driver_edit_keeps_read_value`: PUT строки с `id` и `amount:"38000"` -> `amount=="38000.00"`, `read_value["amount"]=="37355.00"`, `driver_edited is True`; вернуть 37355 -> `driver_edited is False`.
  - `test_delete_sheet_keeps_manual`
  - `test_upload_after_submit_rejected` -> 400.
  - `test_foreign_trip_and_doc_404`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** реализовать view `DriverReportDocumentsView` (post) и `DriverReportDocumentView` (delete) в `reports/api.py`, маршруты в `config/urls.py` (рядом со строкой 297), изменения `save_draft`/`clean_lines`/`line_json`/`report_json`.
- [ ] **Step 4:** PASS; `pytest apps/reports apps/drivers apps/ocr` зелёный.
- [ ] **Step 5:** commit.

### Task 4: Автосверки

**Files:**
- Create: `backend/apps/reports/checks.py`
- Modify: `backend/apps/reports/services.py` (`submit` пишет `report.checks = checks.run(report)`), `backend/apps/reports/api.py` (офисный detail отдаёт свежие `checks.run(report)`)
- Test: `backend/apps/reports/tests/test_sheet_report.py`

**Interfaces:**
- Produces: `run(report: TripReport) -> list[dict]`, элемент `{"code": str, "level": "warning"|"info", "message": str, "path"?: str}`. Коды:
  - `odometer` - `sheet_header.end_odometer_km` против `MileageReading(trip=report.trip, source=TRIP_END).odometer_km`; расхождение > 5 км -> warning «Одометр: на листе N, при завершении рейса M».
  - `cash_received` - по каждой валюте `sheet_header.cash_received` против суммы `DriverAdvance(trip=report.trip)` этой валюты; не равно -> warning.
  - `cash_remaining` - `cash_received` минус строки отчёта этой валюты против `sheet_header.cash_remaining`; разница > 1 -> warning.
  - `fuel_price` - строка листа: `liters × price` (price из `doc.sheet.raw` по `source_path`) против `amount`, отклонение > 1% -> warning с `path`.
  - `flagged` - строки с `flags` -> info с `path` и причинами.
  - `edited` - строки с `driver_edited` -> info «Исправлено водителем: было X, стало Y».
  - `duplicate` - ручная строка с той же датой и суммой, что строка листа -> warning.
  - Нет данных для сверки -> сверка не выдаётся (без ошибок).

- [ ] **Step 1:** по тесту на каждый код (+ `test_no_data_no_checks`), значения из Global/Interfaces.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** реализовать.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** commit.

### Task 5: Закрыть второй путь в учёт, HANDOFF

**Files:**
- Modify: `backend/apps/ocr/api.py` (`to_expenses`, `expense_lines`), `docs/HANDOFF.md`
- Test: `backend/apps/ocr/tests/test_workspace.py` (или рядом с тестами переноса)

**Interfaces:**
- Produces: для `doc.trip_report_id` не null - `to-expenses` 400 «Лист входит в отчёт по рейсу: расходы создаются из отчёта»; `expense-lines` отдаёт `lines: []` и `report_id`. `DocumentSerializer` - поле `trip_report` (id или null).

- [ ] **Step 1:** тест `test_sheet_in_report_cannot_transfer_from_ocr`.
- [ ] **Step 2:** FAIL. **Step 3:** реализовать. **Step 4:** весь бэкенд `pytest -q` зелёный, `ruff check apps config` - без новых замечаний.
- [ ] **Step 5:** строка в HANDOFF (этап 1, новые эндпоинты, миграции reports 0003 / ocr 0008, не выкачено); commit + push в обе ветки.
