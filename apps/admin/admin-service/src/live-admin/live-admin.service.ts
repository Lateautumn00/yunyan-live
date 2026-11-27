/**
 * 作者：项目组 ｜ 修改时间：2026-11-27 ｜ 文件作用：直播间 / 录像 / 课件全局只读模型
 * （批次 7c + admin-console P1a-3 C3-C5 房间参与人/进出房/时长汇总查询）。
 */
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { existsSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { grpcError } from '@yunyan-live/nest-shared';

/**
 * 批次 7c：直播间 / 录像 / 课件全局只读模型。
 *
 * 为什么直连共享库而不是转发 live-service：
 * admin-service 已是管理面读模型（`users-admin` 直接读 users），全服务共用同一 PG；
 * 一次 JOIN 即可带出主讲人/房间标题，免去网关逐条 gRPC 回查。
 * 删除同样在本服务内完成：直播间先 best-effort 通知 Janus 销毁，再软删；
 * 录像/课件为物理删除（与 live-service 同语义）。
 *
 * SQL 注意：live_rooms / video_recordings / coursewares 为 camelCase 引号列
 * （`db/schema-baseline.sql:240-269,305-318,212-224`），users 为 snake_case。
 */

export interface ListLiveRoomsQuery {
  page: number;
  pageSize: number;
  keyword?: string;
  status?: number; // 0 = 全部
  type?: number; // -1 = 全部
  startTimeMs?: string;
  endTimeMs?: string;
}

export interface ListRecordingsQuery {
  page: number;
  pageSize: number;
  keyword?: string;
  roomId?: string;
  /** 录制时间窗（epoch ms 含）；M1 */
  fromMs?: number;
  toMs?: number;
}

export interface ListCoursewaresQuery {
  page: number;
  pageSize: number;
  keyword?: string;
  roomId?: string;
  /** 上传时间窗（epoch ms 含）；M4 */
  fromMs?: number;
  toMs?: number;
}

export interface LiveRoomRow {
  roomId: string;
  title: string;
  liveUserId: string;
  speakerName: string;
  joinCode: string;
  status: number;
  type: number;
  startTime: string;
  duration: number;
  liveNums: number;
  createdAt: string;
}

export interface RecordingRow {
  id: string;
  roomId: string;
  roomTitle: string;
  fileName: string;
  filePath: string;
  fileSize: number;
  duration: number;
  recordType: number;
  teacherName: string;
  createdAt: string;
}

export interface CoursewareRow {
  id: string;
  roomId: string;
  roomTitle: string;
  filename: string;
  filext: string;
  filesize: number;
  fileurl: string;
  createUserId: string;
  /** 上传人展示名（M4）：users.username，无对应用户回退 createUserId */
  uploader: string;
  createdAt: string;
}

/** C3 参与人行（admin-console P1a-3）：首次入房取 live_participants.joinedAt（每用户每房仅一行） */
export interface ParticipantRow {
  userId: string;
  username: string;
  role: number | null;
  firstJoin: string;
  /** 最后离开（user_watch_times.max(left_at)；从未离开或无记录为 null） */
  lastLeave: string | null;
  /** 当前是否在房：存在 left_at IS NULL 的观看行 */
  online: boolean;
}

/** C4 进出房记录行（P1a-3）：单次时长按 §7.3（left_at - joined_at，未离开计至 now） */
export interface WatchRecordRow {
  id: string;
  userId: string;
  username: string;
  joinedAt: string;
  leftAt: string | null;
  seconds: number;
}

/** C5 观看时长汇总行（P1a-3） */
export interface WatchSummaryRow {
  userId: string;
  username: string;
  sessions: number;
  seconds: number;
  online: boolean;
}

/** C6 签到轮次行（P1a-4）：出勤率分母=attendeeCount（发起时快照），分子=已签∩应到 */
export interface CheckinSessionRow {
  id: string;
  teacherId: string;
  teacherName: string;
  startedAt: string;
  deadlineAt: string;
  endedAt: string | null;
  /** 应到（分母） */
  attendeeCount: number;
  /** 实到（分子：已签且在应到名单内） */
  attendedCount: number;
  /** 已签总人数（含分母外签到） */
  signedCount: number;
  /** 出勤率 0-1；应到为 0 时 null（前端显示 —） */
  attendanceRate: number | null;
  /** 补签开关状态 */
  makeupOpen: boolean;
}

/** C7 签到明细行（P1a-4）：三态派生自 attendeeIds × checkin_records */
export interface CheckinRecordRow {
  userId: string;
  username: string;
  /** 是否在应到分母内 */
  inDenominator: boolean;
  signed: boolean;
  /** 1=正常 2=补签；未签为 0 */
  method: number;
  respondedAt: string | null;
}

/** O4 房间在线明细行（P1a-10）：口径 = user_watch_times.left_at IS NULL（课堂在线） */
export interface RoomOnlineRow {
  roomId: string;
  title: string;
  /** 在线人数（left_at IS NULL 行数） */
  onlineCount: number;
  /** 在线名单（最多 50 人，超出截断并标记 truncated） */
  members: { userId: string; username: string; joinedAt: string }[];
  truncated: boolean;
}

/** C10 课堂统计（P1a-5）：窗口内房间/开播/时长/在线/出勤与观看分布 */
export interface RoomStatsData {
  /** 计划房间数（窗口内 startTime 落入，含未开播） */
  plannedRooms: number;
  /** 已开播房间数（liveStartedAt 非空） */
  startedRooms: number;
  /** 开播率；计划房间 0 → null（前端显示 —） */
  startRate: number | null;
  /** 平均时长（分钟）：开播房间实际跨度 max(观看结束) - min(观看进入) 的均值，无观看数据房间不计 */
  avgDurationMinutes: number | null;
  /** 平均在线：5 分钟桶算术平均（无快照表，§5.3.3 降级口径，页面须标注） */
  avgOnline: number;
  /** 出勤率分桶（分母 0 轮次单列 n/a，不计入平均） */
  attendanceBuckets: { bucket: string; count: number }[];
  /** 观看时长分桶（窗口内用户累计观看） */
  watchBuckets: { bucket: string; count: number }[];
}

function clampPage(page: number, pageSize: number): { limit: number; offset: number } {
  const limit = Math.min(Math.max(Number(pageSize) || 20, 1), 100);
  const safePage = Math.max(Number(page) || 1, 1);
  return { limit, offset: (safePage - 1) * limit };
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return value ? String(value) : '';
}

@Injectable()
export class LiveAdminService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async listLiveRooms(query: ListLiveRoomsQuery): Promise<{ total: number; items: LiveRoomRow[] }> {
    const { limit, offset } = clampPage(query.page, query.pageSize);
    const params: unknown[] = [];
    const add = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const where: string[] = [`r."deletedAt" IS NULL`];
    if (query.keyword) {
      const kw = `%${query.keyword}%`;
      where.push(`(r.title ILIKE ${add(kw)} OR u.username ILIKE ${add(kw)})`);
    }
    if (query.status && query.status > 0) where.push(`r.status = ${add(query.status)}`);
    if (query.type !== undefined && query.type !== null && query.type >= 0) {
      where.push(`r.type = ${add(query.type)}`);
    }
    if (query.startTimeMs) {
      where.push(`r."startTime" >= ${add(new Date(Number(query.startTimeMs)))}`);
    }
    if (query.endTimeMs) {
      where.push(`r."startTime" <= ${add(new Date(Number(query.endTimeMs)))}`);
    }
    const from = `FROM live_rooms r LEFT JOIN users u ON u.id::text = r."liveUserId" WHERE ${where.join(' AND ')}`;

    const countSql = `SELECT COUNT(*)::int AS total ${from}`;
    const pageSql = `
      SELECT r."roomId" AS "roomId",
             r.title,
             r."liveUserId" AS "liveUserId",
             COALESCE(u.username, '') AS "speakerName",
             r."joinCode" AS "joinCode",
             r.status,
             r.type,
             r."startTime" AS "startTime",
             r.duration,
             r."liveNums" AS "liveNums",
             r."createdAt" AS "createdAt"
      ${from}
      ORDER BY r."createdAt" DESC, r."roomId" DESC
      LIMIT ${add(limit)} OFFSET ${add(offset)}`;

    const [countRows, pageRows] = await Promise.all([
      this.dataSource.query(countSql, params.slice(0, -2)),
      this.dataSource.query(pageSql, params)
    ]);
    const total = Number((countRows as { total: number }[])[0]?.total ?? 0);
    const items = (pageRows as Record<string, unknown>[]).map(row => ({
      roomId: String(row.roomId ?? ''),
      title: String(row.title ?? ''),
      liveUserId: String(row.liveUserId ?? ''),
      speakerName: String(row.speakerName ?? ''),
      joinCode: String(row.joinCode ?? ''),
      status: Number(row.status ?? 0),
      type: Number(row.type ?? 0),
      startTime: iso(row.startTime),
      duration: Number(row.duration ?? 0),
      liveNums: Number(row.liveNums ?? 0),
      createdAt: iso(row.createdAt)
    }));
    return { total, items };
  }

  async getLiveRoom(roomId: string): Promise<LiveRoomRow | null> {
    const rows = (await this.dataSource.query(
      `SELECT r."roomId" AS "roomId", r.title, r."liveUserId" AS "liveUserId",
              COALESCE(u.username, '') AS "speakerName", r."joinCode" AS "joinCode",
              r.status, r.type, r."startTime" AS "startTime", r.duration,
              r."liveNums" AS "liveNums", r."createdAt" AS "createdAt"
       FROM live_rooms r LEFT JOIN users u ON u.id::text = r."liveUserId"
       WHERE r."roomId" = $1 AND r."deletedAt" IS NULL`,
      [roomId]
    )) as Record<string, unknown>[];
    const row = rows[0];
    if (!row) return null;
    return {
      roomId: String(row.roomId ?? ''),
      title: String(row.title ?? ''),
      liveUserId: String(row.liveUserId ?? ''),
      speakerName: String(row.speakerName ?? ''),
      joinCode: String(row.joinCode ?? ''),
      status: Number(row.status ?? 0),
      type: Number(row.type ?? 0),
      startTime: iso(row.startTime),
      duration: Number(row.duration ?? 0),
      liveNums: Number(row.liveNums ?? 0),
      createdAt: iso(row.createdAt)
    };
  }

  async listRecordings(
    query: ListRecordingsQuery
  ): Promise<{ total: number; items: RecordingRow[] }> {
    const { limit, offset } = clampPage(query.page, query.pageSize);
    const params: unknown[] = [];
    const add = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const where: string[] = [`r."deletedAt" IS NULL`];
    if (query.keyword) {
      const kw = `%${query.keyword}%`;
      where.push(
        `(v."fileName" ILIKE ${add(kw)} OR r.title ILIKE ${add(kw)} OR v."teacherName" ILIKE ${add(kw)})`
      );
    }
    if (query.roomId) where.push(`v."roomId" = ${add(query.roomId)}`);
    if (query.fromMs !== undefined) {
      where.push(`v."createdAt" >= to_timestamp(${add(query.fromMs / 1000)})`);
    }
    if (query.toMs !== undefined) {
      where.push(`v."createdAt" <= to_timestamp(${add(query.toMs / 1000)})`);
    }
    const from = `FROM video_recordings v LEFT JOIN live_rooms r ON r."roomId" = v."roomId" WHERE ${where.join(' AND ')}`;

    const countSql = `SELECT COUNT(*)::int AS total ${from}`;
    const pageSql = `
      SELECT v.id, v."roomId" AS "roomId", COALESCE(r.title, '') AS "roomTitle",
             v."fileName" AS "fileName", v."filePath" AS "filePath", v."fileSize" AS "fileSize",
             v.duration, v."recordType" AS "recordType", v."teacherName" AS "teacherName",
             v."createdAt" AS "createdAt"
      ${from}
      ORDER BY v."createdAt" DESC, v.id DESC
      LIMIT ${add(limit)} OFFSET ${add(offset)}`;

    const [countRows, pageRows] = await Promise.all([
      this.dataSource.query(countSql, params.slice(0, -2)),
      this.dataSource.query(pageSql, params)
    ]);
    const total = Number((countRows as { total: number }[])[0]?.total ?? 0);
    const items = (pageRows as Record<string, unknown>[]).map(row => ({
      id: String(row.id ?? ''),
      roomId: String(row.roomId ?? ''),
      roomTitle: String(row.roomTitle ?? ''),
      fileName: String(row.fileName ?? ''),
      filePath: String(row.filePath ?? ''),
      fileSize: Number(row.fileSize ?? 0),
      duration: Number(row.duration ?? 0),
      recordType: Number(row.recordType ?? 0),
      teacherName: String(row.teacherName ?? ''),
      createdAt: iso(row.createdAt)
    }));
    return { total, items };
  }

  async listCoursewares(
    query: ListCoursewaresQuery
  ): Promise<{ total: number; items: CoursewareRow[] }> {
    const { limit, offset } = clampPage(query.page, query.pageSize);
    const params: unknown[] = [];
    const add = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const where: string[] = [`r."deletedAt" IS NULL`];
    if (query.keyword) {
      const kw = `%${query.keyword}%`;
      where.push(`(c.filename ILIKE ${add(kw)} OR r.title ILIKE ${add(kw)})`);
    }
    if (query.roomId) where.push(`c."roomId" = ${add(query.roomId)}`);
    if (query.fromMs !== undefined) {
      where.push(`c."createdAt" >= to_timestamp(${add(query.fromMs / 1000)})`);
    }
    if (query.toMs !== undefined) {
      where.push(`c."createdAt" <= to_timestamp(${add(query.toMs / 1000)})`);
    }
    // M4：上传人展示名（LEFT JOIN users，无对应用户时回退 createUserId）
    const from = `FROM coursewares c
      LEFT JOIN live_rooms r ON r."roomId" = c."roomId"
      LEFT JOIN users u ON u.id = c."createUserId"
      WHERE ${where.join(' AND ')}`;

    const countSql = `SELECT COUNT(*)::int AS total ${from}`;
    const pageSql = `
      SELECT c.id, c."roomId" AS "roomId", COALESCE(r.title, '') AS "roomTitle",
             c.filename, c.filext, c.filesize, c.fileurl,
             c."createUserId" AS "createUserId",
             COALESCE(u.username, c."createUserId"::text) AS "uploader",
             c."createdAt" AS "createdAt"
      ${from}
      ORDER BY c."createdAt" DESC, c.id DESC
      LIMIT ${add(limit)} OFFSET ${add(offset)}`;

    const [countRows, pageRows] = await Promise.all([
      this.dataSource.query(countSql, params.slice(0, -2)),
      this.dataSource.query(pageSql, params)
    ]);
    const total = Number((countRows as { total: number }[])[0]?.total ?? 0);
    const items = (pageRows as Record<string, unknown>[]).map(row => ({
      id: String(row.id ?? ''),
      roomId: String(row.roomId ?? ''),
      roomTitle: String(row.roomTitle ?? ''),
      filename: String(row.filename ?? ''),
      filext: String(row.filext ?? ''),
      filesize: Number(row.filesize ?? 0),
      fileurl: String(row.fileurl ?? ''),
      createUserId: String(row.createUserId ?? ''),
      uploader: String(row.uploader ?? ''),
      createdAt: iso(row.createdAt)
    }));
    return { total, items };
  }

  // ---------- admin-console P1a-3：详情页签三查询（C3/C4/C5） ----------

  /**
   * C3 参与人（P1a-3）：live_participants 去重名册 + user_watch_times 派生最后离开/在线。
   * 关键词匹配用户名或 userId；分页 OFFSET（页签场景数据量按房间规模，不走 keyset）。
   * 在线口径 §5.3.3：存在 left_at IS NULL 的观看行。
   */
  async listParticipants(
    roomId: string,
    query: { page: number; pageSize: number; keyword?: string }
  ): Promise<{ total: number; items: ParticipantRow[] }> {
    const { limit, offset } = clampPage(query.page, query.pageSize);
    const params: unknown[] = [roomId];
    const add = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const where = [`p."roomId" = $1`];
    if (query.keyword) {
      const kw = add(`%${query.keyword}%`);
      where.push(`(u.username ILIKE ${kw} OR p."userId" ILIKE ${kw})`);
    }
    // live_participants 有 UNIQUE(userId, roomId)，每用户每房一行 → joinedAt 即首次入房
    const join = `FROM live_participants p
      LEFT JOIN users u ON u.id::text = p."userId"
      LEFT JOIN LATERAL (
        SELECT MAX(wt.left_at) AS "lastLeave",
               BOOL_OR(wt.left_at IS NULL) AS online
        FROM user_watch_times wt
        WHERE wt.room_id = p."roomId" AND wt.user_id = p."userId"
      ) w ON true`;

    const countSql = `SELECT COUNT(*)::int AS total FROM live_participants p
      LEFT JOIN users u ON u.id::text = p."userId"
      WHERE ${where.join(' AND ')}`;
    const pageSql = `
      SELECT p."userId" AS "userId",
             COALESCE(u.username, p."userId") AS username,
             u.role,
             p."joinedAt" AS "firstJoin",
             w."lastLeave",
             w.online
      ${join}
      WHERE ${where.join(' AND ')}
      ORDER BY p."joinedAt" DESC, p."userId" DESC
      LIMIT ${add(limit)} OFFSET ${add(offset)}`;

    const [countRows, pageRows] = await Promise.all([
      this.dataSource.query(countSql, params.slice(0, -2)),
      this.dataSource.query(pageSql, params)
    ]);
    const total = Number((countRows as { total: number }[])[0]?.total ?? 0);
    const items = (pageRows as Record<string, unknown>[]).map(row => ({
      userId: String(row.userId ?? ''),
      username: String(row.username ?? ''),
      role: row.role === null || row.role === undefined ? null : Number(row.role),
      firstJoin: iso(row.firstJoin),
      lastLeave: row.lastLeave ? iso(row.lastLeave) : null,
      online: Boolean(row.online)
    }));
    return { total, items };
  }

  /**
   * C4 进出房记录（P1a-3）：user_watch_times 逐行明细。
   * 筛选：用户（username/userId 模糊）+ 时间窗（joined_at）；单次时长 §7.3（未离开计至 now）。
   */
  async listWatchRecords(
    roomId: string,
    query: { page: number; pageSize: number; keyword?: string; fromMs?: number; toMs?: number }
  ): Promise<{ total: number; items: WatchRecordRow[] }> {
    const { limit, offset } = clampPage(query.page, query.pageSize);
    const params: unknown[] = [roomId];
    const add = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const where = [`wt.room_id = $1`];
    if (query.keyword) {
      const kw = add(`%${query.keyword}%`);
      where.push(`(u.username ILIKE ${kw} OR wt.user_id ILIKE ${kw})`);
    }
    if (query.fromMs !== undefined) {
      where.push(`wt.joined_at >= to_timestamp(${add(query.fromMs / 1000)})`);
    }
    if (query.toMs !== undefined) {
      where.push(`wt.joined_at <= to_timestamp(${add(query.toMs / 1000)})`);
    }
    const from = `FROM user_watch_times wt
      LEFT JOIN users u ON u.id::text = wt.user_id
      WHERE ${where.join(' AND ')}`;

    const countSql = `SELECT COUNT(*)::int AS total ${from}`;
    const pageSql = `
      SELECT wt.id, wt.user_id AS "userId",
             COALESCE(u.username, wt.user_id) AS username,
             wt.joined_at AS "joinedAt", wt.left_at AS "leftAt",
             EXTRACT(EPOCH FROM (COALESCE(wt.left_at, now()) - wt.joined_at))::int AS seconds
      ${from}
      ORDER BY wt.joined_at DESC, wt.id DESC
      LIMIT ${add(limit)} OFFSET ${add(offset)}`;

    const [countRows, pageRows] = await Promise.all([
      this.dataSource.query(countSql, params.slice(0, -2)),
      this.dataSource.query(pageSql, params)
    ]);
    const total = Number((countRows as { total: number }[])[0]?.total ?? 0);
    const items = (pageRows as Record<string, unknown>[]).map(row => ({
      id: String(row.id ?? ''),
      userId: String(row.userId ?? ''),
      username: String(row.username ?? ''),
      joinedAt: iso(row.joinedAt),
      leftAt: row.leftAt ? iso(row.leftAt) : null,
      seconds: Number(row.seconds ?? 0)
    }));
    return { total, items };
  }

  /**
   * C5 观看时长汇总（P1a-3）：按用户聚合（Σ 时长 / 次数 / 在线）。
   * sort：seconds（默认，累计时长降序）| sessions（次数降序）；白名单在 service 收口。
   */
  async listWatchSummary(
    roomId: string,
    query: { page: number; pageSize: number; sort?: string }
  ): Promise<{ total: number; items: WatchSummaryRow[] }> {
    const { limit, offset } = clampPage(query.page, query.pageSize);
    const orderBy = query.sort === 'sessions' ? 'sessions DESC' : 'seconds DESC';
    const params: unknown[] = [roomId, limit, offset];
    const countRows = (await this.dataSource.query(
      `SELECT COUNT(DISTINCT wt.user_id)::int AS total FROM user_watch_times wt WHERE wt.room_id = $1`,
      [roomId]
    )) as { total: number }[];
    const pageRows = (await this.dataSource.query(
      `SELECT wt.user_id AS "userId",
              COALESCE(u.username, wt.user_id) AS username,
              COUNT(*)::int AS sessions,
              COALESCE(SUM(EXTRACT(EPOCH FROM (COALESCE(wt.left_at, now()) - wt.joined_at)))::int, 0) AS seconds,
              BOOL_OR(wt.left_at IS NULL) AS online
       FROM user_watch_times wt
       LEFT JOIN users u ON u.id::text = wt.user_id
       WHERE wt.room_id = $1
       GROUP BY wt.user_id, u.username
       ORDER BY ${orderBy}, wt.user_id DESC
       LIMIT $2 OFFSET $3`,
      params
    )) as Record<string, unknown>[];
    const total = Number(countRows[0]?.total ?? 0);
    const items = pageRows.map(row => ({
      userId: String(row.userId ?? ''),
      username: String(row.username ?? ''),
      sessions: Number(row.sessions ?? 0),
      seconds: Number(row.seconds ?? 0),
      online: Boolean(row.online)
    }));
    return { total, items };
  }

  // ---------- admin-console P1a-4：签到轮次与明细（C6/C7） ----------

  /**
   * C6 签到轮次（P1a-4）：checkin_sessions 逐轮 + 实到/已签派生。
   * 口径（docs/apis/server/checkin.md）：应到=attendeeCount（发起时快照，排除教师）；
   * 实到=已签∩应到（分母外签到不计入分子）；出勤率分母 0 → null（前端显示 —）。
   */
  async listCheckinSessions(roomId: string): Promise<CheckinSessionRow[]> {
    const rows = (await this.dataSource.query(
      `SELECT s.id, s."teacherId" AS "teacherId",
              COALESCE(u.username, s."teacherId") AS "teacherName",
              s."startedAt" AS "startedAt", s."deadlineAt" AS "deadlineAt",
              s."endedAt" AS "endedAt", s."attendeeCount" AS "attendeeCount",
              s."makeupOpen" AS "makeupOpen",
              (SELECT COUNT(*)::int FROM checkin_records r
                WHERE r."sessionId" = s.id
                  AND r."userId" IN (SELECT jsonb_array_elements_text(s."attendeeIds"))) AS "attendedCount",
              (SELECT COUNT(*)::int FROM checkin_records r WHERE r."sessionId" = s.id) AS "signedCount"
       FROM checkin_sessions s
       LEFT JOIN users u ON u.id::text = s."teacherId"
       WHERE s."roomId" = $1
       ORDER BY s."startedAt" DESC, s.id DESC`,
      [roomId]
    )) as Record<string, unknown>[];
    return rows.map(row => {
      const attendeeCount = Number(row.attendeeCount ?? 0);
      const attendedCount = Number(row.attendedCount ?? 0);
      return {
        id: String(row.id ?? ''),
        teacherId: String(row.teacherId ?? ''),
        teacherName: String(row.teacherName ?? ''),
        startedAt: iso(row.startedAt),
        deadlineAt: iso(row.deadlineAt),
        endedAt: row.endedAt ? iso(row.endedAt) : null,
        attendeeCount,
        attendedCount,
        signedCount: Number(row.signedCount ?? 0),
        attendanceRate: attendeeCount > 0 ? attendedCount / attendeeCount : null,
        makeupOpen: Boolean(row.makeupOpen)
      };
    });
  }

  /**
   * C7 签到明细（P1a-4）：应到名单（attendeeIds jsonb）FULL JOIN checkin_records 三态派生。
   * 分页在派生集合上做（应到 ∪ 已签，分母外签到行也保留）；
   * onlyMissing=true 仅返回「应到未签」行。
   */
  async listCheckinRecords(
    sessionId: string,
    query: { page: number; pageSize: number; onlyMissing?: boolean }
  ): Promise<{ total: number; items: CheckinRecordRow[] }> {
    const { limit, offset } = clampPage(query.page, query.pageSize);
    // 派生集合：attendeeIds 展开为行，与已签记录 FULL JOIN
    const derived = `
      FROM (
        SELECT a.uid AS "userId", true AS "inDenominator",
               r."respondedAt" AS "respondedAt", r.method
        FROM (
          SELECT jsonb_array_elements_text(s."attendeeIds") AS uid
          FROM checkin_sessions s WHERE s.id = $1
        ) a
        LEFT JOIN checkin_records r ON r."sessionId" = $1 AND r."userId" = a.uid
        UNION ALL
        SELECT r."userId", false, r."respondedAt", r.method
        FROM checkin_records r
        WHERE r."sessionId" = $1
          AND r."userId" NOT IN (SELECT jsonb_array_elements_text(s."attendeeIds")
                                 FROM checkin_sessions s WHERE s.id = $1)
      ) d
      LEFT JOIN users u ON u.id::text = d."userId"
      WHERE ${query.onlyMissing ? `d."inDenominator" AND d."respondedAt" IS NULL` : 'TRUE'}`;

    const countSql = `SELECT COUNT(*)::int AS total ${derived}`;
    const pageSql = `
      SELECT d."userId" AS "userId",
             COALESCE(u.username, d."userId") AS username,
             d."inDenominator" AS "inDenominator",
             d."respondedAt" IS NOT NULL AS signed,
             COALESCE(d.method, 0)::int AS method,
             d."respondedAt" AS "respondedAt"
      ${derived}
      ORDER BY d."inDenominator" DESC, signed DESC, d."userId" DESC
      LIMIT ${limit} OFFSET ${offset}`;

    const params = [sessionId];
    const [countRows, pageRows] = await Promise.all([
      this.dataSource.query(countSql, params),
      this.dataSource.query(pageSql, params)
    ]);
    const total = Number((countRows as { total: number }[])[0]?.total ?? 0);
    const items = (pageRows as Record<string, unknown>[]).map(row => ({
      userId: String(row.userId ?? ''),
      username: String(row.username ?? ''),
      inDenominator: Boolean(row.inDenominator),
      signed: Boolean(row.signed),
      method: Number(row.method ?? 0),
      respondedAt: row.respondedAt ? iso(row.respondedAt) : null
    }));
    return { total, items };
  }

  // ---------- admin-console P1a-5：课堂统计（C10） ----------

  /**
   * C10 课堂统计（P1a-5）：窗口内开播率 / 平均时长 / 平均在线 / 出勤与观看分布。
   * 口径（需求 §5.3.3、§6.1）：
   * - 计划房间 = 窗口内 startTime 落入的房间（含未开播，软删排除）；开播率 = liveStartedAt 非空占比。
   * - 平均时长 = 已开播房间「实际跨度」（max(观看结束) - min(观看进入)）的房间均值；无观看数据房间不计。
   * - 平均在线 = 5 分钟桶算术平均（快照表 P2 未上线，降级口径，页面须标注）；
   *   桶内活跃 = joined_at 落窗且 ≤ 桶时刻、(left_at IS NULL 或 > 桶时刻)——依赖 left_at 及时回写。
   * - 出勤率分布按轮次分桶，分母 0 单列 n/a；观看分布按窗口内用户累计时长分桶。
   * user_watch_times 为大表：所有查询均带 joined_at/startedAt 时间窗（§9 强制时间窗）。
   */
  async getRoomStats(query: {
    fromMs: number;
    toMs: number;
    teacherId?: string;
  }): Promise<RoomStatsData> {
    const from = new Date(query.fromMs);
    const to = new Date(query.toMs);
    /** 房间过滤条件（alias 供子查询引用外层表别名） */
    const roomFilterSql = (alias: string): { sql: string; params: unknown[] } => {
      const cols = alias ? `${alias}.` : '';
      const where = [
        `${cols}"deletedAt" IS NULL`,
        `${cols}"startTime" >= $1`,
        `${cols}"startTime" <= $2`
      ];
      const params: unknown[] = [from, to];
      if (query.teacherId) {
        params.push(query.teacherId);
        where.push(`${cols}"liveUserId" = $${params.length}`);
      }
      return { sql: where.join(' AND '), params };
    };
    const room = roomFilterSql('');

    // 1) 计划/开播房间与开播率
    const roomRows = (await this.dataSource.query(
      `SELECT COUNT(*)::int AS planned,
              COUNT(*) FILTER (WHERE "liveStartedAt" IS NOT NULL)::int AS started
       FROM live_rooms WHERE ${room.sql}`,
      room.params
    )) as { planned: number; started: number }[];
    const plannedRooms = Number(roomRows[0]?.planned ?? 0);
    const startedRooms = Number(roomRows[0]?.started ?? 0);

    // 2) 平均时长（分钟）：开播房间实际跨度均值（仅统计有观看行的房间）
    const dur = roomFilterSql('r');
    const durRows = (await this.dataSource.query(
      `SELECT COUNT(*)::int AS rooms, COALESCE(AVG(sec), 0) AS avg_sec FROM (
         SELECT r."roomId", EXTRACT(EPOCH FROM
           (MAX(COALESCE(w.left_at, now())) - MIN(w.joined_at))) AS sec
         FROM live_rooms r
         JOIN user_watch_times w ON w.room_id = r."roomId" AND w.joined_at <= $2
         WHERE ${dur.sql}
           AND r."liveStartedAt" IS NOT NULL
         GROUP BY r."roomId"
       ) t`,
      dur.params
    )) as { rooms: number; avg_sec: number }[];

    // 3) 平均在线：5 分钟桶算术平均（降级口径）
    const inner = roomFilterSql('');
    const onlineRows = (await this.dataSource.query(
      `SELECT COALESCE(AVG(cnt), 0) AS avg_online FROM (
         SELECT b.t, COUNT(w.id) AS cnt
         FROM generate_series($1::timestamptz, $2::timestamptz, interval '5 minutes') b(t)
         LEFT JOIN user_watch_times w
           ON w.joined_at >= $1 AND w.joined_at <= b.t
          AND (w.left_at IS NULL OR w.left_at > b.t)
          AND w.room_id IN (SELECT "roomId" FROM live_rooms WHERE ${inner.sql})
         GROUP BY b.t
       ) s`,
      inner.params
    )) as { avg_online: number }[];

    // 4) 出勤率分布（按轮次；分母 0 → n/a）
    const att = roomFilterSql('rm');
    const attRows = (await this.dataSource.query(
      `SELECT CASE
                WHEN attendee = 0 THEN 'n/a'
                WHEN rate < 0.25 THEN '0-25%'
                WHEN rate < 0.5 THEN '25-50%'
                WHEN rate < 0.75 THEN '50-75%'
                ELSE '75-100%'
              END AS bucket, COUNT(*)::int AS count
       FROM (
         SELECT s."attendeeCount" AS attendee,
                (SELECT COUNT(*)::int FROM checkin_records r
                  WHERE r."sessionId" = s.id
                    AND r."userId" IN (SELECT jsonb_array_elements_text(s."attendeeIds")))
                  / NULLIF(s."attendeeCount", 0)::float AS rate
         FROM checkin_sessions s
         JOIN live_rooms rm ON rm."roomId" = s."roomId"
         WHERE ${att.sql}
           AND s."startedAt" >= $1 AND s."startedAt" <= $2
       ) t
       GROUP BY 1 ORDER BY 1`,
      att.params
    )) as { bucket: string; count: number }[];

    // 5) 观看分布（窗口内用户累计观看时长分桶）
    const watch = roomFilterSql('');
    const watchRows = (await this.dataSource.query(
      `SELECT CASE
                WHEN secs < 600 THEN '<10m'
                WHEN secs < 1800 THEN '10-30m'
                WHEN secs < 3600 THEN '30-60m'
                ELSE '60m+'
              END AS bucket, COUNT(*)::int AS count
       FROM (
         SELECT w.user_id,
                SUM(EXTRACT(EPOCH FROM (COALESCE(w.left_at, now()) - w.joined_at))) AS secs
         FROM user_watch_times w
         WHERE w.joined_at >= $1 AND w.joined_at <= $2
           AND w.room_id IN (SELECT "roomId" FROM live_rooms WHERE ${watch.sql})
         GROUP BY w.user_id
       ) t
       GROUP BY 1 ORDER BY 1`,
      watch.params
    )) as { bucket: string; count: number }[];

    return {
      plannedRooms,
      startedRooms,
      startRate: plannedRooms > 0 ? startedRooms / plannedRooms : null,
      avgDurationMinutes:
        Number(durRows[0]?.rooms ?? 0) > 0 ? Number(durRows[0]?.avg_sec ?? 0) / 60 : null,
      avgOnline: Number(onlineRows[0]?.avg_online ?? 0),
      attendanceBuckets: attRows.map(r => ({ bucket: String(r.bucket), count: Number(r.count) })),
      watchBuckets: watchRows.map(r => ({ bucket: String(r.bucket), count: Number(r.count) }))
    };
  }

  // ---------- admin-console P1a-7：课堂趋势与出勤概览（W4/W5） ----------

  /**
   * W4 课堂趋势（P1a-7）：按日/周分桶的开播数 / 平均时长 / 平均在线。
   * 口径同 C10（§5.3.3）：开播=liveStartedAt 非空；时长=开播房间实际跨度均值；
   * 平均在线=桶内人时/桶长（5 分钟采样降级口径的等价时间加权，页面标注）。
   * 桶内无数据补 0 行由后端 generate_series 补齐（趋势图 x 轴需要连续）。
   */
  async getRoomTrend(query: {
    fromMs: number;
    toMs: number;
    granularity: 'day' | 'week';
    teacherId?: string;
  }): Promise<{
    points: {
      bucket: string;
      startedRooms: number;
      avgDurationMinutes: number | null;
      avgOnline: number;
    }[];
  }> {
    const unit = query.granularity === 'week' ? 'week' : 'day';
    const params: unknown[] = [new Date(query.fromMs), new Date(query.toMs), unit];
    const add = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const teacherCond = query.teacherId ? `AND r."liveUserId" = ${add(query.teacherId)}` : '';
    // 桶序列（generate_series 补零）+ 每桶聚合子查询 LEFT JOIN
    const rows = (await this.dataSource.query(
      `SELECT to_char(g.bucket, 'YYYY-MM-DD') AS bucket,
              COALESCE(a.started, 0)::int AS "startedRooms",
              a.avg_sec,
              COALESCE(a.online_sec, 0) AS online_sec
       FROM generate_series($1::timestamptz, $2::timestamptz, ('1 ' || $3)::interval) g(bucket)
       LEFT JOIN LATERAL (
         -- 先按房间分组算跨度（Postgres 禁止 AVG 内嵌 MAX/MIN 聚合），外层再求均值
         SELECT COUNT(*) FILTER (WHERE p.started)::int AS started,
                AVG(p.span_sec) FILTER (WHERE p.started) AS avg_sec,
                SUM(p.online_sec) AS online_sec
         FROM (
           SELECT r."roomId",
                  r."liveStartedAt" IS NOT NULL AS started,
                  EXTRACT(EPOCH FROM (MAX(COALESCE(w.left_at, now())) - MIN(w.joined_at)))
                    AS span_sec,
                  SUM(EXTRACT(EPOCH FROM (COALESCE(w.left_at, now()) - w.joined_at)))
                    AS online_sec
           FROM live_rooms r
           LEFT JOIN user_watch_times w
             ON w.room_id = r."roomId" AND w.joined_at >= g.bucket
            AND w.joined_at < g.bucket + ('1 ' || $3)::interval
           WHERE r."deletedAt" IS NULL
             AND r."startTime" >= g.bucket
             AND r."startTime" < g.bucket + ('1 ' || $3)::interval
             ${teacherCond}
           GROUP BY r."roomId", r."liveStartedAt"
         ) p
       ) a ON true
       ORDER BY g.bucket`,
      params
    )) as Record<string, unknown>[];
    const bucketMs = query.granularity === 'week' ? 7 * 86400000 : 86400000;
    return {
      points: rows.map(row => {
        const onlineSec = Number(row.online_sec ?? 0);
        return {
          bucket: String(row.bucket ?? ''),
          startedRooms: Number(row.startedRooms ?? 0),
          avgDurationMinutes:
            row.avg_sec === null || row.avg_sec === undefined ? null : Number(row.avg_sec) / 60,
          // 时间加权平均在线 = 桶内人时 / 桶长（秒）
          avgOnline: onlineSec / (bucketMs / 1000)
        };
      })
    };
  }

  /**
   * W5 出勤概览（P1a-7）：窗口内平均出勤率 / 签到轮次 / 未签人数（§7.3）。
   * 平均出勤率 = 轮次出勤率简单算术平均（分母 0 轮次不计入，单独计 zeroDenominator）；
   * 未签人数 = 应到名单 ∪ 已签派生集中「应到未签」行数（跨轮次累计人次）。
   */
  async getAttendanceOverview(query: { fromMs: number; toMs: number }): Promise<{
    avgAttendanceRate: number | null;
    sessionCount: number;
    /** 分母为 0 的轮次数（前端单独展示，不计入平均） */
    zeroDenominator: number;
    unsignedCount: number;
  }> {
    const [rateRows, unsignedRows] = await Promise.all([
      this.dataSource.query(
        `SELECT COUNT(*)::int AS sessions,
                COUNT(*) FILTER (WHERE attendee = 0)::int AS zero_denominator,
                AVG(rate) FILTER (WHERE attendee > 0) AS avg_rate
         FROM (
           SELECT s."attendeeCount" AS attendee,
                  (SELECT COUNT(*)::int FROM checkin_records r
                    WHERE r."sessionId" = s.id
                      AND r."userId" IN (SELECT jsonb_array_elements_text(s."attendeeIds")))
                    / NULLIF(s."attendeeCount", 0)::float AS rate
           FROM checkin_sessions s
           WHERE s."startedAt" >= $1 AND s."startedAt" < $2
         ) t`,
        [new Date(query.fromMs), new Date(query.toMs)]
      ),
      this.dataSource.query(
        `SELECT COUNT(*)::int AS unsigned FROM (
           SELECT a.uid
           FROM (
             SELECT jsonb_array_elements_text(s."attendeeIds") AS uid,
                    s.id AS sid
             FROM checkin_sessions s
             WHERE s."startedAt" >= $1 AND s."startedAt" < $2
           ) a
           LEFT JOIN checkin_records r ON r."sessionId" = a.sid AND r."userId" = a.uid
           WHERE r.id IS NULL
         ) t`,
        [new Date(query.fromMs), new Date(query.toMs)]
      )
    ]);
    const rate = (rateRows as Record<string, unknown>[])[0] ?? {};
    const avgRate = rate.avg_rate;
    return {
      avgAttendanceRate: avgRate === null || avgRate === undefined ? null : Number(avgRate),
      sessionCount: Number(rate.sessions ?? 0),
      zeroDenominator: Number(rate.zero_denominator ?? 0),
      unsignedCount: Number((unsignedRows as { unsigned: number }[])[0]?.unsigned ?? 0)
    };
  }

  // ---------- admin-console P1a-10：房间在线明细（O4） ----------

  /**
   * O4 房间在线明细（P1a-10）：按房间聚合课堂在线名单。
   * 口径 §5.3.3：课堂在线 = user_watch_times.left_at IS NULL（不依赖 Redis）；
   * 仅返回有在线用户的房间（空房间不占行）；房间标题可筛选；名单每房最多 50 人。
   * user_watch_times 为大表：left_at 部分索引（P0 迁移 0010）覆盖本查询。
   */
  async listRoomOnline(query: {
    page: number;
    pageSize: number;
    keyword?: string;
  }): Promise<{ total: number; items: RoomOnlineRow[] }> {
    const { limit, offset } = clampPage(query.page, query.pageSize);
    const params: unknown[] = [];
    const add = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    // 房间过滤：软删排除 + 标题关键词
    const roomWhere = [`r."deletedAt" IS NULL`];
    if (query.keyword) {
      roomWhere.push(`r.title ILIKE ${add(`%${query.keyword}%`)}`);
    }
    const roomFilter = roomWhere.join(' AND ');

    const countRows = (await this.dataSource.query(
      `SELECT COUNT(*)::int AS total FROM (
         SELECT w.room_id FROM user_watch_times w
         JOIN live_rooms r ON r."roomId" = w.room_id
         WHERE w.left_at IS NULL AND ${roomFilter}
         GROUP BY w.room_id
       ) t`,
      params
    )) as { total: number }[];
    const total = Number(countRows[0]?.total ?? 0);

    // 分页取房间 + 该房在线人数；名单再按房间批量取（50/房截断）
    const pageParams = [...params, limit, offset];
    const roomRows = (await this.dataSource.query(
      `SELECT w.room_id AS "roomId", r.title,
              COUNT(*)::int AS "onlineCount"
       FROM user_watch_times w
       JOIN live_rooms r ON r."roomId" = w.room_id
       WHERE w.left_at IS NULL AND ${roomFilter}
       GROUP BY w.room_id, r.title
       ORDER BY COUNT(*) DESC, w.room_id ASC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      pageParams
    )) as Record<string, unknown>[];

    if (roomRows.length === 0) return { total, items: [] };

    const roomIds = roomRows.map(r => String(r.roomId));
    const memberRows = (await this.dataSource.query(
      `SELECT w.room_id AS "roomId", w.user_id AS "userId", w.joined_at AS "joinedAt",
              COALESCE(u.username, w.user_id) AS username,
              ROW_NUMBER() OVER (PARTITION BY w.room_id ORDER BY w.joined_at ASC) AS rn
       FROM user_watch_times w
       LEFT JOIN users u ON u.id::text = w.user_id
       WHERE w.left_at IS NULL AND w.room_id = ANY($1)`,
      [roomIds]
    )) as Record<string, unknown>[];

    const byRoom = new Map<string, { userId: string; username: string; joinedAt: string }[]>();
    for (const row of memberRows) {
      const rid = String(row.roomId);
      if (Number(row.rn) > 50) continue; // 名单截断，人数仍按 onlineCount 全量
      const list = byRoom.get(rid) ?? [];
      list.push({
        userId: String(row.userId ?? ''),
        username: String(row.username ?? ''),
        joinedAt: iso(row.joinedAt)
      });
      byRoom.set(rid, list);
    }

    const items: RoomOnlineRow[] = roomRows.map(row => {
      const roomId = String(row.roomId);
      const onlineCount = Number(row.onlineCount ?? 0);
      const members = byRoom.get(roomId) ?? [];
      return {
        roomId,
        title: String(row.title ?? ''),
        onlineCount,
        members,
        truncated: onlineCount > members.length
      };
    });
    return { total, items };
  }

  // ---------- 管理面删除（单进程直连 DB，替代原网关 → live-service gRPC） ----------

  /** 删除直播间：软删（Janus 销毁由控制器先行 best-effort 调用，失败不阻断） */
  async deleteRoom(roomId: string): Promise<{ roomId: string }> {
    const rows = (await this.dataSource.query(
      `UPDATE live_rooms SET "deletedAt" = now()
       WHERE "roomId" = $1 AND "deletedAt" IS NULL
       RETURNING "roomId"`,
      [roomId]
    )) as { roomId: string }[];
    if (rows.length === 0) throw grpcError(GrpcStatus.NOT_FOUND, 'room not found');
    return { roomId: rows[0]!.roomId };
  }

  /** 按录像 id 批量删除（物理删除，与 live-service deleteVideoByVideoIds 同语义） */
  async deleteVideosByIds(ids: string[]): Promise<{ deleted: number }> {
    if (ids.length === 0) return { deleted: 0 };
    const rows = (await this.dataSource.query(
      `DELETE FROM video_recordings WHERE id = ANY($1::uuid[]) RETURNING id`,
      [ids]
    )) as { id: string }[];
    return { deleted: rows.length };
  }

  /** 按房间批量删除录像（与 live-service deleteVideoByRoomIds 同语义） */
  async deleteVideosByRoomIds(roomIds: string[]): Promise<{ deleted: number }> {
    if (roomIds.length === 0) return { deleted: 0 };
    const rows = (await this.dataSource.query(
      `DELETE FROM video_recordings WHERE "roomId" = ANY($1::text[]) RETURNING id`,
      [roomIds]
    )) as { id: string }[];
    return { deleted: rows.length };
  }

  /** 删除课件（物理删除；未命中抛 NOT_FOUND，避免静默成功） */
  async deleteCourseware(id: string): Promise<{ deleted: number }> {
    const rows = (await this.dataSource.query(
      `DELETE FROM coursewares WHERE id = $1::uuid RETURNING id`,
      [id]
    )) as { id: string }[];
    if (rows.length === 0) throw grpcError(GrpcStatus.NOT_FOUND, 'courseware not found');
    return { deleted: rows.length };
  }

  // ---------- admin-console P1a-12：M2/M5 录像/课件文件解析（下载与预览） ----------

  /**
   * 录像文件解析（M2）：DB 行 → RECORDINGS_DIR 下 mp4 绝对路径。
   * - 仅流录制（recordType=2）可下载：窗口录制文件在教师本机，服务器无副本 → 404 明确错误。
   * - filePath 白名单与网关 isSafeRecordingId 同口径（拒绝路径穿越/元字符）。
   * - 文件缺失不展示空链：mp4 缺失时按 converting marker / mjr 源文件区分
   *   「转码中」与「文件不存在」，均为磁盘真实状态，不虚构 DB 转码字段（§4.5 M2 约束）。
   */
  async getRecordingFile(id: string): Promise<AssetFile> {
    const rows = (await this.dataSource.query(
      `SELECT id, "fileName", "filePath", "recordType" FROM video_recordings WHERE id = $1`,
      [id]
    )) as Record<string, unknown>[];
    const row = rows[0];
    if (!row) throw new NotFoundException('录像不存在');

    const recordType = Number(row.recordType ?? 0);
    if (recordType !== 2) {
      throw new NotFoundException('该录像为窗口录制，文件保存在教师本机，暂不支持下载');
    }
    const filePath = String(row.filePath ?? '');
    if (!SAFE_RECORDING_ID.test(filePath)) throw new NotFoundException('录像文件地址无效');

    const dir = resolve(process.env.RECORDINGS_DIR || '/home/janus/recordings');
    const absPath = join(dir, `${filePath}.mp4`);
    if (!existsSync(absPath)) {
      if (existsSync(join(dir, `${filePath}.converting`))) {
        throw new NotFoundException('录像正在转码，请稍后重试');
      }
      if (existsSync(join(dir, `rec-${filePath}-video.mjr`))) {
        throw new NotFoundException('录像文件尚未转码完成，请稍后重试');
      }
      throw new NotFoundException('录像文件不存在');
    }

    const fileName = String(row.fileName ?? '');
    return {
      absPath,
      fileName: /\.mp4$/i.test(fileName) ? fileName : `${fileName || id}.mp4`,
      contentType: 'video/mp4',
      bytes: statSync(absPath).size
    };
  }

  /**
   * 课件文件解析（M5）：DB fileurl（/uploads/<sig>/<relPath> 签名路径）→ UPLOADS_DIR 下绝对路径。
   * - relPath 取自 DB（服务端生成），仍做 resolve 前缀校验防穿越。
   * - 签名段不验签（admin 已过 JWT 鉴权；sig 仅防直链，见 apps/server upload-sign.ts）。
   * - 文件缺失 → 404 明确错误，不展示空链。
   */
  async getCoursewareFile(id: string): Promise<AssetFile> {
    const rows = (await this.dataSource.query(
      `SELECT id, filename, filext, fileurl FROM coursewares WHERE id = $1`,
      [id]
    )) as Record<string, unknown>[];
    const row = rows[0];
    if (!row) throw new NotFoundException('课件不存在');

    const match = /\/uploads\/[A-Za-z0-9_-]{22}\/(.+)$/.exec(String(row.fileurl ?? ''));
    const relPath = match?.[1];
    if (!relPath) throw new NotFoundException('课件文件地址无效');

    let decoded = relPath;
    try {
      decoded = decodeURIComponent(relPath);
    } catch {
      // 非法编码序列：保留原串交由前缀校验裁决
    }
    const root = resolve(process.env.UPLOADS_DIR ?? join(process.cwd(), 'uploads'));
    const absPath = resolve(root, decoded);
    if (absPath !== root && !absPath.startsWith(root + sep)) {
      throw new NotFoundException('课件文件地址无效');
    }
    if (!existsSync(absPath)) throw new NotFoundException('课件文件不存在');

    const filename = String(row.filename ?? '');
    const filext = String(row.filext ?? '').toLowerCase();
    const fileName =
      !filext || filename.toLowerCase().endsWith(`.${filext}`) ? filename : `${filename}.${filext}`;
    return {
      absPath,
      fileName: fileName || `${id}.${filext || 'bin'}`,
      contentType: COURSEWARE_CONTENT_TYPES[filext] ?? 'application/octet-stream',
      bytes: statSync(absPath).size
    };
  }
}

/** 资产文件解析结果（P1a-12）：绝对路径 + 展示文件名 + 内容类型 + 字节数（审计 detail 用） */
export interface AssetFile {
  absPath: string;
  fileName: string;
  contentType: string;
  bytes: number;
}

/** Janus 录制 id 白名单（与网关 isSafeRecordingId 同口径） */
const SAFE_RECORDING_ID = /^[A-Za-z0-9_-]+$/;

/** 课件扩展名 → Content-Type（预览内联渲染；未知类型回落流式下载） */
const COURSEWARE_CONTENT_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp'
};
