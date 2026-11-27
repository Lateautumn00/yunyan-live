/**
 * 作者：项目组 ｜ 修改时间：2026-11-27 ｜ 文件作用：admin-console P1a-1 导出基建
 * （需求 admin-console-requirements.md §6.4 导出约束、§8 验收临界）。
 * - 任务模型：admin_export_tasks 表存元数据，CSV 落本地 EXPORT_DIR（默认 ./data/exports）。
 * - 同步/异步分流阈值 10,000 行（§6.4 拍板值）：≤10,000 直出，超出转异步任务后台生成
 *   （验收：9,999/10,000 行直出、10,001 行转异步；不静默截断、不设硬拒绝）。
 * - 过期 24h：expires_at 判定 + 惰性清理（列表/下载时），不引入定时任务。
 * - 导出创建记审计 admin.export_data（controller 层发布，本服务只管任务与文件）。
 * - CSV 约定：UTF-8 带 BOM（Excel 中文不乱码，§6.4），CRLF 行尾。
 */
import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { mkdir, writeFile, unlink, access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

/** 同步直出阈值（§6.4 拍板值）：≤此行数同步生成 CSV；超出转异步任务（§8 验收临界） */
export const EXPORT_SYNC_THRESHOLD = 10_000;
/** 文件有效期 24h（§6.4 拍板值） */
export const EXPORT_TTL_MS = 24 * 60 * 60 * 1000;

export type ExportModule = 'users' | 'audit';

export interface ExportTaskRow {
  id: string;
  module: string;
  status: string;
  rowCount: number | null;
  error: string | null;
  createdBy: string;
  createdAt: string;
  finishedAt: string | null;
  expiresAt: string;
  downloadedAt: string | null;
}

/** CSV 转义：含逗号/引号/换行时加引号，引号翻倍（RFC 4180） */
function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csvLine(cells: unknown[]): string {
  return cells.map(csvCell).join(',');
}

@Injectable()
export class ExportAdminService {
  private readonly exportDir: string;

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    this.exportDir = resolve(process.env.EXPORT_DIR ?? join(process.cwd(), 'data', 'exports'));
  }

  /**
   * 创建导出任务：写任务行 → 生成 CSV → 回填状态。
   * rows 已由调用方按白名单与脱敏裁决（本服务不关心业务口径，只管落地）。
   * 分流（§8 验收）：≤10,000 行同步直出；>10,000 行转异步任务，立即返回 taskId，前端轮询状态。
   */
  async createTask(opts: {
    module: ExportModule;
    filters: Record<string, unknown>;
    createdBy: string;
    headers: string[];
    rows: unknown[][];
    /** 强制异步（调用方已知行数超阈值时可显式指定） */
    async?: boolean;
  }): Promise<{ taskId: string; async: boolean }> {
    const taskId = randomUUID();
    const useAsync = opts.async ?? opts.rows.length > EXPORT_SYNC_THRESHOLD;
    const expiresAt = new Date(Date.now() + EXPORT_TTL_MS);

    await this.dataSource.query(
      `INSERT INTO admin_export_tasks (id, module, filters, status, created_by, expires_at)
       VALUES ($1, $2, $3::jsonb, 'running', $4, $5)`,
      [taskId, opts.module, JSON.stringify(opts.filters), opts.createdBy, expiresAt]
    );

    if (useAsync) {
      // 单进程内异步：不阻塞请求；失败回填 failed + error
      void this.generate(taskId, opts.module, opts.headers, opts.rows).catch(err => {
        void this.dataSource.query(
          `UPDATE admin_export_tasks SET status='failed', error=$1, finished_at=now() WHERE id=$2`,
          [String(err).slice(0, 500), taskId]
        );
      });
      return { taskId, async: true };
    }

    await this.generate(taskId, opts.module, opts.headers, opts.rows);
    return { taskId, async: false };
  }

  /** 生成 CSV 并回填 done 状态；返回相对文件名 */
  private async generate(
    taskId: string,
    module: string,
    headers: string[],
    rows: unknown[][]
  ): Promise<string> {
    const fileName = `${module}-${taskId}.csv`;
    const filePath = join(this.exportDir, fileName);
    await mkdir(this.exportDir, { recursive: true });
    // UTF-8 BOM + CRLF（§6.4）
    const content = '\uFEFF' + [csvLine(headers), ...rows.map(csvLine)].join('\r\n') + '\r\n';
    await writeFile(filePath, content, 'utf8');
    await this.dataSource.query(
      `UPDATE admin_export_tasks
       SET status='done', row_count=$1, file_path=$2, finished_at=now()
       WHERE id=$3`,
      [rows.length, fileName, taskId]
    );
    return fileName;
  }

  /** 任务列表（含惰性过期：过期且未下载的置 expired）；按创建时间倒序 */
  async listTasks(createdBy?: string): Promise<ExportTaskRow[]> {
    await this.expireStale();
    const params: unknown[] = [];
    let where = '';
    if (createdBy) {
      params.push(createdBy);
      where = 'WHERE created_by = $1';
    }
    const rows = (await this.dataSource.query(
      `SELECT id, module, status, row_count, error, created_by,
              created_at, finished_at, expires_at, downloaded_at
       FROM admin_export_tasks ${where}
       ORDER BY created_at DESC, id DESC
       LIMIT 100`,
      params
    )) as Record<string, unknown>[];
    return rows.map(r => ({
      id: String(r.id),
      module: String(r.module),
      status: String(r.status),
      rowCount: r.row_count === null ? null : Number(r.row_count),
      error: r.error === null ? null : String(r.error),
      createdBy: String(r.created_by),
      createdAt: new Date(r.created_at as string).toISOString(),
      finishedAt: r.finished_at ? new Date(r.finished_at as string).toISOString() : null,
      expiresAt: new Date(r.expires_at as string).toISOString(),
      downloadedAt: r.downloaded_at ? new Date(r.downloaded_at as string).toISOString() : null
    }));
  }

  /**
   * 取可下载任务的文件路径；过期/失败/文件缺失分别给明确错误（§6.4）。
   * 成功读取即回填 downloaded_at。
   */
  async getDownloadFile(taskId: string): Promise<{ fileName: string; absPath: string }> {
    const rows = (await this.dataSource.query(
      `SELECT module, status, file_path, expires_at FROM admin_export_tasks WHERE id = $1`,
      [taskId]
    )) as Record<string, unknown>[];
    const row = rows[0];
    if (!row) throw new NotFoundException('导出任务不存在');
    const status = String(row.status);
    if (status === 'failed') throw new ServiceUnavailableException('导出生成失败，请重新发起');
    if (status !== 'done' || !row.file_path) {
      throw new ServiceUnavailableException('文件尚未生成完成，请稍后重试');
    }
    if (new Date(row.expires_at as string).getTime() <= Date.now()) {
      await this.dataSource.query(
        `UPDATE admin_export_tasks SET status='expired' WHERE id=$1 AND status<>'expired'`,
        [taskId]
      );
      throw new NotFoundException('文件已过期（24h），请重新导出');
    }
    const absPath = join(this.exportDir, String(row.file_path));
    try {
      await access(absPath);
    } catch {
      throw new NotFoundException('文件已不存在，请重新导出');
    }
    await this.dataSource.query(
      `UPDATE admin_export_tasks SET downloaded_at = now() WHERE id = $1`,
      [taskId]
    );
    return { fileName: String(row.file_path), absPath };
  }

  /** 惰性清理：过期任务置 expired 并删除磁盘文件（best-effort） */
  private async expireStale(): Promise<void> {
    const stale = (await this.dataSource.query(
      `UPDATE admin_export_tasks
       SET status = 'expired'
       WHERE status IN ('done', 'running') AND expires_at <= now()
       RETURNING file_path`
    )) as Record<string, unknown>[];
    for (const row of stale) {
      if (row.file_path) {
        try {
          await unlink(join(this.exportDir, String(row.file_path)));
        } catch {
          // 文件已不在：忽略
        }
      }
    }
  }
}
