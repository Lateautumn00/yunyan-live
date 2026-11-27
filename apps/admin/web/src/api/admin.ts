/**
 * 作者：项目组 ｜ 修改时间：2026-11-27 ｜ 文件作用：admin-web API 层
 * （类型 + 端点封装；http 拦截器已解包 {code:1000,data} 信封，直接消费裸 data）。
 */
import { http } from '@/utils/http';

// ---------- 类型 ----------

export interface AdminLoginResult {
  token: string;
  expiresIn: number;
  admin: {
    id: string;
    username: string;
    email: string | null;
    role: number;
    status: string;
  };
}

export interface AdminMeResult {
  id: string;
  username: string;
  email: string | null;
  role: number;
  status: string;
  lastLoginAt: string | null;
}

export interface AdminItem {
  id: string;
  username: string;
  email: string | null;
  role: number;
  status: string;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface UserItem {
  id: string;
  username: string;
  email: string;
  role: number;
  status: string;
  bannedAt: string | null;
  bannedBy: string | null;
  createdAt: string;
  /** 会话在线状态；null = Redis 不可用（展示「暂不可用」，不得当离线） */
  online?: boolean | null;
}

export interface PagedAdmins {
  total: number;
  items: AdminItem[];
}

export interface PagedUsers {
  total: number;
  items: UserItem[];
  /** keyset 下一页游标；无 cursor 请求恒 null */
  nextCursor?: string | null;
}

// ---------- 端点 ----------

export const adminLogin = (body: { username: string; password: string }) =>
  http.request<AdminLoginResult>('post', '/admin/login', { data: body });

export const getAdminMe = () => http.request<AdminMeResult>('get', '/admin/me');

export const listAdmins = (params: { page?: number; pageSize?: number; keyword?: string }) =>
  http.request<PagedAdmins>('get', '/admin/admins', { params });

export const createAdmin = (body: {
  username: string;
  email?: string;
  password: string;
  role?: number;
}) =>
  http.request<{ code: number; msg: string; data: AdminItem }>('post', '/admin/admins', {
    data: body
  });

export const updateAdminRole = (adminId: string, role: number) =>
  http.request<{ code: number; msg: string }>('post', `/admin/admins/${adminId}/role`, {
    data: { role }
  });

export const setAdminStatus = (adminId: string, status: string) =>
  http.request<{ code: number; msg: string }>('post', `/admin/admins/${adminId}/status`, {
    data: { status }
  });

export const resetAdminPassword = (adminId: string, newPassword: string) =>
  http.request<{ code: number; msg: string }>('post', `/admin/admins/${adminId}/password`, {
    data: { newPassword }
  });

export const deleteAdmin = (adminId: string) =>
  http.request<{ code: number; msg: string }>('delete', `/admin/admins/${adminId}`);

export const changeMyPassword = (oldPassword: string, newPassword: string) =>
  http.request<AdminLoginResult>('post', '/admin/me/password', {
    data: { oldPassword, newPassword }
  });

export const listUsers = (params: {
  page?: number;
  pageSize?: number;
  keyword?: string;
  role?: number;
  status?: string;
  /** 注册时间窗（epoch ms） */
  createdFrom?: number;
  createdTo?: number;
  /** 邮箱域，如 example.com */
  emailDomain?: string;
  /** 在线状态：'1' 在线 | '0' 离线 */
  online?: string;
  /** keyset 游标 */
  cursor?: string;
}) => http.request<PagedUsers>('get', '/admin/users', { params });

/** 用户详情；reveal=1 时超管取完整邮箱并记审计（拦截器已解包，返回裸 data） */
export const getUserDetail = (userId: string, reveal?: boolean) =>
  http.request<UserItem>('get', `/admin/users/${userId}`, {
    params: reveal ? { reveal: 1 } : {}
  });

export const banUser = (userId: string, reason?: string) =>
  http.request<{ code: number; msg: string }>('post', `/admin/users/${userId}/ban`, {
    data: { reason }
  });

export const unbanUser = (userId: string) =>
  http.request<{ code: number; msg: string }>('post', `/admin/users/${userId}/unban`);

export const setUserRole = (userId: string, role: number) =>
  http.request<{ code: number; msg: string }>('post', `/admin/users/${userId}/role`, {
    data: { role }
  });

/** U6 强制下线；reason 必填（A5）。服务不可用时后端 503，前端须如实提示而非当成功 */
export const forceOffline = (userId: string, reason: string) =>
  http.request<{ code: number; msg: string; data: { hadSession: boolean } }>(
    'post',
    `/admin/users/${userId}/offline`,
    { data: { reason } }
  );

/** U2 用户详情聚合（P1a-2）；sessionOnline=null 表示 Redis 不可用（展示「暂不可用」） */
export interface UserSummary {
  roomCount: number;
  watchSessions: number;
  watchSeconds: number;
  /** 课堂在线：存在未离开的观看行（user_watch_times） */
  classroomOnline: boolean;
  checkinCount: number;
  checkinMakeupCount: number;
  /** 会话在线（Redis）；null = 不可用，不得当离线 */
  sessionOnline: boolean | null;
}

export const getUserSummary = (userId: string) =>
  http.request<UserSummary>('get', `/admin/users/${userId}/summary`);

/** U7 触发密码重置邮件（P1a-8，role 1）：邮箱未注册也返回成功（不泄露存在性） */
export const triggerResetEmail = (userId: string) =>
  http.request<{ sent: boolean }>('post', `/admin/users/${userId}/reset-email`);

// ---------- 用户导出（P1a-9：U11，后端白名单+审计在 P1a-1 已建） ----------

/** 导出任务行（对齐 ExportAdminService.listTasks 出参）；done 才可下载 */
export interface ExportTask {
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

export const createExport = (filters: {
  keyword?: string;
  role?: number;
  status?: string;
  createdFrom?: number;
  createdTo?: number;
  emailDomain?: string;
}) =>
  http.request<{ taskId: string; async: boolean; rowCount: number }>('post', '/admin/exports', {
    data: { module: 'users', filters }
  });

export const listExports = () => http.request<{ items: ExportTask[] }>('get', '/admin/exports');

/** 下载导出 CSV（带 token， responseType blob；拦截器信封不适用于二进制流） */
export const downloadExport = (taskId: string) =>
  http.request<Blob>('get', `/admin/exports/${taskId}/download`, { responseType: 'blob' });

// ---------- 批次 7c：直播间全局管理 ----------

export interface LiveRoomItem {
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

export interface RecordingItem {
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

export interface CoursewareItem {
  id: string;
  roomId: string;
  roomTitle: string;
  filename: string;
  filext: string;
  filesize: number;
  fileurl: string;
  createUserId: string;
  /** 上传人展示名（M4） */
  uploader: string;
  createdAt: string;
}

export interface PagedLiveRooms {
  total: number;
  items: LiveRoomItem[];
}

export interface PagedRecordings {
  total: number;
  items: RecordingItem[];
}

export interface PagedCoursewares {
  total: number;
  items: CoursewareItem[];
}

export interface DashboardStats {
  totalUsers: number;
  todayNewUsers: number;
  bannedUsers: number;
  totalLiveRooms: number;
  activeLiveRooms: number;
  totalRecords: number;
  totalCoursewares: number;
  todayNewRooms: number;
}

/** O1 在线总览：sessionOnline=null 表示 Redis 不可用（展示「暂不可用」，不得当 0） */
export interface OnlineOverview {
  sessionOnline: number | null;
  classroomOnline: number;
  degraded: boolean;
  basis: { sessionOnline: string; classroomOnline: string; refresh: string };
}

export const getOnlineOverview = () =>
  http.request<OnlineOverview>('get', '/admin/online/overview');

export interface AuditLogItem {
  id: string;
  occurredAt: string;
  actor: string;
  action: string;
  targetType: string;
  targetId: string;
  requestId: string;
  ip: string;
  detail: unknown;
}

export interface PagedAuditLogs {
  total: number;
  items: AuditLogItem[];
}

export const listLiveRooms = (params: {
  page?: number;
  pageSize?: number;
  keyword?: string;
  status?: number;
  type?: number;
  startTime?: string;
  endTime?: string;
}) => http.request<PagedLiveRooms>('get', '/admin/live/rooms', { params });

export const getLiveRoom = (roomId: string) =>
  http.request<LiveRoomItem>('get', `/admin/live/rooms/${roomId}`);

// ---------- 课堂详情页签（P1a-3：C3/C4/C5） ----------

/** C3 参与人行：首次入房/最后离开/当前是否在线（在线=存在未离开观看行） */
export interface RoomParticipant {
  userId: string;
  username: string;
  role: number | null;
  firstJoin: string;
  lastLeave: string | null;
  online: boolean;
}

/** C4 进出房记录行；seconds 按 §7.3（未离开计至 now） */
export interface RoomWatchRecord {
  id: string;
  userId: string;
  username: string;
  joinedAt: string;
  leftAt: string | null;
  seconds: number;
}

/** C5 观看时长汇总行 */
export interface RoomWatchSummary {
  userId: string;
  username: string;
  sessions: number;
  seconds: number;
  online: boolean;
}

export const listRoomParticipants = (
  roomId: string,
  params: { page?: number; pageSize?: number; keyword?: string }
) =>
  http.request<{ total: number; items: RoomParticipant[] }>(
    'get',
    `/admin/live/rooms/${roomId}/participants`,
    { params }
  );

export const listRoomWatchRecords = (
  roomId: string,
  params: { page?: number; pageSize?: number; keyword?: string; from?: number; to?: number }
) =>
  http.request<{ total: number; items: RoomWatchRecord[] }>(
    'get',
    `/admin/live/rooms/${roomId}/watch-records`,
    { params }
  );

export const listRoomWatchSummary = (
  roomId: string,
  params: { page?: number; pageSize?: number; sort?: 'seconds' | 'sessions' }
) =>
  http.request<{ total: number; items: RoomWatchSummary[] }>(
    'get',
    `/admin/live/rooms/${roomId}/watch-summary`,
    { params }
  );

// ---------- 课堂详情页签（P1a-4：C6/C7 签到轮次与明细） ----------

/** C6 签到轮次行；attendanceRate=null 表示应到为 0（前端显示 —） */
export interface RoomCheckinSession {
  id: string;
  teacherId: string;
  teacherName: string;
  startedAt: string;
  deadlineAt: string;
  endedAt: string | null;
  attendeeCount: number;
  attendedCount: number;
  signedCount: number;
  attendanceRate: number | null;
  makeupOpen: boolean;
}

/** C7 签到明细行：三态派生（应到名单 × 已签记录），method 0=未签 1=正常 2=补签 */
export interface RoomCheckinRecord {
  userId: string;
  username: string;
  inDenominator: boolean;
  signed: boolean;
  method: number;
  respondedAt: string | null;
}

export const listRoomCheckinSessions = (roomId: string) =>
  http.request<{ items: RoomCheckinSession[] }>(
    'get',
    `/admin/live/rooms/${roomId}/checkin-sessions`
  );

export const listRoomCheckinRecords = (
  roomId: string,
  params: { sessionId: string; page?: number; pageSize?: number; onlyMissing?: boolean }
) =>
  http.request<{ total: number; items: RoomCheckinRecord[] }>(
    'get',
    `/admin/live/rooms/${roomId}/checkin-records`,
    {
      params: {
        keyword: params.sessionId,
        page: params.page,
        pageSize: params.pageSize,
        onlyMissing: params.onlyMissing ? '1' : undefined
      }
    }
  );

// ---------- 课堂统计（P1a-5：C10） ----------

/** C10 课堂统计数据；startRate/avgDurationMinutes=null 表示分母/数据为 0（前端显示 —） */
export interface RoomStats {
  plannedRooms: number;
  startedRooms: number;
  startRate: number | null;
  /** 平均时长（分钟）：开播房间实际跨度均值 */
  avgDurationMinutes: number | null;
  /** 平均在线：5 分钟桶算术平均（无快照降级口径，页面须标注） */
  avgOnline: number;
  attendanceBuckets: { bucket: string; count: number }[];
  watchBuckets: { bucket: string; count: number }[];
}

export const getRoomStats = (params: { from?: number; to?: number; teacherId?: string }) =>
  http.request<RoomStats>('get', '/admin/live/stats', { params });

// ---------- 注册趋势（P1a-6：W2/U8 同一查询） ----------

/** 注册趋势数据；W2 主展示（工作台）、U8 下钻（用户页），仅展示层级不同 */
export interface RegistrationTrend {
  points: { bucket: string; total: number; teachers: number; students: number }[];
  roleDist: { teachers: number; students: number };
}

export const getRegistrationTrend = (params: {
  from?: number;
  to?: number;
  granularity?: 'day' | 'week';
}) => http.request<RegistrationTrend>('get', '/admin/users/registration-trend', { params });

// ---------- 课堂趋势与出勤概览（P1a-7：W4/W5） ----------

/** W4 课堂趋势点；avgDurationMinutes=null 表示该桶无时长数据 */
export interface RoomTrend {
  points: {
    bucket: string;
    startedRooms: number;
    avgDurationMinutes: number | null;
    avgOnline: number;
  }[];
}

/** W5 出勤概览；avgAttendanceRate=null 表示窗口内无有效轮次（显示 —） */
export interface AttendanceOverview {
  avgAttendanceRate: number | null;
  sessionCount: number;
  /** 分母为 0 的轮次数（不计入平均，单独展示） */
  zeroDenominator: number;
  unsignedCount: number;
}

export const getRoomTrend = (params: {
  from?: number;
  to?: number;
  granularity?: 'day' | 'week';
  teacherId?: string;
}) => http.request<RoomTrend>('get', '/admin/live/trend', { params });

export const getAttendanceOverview = (params: { from?: number; to?: number }) =>
  http.request<AttendanceOverview>('get', '/admin/attendance/overview', { params });

// ---------- 房间在线明细（P1a-10：O4） ----------

/** O4 房间在线行；口径 = user_watch_times.left_at IS NULL（课堂在线，非 Redis） */
export interface RoomOnline {
  roomId: string;
  title: string;
  onlineCount: number;
  /** 在线名单（每房最多 50 人，超出 truncated=true 且人数仍为全量） */
  members: { userId: string; username: string; joinedAt: string }[];
  truncated: boolean;
}

export const listRoomOnline = (params: { page?: number; pageSize?: number; keyword?: string }) =>
  http.request<{ total: number; items: RoomOnline[] }>('get', '/admin/live/online', { params });

export const deleteLiveRoom = (roomId: string, reason: string) =>
  http.request<{ code: number; msg: string }>('delete', `/admin/live/rooms/${roomId}`, {
    params: { reason }
  });

export const listRecordings = (params: {
  page?: number;
  pageSize?: number;
  keyword?: string;
  roomId?: string;
  /** 录制时间窗（epoch ms） */
  from?: number;
  to?: number;
}) => http.request<PagedRecordings>('get', '/admin/live/recordings', { params });

/** A5：by/deleteRecordings 均需 reason（后端必填） */
export const deleteRecordings = (by: 'room' | 'video', ids: string[], reason: string) =>
  http.request<{ code: number; msg: string; deleted: number }>(
    'post',
    '/admin/live/recordings/delete',
    { data: { by, ids, reason } }
  );

export const listCoursewares = (params: {
  page?: number;
  pageSize?: number;
  keyword?: string;
  roomId?: string;
  /** 上传时间窗（epoch ms） */
  from?: number;
  to?: number;
}) => http.request<PagedCoursewares>('get', '/admin/live/coursewares', { params });

export const deleteCourseware = (id: string, reason: string) =>
  http.request<{ code: number; msg: string }>('delete', `/admin/live/coursewares/${id}`, {
    params: { reason }
  });

// ---------- 教学资产下载/预览（P1a-12：M2 录像下载、M5 课件预览/下载） ----------

/**
 * blob 请求失败时错误体也是 Blob（HttpExceptionFilter 的 {code,msg} 被 responseType=blob 吞掉），
 * 解析出 msg 展示明确错误（如「录像正在转码，请稍后重试」「课件文件不存在」）。
 */
export async function blobErrorMessage(e: unknown): Promise<string> {
  const err = e as { response?: { data?: unknown } } | undefined;
  const data = err?.response?.data;
  if (data instanceof Blob) {
    try {
      const parsed = JSON.parse(await data.text()) as { msg?: string };
      if (parsed?.msg) return parsed.msg;
    } catch {
      // 非 JSON 错误体（如网关直连超时），走兜底文案
    }
  }
  if (data && typeof data === 'object' && 'msg' in data) {
    const msg = (data as { msg?: unknown }).msg;
    if (typeof msg === 'string' && msg) return msg;
  }
  return '请求失败，请稍后重试';
}

/** M2 录像下载（role 1,2）：mp4 字节流；缺失/转码中由后端返回明确 404 文案 */
export const downloadRecordingFile = (id: string) =>
  http.request<Blob>('get', `/admin/live/recordings/${id}/download`, {
    responseType: 'blob',
    timeout: 0
  });

/** M5 课件预览（role 1,2）：inline 输出（PDF/图片浏览器内联渲染） */
export const previewCoursewareFile = (id: string) =>
  http.request<Blob>('get', `/admin/live/coursewares/${id}/preview`, {
    responseType: 'blob',
    timeout: 0
  });

/** M5 课件下载（role 1,2）：attachment 输出 */
export const downloadCoursewareFile = (id: string) =>
  http.request<Blob>('get', `/admin/live/coursewares/${id}/download`, {
    responseType: 'blob',
    timeout: 0
  });

// ---------- 批次 7c：数据看板 / 审计日志 ----------

export const getDashboardStats = () =>
  http.request<DashboardStats>('get', '/admin/dashboard/stats');

export const listAuditLogs = (params: {
  page?: number;
  pageSize?: number;
  action?: string;
  actor?: string;
  from?: string;
  to?: string;
  /** A2：按目标类型过滤（user/room/admin/video/courseware/export/recording...） */
  targetType?: string;
  /** A2：按目标 ID 精确过滤（配合 targetType 缩小到单个对象） */
  targetId?: string;
}) => http.request<PagedAuditLogs>('get', '/admin/audit/logs', { params });
