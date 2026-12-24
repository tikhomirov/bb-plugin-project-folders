# BBA-11 — Перенос раздела с папкой внутри корня целевого проекта и понятная ошибка

## Что сделано

- `section-move.ts` (`transfer`):
  - Если папка раздела уже внутри корня целевого проекта (`within(folder.path, targetRoot)`, включая случай `folder.path === targetRoot`), перенос идёт в режиме «без перемещения файлов»: `destination = folder.path`, не вызываются `hosts.pathsExist`, `host.inspect`, `host.move`, `host.link`; foreign env в папке не блокирует; активные/занятые чаты не блокируют и не останавливаются.
  - В этом режиме раздел и подразделы переводятся в целевой проект (`folders.projectId`, корень получает `parentId = null` и `sort` в конец), `folder_paths`/`folders.path` не меняются, `thread_places` и `bb_section_imports` переводятся в `target.id`, чаты раздела обновляются через `threads.update({ threadId, projectId: target.id })`; журнал `section_moves` фиксируется с `complete: true` и `toProjectId`.
  - Конфликт пути в целевом проекте (раздел с тем же `path` вне `movingIds`) по-прежнему даёт `sec_transfer_destination_exists`.
  - Обычный перенос (папка вне корня целевого проекта) сохраняет прежнее поведение: файлы двигаются через host-контракт, symlink создаётся, foreign env отклоняется.
- `errors/sections.ts`: текст `sec_foreign_env` переписан проще и без тавтологии на всех локалях (ru/en/es/fr/de/pt/zh/ja/ko/hi/ar). Пример ru: «Нельзя перенести папку {path}: с ней работает чат из другого проекта. Сначала перенесите этот чат в его проект или закройте его.»
- `section-transfer.test.ts`: добавлены/используются 4 новых теста из RED-артефакта (равный корню target с foreign env, вложенный путь с подразделом, конфликт пути в target, понятная ошибка обычного foreign env). Существующие тесты не изменялись.

## Изменённые файлы

- `section-move.ts`
- `errors/sections.ts`
- `.ai/reports/BBA-11.md` (отчёт)

## RED

- RED-артефакт из постановки: `600371ac800b1a4ace541728c17269e336c74baff48c2987ab6ebb2b18184cd5` — 4 новых теста `section-transfer.test.ts` падали, 15 старых проходили.

## GREEN

- Целевой прогон: `npx vitest run section-transfer.test.ts --testTimeout=15000` — 3 файла, 19/19 тестов passed.
  - AKS run: `run_my1mnd7o_c10e26c4` (kind=test, type=integration).
- Полный `npm test` — 110 test files passed, 817 passed | 3 skipped (820), exit 0.
- `npm run typecheck` (`tsc --noEmit`) — без ошибок.
  - AKS check run: `run_my1mopzy_11cda5fe`.
- `npm run build` (`bb plugin build`) — успешно, `dist` собран.
  - AKS check run: `run_my1mosdw_36564786`.

## Ограничения

- Коммит в `fork`, `git push` и `bb plugin reload` не выполнялись по указанию оркестратора.
