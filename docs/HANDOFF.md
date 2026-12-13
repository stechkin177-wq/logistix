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
- Выкачено на демо (только web): всё до коммита `0c50479` включительно. Бэкенд/миграции последний раз выкачены на `606eb58`/`9505573`. Выкатывать только по команде владельца «выкатывай».
- В `0c50479`: шапка без дубля названия (кнопки страницы - в верхней полосе, `PageHeader` + `BarSlotContext`), «назад» возвращает откуда пришли (`shared/hooks/navHistory.ts`), финансы без «Аналитики», компактные заказы (без менеджера/расходов/создан) и дашборд, серые «Не выбрано/Не назначен/Не указан» (`NotSet`, `Select`), БИН/тип/телефон обязательны при создании, страна Казахстан, счёт (KZT, доп. реквизиты за «+», «Счёт / IBAN»), платформа: разделы управления в левой панели.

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
- Прочерки «—» остались в карточках и редких таблицах (заменять пустым местом или `NotSet`).
- #70 второй проход по всему сайту: значки, name-link, включатели, фильтры, мобильный вид, тёмная тема, разъезды десктоп/телефон/платформа.
- #52 Telegram-подтверждение телефона при регистрации.
- №6 «Подключить модуль», №7 автоприглашение письмом, M12 очередь отправки, D1/A8/B8/D7/E2/D13; вкладка «Финансы» рейса; вычитка казахских текстов.
- Не проверено живьём: пустые окна «Новый водитель/ТС» (у manager кнопки неактивны), переворот меню вверх, мобильные вкладки финансов.
