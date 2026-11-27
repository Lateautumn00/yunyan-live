/**
 * 作者：项目组 ｜ 修改时间：2026-11-27 ｜ 文件作用：users 表管理面服务
 * （注册列表/封禁/角色复核/导出取数；批次 7 + admin-console P0/P1a）。
 */
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '@yunyan-live/shared';

/**
 * 解析 U1 keyset 游标 `${createdAtMs}|${uuid}`；格式非法/时间非数字/uuid 非法 → null（调用方回落 OFFSET）。
 * 与 F16 既有约定一致：非法 cursor 不报错，退化为页码分页。
 */
function parseUserCursor(raw?: string): { ms: number; id: string } | null {
  if (!raw) return null;
  const sep = raw.indexOf('|');
  if (sep <= 0) return null;
  const ms = Number(raw.slice(0, sep));
  const id = raw.slice(sep + 1);
  if (!Number.isFinite(ms)) return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  return { ms, id };
}

/**
 * 批次 7 / GAP-F8：users 表管理面（封禁/角色复核/全局列表）。
 * 封禁语义拍板：
 *   1. 禁登录：banned_at IS NOT NULL 时，auth-service Login 拒绝（登录前查，0008 迁移加列）。
 *   2. 踢在线会话：admin-service /admin/ban 端点经 SessionService.revokeAllSessions（WS 经 session:kick 频道踢在线连接）。
 *   3. 进行中直播不中断：封禁只影响登录/新建房间，已加入的进行中直播允许看完。
 * 零外键：banned_by 存 admin id 字符串，不建 FK。
 */
@Injectable()
export class UsersAdminService {
  constructor(
    @InjectRepository(User)
    private repo: Repository<User>
  ) {}

  /**
   * U1 注册记录列表（admin-console P0）。
   * - 分页：带 cursor 走 keyset（(created_at,id)<cursor，对齐 F16 与 idx_users_created）；
   *   无 cursor 回落 OFFSET（现有前端页码跳转）。keyset 只进页查询，total 另计。
   * - 筛选：关键词/角色/状态（既有）+ 注册时间窗/邮箱域（P0 新增）。
   * - online 筛选在 controller 层解析为 id 集合后传入（Redis 语义不属于 DB 层）。
   */
  async list(query: {
    page: number;
    pageSize: number;
    keyword?: string;
    role?: number; // 缺省 -1 = 全部
    status?: string; // active | banned | undefined = 全部
    createdFrom?: number; // epoch ms 含
    createdTo?: number; // epoch ms 含
    emailDomain?: string; // 匹配 *@domain
    online?: string; // '1' 仅在线 | '0' 仅离线 | undefined 不筛
    onlineGuids?: string[]; // 当前在线 guid 全集（Redis 解析结果）
    cursor?: string; // `${ms}|${id}`；非法/缺省走 OFFSET
  }): Promise<{ total: number; items: User[]; nextCursor: string | null }> {
    const qb = this.repo.createQueryBuilder('u');
    this.applyUserFilters(qb, query);
    if (query.online === '1') {
      // 仅在线：guid 即 users.id（单会话模型）
      if (!query.onlineGuids || query.onlineGuids.length === 0) {
        return { total: 0, items: [], nextCursor: null }; // 无人在线，不打 DB
      }
      qb.andWhere('u.id IN (:...ids)', { ids: query.onlineGuids });
    } else if (query.online === '0') {
      // 仅离线：排除在线集合；无人在线时无需排除
      if (query.onlineGuids && query.onlineGuids.length > 0) {
        qb.andWhere('u.id NOT IN (:...ids)', { ids: query.onlineGuids });
      }
    }
    qb.orderBy('u.created_at', 'DESC').addOrderBy('u.id', 'DESC');

    // keyset：解析成功才进页查询；total 查询保持无 cursor 的全量口径
    const parsed = parseUserCursor(query.cursor);
    if (parsed) {
      qb.andWhere('(u.created_at, u.id) < (:cts, :cid)', {
        cts: new Date(parsed.ms),
        cid: parsed.id
      });
      qb.take(query.pageSize);
      const items = await qb.getMany();
      const last = items[items.length - 1];
      const nextCursor =
        items.length === query.pageSize && last
          ? `${new Date(last.createdAt).getTime()}|${last.id}`
          : null;
      const total = await this.countFiltered(query);
      return { total, items, nextCursor };
    }

    const page = Math.max(Math.floor(Number(query.page) || 1), 1);
    const pageSize = Math.min(Math.max(Math.floor(Number(query.pageSize) || 20), 1), 100);
    qb.skip((page - 1) * pageSize).take(pageSize);
    const [items, total] = await qb.getManyAndCount();
    return { total, items, nextCursor: null };
  }

  /** U11 导出取数（admin-console P1a-1）：按筛选返回全量匹配用户（不分页；online 为 Redis 派生态不参与导出）。 */
  async listForExport(query: {
    keyword?: string;
    role?: number;
    status?: string;
    createdFrom?: number;
    createdTo?: number;
    emailDomain?: string;
  }): Promise<User[]> {
    const qb = this.repo.createQueryBuilder('u');
    this.applyUserFilters(qb, query);
    qb.orderBy('u.created_at', 'DESC').addOrderBy('u.id', 'DESC');
    return qb.getMany();
  }

  /** list / countFiltered 共用的过滤下推（不含分页、cursor 与 online——后者语义在调用方拼装）。 */
  private applyUserFilters(
    qb: ReturnType<Repository<User>['createQueryBuilder']>,
    query: {
      keyword?: string;
      role?: number;
      status?: string;
      createdFrom?: number;
      createdTo?: number;
      emailDomain?: string;
    }
  ): void {
    if (query.keyword) {
      qb.andWhere('(u.username LIKE :kw OR u.email LIKE :kw)', { kw: `%${query.keyword}%` });
    }
    if (query.role !== undefined && query.role !== -1) {
      qb.andWhere('u.role = :role', { role: query.role });
    }
    if (query.status === 'banned') {
      qb.andWhere('u.banned_at IS NOT NULL');
    } else if (query.status === 'active') {
      qb.andWhere('u.banned_at IS NULL');
    }
    if (query.createdFrom !== undefined) {
      qb.andWhere('u.created_at >= :from', { from: new Date(query.createdFrom) });
    }
    if (query.createdTo !== undefined) {
      qb.andWhere('u.created_at <= :to', { to: new Date(query.createdTo) });
    }
    if (query.emailDomain) {
      qb.andWhere('u.email LIKE :dom', { dom: `%@${query.emailDomain}` });
    }
  }

  /** keyset 路径的 total：与 list 相同过滤、不含 cursor 条件。 */
  private async countFiltered(query: {
    keyword?: string;
    role?: number;
    status?: string;
    createdFrom?: number;
    createdTo?: number;
    emailDomain?: string;
    online?: string;
    onlineGuids?: string[];
  }): Promise<number> {
    const qb = this.repo.createQueryBuilder('u');
    this.applyUserFilters(qb, query);
    if (query.online === '1') {
      if (!query.onlineGuids || query.onlineGuids.length === 0) return 0;
      qb.andWhere('u.id IN (:...ids)', { ids: query.onlineGuids });
    } else if (query.online === '0') {
      if (query.onlineGuids && query.onlineGuids.length > 0) {
        qb.andWhere('u.id NOT IN (:...ids)', { ids: query.onlineGuids });
      }
    }
    return qb.getCount();
  }

  async findById(id: string): Promise<User | null> {
    return this.repo.findOne({ where: { id } });
  }

  /**
   * U2 用户详情聚合（admin-console P1a-2）：名下房间数 / 观看汇总 / 签到汇总。
   * 跨 live_rooms、user_watch_times、checkin_records 三表只读直查（同库读模型）；
   * 观看时长口径 §7.3：Σ(left_at - joined_at)，未离开行计至 now。
   * 会话在线状态是 Redis 语义，由 controller 层单独取，不在此查询。
   */
  async getUserSummary(userId: string): Promise<{
    roomCount: number;
    watchSessions: number;
    watchSeconds: number;
    classroomOnline: boolean;
    checkinCount: number;
    checkinMakeupCount: number;
  }> {
    const mgr = this.repo.manager;
    const [roomRows, watchRows, checkinRows] = await Promise.all([
      mgr.query(
        `SELECT COUNT(*)::int AS n FROM live_rooms
         WHERE "liveUserId" = $1 AND "deletedAt" IS NULL`,
        [userId]
      ),
      mgr.query(
        `SELECT COUNT(*)::int AS sessions,
                COALESCE(SUM(EXTRACT(EPOCH FROM (COALESCE(w.left_at, now()) - w.joined_at)))::int, 0) AS seconds,
                COALESCE(BOOL_OR(w.left_at IS NULL), false) AS classroom
         FROM user_watch_times w WHERE w.user_id = $1`,
        [userId]
      ),
      mgr.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE c.method = 2)::int AS makeup
         FROM checkin_records c WHERE c."userId" = $1`,
        [userId]
      )
    ]);
    const room = (roomRows as { n: number }[])[0];
    const watch = (watchRows as { sessions: number; seconds: number; classroom: boolean }[])[0];
    const checkin = (checkinRows as { total: number; makeup: number }[])[0];
    return {
      roomCount: Number(room?.n ?? 0),
      watchSessions: Number(watch?.sessions ?? 0),
      watchSeconds: Number(watch?.seconds ?? 0),
      classroomOnline: Boolean(watch?.classroom),
      checkinCount: Number(checkin?.total ?? 0),
      checkinMakeupCount: Number(checkin?.makeup ?? 0)
    };
  }

  async banUser(userId: string, bannedBy: string): Promise<void> {
    await this.repo
      .createQueryBuilder()
      .update(User)
      .set({ bannedAt: () => 'now()', bannedBy })
      .where('id = :id', { id: userId })
      .andWhere('banned_at IS NULL')
      .execute();
  }

  async unbanUser(userId: string): Promise<void> {
    await this.repo
      .createQueryBuilder()
      .update(User)
      .set({ bannedAt: null, bannedBy: null })
      .where('id = :id', { id: userId })
      .execute();
  }

  async setRole(userId: string, role: number): Promise<void> {
    await this.repo.update(userId, { role });
  }

  async findBannedUserIds(userIds: string[]): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();
    const rows = await this.repo
      .createQueryBuilder('u')
      .select('u.id', 'id')
      .where('u.id IN (:...ids)', { ids: userIds })
      .andWhere('u.banned_at IS NOT NULL')
      .getRawMany<{ id: string }>();
    return new Set(rows.map(r => r.id));
  }

  /** 登录时封禁检查（auth-service Login 调用，0008 迁移列）。 */
  async checkBannedForLogin(email: string): Promise<User | null> {
    const user = await this.repo.findOne({ where: { email } });
    if (user && user.bannedAt) return user;
    return null;
  }

  /**
   * W2/U8 注册趋势（admin-console P1a-6，两者同一查询）：窗口内按日/周分桶的新增与角色构成。
   * - granularity：day（默认）| week，白名单在调用层收口。
   * - 角色分布 = 窗口内全量（不分桶）按 role 计数，供饼图展示。
   * - 分桶零值补齐由前端做（后端只返回有数据的桶，SQL 保持简单）。
   */
  async registrationTrend(query: {
    fromMs: number;
    toMs: number;
    granularity: 'day' | 'week';
  }): Promise<{
    points: { bucket: string; total: number; teachers: number; students: number }[];
    roleDist: { teachers: number; students: number };
  }> {
    const unit = query.granularity === 'week' ? 'week' : 'day';
    const [bucketRows, roleRows] = await Promise.all([
      this.repo.manager.query(
        `SELECT to_char(date_trunc($2, created_at), 'YYYY-MM-DD') AS bucket,
                COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE role = 1)::int AS teachers,
                COUNT(*) FILTER (WHERE role = 2)::int AS students
         FROM users
         WHERE created_at >= $1 AND created_at < $3
         GROUP BY 1 ORDER BY 1`,
        [new Date(query.fromMs), unit, new Date(query.toMs)]
      ),
      this.repo.manager.query(
        `SELECT COUNT(*) FILTER (WHERE role = 1)::int AS teachers,
                COUNT(*) FILTER (WHERE role = 2)::int AS students
         FROM users
         WHERE created_at >= $1 AND created_at < $2`,
        [new Date(query.fromMs), new Date(query.toMs)]
      )
    ]);
    const points = (bucketRows as Record<string, unknown>[]).map(row => ({
      bucket: String(row.bucket ?? ''),
      total: Number(row.total ?? 0),
      teachers: Number(row.teachers ?? 0),
      students: Number(row.students ?? 0)
    }));
    const role = (roleRows as { teachers: number; students: number }[])[0];
    return {
      points,
      roleDist: {
        teachers: Number(role?.teachers ?? 0),
        students: Number(role?.students ?? 0)
      }
    };
  }
}
