/**
 * 作者：项目组 ｜ 修改时间：2026-11-27 ｜ 文件作用：live-admin 只读模型单测
 * （批次 7c 全局列表 + admin-console P1a-3 详情页签 C3/C4/C5 查询 + P1a-12 M2/M5 资产文件解析）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { LiveAdminService } from './live-admin.service';

function makeService() {
  const query = vi.fn();
  const service = new LiveAdminService({ query } as unknown as DataSource);
  return { service, query };
}

describe('LiveAdminService（批次 7c 全局只读模型）', () => {
  it('listLiveRooms：分页/关键字/状态/类型全部进 where，返回 camelCase 映射', async () => {
    const { service, query } = makeService();
    query.mockResolvedValueOnce([{ total: 1 }]).mockResolvedValueOnce([
      {
        roomId: 'r1',
        title: '高数',
        liveUserId: 't1',
        speakerName: '张老师',
        joinCode: '123456',
        status: 2,
        type: 1,
        startTime: new Date('2026-10-01T00:00:00.000Z'),
        duration: 60,
        liveNums: 12,
        createdAt: new Date('2026-09-30T00:00:00.000Z')
      }
    ]);

    const res = await service.listLiveRooms({
      page: 2,
      pageSize: 10,
      keyword: '高数',
      status: 2,
      type: 1,
      startTimeMs: String(Date.parse('2026-09-01T00:00:00Z'))
    });

    expect(res.total).toBe(1);
    expect(res.items[0]).toMatchObject({
      roomId: 'r1',
      speakerName: '张老师',
      status: 2,
      startTime: '2026-10-01T00:00:00.000Z'
    });

    const [countSql, countParams] = query.mock.calls[0] as [string, unknown[]];
    const [pageSql, pageParams] = query.mock.calls[1] as [string, unknown[]];
    expect(countSql).toContain('r."deletedAt" IS NULL');
    // users.id 是 uuid、live_rooms."liveUserId" 是 varchar，必须显式 cast（否则 PG 报 operator does not exist）
    expect(countSql).toContain('u.id::text = r."liveUserId"');
    expect(countSql).toContain('r.title ILIKE');
    expect(countSql).toContain('u.username ILIKE');
    expect(countSql).toContain('r.status =');
    expect(countSql).toContain('r.type =');
    expect(countSql).toContain('r."startTime" >=');
    expect(countParams).toHaveLength(5);
    // 计数查询不得带 limit/offset
    expect(countParams).not.toContain(10);
    expect(pageSql).toContain('ORDER BY r."createdAt" DESC');
    expect(pageParams).toHaveLength(7);
    expect(pageParams.slice(-2)).toEqual([10, 10]);
  });

  it('listLiveRooms：pageSize 上限 100、page 下限 1', async () => {
    const { service, query } = makeService();
    query.mockResolvedValueOnce([{ total: 0 }]).mockResolvedValueOnce([]);

    await service.listLiveRooms({ page: 0, pageSize: 9999 });

    expect((query.mock.calls[1] as [string, unknown[]])[1]).toEqual([100, 0]);
  });

  it('getLiveRoom：软删/不存在返回 null', async () => {
    const { service, query } = makeService();
    query.mockResolvedValueOnce([]);
    expect(await service.getLiveRoom('missing')).toBeNull();
  });

  it('listRecordings：按房间过滤 + 文件名/房间名/主讲人模糊匹配', async () => {
    const { service, query } = makeService();
    query.mockResolvedValueOnce([{ total: 0 }]).mockResolvedValueOnce([]);

    await service.listRecordings({ page: 1, pageSize: 20, keyword: 'v1', roomId: 'r1' });

    const [countSql, countParams] = query.mock.calls[0] as [string, unknown[]];
    expect(countSql).toContain('v."fileName" ILIKE');
    expect(countSql).toContain('r.title ILIKE');
    expect(countSql).toContain('v."teacherName" ILIKE');
    expect(countSql).toContain('v."roomId" =');
    expect(countParams).toEqual(['%v1%', '%v1%', '%v1%', 'r1']);
  });

  it('listCoursewares：关键字同时匹配文件名与房间标题', async () => {
    const { service, query } = makeService();
    query.mockResolvedValueOnce([{ total: 0 }]).mockResolvedValueOnce([]);

    await service.listCoursewares({ page: 1, pageSize: 20, keyword: '课件' });

    const [countSql, countParams] = query.mock.calls[0] as [string, unknown[]];
    expect(countSql).toContain('c.filename ILIKE');
    expect(countSql).toContain('r.title ILIKE');
    expect(countParams).toEqual(['%课件%', '%课件%']);
  });
});

describe('LiveAdminService（P1a-3 详情页签 C3/C4/C5）', () => {
  it('listParticipants：名册 + LATERAL 派生最后离开/在线，关键词进 where', async () => {
    const { service, query } = makeService();
    query.mockResolvedValueOnce([{ total: 2 }]).mockResolvedValueOnce([
      {
        userId: 'u1',
        username: '张三',
        role: 2,
        firstJoin: new Date('2026-11-01T00:00:00Z'),
        lastLeave: new Date('2026-11-01T01:00:00Z'),
        online: false
      }
    ]);

    const res = await service.listParticipants('r1', { page: 1, pageSize: 20, keyword: '张' });

    const [countSql, countParams] = query.mock.calls[0] as [string, unknown[]];
    const [pageSql, pageParams] = query.mock.calls[1] as [string, unknown[]];
    expect(countSql).toContain('FROM live_participants p');
    expect(countParams).toEqual(['r1', '%张%']);
    expect(pageSql).toContain('LEFT JOIN LATERAL');
    expect(pageSql).toContain('u.id::text = p."userId"');
    expect(pageSql).toContain('wt.left_at IS NULL');
    expect(pageParams.slice(-2)).toEqual([20, 0]);
    expect(res.total).toBe(2);
    expect(res.items[0]).toMatchObject({ userId: 'u1', online: false });
    expect(res.items[0]!.lastLeave).toBe('2026-11-01T01:00:00.000Z');
  });

  it('listWatchRecords：单次时长按 §7.3 取 COALESCE(left_at, now)，时间窗与关键词进 where', async () => {
    const { service, query } = makeService();
    query.mockResolvedValueOnce([{ total: 1 }]).mockResolvedValueOnce([
      {
        id: 'w1',
        userId: 'u1',
        username: '张三',
        joinedAt: new Date('2026-11-01T00:00:00Z'),
        leftAt: null,
        seconds: 600
      }
    ]);

    const res = await service.listWatchRecords('r1', {
      page: 1,
      pageSize: 20,
      keyword: '张',
      fromMs: Date.parse('2026-11-01T00:00:00Z'),
      toMs: Date.parse('2026-11-02T00:00:00Z')
    });

    const [countSql] = query.mock.calls[0] as [string];
    expect(countSql).toContain('wt.room_id = $1');
    expect(countSql).toContain('u.username ILIKE');
    expect(countSql).toContain('wt.joined_at >=');
    expect(countSql).toContain('wt.joined_at <=');
    const [pageSql] = query.mock.calls[1] as [string];
    expect(pageSql).toContain('COALESCE(wt.left_at, now())');
    expect(res.items[0]!.leftAt).toBeNull();
    expect(res.items[0]!.seconds).toBe(600);
  });

  it('listWatchSummary：sort 白名单（非 sessions 一律按 seconds 降序），聚合映射 camelCase', async () => {
    const { service, query } = makeService();
    // count + page 两次调用
    query
      .mockResolvedValueOnce([{ total: 1 }])
      .mockResolvedValueOnce([
        { userId: 'u1', username: '张三', sessions: 3, seconds: 1800, online: true }
      ]);

    const res = await service.listWatchSummary('r1', { page: 1, pageSize: 20, sort: 'sessions' });
    const pageSql = (query.mock.calls[1] as [string])[0];
    expect(pageSql).toContain('ORDER BY sessions DESC');
    expect(pageSql).toContain('GROUP BY wt.user_id, u.username');
    expect(res.items[0]).toMatchObject({ sessions: 3, seconds: 1800, online: true });

    // 非法 sort 回落 seconds
    query.mockClear();
    query.mockResolvedValueOnce([{ total: 0 }]).mockResolvedValueOnce([]);
    await service.listWatchSummary('r1', { page: 1, pageSize: 20, sort: 'hack' });
    const fallbackSql = (query.mock.calls[1] as [string])[0];
    expect(fallbackSql).toContain('ORDER BY seconds DESC');
  });
});

describe('LiveAdminService（P1a-4 签到轮次与明细 C6/C7）', () => {
  it('listCheckinSessions：实到=已签∩应到子查询，出勤率分母 0 → null', async () => {
    const { service, query } = makeService();
    query.mockResolvedValueOnce([
      {
        id: 's1',
        teacherId: 't1',
        teacherName: '张老师',
        startedAt: new Date('2026-11-01T00:00:00Z'),
        deadlineAt: new Date('2026-11-01T00:05:00Z'),
        endedAt: null,
        attendeeCount: 4,
        attendedCount: 3,
        signedCount: 5, // 含 2 个分母外签到
        makeupOpen: true
      },
      {
        id: 's2',
        teacherId: 't1',
        teacherName: '张老师',
        startedAt: new Date('2026-10-01T00:00:00Z'),
        deadlineAt: new Date('2026-10-01T00:05:00Z'),
        endedAt: new Date('2026-10-01T00:05:00Z'),
        attendeeCount: 0,
        attendedCount: 0,
        signedCount: 0,
        makeupOpen: false
      }
    ]);

    const items = await service.listCheckinSessions('r1');

    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(params).toEqual(['r1']);
    expect(sql).toContain('jsonb_array_elements_text(s."attendeeIds")');
    expect(sql).toContain('ORDER BY s."startedAt" DESC');
    expect(items[0]).toMatchObject({
      attendeeCount: 4,
      attendedCount: 3,
      signedCount: 5,
      attendanceRate: 0.75,
      makeupOpen: true,
      endedAt: null
    });
    // 应到 0 → 出勤率 null（前端显示 —）
    expect(items[1]!.attendanceRate).toBeNull();
  });

  it('listCheckinRecords：应到 FULL JOIN 已签三态派生；onlyMissing 收窄为未签行', async () => {
    const { service, query } = makeService();
    query.mockResolvedValueOnce([{ total: 1 }]).mockResolvedValueOnce([
      {
        userId: 'u1',
        username: '学生甲',
        inDenominator: true,
        signed: false,
        method: 0,
        respondedAt: null
      }
    ]);

    const res = await service.listCheckinRecords('s1', {
      page: 1,
      pageSize: 20,
      onlyMissing: true
    });

    const [countSql, countParams] = query.mock.calls[0] as [string, unknown[]];
    expect(countParams).toEqual(['s1']);
    expect(countSql).toContain('jsonb_array_elements_text');
    expect(countSql).toContain('d."inDenominator" AND d."respondedAt" IS NULL');
    // 分母外签到保留（UNION ALL 第二支）
    const [pageSql] = query.mock.calls[1] as [string];
    expect(pageSql).toContain('NOT IN (SELECT jsonb_array_elements_text');
    expect(res.total).toBe(1);
    expect(res.items[0]).toMatchObject({ signed: false, method: 0, respondedAt: null });

    // onlyMissing=false → 不收窄
    query.mockClear();
    query.mockResolvedValueOnce([{ total: 0 }]).mockResolvedValueOnce([]);
    await service.listCheckinRecords('s1', { page: 1, pageSize: 20 });
    const [allSql] = query.mock.calls[0] as [string];
    expect(allSql).toContain('WHERE TRUE');
  });
});

describe('LiveAdminService（P1a-5 课堂统计 C10）', () => {
  it('getRoomStats：五查询串行执行，开播率分母 0 → null，时长无数据 → null', async () => {
    const { service, query } = makeService();
    query
      .mockResolvedValueOnce([{ planned: 4, started: 3 }]) // 计划/开播
      .mockResolvedValueOnce([{ rooms: 0, avg_sec: 0 }]) // 时长（无观看数据）
      .mockResolvedValueOnce([{ avg_online: 2.5 }]) // 平均在线
      .mockResolvedValueOnce([
        { bucket: '75-100%', count: 2 },
        { bucket: 'n/a', count: 1 }
      ]) // 出勤分布
      .mockResolvedValueOnce([{ bucket: '10-30m', count: 5 }]); // 观看分布

    const stats = await service.getRoomStats({
      fromMs: Date.parse('2026-11-01T00:00:00Z'),
      toMs: Date.parse('2026-11-08T00:00:00Z'),
      teacherId: 't1'
    });

    expect(query).toHaveBeenCalledTimes(5);
    // 开播率
    expect(stats.plannedRooms).toBe(4);
    expect(stats.startedRooms).toBe(3);
    expect(stats.startRate).toBeCloseTo(0.75);
    // 无观看数据 → null（不展示 0 假数据）
    expect(stats.avgDurationMinutes).toBeNull();
    expect(stats.avgOnline).toBe(2.5);
    expect(stats.attendanceBuckets).toEqual([
      { bucket: '75-100%', count: 2 },
      { bucket: 'n/a', count: 1 }
    ]);
    expect(stats.watchBuckets).toEqual([{ bucket: '10-30m', count: 5 }]);

    // 所有查询带时间窗参数；教师筛选进房间条件
    const [roomSql, roomParams] = query.mock.calls[0] as [string, unknown[]];
    expect(roomSql).toContain('"startTime" >= $1');
    expect(roomSql).toContain('"liveStartedAt" IS NOT NULL');
    expect(roomParams).toHaveLength(3);
    expect(roomParams[2]).toBe('t1');
    // 大表强制时间窗：观看/在线查询带 joined_at 窗口
    const [onlineSql] = query.mock.calls[2] as [string];
    expect(onlineSql).toContain('w.joined_at >= $1');
    expect(onlineSql).toContain("interval '5 minutes'");
    const [watchSql] = query.mock.calls[4] as [string];
    expect(watchSql).toContain('w.joined_at >= $1');
  });

  it('getRoomStats：计划房间 0 → startRate null', async () => {
    const { service, query } = makeService();
    query
      .mockResolvedValueOnce([{ planned: 0, started: 0 }])
      .mockResolvedValueOnce([{ rooms: 0, avg_sec: 0 }])
      .mockResolvedValueOnce([{ avg_online: 0 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const stats = await service.getRoomStats({
      fromMs: Date.parse('2026-11-01T00:00:00Z'),
      toMs: Date.parse('2026-11-08T00:00:00Z')
    });
    expect(stats.startRate).toBeNull();
    // 无教师筛选 → 房间参数仅 2 个
    const [, params] = query.mock.calls[0] as [string, unknown[]];
    expect(params).toHaveLength(2);
  });
});

describe('LiveAdminService（P1a-7 课堂趋势与出勤概览 W4/W5）', () => {
  it('getRoomTrend：generate_series 补零桶 + LATERAL 聚合，时间加权平均在线=人时/桶长', async () => {
    const { service, query } = makeService();
    query.mockResolvedValueOnce([
      { bucket: '2026-11-01', startedRooms: 2, avg_sec: 3600, online_sec: 7200 },
      { bucket: '2026-11-02', startedRooms: 0, avg_sec: null, online_sec: 0 }
    ]);

    const res = await service.getRoomTrend({
      fromMs: Date.parse('2026-11-01T00:00:00Z'),
      toMs: Date.parse('2026-11-03T00:00:00Z'),
      granularity: 'day',
      teacherId: 't1'
    });

    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('generate_series');
    expect(sql).toContain('LEFT JOIN LATERAL');
    expect(sql).toContain('r."liveStartedAt" IS NOT NULL');
    expect(params[2]).toBe('day'); // 粒度
    expect(params[3]).toBe('t1'); // 教师
    expect(res.points).toHaveLength(2);
    expect(res.points[0]).toEqual({
      bucket: '2026-11-01',
      startedRooms: 2,
      avgDurationMinutes: 60,
      // 7200 人秒 / 86400 秒 = 0.0833...
      avgOnline: expect.closeTo(7200 / 86400, 6)
    });
    // 无时长数据桶 → null（不展示 0 假数据）
    expect(res.points[1]!.avgDurationMinutes).toBeNull();
    expect(res.points[1]!.startedRooms).toBe(0);
  });

  it('getAttendanceOverview：平均出勤率排除分母 0 轮次，未签=应到未签行数', async () => {
    const { service, query } = makeService();
    query
      .mockResolvedValueOnce([{ sessions: 5, zero_denominator: 1, avg_rate: 0.8 }])
      .mockResolvedValueOnce([{ unsigned: 3 }]);

    const res = await service.getAttendanceOverview({
      fromMs: Date.parse('2026-11-01T00:00:00Z'),
      toMs: Date.parse('2026-11-08T00:00:00Z')
    });

    expect(query).toHaveBeenCalledTimes(2);
    const [rateSql] = query.mock.calls[0] as [string];
    expect(rateSql).toContain('AVG(rate) FILTER (WHERE attendee > 0)');
    expect(rateSql).toContain('s."startedAt" >= $1');
    const [unsignedSql] = query.mock.calls[1] as [string];
    expect(unsignedSql).toContain('jsonb_array_elements_text');
    expect(unsignedSql).toContain('r.id IS NULL'); // 有应到无记录 = 未签
    expect(res).toEqual({
      avgAttendanceRate: 0.8,
      sessionCount: 5,
      zeroDenominator: 1,
      unsignedCount: 3
    });
  });

  it('getAttendanceOverview：窗口内无轮次 → 平均出勤率 null（分母 0 显示 —）', async () => {
    const { service, query } = makeService();
    query
      .mockResolvedValueOnce([{ sessions: 0, zero_denominator: 0, avg_rate: null }])
      .mockResolvedValueOnce([{ unsigned: 0 }]);

    const res = await service.getAttendanceOverview({
      fromMs: Date.parse('2026-11-01T00:00:00Z'),
      toMs: Date.parse('2026-11-08T00:00:00Z')
    });
    expect(res.avgAttendanceRate).toBeNull();
    expect(res.sessionCount).toBe(0);
    expect(res.unsignedCount).toBe(0);
  });
});

describe('LiveAdminService（P1a-10 房间在线明细 O4）', () => {
  it('listRoomOnline：仅 left_at IS NULL 行、按房间分组、名单 50/房截断且人数全量', async () => {
    const { service, query } = makeService();
    query
      .mockResolvedValueOnce([{ total: 1 }]) // 房间数
      .mockResolvedValueOnce([{ roomId: 'r1', title: '教室A', onlineCount: 52 }]) // 分页房间
      .mockResolvedValueOnce(
        Array.from({ length: 52 }, (_, i) => ({
          roomId: 'r1',
          userId: `u${i}`,
          username: `学生${i}`,
          joinedAt: new Date('2026-11-01T00:00:00Z'),
          rn: i + 1
        }))
      ); // 名单

    const res = await service.listRoomOnline({ page: 1, pageSize: 20, keyword: '教室' });

    const [countSql, countParams] = query.mock.calls[0] as [string, unknown[]];
    expect(countSql).toContain('w.left_at IS NULL');
    expect(countSql).toContain('GROUP BY w.room_id');
    expect(countParams).toEqual(['%教室%']);
    const [pageSql] = query.mock.calls[1] as [string];
    expect(pageSql).toContain('ORDER BY COUNT(*) DESC');
    const [memberSql, memberParams] = query.mock.calls[2] as [string, unknown[]];
    expect(memberSql).toContain('ROW_NUMBER() OVER');
    expect(memberSql).toContain('w.left_at IS NULL');
    expect(memberParams).toEqual([['r1']]);

    expect(res.total).toBe(1);
    expect(res.items[0]!.onlineCount).toBe(52); // 人数全量
    expect(res.items[0]!.members).toHaveLength(50); // 名单截断
    expect(res.items[0]!.truncated).toBe(true);
  });

  it('listRoomOnline：无在线房间 → 空结果且不打名单查询', async () => {
    const { service, query } = makeService();
    query.mockResolvedValueOnce([{ total: 0 }]).mockResolvedValueOnce([]);
    const res = await service.listRoomOnline({ page: 1, pageSize: 20 });
    expect(res).toEqual({ total: 0, items: [] });
    expect(query).toHaveBeenCalledTimes(2); // count + 分页房间；名单查询不执行
  });
});

describe('LiveAdminService（P1a-12 M2 录像文件解析）', () => {
  let recDir: string;
  const prevRecordingsDir = process.env.RECORDINGS_DIR;

  beforeEach(async () => {
    recDir = await mkdtemp(join(tmpdir(), 'admin-rec-test-'));
    process.env.RECORDINGS_DIR = recDir;
  });

  afterEach(async () => {
    if (prevRecordingsDir === undefined) delete process.env.RECORDINGS_DIR;
    else process.env.RECORDINGS_DIR = prevRecordingsDir;
    await rm(recDir, { recursive: true, force: true });
  });

  function makeServiceWithRow(row: Record<string, unknown> | undefined) {
    const { service, query } = makeService();
    query.mockResolvedValueOnce(row ? [row] : []);
    return { service, query };
  }

  it('recordType=2 且 mp4 存在 → 返回绝对路径/文件名/字节数', async () => {
    await writeFile(join(recDir, 'REC-77.mp4'), 'video-bytes');
    const { service } = makeServiceWithRow({
      id: 'v1',
      fileName: 'REC-77',
      filePath: 'REC-77',
      recordType: 2
    });

    const file = await service.getRecordingFile('v1');
    expect(file.absPath).toBe(join(recDir, 'REC-77.mp4'));
    expect(file.fileName).toBe('REC-77.mp4');
    expect(file.contentType).toBe('video/mp4');
    expect(file.bytes).toBe('video-bytes'.length);
  });

  it('DB 行不存在 → 404 录像不存在', async () => {
    const { service } = makeServiceWithRow(undefined);
    await expect(service.getRecordingFile('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('recordType=1 窗口录制 → 404 明确提示不支持下载（文件在教师本机）', async () => {
    const { service } = makeServiceWithRow({
      id: 'v1',
      fileName: 'a',
      filePath: 'C:\\recordings\\a.mp4',
      recordType: 1
    });
    const err = await service.getRecordingFile('v1').catch(e => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect(err.message).toContain('窗口录制');
  });

  it('recordType=2 但 filePath 含路径穿越字符 → 404 地址无效', async () => {
    const { service } = makeServiceWithRow({
      id: 'v1',
      fileName: 'a',
      filePath: '../etc/passwd',
      recordType: 2
    });
    const err = await service.getRecordingFile('v1').catch(e => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect(err.message).toContain('地址无效');
  });

  it('mp4 缺失 + converting marker → 404 转码中；有 mjr 源 → 404 未转码；全无 → 404 不存在', async () => {
    // 转码中
    await writeFile(join(recDir, 'REC-1.converting'), '');
    let { service } = makeServiceWithRow({
      id: 'v1',
      fileName: 'REC-1',
      filePath: 'REC-1',
      recordType: 2
    });
    let err = await service.getRecordingFile('v1').catch(e => e);
    expect(err.message).toContain('转码');
    await rm(join(recDir, 'REC-1.converting'));

    // mjr 源存在但未转码
    await writeFile(join(recDir, 'rec-REC-2-video.mjr'), '');
    ({ service } = makeServiceWithRow({
      id: 'v2',
      fileName: 'REC-2',
      filePath: 'REC-2',
      recordType: 2
    }));
    err = await service.getRecordingFile('v2').catch(e => e);
    expect(err.message).toContain('尚未转码');
    await rm(join(recDir, 'rec-REC-2-video.mjr'));

    // 文件完全不存在
    ({ service } = makeServiceWithRow({
      id: 'v3',
      fileName: 'REC-3',
      filePath: 'REC-3',
      recordType: 2
    }));
    err = await service.getRecordingFile('v3').catch(e => e);
    expect(err.message).toContain('不存在');
  });
});

describe('LiveAdminService（P1a-12 M5 课件文件解析）', () => {
  let upDir: string;
  const prevUploadsDir = process.env.UPLOADS_DIR;

  beforeEach(async () => {
    upDir = await mkdtemp(join(tmpdir(), 'admin-up-test-'));
    process.env.UPLOADS_DIR = upDir;
  });

  afterEach(async () => {
    if (prevUploadsDir === undefined) delete process.env.UPLOADS_DIR;
    else process.env.UPLOADS_DIR = prevUploadsDir;
    await rm(upDir, { recursive: true, force: true });
  });

  function makeServiceWithRow(row: Record<string, unknown> | undefined) {
    const { service, query } = makeService();
    query.mockResolvedValueOnce(row ? [row] : []);
    return { service, query };
  }

  it('签名 fileurl → 解析 relPath 拼绝对路径；fileName 补扩展名', async () => {
    await mkdir(join(upDir, 'ppt'), { recursive: true });
    await writeFile(join(upDir, 'ppt', 'deck.pdf'), '%PDF-1.4');
    const { service } = makeServiceWithRow({
      id: 'c1',
      filename: 'deck',
      filext: 'pdf',
      fileurl: 'http://localhost:3001/uploads/AbCdEfGhIjKlMnOpQrStUv/ppt/deck.pdf'
    });

    const file = await service.getCoursewareFile('c1');
    expect(file.absPath).toBe(join(upDir, 'ppt', 'deck.pdf'));
    expect(file.fileName).toBe('deck.pdf');
    expect(file.contentType).toBe('application/pdf');
    expect(file.bytes).toBe('%PDF-1.4'.length);
  });

  it('DB 行不存在 → 404 课件不存在', async () => {
    const { service } = makeServiceWithRow(undefined);
    await expect(service.getCoursewareFile('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('fileurl 无签名段（格式非法）→ 404 地址无效', async () => {
    const { service } = makeServiceWithRow({
      id: 'c1',
      filename: 'a',
      filext: 'pdf',
      fileurl: 'http://localhost:3001/ppt/deck.pdf'
    });
    const err = await service.getCoursewareFile('c1').catch(e => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect(err.message).toContain('地址无效');
  });

  it('relPath 穿越出 UPLOADS_DIR → 404 地址无效', async () => {
    const { service } = makeServiceWithRow({
      id: 'c1',
      filename: 'a',
      filext: 'pdf',
      // 签名段后的 relPath 携带 ../ 逃逸
      fileurl: 'http://h/uploads/AbCdEfGhIjKlMnOpQrStUv/../../../etc/passwd'
    });
    const err = await service.getCoursewareFile('c1').catch(e => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect(err.message).toContain('地址无效');
  });

  it('文件缺失 → 404 课件文件不存在（不展示空链）', async () => {
    const { service } = makeServiceWithRow({
      id: 'c1',
      filename: 'ghost',
      filext: 'pptx',
      fileurl: 'http://h/uploads/AbCdEfGhIjKlMnOpQrStUv/ppt/ghost.pptx'
    });
    const err = await service.getCoursewareFile('c1').catch(e => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect(err.message).toContain('不存在');
  });

  it('未知扩展名 → octet-stream 兜底，filename 已带扩展名不重复拼接', async () => {
    await mkdir(join(upDir, 'ppt'), { recursive: true });
    await writeFile(join(upDir, 'ppt', 'clip.bin'), 'xx');
    const { service } = makeServiceWithRow({
      id: 'c1',
      filename: 'clip.bin',
      filext: 'bin',
      fileurl: 'http://h/uploads/AbCdEfGhIjKlMnOpQrStUv/ppt/clip.bin'
    });
    const file = await service.getCoursewareFile('c1');
    expect(file.fileName).toBe('clip.bin');
    expect(file.contentType).toBe('application/octet-stream');
  });
});
