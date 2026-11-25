# net-os — план: 3D-визуализация файловых систем в виде городов

## 1. Принятые решения

| Вопрос   | Решение                                                                                                        |
| -------- | -------------------------------------------------------------------------------------------------------------- |
| Метафора | компьютер — **город**, каталог с подкаталогами — **квартал**, файлы одного каталога — **дом**, файл — **этаж** |
| Стек     | TypeScript-монорепо: `agent` (Node), `hub` (Node + WebSocket), `web` (Vite + React Three Fiber)                |
| Сеть     | заложена **с первого этапа**: даже локальный запуск идёт по цепочке agent → hub → web                          |

Пример: в `/home/user/` лежат `a.txt` и `b.txt`, а также подкаталог `docs/`. Тогда `/home/user/` — квартал, внутри него стоит дом из 2 этажей (`a.txt`, `b.txt`) и вложенный квартал `docs/`.

## 2. Похожие проекты, которые стоит изучить

| Проект                                                                                                                        | Что взять                                      |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| [CodeCharta](https://github.com/MaibornWolff/codecharta)                                                                      | раскладку кварталов (treemap) и маппинг метрик |
| [CodeCity](https://github.com/Amin-Tgz/CodeCity) / [codecity-visualizer](https://github.com/yvo-niedrich/codecity-visualizer) | алгоритмы раскладки районов                    |
| [fsv](https://github.com/mcuelenaere/fsv)                                                                                     | навигацию по реальной ФС и полёт камеры        |
| [git-city](https://github.com/srizzon/git-city)                                                                               | Three.js-стилизацию города                     |
| [Gource](https://github.com/acaudwell/Gource)                                                                                 | анимацию изменений                             |

## 3. Архитектура (сеть с самого начала)

```mermaid
flowchart LR
  subgraph M1["Компьютер A"]
    A1["agent: scan + watch"]
  end
  subgraph M2["Компьютер B"]
    A2["agent: scan + watch"]
  end
  A1 -- "WS: snapshot + deltas" --> H["hub: реестр городов, кэш деревьев, auth"]
  A2 -- "WS: snapshot + deltas" --> H
  H -- "WS: subscribe(city, path)" --> W["web: layout + 3D-рендер"]
```

**Ключевые принципы:**

- **Глобальный адрес узла:** `hostId + path`. У каждого агента свой стабильный `hostId` (UUID в конфиге) и человекочитаемое имя города.
- **Агент только для чтения.** Агент сам подключается к hub (исходящее соединение), поэтому за NAT ему не нужен открытый порт.
- **Ленивая загрузка.** Агент отдаёт дерево до заданной глубины, а поддеревья досылает по запросу `expand(path)`, когда web «входит» в квартал.
- **Дельты:** `add`, `remove`, `change`, `rename` от file watcher. Hub пересылает их подписчикам.
- **Безопасность:** токен агента, токен клиента, TLS (`wss`) за пределами localhost. По умолчанию hub слушает только `127.0.0.1`.
- **Общий пакет `protocol`:** типы сообщений и zod-схемы, единые для agent, hub и web.

### Модель данных (реализовано в `packages/protocol`)

```ts
type NodeId = `${string}:${string}`; // hostId:/abs/path
interface FsNode {
  path: string;
  parent: string | null;
  name: string;
  kind: 'dir' | 'file' | 'symlink' | 'other';
  size: number;
  mtime: number;
  ext?: string;
  target?: string;
  childCount?: number;
  childrenLoaded?: boolean;
  error?: string;
}
type FsDelta = { op: 'upsert'; node: FsNode } | { op: 'remove'; path: string };
interface City {
  hostId: string;
  name: string;
  platform?: string;
  online: boolean;
  roots: string[];
  nodeCount: number;
  lastSeen: number;
}
```

### Структура монорепо

```
net-os/
  packages/protocol/   # zod-схемы и типы сообщений (agent, hub, web)
  packages/layout/     # treemap: дерево -> кварталы/дома/этажи и раскладка городов
  apps/agent/          # CLI: scan, watch (fs.watch), подключение к hub
  apps/hub/            # HTTP + WS-сервер, реестр городов, кэш, --static
  apps/web/            # R3F-клиент (LOD, темы Night/Blueprint, поиск, крошки)
  deploy/              # Dockerfiles, compose.yaml + Caddyfile, systemd-юниты
  scripts/             # dev.ts (локальный запуск) и build-bin.ts (сборка через Bun)
```

Инструменты: pnpm workspaces, TypeScript strict, Vitest, ESLint и Prettier.

## 4. Дорожная карта

| Этап                          | Статус | Результат                                                                                                                    |
| ----------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------- |
| **0. Подготовка**             | Готово | git init, монорепо, линтер, Vitest, скрипты, AGENTS.md                                                                       |
| **1. Протокол + agent + hub** | Готово | `protocol`; agent сканирует каталог (глубина, игнор-лист, симлинки, ошибки) и шлёт snapshot в hub; hub хранит города         |
| **2. Раскладка**              | Готово | `layout`: рекурсивный squarified treemap, дом = файлы каталога, агрегация этажей свыше `maxFloors`, `layoutWorld`            |
| **3. Web MVP**                | Готово | карта мира с городами, рендер через `InstancedMesh`, камера, подсветка, инфопанель                                           |
| **4. Навигация**              | Готово | двойной клик по кварталу → `expand`, хлебные крошки, поиск (`/` / `⌘K`) с перелётом камеры, цвет по типу файла               |
| **5. Живые обновления**       | Готово | `fs.watch` → `agent.delta` → hub → `hub.delta` → web, подсветка новых этажей, статус города online/offline                   |
| **6. Настоящая сеть**         | Готово | токены, `--static` раздача UI из hub, форма подключения в UI, Docker + Caddy (`wss://`), systemd и сборка бинарников (`bun`) |
| **7. Полировка**              | Готово | LOD (агрегация домов на дальней дистанции), темы `Night` / `Blueprint`, строка наведения и статистика по городам             |

## 5. Риски

- **Производительность** при сотнях тысяч узлов. Нужны instancing, LOD и ленивая подгрузка.
- **Безопасность** удалённого доступа к ФС: по умолчанию только чтение, авторизация, TLS.
- **Объём snapshot** при первом скане. Нужны ограничение глубины, стриминг чанками и кэш в hub.
