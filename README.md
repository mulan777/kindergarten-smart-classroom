# 幼儿园智慧课堂 MVP

这是一个数据同步模式的互动课堂 MVP。学生端发送拖拽、放下、提交等操作事件，服务端记录并转发，教师端使用同一套游戏配置、状态机和 SVG 渲染器实时还原 16 个学生的游戏画面。

## 结构

```text
apps/
  api-server       Socket.IO 实时课堂服务
  teacher-web      一体机教师端
  student-web      平板学生端
packages/
  shared-types     共享类型和水果蔬菜分类配置
  game-engine      游戏状态机、评分、回放
  game-renderer    React SVG 游戏渲染器
```

## 本地运行

```bash
corepack pnpm install
corepack pnpm dev:api
corepack pnpm dev:teacher
corepack pnpm dev:student
```

默认端口：

- API / Socket.IO: `http://localhost:4000`
- 教师端: `http://localhost:5173`
- 学生端: `http://localhost:5174`

如果本机还没有 pnpm，Node 22 自带的 Corepack 可以按 `packageManager` 自动使用 `pnpm@9.15.0`。

## MVP 行为

- 教师端创建课堂并显示课堂码。
- 学生端输入课堂码，选择 1 到 16 号学生加入。
- 教师端开始水果蔬菜分类活动。
- 学生拖动物品时发送比例坐标 `xRatio / yRatio`，`drag_move` 节流到约 12.5 次/秒。
- 服务端独立维护每个学生状态，记录操作事件到 `apps/api-server/data/operation-events.jsonl`。
- 教师端 16 宫格实时还原每个学生画面，点击可放大分析。
- 放大页可拉取学生事件并按时间顺序回放。

## 数据库与部署

`apps/api-server/prisma/schema.prisma` 已包含 MVP 表结构，`docker-compose.yml` 提供 PostgreSQL、Redis、API 和 Nginx 骨架。当前服务端为了降低启动门槛，默认使用内存状态和 JSONL 事件保存；后续可以把 `LessonStore` 替换为 Prisma + Redis 实现。
