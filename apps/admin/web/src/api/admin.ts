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

/** 用户详情；reveal=1 时超管取完整邮箱并记审计 */
export const getUserDetail = (userId: string, reveal?: boolean) =>
  http.request<{ code: number; msg: string; data: UserItem }>('get', `/admin/users/${userId}`, {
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
}) => http.request<PagedAuditLogs>('get', '/admin/audit/logs', { params });
