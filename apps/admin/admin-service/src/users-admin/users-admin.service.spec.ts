/**
 * 作者：项目组 ｜ 修改时间：2026-11-27 ｜ 文件作用：U1 注册记录列表单测
 * （admin-console P0-3：时间窗/邮箱域/online 筛选下推、keyset cursor 与 OFFSET 回落）。
 */
import { describe, expect, it, vi } from 'vitest';
import { UsersAdminService } from './users-admin.service';

/** 桩 QueryBuilder：记录 andWhere/orderBy/skip/take 调用，getMany/getManyAndCount/getCount 返回预设。 */
function stubQb(opts?: { many?: unknown[]; count?: number }) {
  const calls: { method: string; where?: string; params?: Record<string, unknown> }[] = [];
  const qb: Record<string, unknown> = {};
  const chain = (method: string) =>
    (qb[method] = vi.fn((...args: unknown[]) => {
      if (method === 'andWhere') {
        calls.push({
          method,
          where: String(args[0]),
          params: (args[1] ?? {}) as Record<string, unknown>
        });
      } else {
        calls.push({ method });
      }
      return qb;
    }));
  ['andWhere', 'orderBy', 'addOrderBy', 'skip', 'take'].forEach(chain);
  qb.getMany = vi.fn().mockResolvedValue(opts?.many ?? []);
  qb.getManyAndCount = vi.fn().mockResolvedValue([opts?.many ?? [], opts?.count ?? 0]);
  qb.getCount = vi.fn().mockResolvedValue(opts?.count ?? 0);
  const repo = { createQueryBuilder: vi.fn().mockReturnValue(qb) };
  const svc = new UsersAdminService(repo as never);
  return { svc, qb, calls, repo };
}

const UUID_A = '11111111-2222-3333-4444-555555555555';
const UUID_B = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

function userRow(id: string, createdAt: string) {
  return {
    id,
    username: `u-${id.slice(0, 4)}`,
    email: `${id.slice(0, 4)}@example.com`,
    role: 2,
    passwordHash: 'x',
    bannedAt: null,
    bannedBy: null,
    createdAt: new Date(createdAt),
    updatedAt: new Date(createdAt)
  };
}

describe('UsersAdminService.list 筛选下推', () => {
  it('时间窗/邮箱域进 where，created_at DESC + id DESC 排序', async () => {
    const { svc, calls } = stubQb();
    await svc.list({
      page: 1,
      pageSize: 20,
      createdFrom: 1700000000000,
      createdTo: 1700003600000,
      emailDomain: 'example.com'
    });
    const wheres = calls.filter(c => c.method === 'andWhere').map(c => c.where);
    expect(wheres.some(w => w?.includes('u.created_at >= :from'))).toBe(true);
    expect(wheres.some(w => w?.includes('u.created_at <= :to'))).toBe(true);
    expect(wheres.some(w => w?.includes('u.email LIKE :dom'))).toBe(true);
    expect(calls.some(c => c.method === 'orderBy')).toBe(true);
    expect(calls.some(c => c.method === 'addOrderBy')).toBe(true);
  });

  it('online=1 且无人在线 → 恒空集且不执行查询', async () => {
    const { svc, qb } = stubQb();
    const res = await svc.list({ page: 1, pageSize: 20, online: '1', onlineGuids: [] });
    expect(res).toEqual({ total: 0, items: [], nextCursor: null });
    expect(qb.getMany).not.toHaveBeenCalled();
    expect(qb.getManyAndCount).not.toHaveBeenCalled();
  });

  it('online=1 有在线 → IN 下推；online=0 → NOT IN', async () => {
    const a = stubQb();
    await a.svc.list({ page: 1, pageSize: 20, online: '1', onlineGuids: [UUID_A] });
    expect(a.calls.some(c => c.where?.includes('u.id IN (:...ids)'))).toBe(true);

    const b = stubQb();
    await b.svc.list({ page: 1, pageSize: 20, online: '0', onlineGuids: [UUID_A] });
    expect(b.calls.some(c => c.where?.includes('u.id NOT IN (:...ids)'))).toBe(true);
  });

  it('online=0 且无人在线 → 不加排除条件（全员离线）', async () => {
    const { svc, calls } = stubQb();
    await svc.list({ page: 1, pageSize: 20, online: '0', onlineGuids: [] });
    expect(calls.some(c => c.where?.includes('NOT IN'))).toBe(false);
  });
});

describe('UsersAdminService.list keyset 分页', () => {
  it('合法 cursor → (created_at,id) < 条件 + take，不走 skip；满页返回 nextCursor', async () => {
    const rows = [userRow(UUID_A, '2026-11-01T00:00:00Z'), userRow(UUID_B, '2026-10-31T00:00:00Z')];
    const { svc, calls, qb } = stubQb({ many: rows, count: 50 });
    const res = await svc.list({
      page: 3,
      pageSize: 2,
      cursor: `${new Date('2026-11-02T00:00:00Z').getTime()}|${UUID_A}`
    });
    expect(calls.some(c => c.where?.includes('(u.created_at, u.id) < (:cts, :cid)'))).toBe(true);
    expect(calls.some(c => c.method === 'take')).toBe(true);
    expect(calls.some(c => c.method === 'skip')).toBe(false);
    expect(qb.getManyAndCount).not.toHaveBeenCalled(); // total 走独立 count
    expect(res.total).toBe(50);
    expect(res.items).toHaveLength(2);
    // nextCursor 编码最后一行（createdAt|id）
    expect(res.nextCursor).toBe(`${new Date('2026-10-31T00:00:00Z').getTime()}|${UUID_B}`);
  });

  it('不满页 → nextCursor null（已到底）', async () => {
    const rows = [userRow(UUID_A, '2026-11-01T00:00:00Z')];
    const { svc } = stubQb({ many: rows, count: 1 });
    const res = await svc.list({ page: 1, pageSize: 20, cursor: `1700000000000|${UUID_A}` });
    expect(res.nextCursor).toBeNull();
  });

  it('非法 cursor（坏格式/坏 uuid）回落 OFFSET：出现 skip，不进 keyset 条件', async () => {
    for (const bad of ['garbage', 'not-a-number|' + UUID_A, `1700000000000|not-a-uuid`, '']) {
      const { svc, calls } = stubQb({ many: [], count: 0 });
      await svc.list({ page: 2, pageSize: 20, cursor: bad });
      expect(calls.some(c => c.where?.includes('(u.created_at, u.id) <'))).toBe(false);
      expect(calls.some(c => c.method === 'skip')).toBe(true);
    }
  });

  it('无 cursor → OFFSET 分页（现有页码前端兼容）', async () => {
    const { svc, calls } = stubQb({ many: [], count: 0 });
    await svc.list({ page: 3, pageSize: 20 });
    expect(calls.some(c => c.method === 'skip')).toBe(true);
    expect(calls.some(c => c.where?.includes('(u.created_at, u.id) <'))).toBe(false);
  });
});
