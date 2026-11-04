# 管理后台 HTTP 接口（admin-service）

服务：`apps/admin/admin-service`，控制器 `src/http/admin-http.controller.ts`，路由前缀 `/admin`，共 **23** 个端点。
监听 **3100**（`ADMIN_PORT`），指标 `/metrics` 同时挂在 3100 与 **9467**（`METRICS_PORT`，Prometheus 抓取口）。
数据面直连共享库（`DATABASE_URL`），TypeORM 实体仅 `Admin` / `User`，`synchronize: false`（DDL 只走 `db/migrations/`）。

> 批次 7 之后管理后台不再经网关：原 `apps/server` 的 `/admin/*` 路由与 `ADMIN_GRPC` 客户端、admin-service 的 gRPC 面（50056）已移除。
> 管理后台 Web（`apps/admin/web`）的 `/api/admin/*` 由 vite（开发）或 nginx（生产）剥掉 `/api` 前缀后直连本服务。

## Base URL

```
http://<host>:3100
```

## 鉴权与权限

- **管理端 JWT 独立**：`AdminJwtStrategy` 校验 `aud === 'admin'`，与用户 `JwtStrategy` 物理隔离；用户 token 调 `/admin/*` 一律 401，反之亦然。
- 令牌由 `POST /admin/login` **在本服务签发**，有效期 **7 天**（无 refresh 流程），载荷 `{ sub: adminId, username, role, ver, aud: 'admin' }`。
- **token 吊销**：`admins.token_version`（迁移 `0009`）+ 载荷 `ver`。改密 / 重置密码 / 改角色 / 停用任一动作自增 `token_version`，`AdminJwtStrategy` 校验 `payload.ver === tokenVersion`，不匹配 → 401 `{ code: 4001 }`。老 token 无 `ver` 视作 `0`，只在 `token_version = 0` 时放行。校验器 `AdminTokenChecker` 由 `ADMIN_TOKEN_CHECKER` 必选注入（**fail-closed**：查不到管理员 / 状态非 `active` / 版本不符一律 401）。
- RBAC：`role` **1 = 超管**，**2 = 运营**。读端点（列表/详情/看板/审计）`@AdminRoles(1, 2)`；写端点（管理员管理、封禁/解封、改角色、删除）`@AdminRoles(1)`。越权 → 403。
- `POST /admin/login` 免鉴权，限流 **5 次 / 60s**，按客户端 IP，**Redis 计数**（`admin:login:throttle:<ip>`，多实例共享窗口），超限 429；Redis 故障 fail-open（仅记错误日志）。
- 代理：`TRUST_PROXY` 非空时 `app.set('trust proxy', ...)`（`true` → 1，否则取数字），保证限流取到真实客户端 IP；反代部署必须设置。
- 所有请求体 / 查询串经全局 `ValidationPipe`（`whitelist + forbidNonWhitelisted + transform`）校验：未知字段或非法取值 → 400。
- CORS 允许来源：环境变量 `CORS_ORIGINS`（缺省 `http://localhost:8848`）。

## 响应约定

- 所有响应经 `ResponseInterceptor` 统一包裹为 `{ code: 1000, msg: 'success', data: <下方「data」> }`。
- 错误由 `HttpExceptionFilter` 转为非 2xx：`{ code: <HTTP>, msg: '...' }`。
- 错误映射：`NOT_FOUND→404`、`UNAUTHENTICATED→401`、`PERMISSION_DENIED→403`、`ALREADY_EXISTS→409`、`INVALID_ARGUMENT→400`、`INTERNAL→500`、`UNAVAILABLE→503`；登录停用账号 `FAILED_PRECONDITION→403`（控制器内显式转换）。
- 前端 `apps/admin/web/src/utils/http` 在响应拦截器里统一解包，视图直接消费 `data`。

## 端点总览

| #   | 方法   | 路径                            | RBAC | 说明               |
| --- | ------ | ------------------------------- | ---- | ------------------ |
| 1   | POST   | `/admin/login`                  | 公开 | 管理员登录         |
| 2   | GET    | `/admin/me`                     | 1,2  | 当前管理员信息     |
| 3   | POST   | `/admin/me/password`            | 1,2  | 修改自己的密码     |
| 4   | GET    | `/admin/admins`                 | 1    | 管理员列表         |
| 5   | POST   | `/admin/admins`                 | 1    | 新建管理员         |
| 6   | POST   | `/admin/admins/:id/role`        | 1    | 修改管理员角色     |
| 7   | POST   | `/admin/admins/:id/status`      | 1    | 启用/停用管理员    |
| 8   | POST   | `/admin/admins/:id/password`    | 1    | 重置管理员密码     |
| 9   | DELETE | `/admin/admins/:id`             | 1    | 删除管理员（硬删） |
| 10  | GET    | `/admin/users`                  | 1,2  | 用户列表           |
| 11  | GET    | `/admin/users/:id`              | 1,2  | 用户详情           |
| 12  | POST   | `/admin/users/:id/ban`          | 1    | 封禁用户           |
| 13  | POST   | `/admin/users/:id/unban`        | 1    | 解封用户           |
| 14  | POST   | `/admin/users/:id/role`         | 1    | 修改用户角色       |
| 15  | GET    | `/admin/live/rooms`             | 1,2  | 全局直播间列表     |
| 16  | GET    | `/admin/live/rooms/:roomId`     | 1,2  | 直播间详情         |
| 17  | DELETE | `/admin/live/rooms/:roomId`     | 1    | 删除直播间（软删） |
| 18  | GET    | `/admin/live/recordings`        | 1,2  | 录像列表           |
| 19  | POST   | `/admin/live/recordings/delete` | 1    | 批量删除录像       |
| 20  | GET    | `/admin/live/coursewares`       | 1,2  | 课件列表           |
| 21  | DELETE | `/admin/live/coursewares/:id`   | 1    | 删除课件           |
| 22  | GET    | `/admin/dashboard/stats`        | 1,2  | 数据看板           |
| 23  | GET    | `/admin/audit/logs`             | 1,2  | 审计日志           |

---

## 1. 登录

`POST /admin/login`（免鉴权，5 次/60s）

| 字段     | 类型   | 必填 | 说明         |
| -------- | ------ | ---- | ------------ |
| username | string | 是   | 管理员登录名 |
| password | string | 是   | 明文密码     |

`data`：

```json
{
  "token": "<admin JWT，aud=admin，7d>",
  "expiresIn": 604800,
  "admin": {
    "id": "uuid",
    "username": "admin",
    "email": "ops@example.com",
    "role": 1,
    "status": "active"
  }
}
```

- 账号/密码错误 → 401；`status=disabled` → 403。
- 成功/失败均写审计：`admin.login.ok` / `admin.login.failed`（失败记录 `actor=提交的用户名`、`detail.reason='rejected'`）。

## 2. 当前管理员

`GET /admin/me`

`data`：`{ id, username, email, role, status, lastLoginAt, createdAt }`。

## 3. 修改自己的密码

`POST /admin/me/password`（登录态即可，超管 / 运营均可）

| 字段        | 类型   | 必填 | 说明                    |
| ----------- | ------ | ---- | ----------------------- |
| oldPassword | string | 是   | 当前密码                |
| newPassword | string | 是   | 10–128 位，含字母和数字 |

- 旧密码错误 → 400；密码与当前相同 → 400。
- 成功后自增 `token_version`：**旧 token 立即失效**，因此响应直接返回新令牌。

`data`：与登录一致的 `{ token, expiresIn, admin }`。审计 `admin.password_change`（`targetType=admin`，`targetId=自己`）。

## 4. 管理员列表

`GET /admin/admins`（仅超管）

| 查询参数 | 类型   | 默认 | 说明                        |
| -------- | ------ | ---- | --------------------------- |
| page     | number | 1    | 页码（≥1）                  |
| pageSize | number | 20   | 每页条数（1–100，越界 400） |
| keyword  | string | ''   | 模糊匹配 username           |

`data`：`{ total, items: [{ id, username, email, role, status, lastLoginAt, createdAt }] }`（不含 `token_version`）。

## 5. 新建管理员

`POST /admin/admins`（仅超管）

| 字段     | 类型   | 必填 | 说明                                   |
| -------- | ------ | ---- | -------------------------------------- |
| username | string | 是   | 3–100 位、`[a-zA-Z0-9_.-]`，冲突 409   |
| email    | string | 否   | 合法邮箱格式，缺省省略                 |
| password | string | 是   | 10–128 位且含字母和数字，scrypt 后落库 |
| role     | number | 否   | 1/2，缺省 2（运营），非法值 400        |

`data`：新建的 `AdminItem`。审计 `admin.admin_create`。

## 6. 修改管理员角色

`POST /admin/admins/:id/role`（仅超管）

Body `{ "role": 1 | 2 }`。`data`：`{ code: "0", msg: "success" }`。审计 `admin.role_change`（`targetType=admin`）。

## 7. 启用/停用管理员

`POST /admin/admins/:id/status`（仅超管）

Body `{ "status": "active" | "disabled" }`。停用后该账号登录被拒（403），且**自增 `token_version` 立即吊销其已签发 token**（401 code 4001）。启用同样自增版本，避免旧 token 混入。审计 `admin.status_change`。

## 8. 重置管理员密码

`POST /admin/admins/:id/password`（仅超管）

Body `{ "newPassword": string }`（10–128 位，含字母和数字）。

- 目标是**超管（role=1）→ 403**（`PERMISSION_DENIED`）：跨超管重置一律禁止，超管密码只能本人在 `/admin/me/password` 修改。
- 目标不存在 → 404。
- 成功后自增 `target.token_version`，目标账号所有已签发 token 立即失效（需重新登录）。`data`：`{}`。审计 `admin.password_reset`。

## 9. 删除管理员

`DELETE /admin/admins/:id`（仅超管）

硬删 `admins` 行（无 `deletedAt`），删除前输入用户名二次确认由前端负责。守卫（`removeGuarded`，事务内 `pg_advisory_xact_lock('admins:superadmin')` 原子化）：

| 结果              | HTTP | 说明                                                      |
| ----------------- | ---- | --------------------------------------------------------- |
| `ok`              | 200  | 已删除                                                    |
| `self`            | 400  | 不能删除自己的账号                                        |
| `not_found`       | 404  | 目标不存在                                                |
| `last_superadmin` | 409  | 不能删除最后一个**启用中**的超管（`FAILED_PRECONDITION`） |

停用的超管不参与「最后超管」计数。`data`：`{ username, role }`（供审计留痕）。审计 `admin.admin_delete`（`targetType=admin`）。

## 10. 用户列表

`GET /admin/users`

| 查询参数 | 类型   | 默认 | 说明                      |
| -------- | ------ | ---- | ------------------------- |
| page     | number | 1    | 页码                      |
| pageSize | number | 20   | 每页条数（1–100）         |
| keyword  | string | ''   | 模糊匹配 username / email |
| role     | number | 全部 | 1=老师 / 2=学生           |
| status   | string | 全部 | `active` / `banned`       |

`data`：`{ total, items: [{ id, username, email, role, status, bannedAt, bannedBy, createdAt }] }`。
`status` 为派生值：`bannedAt` 非空即 `banned`。

## 11. 用户详情

`GET /admin/users/:id` → `data` 同上单条；不存在 404。

## 12. 封禁用户

`POST /admin/users/:id/ban`（仅超管）

Body `{ "reason"?: string }`（缺省 `admin.ban`，仅进审计 detail，不落库）。

行为三语义：

1. 写 `users.banned_at = now()`、`banned_by = <adminId>`（`AND banned_at IS NULL`，重复封禁幂等不改首次时间）；
2. 控制器同步调 `SessionService.revokeAllSessions(userId)`，经 Redis `session:kick` 踢掉在线 HTTP/WS 会话；
3. **不中断进行中的直播**（封禁只影响登录与新建房间）。

审计 `admin.ban_user`（`detail.reason`）。

## 13. 解封用户

`POST /admin/users/:id/unban`（仅超管）→ 清空 `banned_at` / `banned_by`。审计 `admin.unban_user`。

## 14. 修改用户角色

`POST /admin/users/:id/role`（仅超管）

Body `{ "role": 1 | 2 }`（1=老师 / 2=学生）。审计 `admin.role_change`（`targetType=user`）。

## 15. 全局直播间列表

`GET /admin/live/rooms`

| 查询参数  | 类型   | 默认 | 说明                                 |
| --------- | ------ | ---- | ------------------------------------ |
| page      | number | 1    | 页码                                 |
| pageSize  | number | 20   | 每页条数（1–100）                    |
| keyword   | string | ''   | 模糊匹配房间标题 / 主讲人用户名      |
| status    | number | 0    | `0` = 全部；其余精确匹配（2=直播中） |
| type      | number | -1   | `-1` = 全部                          |
| startTime | string | ''   | 开始时间下界（毫秒时间戳）           |
| endTime   | string | ''   | 开始时间上界（毫秒时间戳）           |

`data`：`{ total, items: [{ roomId, title, liveUserId, speakerName, joinCode, status, type, startTime, duration, liveNums, createdAt }] }`。
只含未软删房间；`speakerName` 来自 `users.username`（`u.id::text = r."liveUserId"`，uuid ↔ varchar 显式 cast）。

## 16. 直播间详情

`GET /admin/live/rooms/:roomId` → `data` 同上单条；软删或不存在 404。

## 17. 删除直播间

`DELETE /admin/live/rooms/:roomId`（仅超管）

本服务直接处理：先 best-effort 调 Janus `destroy`（`JANUS_URL`，失败仅告警不阻断），再 `UPDATE live_rooms SET "deletedAt" = now()`（`AND "deletedAt" IS NULL`），未命中 404。录像/课件不级联删除。`data`：`{}`。审计 `live.delete`（`detail.byAdmin=true`）。

## 18. 录像列表

`GET /admin/live/recordings`

| 查询参数 | 类型   | 默认 | 说明                               |
| -------- | ------ | ---- | ---------------------------------- |
| page     | number | 1    | 页码                               |
| pageSize | number | 20   | 每页条数（1–100）                  |
| keyword  | string | ''   | 模糊匹配文件名 / 房间标题 / 主讲人 |
| roomId   | string | ''   | 精确过滤                           |

`data`：`{ total, items: [{ id, roomId, roomTitle, fileName, filePath, fileSize, duration, recordType, teacherName, createdAt }] }`。

## 19. 批量删除录像

`POST /admin/live/recordings/delete`（仅超管）

| 字段 | 类型                | 必填 | 说明                                    |
| ---- | ------------------- | ---- | --------------------------------------- |
| by   | `'room' \| 'video'` | 是   | 按房间 id 删 / 按录像 id 删             |
| ids  | string[]            | 是   | 空数组直接返回 `{ deleted: 0 }`，不报错 |

`data`：`{ deleted: <实际删除行数> }`。审计：`by=video` → `video.delete_ids`；`by=room` → `video.delete_rooms`。

## 20. 课件列表

`GET /admin/live/coursewares`

| 查询参数 | 类型   | 默认 | 说明                      |
| -------- | ------ | ---- | ------------------------- |
| page     | number | 1    | 页码                      |
| pageSize | number | 20   | 每页条数（1–100）         |
| keyword  | string | ''   | 模糊匹配文件名 / 房间标题 |
| roomId   | string | ''   | 精确过滤                  |

`data`：`{ total, items: [{ id, roomId, roomTitle, filename, filext, filesize, fileurl, createUserId, createdAt }] }`。

## 21. 删除课件

`DELETE /admin/live/coursewares/:id`（仅超管）→ 物理删除，未命中 404。`data`：`{}`。审计 `courseware.delete`。

## 22. 数据看板

`GET /admin/dashboard/stats` → `data`：

| 字段             | 口径                                             |
| ---------------- | ------------------------------------------------ |
| totalUsers       | 用户总数                                         |
| todayNewUsers    | `created_at >= date_trunc('day', now())`         |
| bannedUsers      | `banned_at IS NOT NULL`                          |
| totalLiveRooms   | 未软删房间数                                     |
| activeLiveRooms  | 未软删且 `status = 2`（直播中）                  |
| totalRecords     | 录像总数                                         |
| totalCoursewares | 课件总数                                         |
| todayNewRooms    | 未软删且 `createdAt >= date_trunc('day', now())` |

"今日" 以数据库本地日为准。

## 23. 审计日志

`GET /admin/audit/logs`

| 查询参数 | 类型   | 默认 | 说明                             |
| -------- | ------ | ---- | -------------------------------- |
| page     | number | 1    | 页码                             |
| pageSize | number | 50   | 每页条数（1–200）                |
| action   | string | ''   | 精确匹配，如 `live.delete`       |
| actor    | string | ''   | 模糊匹配                         |
| from     | string | ''   | 时间窗下界（毫秒），缺省 `to-7d` |
| to       | string | ''   | 时间窗上界（毫秒），缺省 now     |

`data`：`{ total, items: [{ id, occurredAt, actor, action, targetType, targetId, requestId, ip, detail }] }`，`detail` 为解析后的 JSON（解析失败保留原字符串）。
`audit_logs` 不建二级索引，查询强制带时间窗（默认近 7 天），排序固定 `ORDER BY id DESC`。

## 审计动作映射

| 动作                                      | 触发端点                                                    |
| ----------------------------------------- | ----------------------------------------------------------- |
| `admin.login.ok` / `admin.login.failed`   | `POST /admin/login`                                         |
| `admin.admin_create`                      | `POST /admin/admins`                                        |
| `admin.admin_delete`                      | `DELETE /admin/admins/:id`                                  |
| `admin.password_change`                   | `POST /admin/me/password`                                   |
| `admin.password_reset`                    | `POST /admin/admins/:id/password`                           |
| `admin.role_change`                       | `POST /admin/admins/:id/role`、`POST /admin/users/:id/role` |
| `admin.status_change`                     | `POST /admin/admins/:id/status`                             |
| `admin.ban_user` / `admin.unban_user`     | `POST /admin/users/:id/ban`、`/unban`                       |
| `live.delete`                             | `DELETE /admin/live/rooms/:roomId`                          |
| `video.delete_ids` / `video.delete_rooms` | `POST /admin/live/recordings/delete`                        |
| `courseware.delete`                       | `DELETE /admin/live/coursewares/:id`                        |

动作枚举定义见 `packages/nest-shared/src/audit/constants.ts`，保留策略见 `docs/research/data-retention-policy.md`。
