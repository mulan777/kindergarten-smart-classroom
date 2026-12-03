# 幼儿园智慧课堂 ·《占地盘》

面向幼儿园集体教学的实时互动课堂系统：教师在一体机（大屏）发起课堂、控制环节，孩子用平板做触屏操作，服务端实时汇聚全班状态并回放大屏。

## 三端

| 目录 | 角色 | 说明 |
| --- | --- | --- |
| `apps/api-server` | 服务端 | Express + Socket.IO：课堂状态机、学生事件汇聚、登录与课件/历史接口 |
| `apps/teacher-web` | 操作端（教师一体机） | 开场影片、抽签、占地盘对局、16 宫格监控、讲评报告、课件设计器 |
| `apps/student-web` | 学生端（平板） | 触屏落子/涂抹、语音音效、一键求助；可打包为安卓 WebView APK |

## 共享包

- `packages/shared-types` —— 跨端类型与游戏配置
- `packages/game-engine` —— 游戏状态机、评分、回放
- `packages/game-renderer` —— React SVG 游戏渲染器（分类 / 安全路线 / 排序）
- `packages/territory-core` —— 《占地盘》规则引擎、课程与语音编排

## 技术栈

| 层 | 选型 |
| --- | --- |
| 语言 / 构建 | TypeScript 5.8、Vite 6、pnpm 9 workspace |
| 前端 | React 19、Three.js 0.174（3D 转盘与触感棋盘）、Web Audio / HTMLAudioElement 音效池 |
| 实时通信 | Socket.IO 4.8（`teacher:*` / `tablet:*` / `screen:join` 事件） |
| 后端 | Express 4、PostgreSQL（`pg`，教师账号与班级名册，scrypt 加盐哈希） |
| 数据落盘 | 事件流 JSONL + 课堂快照 JSON（无数据库也能开课） |
| 部署 | Docker Compose 四容器 + Caddy 自动 HTTPS |
| 平板壳 | `deploy/android-kid`：aapt2 + d8 手工构建的 WebView APK |

## 本地运行

```bash
corepack pnpm install
corepack pnpm dev:api      # HTTP/Socket.IO  http://localhost:4000
corepack pnpm dev:teacher  # 教师端        http://localhost:5173
corepack pnpm dev:student  # 学生端        http://localhost:5174
```

## 部署

```bash
docker compose -f docker-compose.territory.yml up -d --build
```

四个容器：`api-server`（仅内网 4000）、`teacher-web`、`student-web`、`caddy`（独占 80/443，自动签发证书并按路径反代，`/socket.io/*` 单独转发）。课程素材与课堂数据挂在 `apps/api-server/data`。

## 数据

- 教师账号 / 班级名册：PostgreSQL（`hb_teachers`）
- 课堂事件：`apps/api-server/data/territory-events.jsonl`
- 课堂快照：`apps/api-server/data/territory-lesson.json`
- 开场影片与旁白：`apps/api-server/data/intro-story.mp4`、`intro-media/`

## 平板 APK

```bash
bash deploy/android-kid/build-apk.sh   # 需要 android-sdk build-tools + 本地签名 keystore
```

签名密钥不入库（`.gitignore` 已排除 `android-keystore/`），构建机本地保留。
