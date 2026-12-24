# BBA-7 — Перенос раздела между проектами BB: `section_transfer` и UI

## Что сделано

- Серверный RPC `section_transfer {folderId, targetProjectId, destination?, leaveSymlink?}`:
  - переносит раздел (`kind=folder`) с подразделами и файлами через `moveHostContract` (`inspect` / `move` / `link`, symlink по умолчанию);
  - по умолчанию берёт `destination = <корень целевого проекта>/<имя папки раздела>`, проверяет, что путь внутри корня целевого проекта, и отклоняет коллизии;
  - обновляет `folders.projectId/path/parentId/sort`, `folder_paths`, `thread_places.projectId`, `bb_section_imports.projectId`, пути `exports`;
  - переводит чаты в целевой проект через `sdk.threads.update({ threadId, projectId })`;
  - блокирует тот же проект, отсутствие источника на hostId, активные чаты, foreign env, пути раздела на других хостах, незавершённые архивы/переносы;
  - ведёт журнал в существующей таблице `section_moves` (добавлены `toProjectId`, `leaveSymlink`; совместимость с `section_move`/`pending_section_moves` сохранена), поддерживает повтор после сбоя файловой операции и отклоняет смену цели/пути до завершения повтора.
- UI:
  - `SectionTransferDialog` в `move-dialog.tsx` (выбор проекта, путь по умолчанию, чекбокс symlink, ошибки, `section_transfer`);
  - пункт «Переместить в проект…» / «Move to project…» в меню раздела в боковом дереве и карточке выбранного раздела (`panel-page.tsx`);
  - `PendingSectionMoves` повторяет незавершённый перенос через `section_transfer`, если в журнале есть `toProjectId`;
  - переводы ru/en и все существующие локали (`translations.ts`, `locales/*.json`); новые тексты ошибок — в `errors/sections.ts` на 11 языках.
- Документация: `CHANGELOG.md`, `README.md`, `README.ru.md`, `docs/api.md`, `docs/data-model.md`.

## Изменённые / новые файлы

Изменены: `server.ts`, `section-move.ts`, `move-dialog.tsx`, `src/modules/management/ui/panel-page.tsx`, `errors/sections.ts`, `translations.ts`, `locales/*.json`, `CHANGELOG.md`, `README.md`, `README.ru.md`, `docs/api.md`, `docs/data-model.md`.

Новые (RED-тесты): `section-transfer.test.ts`, `section-transfer.test.tsx`, `section-transfer-panel.test.tsx`.

## RED

- RED-прогон зафиксирован ранее: `run_my1gu30p_0277d56d`, `run_my1gugid_e3b9f466`
  (`section_transfer`: `plugin "project-folders" has no rpc method "section_transfer"`).

## GREEN

- `npx vitest run section-transfer.test.ts section-transfer.test.tsx section-transfer-panel.test.tsx`
  — 3 files, 10 tests passed.
  - AKS run: `run_my1hpxlv_78a20874` (current, valid), ранее `run_my1hlf9k_136520b2`.
- Полный `npm test` выполнен через shell: **108 test files passed, 802 passed | 3 skipped (805)**, exit code 0.
  (Запись полного прогона как отдельного AKS run не прошла из-за лимита времени host plugin call; результат подтверждён shell-прогоном.)
- `npm run typecheck` — `tsc --noEmit` без ошибок.
  - AKS check: `run_my1hsusd_3a0eb606` (`npx tsc --noEmit --incremental --tsBuildInfoFile /tmp/pf-tsc.tsbuildinfo`, warm cache; обычный `npm run typecheck` также пройден через shell).
- `bb plugin build` — сборка успешна, dist сформирован.
  - AKS check: `run_my1hs17s_0f5905a0`.

## Ограничения проверок

- `mutation` и CI/quality-проверки проекта BB к репозиторию плагина неприменимы: в плагине нет настроенного mutation-тестирования и `.ai/quality.yml`; они не подделывались.
- Коммиты не делались.
