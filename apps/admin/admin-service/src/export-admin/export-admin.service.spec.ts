/**
 * 作者：项目组 ｜ 修改时间：2026-11-27 ｜ 文件作用：admin-console P1a-1 导出基建单元测试
 * 覆盖：同步/异步分流阈值（§8 验收临界 10,000/10,001）、CSV UTF-8 BOM + CRLF 与转义、
 * 任务列表惰性过期清理、下载语义（过期/失败/未生成/文件缺失）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { EXPORT_SYNC_THRESHOLD, ExportAdminService } from './export-admin.service';

let exportDir: string;
const prevExportDir = process.env.EXPORT_DIR;

function makeService() {
  const query = vi.fn().mockResolvedValue(undefined);
  const service = new ExportAdminService({ query } as unknown as DataSource);
  return { service, query };
}

function makeRows(n: number): unknown[][] {
  return Array.from({ length: n }, (_, i) => [String(i)]);
}

beforeEach(async () => {
  exportDir = await mkdtemp(join(tmpdir(), 'admin-export-test-'));
  process.env.EXPORT_DIR = exportDir;
});

afterEach(async () => {
  if (prevExportDir === undefined) delete process.env.EXPORT_DIR;
  else process.env.EXPORT_DIR = prevExportDir;
  await rm(exportDir, { recursive: true, force: true });
});

describe('ExportAdminService.createTask 分流（§6.4 阈值 10,000）', () => {
  it('阈值内同步直出：INSERT running → 生成 CSV → 回填 done', async () => {
    const { service, query } = makeService();
    const res = await service.createTask({
      module: 'users',
      filters: { keyword: 'a' },
      createdBy: 'admin-1',
      headers: ['id', '用户名'],
      rows: [
        ['u1', '张三'],
        ['u2', '李四']
      ]
    });

    expect(res.async).toBe(false);
    expect(String(query.mock.calls[0][0])).toContain('INSERT INTO admin_export_tasks');
    expect(String(query.mock.calls[1][0])).toContain("status='done'");
    expect(query.mock.calls[1][1]).toContain(2); // row_count

    const file = await readFile(join(exportDir, `users-${res.taskId}.csv`), 'utf8');
    expect(file.startsWith('\uFEFF')).toBe(true); // UTF-8 BOM（Excel 中文不乱码）
    expect(file).toContain('id,用户名\r\n'); // CRLF 行尾
    expect(file).toContain('u1,张三\r\n');
  });

  it('恰好 10,000 行同步直出（临界不转异步）', async () => {
    const { service } = makeService();
    const res = await service.createTask({
      module: 'users',
      filters: {},
      createdBy: 'admin-1',
      headers: ['id'],
      rows: makeRows(EXPORT_SYNC_THRESHOLD)
    });
    expect(res.async).toBe(false);
  });

  it('10,001 行转异步：立即返回 taskId，后台生成', async () => {
    const { service, query } = makeService();
    const res = await service.createTask({
      module: 'users',
      filters: {},
      createdBy: 'admin-1',
      headers: ['id'],
      rows: makeRows(EXPORT_SYNC_THRESHOLD + 1)
    });

    expect(res.async).toBe(true);
    // 异步路径只先落任务行（running），不阻塞请求
    expect(query).toHaveBeenCalledTimes(1);
    expect(String(query.mock.calls[0][0])).toContain('INSERT INTO admin_export_tasks');
    // 后台 generate 最终回填 done
    await vi.waitFor(() => {
      expect(String(query.mock.calls[1]?.[0] ?? '')).toContain("status='done'");
    });
  });

  it('异步生成失败 → 任务回填 failed + error', async () => {
    const { service, query } = makeService();
    query
      .mockResolvedValueOnce(undefined) // INSERT
      .mockRejectedValueOnce(new Error('disk full')) // generate 的 done 回填
      .mockResolvedValueOnce(undefined); // failed 回填
    const res = await service.createTask({
      module: 'users',
      filters: {},
      createdBy: 'admin-1',
      headers: ['id'],
      rows: makeRows(EXPORT_SYNC_THRESHOLD + 1)
    });
    expect(res.async).toBe(true);

    await vi.waitFor(() => {
      expect(query).toHaveBeenCalledTimes(3);
    });
    expect(String(query.mock.calls[2][0])).toContain("status='failed'");
    expect(String((query.mock.calls[2][1] as unknown[])[0])).toContain('disk full');
  });

  it('async 显式指定可强制异步（不看行数）', async () => {
    const { service } = makeService();
    const res = await service.createTask({
      module: 'users',
      filters: {},
      createdBy: 'admin-1',
      headers: ['id'],
      rows: [['x']],
      async: true
    });
    expect(res.async).toBe(true);
  });
});

describe('CSV 格式（§6.4：UTF-8 BOM + CRLF + RFC 4180 转义）', () => {
  it('逗号/引号/换行字段加引号，引号翻倍', async () => {
    const { service } = makeService();
    const res = await service.createTask({
      module: 'users',
      filters: {},
      createdBy: 'admin-1',
      headers: ['a', 'b'],
      rows: [['x,y', 'say "hi"']]
    });
    const file = await readFile(join(exportDir, `users-${res.taskId}.csv`), 'utf8');
    expect(file).toContain('"x,y"');
    expect(file).toContain('"say ""hi"""');
  });

  it('空值输出空串而非 "null"/"undefined"', async () => {
    const { service } = makeService();
    const res = await service.createTask({
      module: 'users',
      filters: {},
      createdBy: 'admin-1',
      headers: ['a', 'b', 'c'],
      rows: [[null, undefined, '']]
    });
    const file = await readFile(join(exportDir, `users-${res.taskId}.csv`), 'utf8');
    expect(file).toContain('a,b,c\r\n');
    expect(file.endsWith(',,\r\n')).toBe(true);
    expect(file).not.toContain('null');
    expect(file).not.toContain('undefined');
  });
});

describe('ExportAdminService.listTasks（惰性过期清理）', () => {
  it('过期 done 任务置 expired 并删除磁盘文件', async () => {
    await writeFile(join(exportDir, 'users-old.csv'), 'x');
    const { service, query } = makeService();
    query
      .mockResolvedValueOnce([{ file_path: 'users-old.csv' }]) // expireStale RETURNING
      .mockResolvedValueOnce([]); // 任务列表
    const items = await service.listTasks();
    expect(items).toEqual([]);
    await expect(access(join(exportDir, 'users-old.csv'))).rejects.toThrow();
  });

  it('createdBy 过滤进 WHERE，行映射 camelCase', async () => {
    const { service, query } = makeService();
    query
      .mockResolvedValueOnce([]) // expireStale
      .mockResolvedValueOnce([
        {
          id: 't1',
          module: 'users',
          status: 'done',
          row_count: 5,
          error: null,
          created_by: 'admin-1',
          created_at: '2026-11-27T00:00:00.000Z',
          finished_at: '2026-11-27T00:01:00.000Z',
          expires_at: '2026-11-28T00:00:00.000Z',
          downloaded_at: null
        }
      ]);
    const items = await service.listTasks('admin-1');
    expect(String(query.mock.calls[1][0])).toContain('created_by = $1');
    expect(query.mock.calls[1][1]).toEqual(['admin-1']);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: 't1',
      status: 'done',
      rowCount: 5,
      createdBy: 'admin-1',
      downloadedAt: null
    });
  });
});

describe('ExportAdminService.getDownloadFile（下载语义）', () => {
  const future = () => new Date(Date.now() + 60_000).toISOString();
  const past = () => new Date(Date.now() - 1000).toISOString();

  it('任务不存在 → 404', async () => {
    const { service, query } = makeService();
    query.mockResolvedValueOnce([]);
    await expect(service.getDownloadFile('nope')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('生成失败 → 503 提示重新发起', async () => {
    const { service, query } = makeService();
    query.mockResolvedValueOnce([
      { module: 'users', status: 'failed', file_path: null, expires_at: future() }
    ]);
    await expect(service.getDownloadFile('t1')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('异步尚未生成完成 → 503 稍后重试', async () => {
    const { service, query } = makeService();
    query.mockResolvedValueOnce([
      { module: 'users', status: 'running', file_path: null, expires_at: future() }
    ]);
    await expect(service.getDownloadFile('t1')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('已过期 → 404 并回填 expired', async () => {
    const { service, query } = makeService();
    query
      .mockResolvedValueOnce([
        { module: 'users', status: 'done', file_path: 'users-t1.csv', expires_at: past() }
      ])
      .mockResolvedValueOnce(undefined); // expired 回填
    await expect(service.getDownloadFile('t1')).rejects.toBeInstanceOf(NotFoundException);
    expect(String(query.mock.calls[1][0])).toContain("status='expired'");
  });

  it('done 且文件存在 → 返回路径并回填 downloaded_at', async () => {
    await writeFile(join(exportDir, 'users-t1.csv'), '\uFEFFid\r\n');
    const { service, query } = makeService();
    query
      .mockResolvedValueOnce([
        { module: 'users', status: 'done', file_path: 'users-t1.csv', expires_at: future() }
      ])
      .mockResolvedValueOnce(undefined); // downloaded_at 回填
    const got = await service.getDownloadFile('t1');
    expect(got.fileName).toBe('users-t1.csv');
    expect(got.absPath).toBe(join(exportDir, 'users-t1.csv'));
    expect(String(query.mock.calls[1][0])).toContain('downloaded_at');
  });

  it('done 但磁盘文件缺失 → 404 明确提示重新导出', async () => {
    const { service, query } = makeService();
    query.mockResolvedValueOnce([
      { module: 'users', status: 'done', file_path: 'users-gone.csv', expires_at: future() }
    ]);
    await expect(service.getDownloadFile('t1')).rejects.toBeInstanceOf(NotFoundException);
  });
});
