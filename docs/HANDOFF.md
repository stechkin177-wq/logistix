# Logistix — передача в новый чат

Ветка: `claude/clever-davinci-97geuw` (продолжение `claude/epic-bohr-380x91`, репозиторий `stechkin177-wq/logistix`). Владелец пишет по-русски, отвечать по-русски, коротко. Правила — в `/CLAUDE.md` (читать первым).

## Стек и стенды
- Backend: Django 5 + DRF + Postgres RLS (`backend/`), мультитенантность TenantModel, SoftDeleteModel/корзина.
- Web: React 19 / Vite / Tailwind 4 (`web/`).
- Демо: web https://logistix-web.vercel.app, API https://logistix-api-sable.vercel.app. Вход на демо требует TOTP — вживую демо не проверить.
- Локально: `service postgresql start`; `python3 local/run.py start --no-docker` (web :5173, api :8000); вход manager@demo.local / Demo-pass-2026! (owner@demo.local — код `python3 local/run.py totp`).
- Тесты: бэкенд `DJANGO_DEBUG=true DJANGO_SECRET_KEY=local-demo-only-not-a-secret-0123456789-abcdefghijklmnopqrstuv pytest -p no:cacheprovider`; фронт `npx tsc -b`, `npx eslint`, `npx vitest run`.
- Известные чужие падения: `test_gps_permissions_added_to_system_roles_idempotently`, `rls_script_*`/`upgrade_script*` (otp_disabled), ruff E501 в `test_order_documents.py`.

## Состояние
- Выкачено на демо (migrate+api+web): всё до коммита `b306c8c` включительно (миграции core 0056 «Типы кузова», 0057 код `refrigerator`; после `a3055c5` выкатывался только web). Невыкаченного нет. Ignore-build `exit 0` возвращён на web; на api/migrate он не снимался. Выкатывать только по команде владельца «выкатывай». Лог сборки Vercel приходит с задержкой в минуты: ориентироваться на `readyState`/`ready` у `get_deployment`, а не на «BUILDING».
- В `0c50479`: шапка без дубля названия (кнопки страницы - в верхней полосе, `PageHeader` + `BarSlotContext`), «назад» возвращает откуда пришли (`shared/hooks/navHistory.ts`), финансы без «Аналитики», компактные заказы (без менеджера/расходов/создан) и дашборд, серые «Не выбрано/Не назначен/Не указан» (`NotSet`, `Select`), БИН/тип/телефон обязательны при создании, страна Казахстан, счёт (KZT, доп. реквизиты за «+», «Счёт / IBAN»), платформа: разделы управления в левой панели.
- После `0c50479`: документы клиента без лишней панели, перевозчик создаёт только файловые документы, «Править содержимое» в клиентах/перевозчиках (`ContractSerializer.editable`); выбор строк в «Грузах» (`SelectCheck`, Shift-диапазон, плавающая панель); «Тип кузова» — выпадающий список из справочника `body_type` (`shared/handbooks/BodyTypeSelect.tsx`, Настройки → Справочники → «Транспорт»); у значения «Рефрижератор» код `refrigerator` (системный) — по нему `VehicleSerializer.validate` ставит `has_refrigerator`, переключателя в форме нет; форма ТС: только тип и госномер, остальное за «+» (`AddChips`); кнопки раздела переносятся в строку фильтров (`filterActionsSlot.ts`, `FilterBar`), без строки фильтров — в верхней полосе; поля фильтров растягиваются на всю ширину (`FilterItem`); «Требует внимания» в технике сворачивается (по умолчанию свёрнута); плашка раздела в верхней полосе скрыта на компьютере (на телефоне осталась).
- В `9329677` (телефон): вкладки карточки без обрезки, лента прокручивается (`shared/ui/Tabs.tsx`); таблицы реквизитов/контактов/адресов/документов/ТС перевозчика на телефоне — карточки (`.stack-table` в `index.css`, `data-label` у `td`, `data-actions` у колонки действий). Проверено Playwright на iPhone 13: переполнения нет. Вкладки «Документы»/«Транспорт» перевозчика менеджеру демо не видны (флаг `counterparty_documents`, модули); проверены на телефоне с подменой сессии, всё в порядке.
- В `b306c8c` (дашборд, вариант B): кнопка периода — в строку «Деньги» (`PeriodPicker labelAlways`); «Деньги» = крупная карточка «Прибыль» (`ProfitHero`: маржа, полоска доход/расход) + список «Просрочено / Долг клиентов / К оплате перевозчикам / курсовые»; «Работа» — таблетки (`Pill`) и «Без перевозчика» в одной строке. Телефон: блоки друг под другом, таблетки во всю ширину.

- 18.12 выкачено api + web до `eb1fb8d` (без миграций; `claude/clever-davinci-97geuw` перемотана на него):  приём PDF на распознавание у водителя («Отчёт»), в офисе («Распознавание») и в «Кармане» (чек). Сервер: `ocr/services.read_upload` + `sniff_document` (JPEG/PNG/PDF до 4 МБ), PDF читают OCR.space (`filetype=PDF`), Google Vision (`files:annotate`, стр. 1-3) и Gemini; Tesseract отказывает. Фото техники и Telegram - по-прежнему только картинки (`sniff`). Веб: `ocr/image.prepareUpload` (PDF без сжатия, >4 МБ - `ocr.pdfTooLarge`), `ImageViewer` показывает PDF (`PdfViewer`: встроенно, «Открыть PDF», «Скачать»), в CSP веба добавлен `frame-src 'self' blob:`. Миграций нет: выкатывать api + web.
- 18.12 выкачено migrate (core 0058) + api + web до `71e246c` (вариант А: меню, поиск, конструктор с 14 карточками). Вариант А (ветка `claude/variant-a`, база - `d1807df`): `b1e1733` меню разделами (`nav.ts` NAV_GROUPS, заголовки разделов в `Sidebar`, меню - белая полоса во всю высоту, название страницы в верхней строке через `TitleSlotContext`); `dcb5462` поиск «Найти всё» (`GET /api/search/?q=` - `apps/forwarding/global_search.py` (не в core: core не должен импортировать finance), до 5 на группу + total, группы по модулю и праву, заказы/грузы через `restrict_orders`; поле вверху меню `layout/GlobalSearch.tsx`, результаты заменяют пункты меню, на телефоне - в шторке); `66526a2`, `702e41b`, `2d9d1b4` дашборд-конструктор (`features/dashboard/board.ts` - каталог карточек, модули/права, наборы car/fwd/mix по модулям; `cards.tsx` - карточки; личный набор `UserInterface.dashboard`, миграция core 0058, PATCH `/api/profile/interface/`; `GET /api/dashboard/logistics/` - погрузки на 7 дней и грузы по этапам, `apps/forwarding/dashboard_board.py`; список грузов принимает `?location=`). Карточки: Деньги, Работа, Требует решения, Сроки и ТО, Ближайшие погрузки, Где грузы, Заказы по статусам, Топ перевозчиков, Осмотры, Курсовые разницы, Где машины (GPS), Машины сейчас, Водители, Сообщения. После `71e246c` (НЕ выкачено): «Доход по машинам», «Свой парк и перевозчики», «Топливо», «Не хватает документов» - `apps/reports/dashboard_cards.py` (`/api/dashboard/fleet-money/` - прибыль заказа за период поровну на его рейсы, своя машина / перевозчик; `/api/dashboard/fuel/` - л/100 км за 30 дней против обычного, выше на 15 % - красным; `/api/dashboard/docs/` - завершённые за 60 дней заказы без CMR (выданный или скан OCR), счёта клиенту, акта - по включённым модулям). Миграций нет: выкатывать api + web. 18.12 выкачено api + web до `4a6e950`.
- После `4a6e950` (18.12 выкачено api + web до `346eaa0`, миграций нет): исполнитель заказа - перевозчик ИЛИ своя машина (`carried_with_carrier` учитывает `trip.vehicle`; «Без перевозчика», фильтр `unassigned`, дашборд); в заказе `own_vehicles` (список, канбан, Excel «Своя …», сводка заказа, вкладка рейсов); быстрые вкладки по статусам над списком (`GET /api/orders/status-counts/` - те же фильтры, кроме статуса и unassigned; `StatusTabs.tsx`); колонка «Кто везёт»; «нет расходов» вместо прибыли при нулевых расходах. Дальше по варианту А: `c64b9c1` ход заказа (`GET /api/orders/progress/?ids=`, `orders/progress.py`; шаги заказ→машина→погрузка→в пути→выгрузка→счёт→оплата, последние два - при финансах; колонка «Следующий шаг» и панель-степпер в карточке заказа, `features/orders/progress.tsx`); `86bcc27` рейсы: вкладки по статусам (`GET /api/trips/status-counts/`, общий `shared/ui/QuickTabs.tsx`), колонка «Ход рейса» (мини-полоса `TripTrack`, кнопки следующего шага в списке НЕТ - решение владельца), панель хода в карточке рейса, кнопка «Грузы без рейса N»; `5ba5717` грузы - вкладки (`in_trip=1`), клиенты/перевозчики - вкладки и колонка «Долг» (`/api/clients|carriers/summary/`, фильтр `has_debt`), счета - быстрые вкладки, плитки долгов на «Финансах», тест на дубли ключей переводов; `40ef694` техника/водители - «Сейчас» (текущий рейс, `trips/current.py`), вкладки по видам/статусам, просроченные права красным; `1916bc6` главная настроек - разделы карточками с поиском, документы - вкладки по видам, телефон - «+» посередине нижней панели (новый заказ), «Недавние клиенты» в новом заказе; `f18218c` карточка клиента/перевозчика - строка итогов (заказов, долг, просрочено), «Новый заказ» с подставленным клиентом (`/orders?new=1&for=<id>&forName=`). Не сделано из макета: переключатели «Что делать без меня» в настройках (нужна новая логика автоматизаций).
- Точка отката (18.12): ветка `claude/rollback-demo-2026-12-18` = `b306c8c` (web на демо); api на демо = `a3055c5` (предок). Прежние выкладки остаются в Vercel (Instant Rollback).

## Как выкатывать (только по «выкатывай»)
Vercel, команда `team_00AJ8oqjE1F33wEOn1h7kOqD`. Проекты по порядку: migrate `prj_2DJdJp8zkoVi5874m6XGDLBGfpyN` → api `prj_NkJa68zwD1VxIreY3q80qLGUmjll` → web `prj_AVBwMut0ZqPvZZ1VYLRF5RcHsDpg`. Если миграций/бэкенда нет (`git diff --stat <прошлый> HEAD -- backend`) — пропускать migrate и api.
1. Загрузить инструменты: ToolSearch `select:mcp__Vercel__update_project,mcp__Vercel__create_deployment,mcp__Vercel__get_deployment`.
2. `update_project` с `requestBody {"commandForIgnoringBuildStep": null}` (снять защиту).
3. `create_deployment`, `forceNew "1"`, requestBody `{name, project, target:"production", gitSource:{type:"github", org:"stechkin177-wq", repo:"logistix", ref:"claude/clever-davinci-97geuw", sha:<полный sha HEAD>}}`.
4. Ждать READY (web ~2 мин; ждать через `Bash run_in_background sleep N`, затем `get_deployment`; foreground sleep блокируется).
5. Вернуть защиту: `commandForIgnoringBuildStep: "exit 0"`.
6. Проверить curl: web 200, `/api/health/` 200, `/api/orders/` 401.
Воркер иногда перезапускается и прерывает вызовы («did not run») — повторить.

## Постоянные правила (кроме CLAUDE.md)
- После каждой выкатки и крупной правки обновлять `docs/HANDOFF.md` сразу, без вопроса владельцу (его распоряжение).
- Десктоп = мобильная версия = платформа: любое изменение делать во всех видах.
- Все формы «добавить» — окном (`Dialog`, `fullOnMobile`), Drawer удалён.
- Меню/списки — через `shared/ui/FloatingPanel.tsx` (поверх страницы).
- Агентам: коммитить только свои файлы (`git add <файлы>`, `git commit <файлы>`), проверять `git diff --cached --stat`; не выкатывать на Vercel из агентов.
- Вопросы владельцу собирать одним нумерованным списком с рекомендациями и вариантами А/Б.
- Атрибуция коммитов (в конец после пустой строки): `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` и `Claude-Session: https://claude.ai/code/session_01TJdsuepX549bRbe3KYZiFC`.
- Секреты/ключи в чат не принимать — только Vercel/env.

## Ключевая логика (чтобы не искать)
- Автосмена статуса заказа от рейсов: `backend/apps/forwarding/trips/services.py` (`order_level`, `sync_order_statuses`); уровни 1 «В работе», 2 «В пути» (только рейс IN_PROGRESS), 3 «Завершён»; только вперёд; причина пишется в аудит и `OrderStatusHistory.note`.
- Документы заказа: `Contract.order`, `/api/order-documents/`; `/api/documents/issued/?without_order_docs=1` скрывает их в карточке клиента.
- Статус рейса: `features/trips/components/TripStatusControl.tsx` (в таблице и на телефоне только select; кнопка следующего шага — в карточке рейса).
- Уведомления: `Toaster.tsx`, `toast.ts`, `writeToasts.ts` (запасное «Создано/Удалено» ждёт идущие мутации), `mutationToast.ts` (`meta: {toast, trash}`).

## Что осталось
От владельца:
- Включить в платформенной админке функцию `counterparty_documents` и модуль `messenger`.
- Раздать сотрудникам почтовые ящики (без ящика отправка письма → 409).
- #53: три переменные `OCR_STORAGE_URL/KEY/BUCKET` в Vercel, проект logistix-api (внешнее хранилище фото).

Для нас:
- Прочерки «—» в основных таблицах убраны; остатки в редких карточках (заменять пустым местом или `NotSet`).
- Не снят скриншот мобильного вида «Грузов» с выбранными строками.
- #70 второй проход по всему сайту: значки, name-link, включатели, фильтры, мобильный вид, тёмная тема, разъезды десктоп/телефон/платформа.
- #52 Telegram-подтверждение телефона при регистрации.
- №6 «Подключить модуль», №7 автоприглашение письмом, M12 очередь отправки, D1/A8/B8/D7/E2/D13; вкладка «Финансы» рейса; вычитка казахских текстов.
- Не проверено живьём: пустые окна «Новый водитель/ТС» (у manager кнопки неактивны), переворот меню вверх, мобильные вкладки финансов.
