/**
 * 作者：项目组 ｜ 修改时间：2026-11-27 ｜ 文件作用：admin 管理面服务门面
 * （聚合各子服务：admins/users/live/dashboard/audit/export，信封类型在此收口）。
 */
import { Injectable } from '@nestjs/common';
import { status } from '@grpc/grpc-js';
import { grpcError, ok } from '@yunyan-live/nest-shared';
import { AdminsService } from './admins.service';
import { UsersAdminService } from '../users-admin/users-admin.service';
import {
  LiveAdminService,
  type CheckinRecordRow,
  type CheckinSessionRow,
  type CoursewareRow,
  type LiveRoomRow,
  type ParticipantRow,
  type RecordingRow,
  type RoomOnlineRow,
  type RoomStatsData,
  type WatchRecordRow,
  type WatchSummaryRow
} from '../live-admin/live-admin.service';
import {
  DashboardAdminService,
  type DashboardStatsRow
} from '../dashboard-admin/dashboard-admin.service';
import { AuditAdminService, type AuditLogRow } from '../audit-admin/audit-admin.service';

// ---------- gRPC 信封类型（export 供 controller 标注返回类型，声明文件生成需要） ----------

export interface AdminItem {
  id: string;
  username: string;
  email: string;
  role: number;
  status: string;
  last_login_at: string | null;
  created_at: string;
  token_version: number;
}

export interface UserItem {
  id: string;
  username: string;
  email: string;
  role: number;
  created_at: string;
  status: string;
  banned_at: string | null;
  banned_by: string | null;
}

export interface AdminLoginResult {
  code: string;
  msg: string;
  access_token: string;
  expires_in: number;
  /** 与 HTTP 层 AdminData 结构对齐 */
  data: AdminItem;
}

export interface AdminGetResult {
  code: string;
  msg: string;
  data: AdminItem;
}

export interface AdminListResult {
  code: string;
  msg: string;
  total: number;
  items: AdminItem[];
}

export interface UserGetResult {
  code: string;
  msg: string;
  data: UserItem;
}

/** U2 用户详情聚合数据（P1a-2） */
export interface UserSummaryData {
  /** 名下未删除直播间数（教师开课数） */
  roomCount: number;
  /** 观看场次（user_watch_times 行数） */
  watchSessions: number;
  /** 累计观看秒数（§7.3：Σ(left_at - joined_at)，未离开计至 now） */
  watchSeconds: number;
  /** 当前是否在课堂中（存在 left_at IS NULL 行） */
  classroomOnline: boolean;
  /** 签到总次数 */
  checkinCount: number;
  /** 其中补签次数（method = 2） */
  checkinMakeupCount: number;
}

export interface UserSummaryResult {
  code: string;
  msg: string;
  data: UserSummaryData;
}

export interface UserListResult {
  code: string;
  msg: string;
  total: number;
  items: UserItem[];
  /** U1 keyset 下一页游标；非 keyset 请求恒 null */
  nextCursor?: string | null;
}

export interface CommonResult {
  code: string;
  msg: string;
}

// ---------- 批次 7c：全局管理面信封 ----------

export interface LiveRoomListResult {
  code: string;
  msg: string;
  total: number;
  items: LiveRoomRow[];
}

export interface LiveRoomGetResult {
  code: string;
  msg: string;
  data: LiveRoomRow;
}

export interface RecordingListResult {
  code: string;
  msg: string;
  total: number;
  items: RecordingRow[];
}

export interface CoursewareListResult {
  code: string;
  msg: string;
  total: number;
  items: CoursewareRow[];
}

/** C3 参与人列表信封（P1a-3） */
export interface ParticipantListResult {
  code: string;
  msg: string;
  total: number;
  items: ParticipantRow[];
}

/** C4 进出房记录信封（P1a-3） */
export interface WatchRecordListResult {
  code: string;
  msg: string;
  total: number;
  items: WatchRecordRow[];
}

/** C5 观看时长汇总信封（P1a-3） */
export interface WatchSummaryListResult {
  code: string;
  msg: string;
  total: number;
  items: WatchSummaryRow[];
}

/** C6 签到轮次信封（P1a-4）：轮次数量按房间规模，不分页 */
export interface CheckinSessionListResult {
  code: string;
  msg: string;
  items: CheckinSessionRow[];
}

/** C7 签到明细信封（P1a-4） */
export interface CheckinRecordListResult {
  code: string;
  msg: string;
  total: number;
  items: CheckinRecordRow[];
}

/** C10 课堂统计信封（P1a-5） */
export interface RoomStatsResult {
  code: string;
  msg: string;
  data: RoomStatsData;
}

/** W2/U8 注册趋势信封（P1a-6） */
export interface RegistrationTrendResult {
  code: string;
  msg: string;
  data: {
    points: { bucket: string; total: number; teachers: number; students: number }[];
    roleDist: { teachers: number; students: number };
  };
}

/** W4 课堂趋势信封（P1a-7） */
export interface RoomTrendResult {
  code: string;
  msg: string;
  data: {
    points: {
      bucket: string;
      startedRooms: number;
      avgDurationMinutes: number | null;
      avgOnline: number;
    }[];
  };
}

/** W5 出勤概览信封（P1a-7） */
export interface AttendanceOverviewResult {
  code: string;
  msg: string;
  data: {
    avgAttendanceRate: number | null;
    sessionCount: number;
    zeroDenominator: number;
    unsignedCount: number;
  };
}

/** O4 房间在线明细信封（P1a-10） */
export interface RoomOnlineListResult {
  code: string;
  msg: string;
  total: number;
  items: RoomOnlineRow[];
}

export interface DashboardStatsResult {
  code: string;
  msg: string;
  data: DashboardStatsRow;
}

export interface AuditLogListResult {
  code: string;
  msg: string;
  total: number;
  items: AuditLogRow[];
}

@Injectable()
export class AdminService {
  constructor(
    private adminsService: AdminsService,
    private usersAdminService: UsersAdminService,
    private liveAdminService: LiveAdminService,
    private dashboardAdminService: DashboardAdminService,
    private auditAdminService: AuditAdminService
  ) {}

  // 登录成功后吊销旧会话（7b 扩展点；此处 7a 先不接 Redis，留接口）

  private toAdminItem(a: {
    id: string;
    username: string;
    email: string | null;
    role: number;
    status: string;
    lastLoginAt: Date | null;
    createdAt: Date;
    tokenVersion: number;
  }): AdminItem {
    return {
      id: a.id,
      username: a.username,
      email: a.email ?? '',
      role: a.role,
      status: a.status,
      last_login_at: a.lastLoginAt ? a.lastLoginAt.toISOString() : null,
      created_at: a.createdAt.toISOString(),
      token_version: a.tokenVersion
    };
  }

  private toUserItem(u: {
    id: string;
    username: string;
    email: string;
    role: number;
    createdAt: Date;
    bannedAt: Date | null;
    bannedBy: string | null;
  }): UserItem {
    return {
      id: u.id,
      username: u.username,
      email: u.email,
      role: u.role,
      created_at: u.createdAt.toISOString(),
      status: u.bannedAt ? 'banned' : 'active',
      banned_at: u.bannedAt ? u.bannedAt.toISOString() : null,
      banned_by: u.bannedBy
    };
  }

  /** 管理员登录：校验 admins 表（scrypt）；JWT 由 HTTP 控制器在本进程签发（audience=admin）。 */
  async adminLogin(data: { username: string; password: string }): Promise<AdminLoginResult> {
    const admin = await this.adminsService.verifyCredentials(data.username, data.password);
    if (!admin) throw grpcError(status.UNAUTHENTICATED, '管理员账号或密码错误');
    if (admin.status !== 'active') throw grpcError(status.FAILED_PRECONDITION, '账号已停用');
    await this.adminsService.touchLastLogin(admin.id);
    // 保持既有信封形状（管理员信息在 data 里，顶层只放 access_token / expires_in）；
    // token 由控制器填充，服务层不感知 JWT。
    const result = ok({
      access_token: '',
      expires_in: 0,
      data: this.toAdminItem(admin)
    });
    return result as unknown as AdminLoginResult;
  }

  async getAdmin(data: { admin_id: string }): Promise<AdminGetResult> {
    const admin = await this.adminsService.findById(data.admin_id);
    if (!admin) throw grpcError(status.NOT_FOUND, 'admin not found');
    return ok({ data: this.toAdminItem(admin) }) as unknown as AdminGetResult;
  }

  async listAdmins(data: {
    page: number;
    page_size: number;
    keyword: string;
  }): Promise<AdminListResult> {
    const { total, items } = await this.adminsService.list({
      page: data.page || 1,
      pageSize: data.page_size || 20,
      keyword: data.keyword || undefined
    });
    return ok({ total, items: items.map(a => this.toAdminItem(a)) }) as unknown as AdminListResult;
  }

  async createAdmin(
    data: { username: string; email: string; password: string; role: number },
    _actorId: string
  ): Promise<AdminGetResult> {
    try {
      const admin = await this.adminsService.create({
        username: data.username,
        email: data.email || undefined,
        password: data.password,
        role: data.role || 1
      });
      // S12 审计动作 admin.admin_create（7b 接审计）
      return ok({ data: this.toAdminItem(admin) }) as unknown as AdminGetResult;
    } catch (err) {
      if (err instanceof Error && err.message === 'admin username already exists') {
        throw grpcError(status.ALREADY_EXISTS, 'username already exists');
      }
      throw err;
    }
  }

  async updateAdminRole(
    data: { admin_id: string; role: number },
    _actorId: string
  ): Promise<CommonResult> {
    if (data.role !== 1 && data.role !== 2) {
      throw grpcError(status.INVALID_ARGUMENT, 'role must be 1 or 2');
    }
    const target = await this.adminsService.findById(data.admin_id);
    if (!target) throw grpcError(status.NOT_FOUND, 'admin not found');
    await this.adminsService.updateRole(data.admin_id, data.role);
    return ok({}) as unknown as CommonResult;
  }

  async setAdminStatus(
    data: { admin_id: string; status: string },
    _actorId: string
  ): Promise<CommonResult> {
    if (data.status !== 'active' && data.status !== 'disabled') {
      throw grpcError(status.INVALID_ARGUMENT, "status must be 'active' or 'disabled'");
    }
    const target = await this.adminsService.findById(data.admin_id);
    if (!target) throw grpcError(status.NOT_FOUND, 'admin not found');
    await this.adminsService.setStatus(data.admin_id, data.status);
    return ok({}) as unknown as CommonResult;
  }

  async changeOwnPassword(data: {
    admin_id: string;
    old_password: string;
    new_password: string;
  }): Promise<AdminGetResult> {
    const target = await this.adminsService.findById(data.admin_id);
    if (!target) throw grpcError(status.NOT_FOUND, 'admin not found');
    const changed = await this.adminsService.changePassword(
      data.admin_id,
      data.old_password,
      data.new_password
    );
    if (!changed) throw grpcError(status.INVALID_ARGUMENT, '旧密码错误');
    const admin = await this.adminsService.findById(data.admin_id);
    if (!admin) throw grpcError(status.NOT_FOUND, 'admin not found');
    return ok({ data: this.toAdminItem(admin) }) as unknown as AdminGetResult;
  }

  async resetAdminPassword(data: {
    admin_id: string;
    new_password: string;
  }): Promise<CommonResult> {
    const target = await this.adminsService.findById(data.admin_id);
    if (!target) throw grpcError(status.NOT_FOUND, 'admin not found');
    if (target.role === 1) {
      throw grpcError(status.PERMISSION_DENIED, '不能重置其他超级管理员密码');
    }
    await this.adminsService.resetPassword(data.admin_id, data.new_password);
    return ok({}) as unknown as CommonResult;
  }

  async deleteAdmin(
    data: { admin_id: string },
    actorId: string
  ): Promise<{ username: string; role: number }> {
    const target = await this.adminsService.findById(data.admin_id);
    if (!target) throw grpcError(status.NOT_FOUND, 'admin not found');
    const result = await this.adminsService.removeGuarded(data.admin_id, actorId);
    if (result === 'self') throw grpcError(status.INVALID_ARGUMENT, '不能删除自己的账号');
    if (result === 'not_found') throw grpcError(status.NOT_FOUND, 'admin not found');
    if (result === 'last_superadmin') {
      throw grpcError(status.FAILED_PRECONDITION, '不能删除最后一个启用的超级管理员');
    }
    return { username: target.username, role: target.role };
  }

  async listUsers(data: {
    page: number;
    page_size: number;
    keyword: string;
    role: number;
    status: string;
    createdFrom?: number;
    createdTo?: number;
    emailDomain?: string;
    online?: string; // '1' 在线 | '0' 离线 | undefined 不筛
    onlineGuids?: string[]; // 当前会话在线 guid 全集（controller 从 Redis 解析）
    cursor?: string;
  }): Promise<UserListResult> {
    const { total, items, nextCursor } = await this.usersAdminService.list({
      page: data.page || 1,
      pageSize: data.page_size || 20,
      keyword: data.keyword || undefined,
      role: data.role || -1,
      status: data.status || undefined,
      createdFrom: data.createdFrom,
      createdTo: data.createdTo,
      emailDomain: data.emailDomain,
      online: data.online,
      onlineGuids: data.onlineGuids,
      cursor: data.cursor
    });
    return ok({
      total,
      items: items.map(u => this.toUserItem(u)),
      nextCursor
    }) as unknown as UserListResult;
  }

  /** U11 导出取数（admin-console P1a-1）：按筛选返回全量用户（不分页，白名单/脱敏由 controller 裁决）。 */
  async listUsersForExport(filters: {
    keyword?: string;
    role?: number;
    status?: string;
    createdFrom?: number;
    createdTo?: number;
    emailDomain?: string;
  }): Promise<UserItem[]> {
    const users = await this.usersAdminService.listForExport(filters);
    return users.map(u => this.toUserItem(u));
  }

  /** W2/U8 注册趋势（P1a-6，同一查询）：日/周分桶 + 窗口内角色分布 */
  async registrationTrend(data: {
    from_ms: number;
    to_ms: number;
    granularity: string;
  }): Promise<RegistrationTrendResult> {
    const result = await this.usersAdminService.registrationTrend({
      fromMs: data.from_ms,
      toMs: data.to_ms,
      granularity: data.granularity === 'week' ? 'week' : 'day'
    });
    return ok({ data: result }) as unknown as RegistrationTrendResult;
  }

  /** W4 课堂趋势（P1a-7）：分桶开播数/平均时长/平均在线，granularity 白名单在 service 收口 */
  async getRoomTrend(data: {
    from_ms: number;
    to_ms: number;
    granularity: string;
    teacher_id?: string;
  }): Promise<RoomTrendResult> {
    const result = await this.liveAdminService.getRoomTrend({
      fromMs: data.from_ms,
      toMs: data.to_ms,
      granularity: data.granularity === 'week' ? 'week' : 'day',
      teacherId: data.teacher_id || undefined
    });
    return ok({ data: result }) as unknown as RoomTrendResult;
  }

  /** W5 出勤概览（P1a-7）：平均出勤率/轮次/未签人数 */
  async getAttendanceOverview(data: {
    from_ms: number;
    to_ms: number;
  }): Promise<AttendanceOverviewResult> {
    const result = await this.liveAdminService.getAttendanceOverview({
      fromMs: data.from_ms,
      toMs: data.to_ms
    });
    return ok({ data: result }) as unknown as AttendanceOverviewResult;
  }

  /** O4 房间在线明细（P1a-10）：课堂在线（left_at IS NULL）按房间聚合 */
  async listRoomOnline(data: {
    page: number;
    page_size: number;
    keyword: string;
  }): Promise<RoomOnlineListResult> {
    const { total, items } = await this.liveAdminService.listRoomOnline({
      page: data.page || 1,
      pageSize: data.page_size || 20,
      keyword: data.keyword || undefined
    });
    return ok({ total, items }) as unknown as RoomOnlineListResult;
  }

  async getUser(data: { user_id: string }): Promise<UserGetResult> {
    const user = await this.usersAdminService.findById(data.user_id);
    if (!user) throw grpcError(status.NOT_FOUND, 'user not found');
    return ok({ data: this.toUserItem(user) }) as unknown as UserGetResult;
  }

  /** U2 用户详情聚合（P1a-2）：先验用户存在（404），再取房间/观看/签到汇总。 */
  async getUserSummary(data: { user_id: string }): Promise<UserSummaryResult> {
    const user = await this.usersAdminService.findById(data.user_id);
    if (!user) throw grpcError(status.NOT_FOUND, 'user not found');
    const summary = await this.usersAdminService.getUserSummary(data.user_id);
    return ok({ data: summary }) as unknown as UserSummaryResult;
  }

  async banUser(data: { user_id: string; reason: string }, actorId: string): Promise<CommonResult> {
    const actor = actorId;
    const target = await this.usersAdminService.findById(data.user_id);
    if (!target) throw grpcError(status.NOT_FOUND, 'user not found');
    await this.usersAdminService.banUser(data.user_id, actor);
    // 封禁三语义：禁登录（auth-service 登录前查 banned_at）/ 踢会话（HTTP 控制器调用
    // SessionService.revokeAllSessions）/ 进行中直播不中断。
    // S12 审计动作 admin.ban_user（detail 含 reason，走白名单脱敏）
    return ok({}) as unknown as CommonResult;
  }

  async unbanUser(data: { user_id: string }, _actorId: string): Promise<CommonResult> {
    const target = await this.usersAdminService.findById(data.user_id);
    if (!target) throw grpcError(status.NOT_FOUND, 'user not found');
    await this.usersAdminService.unbanUser(data.user_id);
    return ok({}) as unknown as CommonResult;
  }

  async setUserRole(
    data: { user_id: string; role: number },
    _actorId: string
  ): Promise<CommonResult> {
    if (data.role !== 1 && data.role !== 2) {
      throw grpcError(status.INVALID_ARGUMENT, 'role must be 1 or 2');
    }
    const target = await this.usersAdminService.findById(data.user_id);
    if (!target) throw grpcError(status.NOT_FOUND, 'user not found');
    await this.usersAdminService.setRole(data.user_id, data.role);
    // S12 审计动作 admin.role_change
    return ok({}) as unknown as CommonResult;
  }

  // ---------- 批次 7c：全局管理面（只读；删除动作走 live-service） ----------

  async listLiveRooms(data: {
    page: number;
    page_size: number;
    keyword: string;
    status: number;
    type: number;
    start_time_ms: string;
    end_time_ms: string;
  }): Promise<LiveRoomListResult> {
    const { total, items } = await this.liveAdminService.listLiveRooms({
      page: data.page || 1,
      pageSize: data.page_size || 20,
      keyword: data.keyword || undefined,
      status: data.status || 0,
      type: data.type ?? -1,
      startTimeMs: data.start_time_ms || undefined,
      endTimeMs: data.end_time_ms || undefined
    });
    return ok({ total, items }) as unknown as LiveRoomListResult;
  }

  async getLiveRoom(data: { room_id: string }): Promise<LiveRoomGetResult> {
    const room = await this.liveAdminService.getLiveRoom(data.room_id);
    if (!room) throw grpcError(status.NOT_FOUND, 'room not found');
    return ok({ data: room }) as unknown as LiveRoomGetResult;
  }

  async listRecordings(data: {
    page: number;
    page_size: number;
    keyword: string;
    room_id: string;
    from_ms?: number;
    to_ms?: number;
  }): Promise<RecordingListResult> {
    const { total, items } = await this.liveAdminService.listRecordings({
      page: data.page || 1,
      pageSize: data.page_size || 20,
      keyword: data.keyword || undefined,
      roomId: data.room_id || undefined,
      fromMs: data.from_ms,
      toMs: data.to_ms
    });
    return ok({ total, items }) as unknown as RecordingListResult;
  }

  async listCoursewares(data: {
    page: number;
    page_size: number;
    keyword: string;
    room_id: string;
    from_ms?: number;
    to_ms?: number;
  }): Promise<CoursewareListResult> {
    const { total, items } = await this.liveAdminService.listCoursewares({
      page: data.page || 1,
      pageSize: data.page_size || 20,
      keyword: data.keyword || undefined,
      roomId: data.room_id || undefined,
      fromMs: data.from_ms,
      toMs: data.to_ms
    });
    return ok({ total, items }) as unknown as CoursewareListResult;
  }

  /** C3 参与人页签（P1a-3） */
  async listRoomParticipants(data: {
    room_id: string;
    page: number;
    page_size: number;
    keyword: string;
  }): Promise<ParticipantListResult> {
    const { total, items } = await this.liveAdminService.listParticipants(data.room_id, {
      page: data.page || 1,
      pageSize: data.page_size || 20,
      keyword: data.keyword || undefined
    });
    return ok({ total, items }) as unknown as ParticipantListResult;
  }

  /** C4 进出房记录页签（P1a-3） */
  async listRoomWatchRecords(data: {
    room_id: string;
    page: number;
    page_size: number;
    keyword: string;
    from_ms?: number;
    to_ms?: number;
  }): Promise<WatchRecordListResult> {
    const { total, items } = await this.liveAdminService.listWatchRecords(data.room_id, {
      page: data.page || 1,
      pageSize: data.page_size || 20,
      keyword: data.keyword || undefined,
      fromMs: data.from_ms,
      toMs: data.to_ms
    });
    return ok({ total, items }) as unknown as WatchRecordListResult;
  }

  /** C5 观看时长汇总页签（P1a-3）；sort 白名单在 service 收口 */
  async listRoomWatchSummary(data: {
    room_id: string;
    page: number;
    page_size: number;
    sort: string;
  }): Promise<WatchSummaryListResult> {
    const { total, items } = await this.liveAdminService.listWatchSummary(data.room_id, {
      page: data.page || 1,
      pageSize: data.page_size || 20,
      sort: data.sort
    });
    return ok({ total, items }) as unknown as WatchSummaryListResult;
  }

  /** C6 签到轮次页签（P1a-4）：轮次全量（房间规模，不分页） */
  async listRoomCheckinSessions(data: { room_id: string }): Promise<CheckinSessionListResult> {
    const items = await this.liveAdminService.listCheckinSessions(data.room_id);
    return ok({ items }) as unknown as CheckinSessionListResult;
  }

  /** C7 签到明细页签（P1a-4）：按轮次分页，onlyMissing=仅未签 */
  async listRoomCheckinRecords(data: {
    session_id: string;
    page: number;
    page_size: number;
    only_missing: boolean;
  }): Promise<CheckinRecordListResult> {
    const { total, items } = await this.liveAdminService.listCheckinRecords(data.session_id, {
      page: data.page || 1,
      pageSize: data.page_size || 20,
      onlyMissing: data.only_missing
    });
    return ok({ total, items }) as unknown as CheckinRecordListResult;
  }

  /** C10 课堂统计（P1a-5）：窗口 + 可选教师筛选 */
  async getRoomStats(data: {
    from_ms: number;
    to_ms: number;
    teacher_id?: string;
  }): Promise<RoomStatsResult> {
    const stats = await this.liveAdminService.getRoomStats({
      fromMs: data.from_ms,
      toMs: data.to_ms,
      teacherId: data.teacher_id || undefined
    });
    return ok({ data: stats }) as unknown as RoomStatsResult;
  }

  async getDashboardStats(): Promise<DashboardStatsResult> {
    const data = await this.dashboardAdminService.stats();
    return ok({ data }) as unknown as DashboardStatsResult;
  }

  async listAuditLogs(data: {
    page: number;
    page_size: number;
    action: string;
    actor: string;
    from_ms: string;
    to_ms: string;
    /** A2：按目标类型/ID 过滤 */
    target_type?: string;
    target_id?: string;
  }): Promise<AuditLogListResult> {
    const { total, items } = await this.auditAdminService.list({
      page: data.page || 1,
      pageSize: data.page_size || 50,
      action: data.action || undefined,
      actor: data.actor || undefined,
      fromMs: data.from_ms || undefined,
      toMs: data.to_ms || undefined,
      targetType: data.target_type || undefined,
      targetId: data.target_id || undefined
    });
    return ok({ total, items }) as unknown as AuditLogListResult;
  }
}
