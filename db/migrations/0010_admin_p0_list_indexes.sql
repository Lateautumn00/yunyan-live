-- 批次：admin-console P0-1 索引补齐（需求：docs/plans/admin-console-implementation-plan.md §3.1-1）。
-- 背景：admin 后台三个热查询在现网无可用索引，上线即 seq scan：
--   1) U1 注册记录列表：WHERE created_at 窗口 + ORDER BY created_at DESC, id DESC（keyset，同 F16 约定）
--      → users 表此前只有 idx_users_banned_at（部分索引），created_at 全量无索引。
--   2) U2/C5 用户观看时长聚合：WHERE user_id = ? 聚合
--      → user_watch_times 既有索引均以 room_id/created_at 打头，user_id 过滤不可用。
--   3) O1 课堂在线计数：WHERE left_at IS NULL（或按 room + left_at IS NULL）
--      → 无 left_at 部分索引，活跃行占比高时全表扫。
-- 列名：users 为 snake_case；user_watch_times 沿现网 snake_case 特例（见 0001 注释）。
-- 非 CONCURRENTLY：runner 单条 simple-query 隐式事务，现网均为小表，锁窗口可忽略。
-- 幂等：IF NOT EXISTS（baseline 先应用，空库可重复执行）。
-- 配套：db/schema-baseline.sql 同步三行 CREATE INDEX（CI schema diff 门禁）。

-- 1) U1 注册列表 keyset 分页 + 注册时间窗过滤。
CREATE INDEX IF NOT EXISTS idx_users_created
  ON users (created_at DESC, id DESC);

-- 2) U2/C5 按用户聚合观看时长/进出房明细。
CREATE INDEX IF NOT EXISTS idx_user_watch_times_user
  ON user_watch_times (user_id, created_at);

-- 3) O1 课堂在线计数（未离开行是少数派，部分索引体积可忽略）。
CREATE INDEX IF NOT EXISTS idx_user_watch_times_open
  ON user_watch_times (room_id) WHERE left_at IS NULL;
