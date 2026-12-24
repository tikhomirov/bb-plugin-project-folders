# BBA-8 — Перетаскивание раздела между проектами мышью в панели управления

## Что сделано

- В `src/modules/management/ui/panel-page.tsx` добавлен DnD-перенос раздела между проектами:
  - `transferSection(folderId, targetProjectId)` вызывает RPC `section_transfer { folderId, targetProjectId }`, затем `refresh()`; ошибка записывается в `reorderError` через `errorText(e)`.
  - Для строки дерева вычисляется `canTransfer`: перетаскиваемый узел существует в `data.folders`, не является группой (`!isGroupFolder(dragged)`) и принадлежит другому проекту (`dragged.projectId !== f.projectId`).
  - `onDragOver` при `canTransfer` разрешает drop (`preventDefault`, `dropEffect = "move"`, `dropKey = { key, pos: "into" }`).
  - `onDrop` с `pos === "into"` при `canTransfer` вызывает `transferSection(dragged.id, f.projectId)` вместо `reparent`.
  - Внутри того же проекта сохранено прежнее поведение `reorder` / `reparent` / `canNest`; проект (корень) и группа на другой проект не переносятся (`canTransfer = false`).
- Документация: обновлены `CHANGELOG.md`, `README.md`, `README.ru.md` (кратко упомянут перенос раздела перетаскиванием).
- Новый тест: `section-transfer-dnd.test.tsx` (RED-тест из задачи, не изменялся).

## Изменённые файлы

- `src/modules/management/ui/panel-page.tsx`
- `CHANGELOG.md`, `README.md`, `README.ru.md`
- `.ai/reports/BBA-8.md` (отчёт)

## RED

- Исходный RED-прогон на артефакте `cd2e09546dc837bc77f29072ab8f19853457d7669eac2d28272f305d1fdb2b5e`:
  `run_my1iijkn_a167ce00` (`npx vitest run section-transfer-dnd.test.tsx`): 2 failed (перенос раздела и показ ошибки), 3 passed.

## GREEN

- Целевой DnD-тест: `npx vitest run section-transfer-dnd.test.tsx --reporter=verbose` — 1 file, 5 tests passed.
  - AKS run: `run_my1iq316_b5787546` (integration, artifact `5c1b180d380d3b581b012de8cf3f77cc0c7977aba78ff4b5d87241fb7dcabd71`).
  - Ранее на промежуточном артефакте: `run_my1im31v_b0155cbb`.
- Полный `npm test` — 109 test files passed, 807 passed | 3 skipped (810), exit 0.
  - AKS run: `run_my1ip1vo_b1931f99` (artifact `5c1b180d...`).
- `npm run typecheck` (`tsc --noEmit`) — без ошибок.
  - AKS check run: `run_my1ipsew_9573738d`.
- `bb plugin build` — сборка успешна, `dist` сформирован.
  - AKS check run: `run_my1iphgm_b999fa0c`.

## Ограничения

- Коммит и `bb plugin reload project-folders` не выполнялись по указанию оркестратора (релиз/перезагрузку делает оркестратор).
