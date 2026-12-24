# BBA-9 — Перенос раздела между проектами в основном сайдбаре: меню и DnD

## Что сделано

- В `app.tsx` (основной сайдбар плагина, `Tree` / `FolderHeading`):
  - У раздела (`!root && !group`) в меню заголовка появился пункт **«Переместить в проект…»** с иконкой `MoveTo`. У проекта (корень) и группы пункта нет.
  - Пункт открывает `SectionTransferDialog` (ленивая загрузка из `move-dialog.tsx`) со списком целевых проектов, собранным из `data.roots`: другой `projectId` на том же `hostId`, без дублей, `rootPath = r.path`. После `onMoved` дерево обновляется (`refresh()`), ошибки показывает сам диалог.
  - Добавлен перенос раздела перетаскиванием заголовка на заголовок другого проекта/раздела/группы: по `pointerup` над `.pf-heading[data-pf-drop-key]` с другим `projectId` вызывается `section_transfer { folderId, targetProjectId }` и `refresh()`; ошибки выводятся через `showPluginError`. Проект (`root`) и группа не переносятся.
- В `src/modules/sidebar-dnd/ui/use-place-drag.ts`:
  - Опция `onDropHeading(item, dropKey)`: при отпускании указателя вне композера ищется заголовок `.pf-heading[data-pf-drop-key]` через `elementsFromPoint`/`elementFromPoint` (с учётом мока в jsdom-тесте).
  - Существующий `placeDrag` в композер (@section/@project) и `usePointerDrag` для чатов не изменены по поведению.
- Документация: обновлены `CHANGELOG.md`, `README.md`, `README.ru.md` (упомянут перенос из основного сайдбара).

## Изменённые файлы

- `app.tsx`
- `src/modules/sidebar-dnd/ui/use-place-drag.ts`
- `CHANGELOG.md`, `README.md`, `README.ru.md`
- `.ai/reports/BBA-9.md` (отчёт)

RED-тест `sidebar-section-transfer.test.tsx` не изменялся.

## RED

- Исходный RED-прогон (артефакт `e13e7e2e81ca065dc35aa7ef4f3380d866b9e4bd80a24b5e2164a882b6aeaa94`):
  `run_my1l7skp_e9e20e0f` — `npx vitest run sidebar-section-transfer.test.tsx --testTimeout=15000`, 3 из 6 тестов падали (меню раздела, drag на заголовок проекта, drag на раздел).

## GREEN

- Целевой тест сайдбара: `npx vitest run sidebar-section-transfer.test.tsx --testTimeout=15000` — 6/6 passed.
  - AKS run: `run_my1lidjj_f8f352d1` (integration, artifact `6e3559295dbf720d14ba7d4104a3a1d405fd208005d342c3338171cfe78ac291`).
- Полный `npm test -- --run` — 110 test files passed, 813 passed | 3 skipped (816), exit 0.
- `npm run typecheck` (`tsc --noEmit`) — без ошибок.
  - AKS check run: `run_my1lirfp_a5acb765`.
- `bb plugin build` — успешно, `dist` собран.
  - AKS check run: `run_my1lib7y_e2911a4d`.

## Ограничения

- Коммит в `fork`, `git push` и `bb plugin reload project-folders` не выполнялись по указанию оркестратора.
- Проверка в реальном браузере через browse остаётся за оркестратором.
