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

describe('UsersAdminService.getUserSummary（U2 聚合，P1a-2）', () => {
  /** 桩 repo：仅暴露 manager.query，按调用序返回三表聚合结果。 */
  function stubSummary(rooms: unknown[], watch: unknown[], checkin: unknown[]) {
    const query = vi
      .fn()
      .mockResolvedValueOnce(rooms)
      .mockResolvedValueOnce(watch)
      .mockResolvedValueOnce(checkin);
    const repo = { manager: { query } };
    return { svc: new UsersAdminService(repo as never), query };
  }

  it('三表并行查询：房间数/观看汇总/签到汇总映射为 camelCase', async () => {
    const { svc, query } = stubSummary(
      [{ n: 3 }],
      [{ sessions: 12, seconds: 5400, classroom: true }],
      [{ total: 8, makeup: 2 }]
    );
    const summary = await svc.getUserSummary(UUID_A);
    expect(query).toHaveBeenCalledTimes(3);
    // 观看查询走 user_watch_times.user_id（0010 迁移索引覆盖），签到走 checkin_records."userId"
    expect(String(query.mock.calls[1][0])).toContain('FROM user_watch_times');
    expect(String(query.mock.calls[2][0])).toContain('FROM checkin_records');
    expect(query.mock.calls[1][1]).toEqual([UUID_A]);
    expect(summary).toEqual({
      roomCount: 3,
      watchSessions: 12,
      watchSeconds: 5400,
      classroomOnline: true,
      checkinCount: 8,
      checkinMakeupCount: 2
    });
  });

  it('空结果 → 全 0/false（新用户无历史）', async () => {
    const { svc } = stubSummary(
      [{ n: 0 }],
      [{ sessions: 0, seconds: 0, classroom: false }],
      [{ total: 0, makeup: 0 }]
    );
    const summary = await svc.getUserSummary(UUID_A);
    expect(summary).toEqual({
      roomCount: 0,
      watchSessions: 0,
      watchSeconds: 0,
      classroomOnline: false,
      checkinCount: 0,
      checkinMakeupCount: 0
    });
  });

  it('行缺失（聚合空集）→ 安全回落 0，不抛', async () => {
    const { svc } = stubSummary([{}], [{}], [{}]);
    const summary = await svc.getUserSummary(UUID_A);
    expect(summary.roomCount).toBe(0);
    expect(summary.watchSeconds).toBe(0);
    expect(summary.classroomOnline).toBe(false);
    expect(summary.checkinMakeupCount).toBe(0);
  });
});

describe('UsersAdminService.registrationTrend（W2/U8 同一查询，P1a-6）', () => {
  /** 桩 repo：manager.query 按序返回分桶行与角色分布行。 */
  function stubTrend(buckets: unknown[], role: unknown[]) {
    const query = vi.fn().mockResolvedValueOnce(buckets).mockResolvedValueOnce(role);
    const repo = { manager: { query } };
    return { svc: new UsersAdminService(repo as never), query };
  }

  it('day 粒度：date_trunc 按日分桶，窗口参数进查询，角色分布独立计数', async () => {
    const { svc, query } = stubTrend(
      [
        { bucket: '2026-11-01', total: 5, teachers: 1, students: 4 },
        { bucket: '2026-11-02', total: 2, teachers: 0, students: 2 }
      ],
      [{ teachers: 1, students: 6 }]
    );

    const res = await svc.registrationTrend({
      fromMs: Date.parse('2026-11-01T00:00:00Z'),
      toMs: Date.parse('2026-11-03T00:00:00Z'),
      granularity: 'day'
    });

    expect(query).toHaveBeenCalledTimes(2);
    const [bucketSql, bucketParams] = query.mock.calls[0] as [string, unknown[]];
    expect(bucketSql).toContain('date_trunc($2, created_at)');
    expect(bucketSql).toContain('FILTER (WHERE role = 1)');
    expect(bucketParams[1]).toBe('day');
    const [roleSql] = query.mock.calls[1] as [string];
    expect(roleSql).toContain('created_at >= $1 AND created_at < $2');
    expect(res.points).toEqual([
      { bucket: '2026-11-01', total: 5, teachers: 1, students: 4 },
      { bucket: '2026-11-02', total: 2, teachers: 0, students: 2 }
    ]);
    expect(res.roleDist).toEqual({ teachers: 1, students: 6 });
  });

  it('week 粒度 → date_trunc week；空窗口 → 空点 + 全 0 角色分布', async () => {
    const { svc, query } = stubTrend([], [{ teachers: 0, students: 0 }]);
    const res = await svc.registrationTrend({
      fromMs: Date.parse('2026-11-01T00:00:00Z'),
      toMs: Date.parse('2026-11-08T00:00:00Z'),
      granularity: 'week'
    });
    const [, params] = query.mock.calls[0] as [string, unknown[]];
    expect(params[1]).toBe('week');
    expect(res.points).toEqual([]);
    expect(res.roleDist).toEqual({ teachers: 0, students: 0 });
  });
});
