-- 批次：admin-console P1a-1 导出基建（需求 admin-console-requirements.md §6.4、§4.2 U11）。
-- 背景：U11/A6 导出需要异步任务模型——10,000 行上限转异步、文件 24h 过期、下载留审计。
-- 设计：
--   - 单进程 admin-service 内异步生成（无消息队列；导出为管理面低频操作）。
--   - 文件落本地磁盘 EXPORT_DIR（默认 ./data/exports），表内只存元数据与相对路径。
--   - 过期靠 expires_at 判定 + 惰性清理（下载时与列表查询时），不引入定时任务依赖。
--   - 幂等：IF NOT EXISTS（baseline 先应用）。
-- 配套：db/schema-baseline.sql 同步建表（CI schema diff 门禁）。

CREATE TABLE IF NOT EXISTS admin_export_tasks (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  module      VARCHAR(32)  NOT NULL,                -- 导出模块：users | audit | ...
  filters     JSONB        NOT NULL DEFAULT '{}'::jsonb,  -- 导出时的筛选条件（快照）
  status      VARCHAR(16)  NOT NULL DEFAULT 'pending',    -- pending | running | done | failed | expired
  row_count   INTEGER,
  file_path   TEXT,                                 -- 相对 EXPORT_DIR 的文件名
  error       TEXT,                                 -- failed 时的错误摘要
  created_by  VARCHAR(64)  NOT NULL,                -- 操作者 adminId（审计关联）
  created_at  TIMESTAMP    NOT NULL DEFAULT now(),
  finished_at TIMESTAMP,
  expires_at  TIMESTAMP    NOT NULL,                -- 创建即定 24h 过期（§6.4）
  downloaded_at TIMESTAMP
);

-- 列表查询（按创建时间倒序）+ 过期惰性清理扫描
CREATE INDEX IF NOT EXISTS idx_admin_export_tasks_created
  ON admin_export_tasks (created_at DESC, id DESC);
-- 按操作者过滤（A6 审计视角）
CREATE INDEX IF NOT EXISTS idx_admin_export_tasks_actor
  ON admin_export_tasks (created_by, created_at DESC);
