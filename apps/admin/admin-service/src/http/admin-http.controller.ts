import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Request,
  UnauthorizedException,
  UseGuards
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import {
  AdminJwtAuthGuard,
  AdminRoles,
  AdminRolesGuard,
  AUDIT_ACTIONS,
  AUDIT_PUBLISHER,
  JWT_EXPIRES_IN_SECONDS,
  SessionService,
  ok,
  type AuditPublisher
} from '@yunyan-live/nest-shared';
import { AdminService, type AdminItem, type UserItem } from '../admin/admin.service';
import { LiveAdminService } from '../live-admin/live-admin.service';
import { JanusClient } from './janus.client';
import { LoginThrottleGuard } from './login-throttle.guard';
import {
  AdminListQueryDto,
  AdminRoleDto,
  AdminStatusDto,
  AuditLogQueryDto,
  BanUserDto,
  ChangeOwnPasswordDto,
  CreateAdminDto,
  DeleteRecordingsDto,
  LiveRoomListQueryDto,
  LoginDto,
  ResetPasswordDto,
  RoomScopedListQueryDto,
  UserListQueryDto,
  UserRoleDto
} from './dto/admin-http.dto';

interface AdminRequestUser {
  user: {
    adminId: string;
    username: string;
    role: number;
  };
  requestId?: string;
  ip?: string;
}

interface AdminRequest {
  requestId?: string;
  ip?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('admin')
export class AdminHttpController {
  constructor(
    private readonly adminService: AdminService,
    private readonly liveAdminService: LiveAdminService,
    private readonly janus: JanusClient,
    private readonly jwtService: JwtService,
    private readonly sessionService: SessionService,
    @Inject(AUDIT_PUBLISHER) private readonly audit: AuditPublisher
  ) {}

  // ---------- 登录（免鉴权，限流 5 次/60s） ----------

  @Post('login')
  @UseGuards(LoginThrottleGuard)
  async login(@Body() body: LoginDto, @Request() req: AdminRequest) {
    let result: Awaited<ReturnType<AdminService['adminLogin']>>;
    try {
      result = await this.adminService.adminLogin({
        username: body.username,
        password: body.password
      });
    } catch (err) {
      this.audit.publish({
        actor: body.username,
        action: AUDIT_ACTIONS.ADMIN_LOGIN_FAILED,
        targetType: 'admin',
        requestId: req.requestId,
        ip: req.ip,
        detail: { reason: 'rejected' }
      });
      throw this.mapLoginError(err);
    }

    const admin = result.data;
    this.audit.publish({
      actor: admin.id,
      action: AUDIT_ACTIONS.ADMIN_LOGIN_OK,
      targetType: 'admin',
      targetId: admin.id,
      requestId: req.requestId,
      ip: req.ip
    });
    return this.signAdminToken(admin);
  }

  private signAdminToken(admin: AdminItem) {
    const token = this.jwtService.sign(
      {
        sub: admin.id,
        username: admin.username,
        role: admin.role,
        aud: 'admin',
        ver: admin.token_version
      },
      { expiresIn: '7d' }
    );
    return {
      token,
      expiresIn: JWT_EXPIRES_IN_SECONDS,
      admin: {
        id: admin.id,
        username: admin.username,
        email: admin.email,
        role: admin.role,
        status: admin.status
      }
    };
  }

  /** 凭据错 → 401；账号停用 → 403（原先经网关时被吞成 500） */
  private mapLoginError(err: unknown): unknown {
    if (err instanceof RpcException) {
      const code = (err.getError() as { code?: number } | undefined)?.code;
      if (code === GrpcStatus.UNAUTHENTICATED) {
        return new UnauthorizedException('管理员账号或密码错误');
      }
      if (code === GrpcStatus.FAILED_PRECONDITION) {
        return new ForbiddenException('账号已停用');
      }
    }
    return err;
  }

  private adminViewItem(a: AdminItem) {
    return {
      id: a.id,
      username: a.username,
      email: a.email,
      role: a.role,
      status: a.status,
      lastLoginAt: a.last_login_at,
      createdAt: a.created_at
    };
  }

  // ---------- 当前管理员信息 ----------

  @Get('me')
  @UseGuards(AdminJwtAuthGuard)
  async me(@Request() req: AdminRequestUser) {
    const result = await this.adminService.getAdmin({ admin_id: req.user.adminId });
    const data = result.data;
    return this.adminViewItem(data);
  }

  // ---------- 改自己密码（任意角色；成功后返回新 token） ----------

  @Post('me/password')
  @UseGuards(AdminJwtAuthGuard)
  async changeMyPassword(@Body() body: ChangeOwnPasswordDto, @Request() req: AdminRequestUser) {
    const result = await this.adminService.changeOwnPassword({
      admin_id: req.user.adminId,
      old_password: body.oldPassword,
      new_password: body.newPassword
    });
    this.audit.publish({
      actor: req.user.adminId,
      action: AUDIT_ACTIONS.ADMIN_PASSWORD_CHANGE,
      targetType: 'admin',
      targetId: result.data.id,
      requestId: req.requestId,
      ip: req.ip
    });
    return this.signAdminToken(result.data);
  }

  // ---------- 管理员账号管理（仅超管） ----------

  @Get('admins')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1)
  async listAdmins(@Query() query: AdminListQueryDto) {
    const result = await this.adminService.listAdmins({
      page: query.page ?? 1,
      page_size: query.pageSize ?? 20,
      keyword: query.keyword ?? ''
    });
    return {
      total: result.total ?? 0,
      items: (result.items ?? []).map(a => this.adminViewItem(a))
    };
  }

  @Post('admins')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1)
  async createAdmin(@Body() body: CreateAdminDto, @Request() req: AdminRequestUser) {
    const result = await this.adminService.createAdmin(
      {
        username: body.username,
        email: body.email ?? '',
        password: body.password,
        role: body.role ?? 2
      },
      req.user.adminId
    );
    this.audit.publish({
      actor: req.user.adminId,
      action: AUDIT_ACTIONS.ADMIN_ADMIN_CREATE,
      targetType: 'admin',
      targetId: result.data?.id,
      requestId: req.requestId,
      ip: req.ip,
      detail: { username: body.username, role: body.role ?? 2 }
    });
    return ok(result.data ? this.adminViewItem(result.data) : {});
  }

  @Post('admins/:id/role')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1)
  async updateAdminRole(
    @Param('id', ParseUUIDPipe) adminId: string,
    @Body() body: AdminRoleDto,
    @Request() req: AdminRequestUser
  ) {
    const result = await this.adminService.updateAdminRole(
      { admin_id: adminId, role: body.role },
      req.user.adminId
    );
    this.audit.publish({
      actor: req.user.adminId,
      action: AUDIT_ACTIONS.ADMIN_ROLE_CHANGE,
      targetType: 'admin',
      targetId: adminId,
      requestId: req.requestId,
      ip: req.ip,
      detail: { role: body.role }
    });
    return result;
  }

  @Post('admins/:id/status')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1)
  async setAdminStatus(
    @Param('id', ParseUUIDPipe) adminId: string,
    @Body() body: AdminStatusDto,
    @Request() req: AdminRequestUser
  ) {
    const result = await this.adminService.setAdminStatus(
      { admin_id: adminId, status: body.status },
      req.user.adminId
    );
    this.audit.publish({
      actor: req.user.adminId,
      action: AUDIT_ACTIONS.ADMIN_ADMIN_STATUS_CHANGE,
      targetType: 'admin',
      targetId: adminId,
      requestId: req.requestId,
      ip: req.ip,
      detail: { status: body.status }
    });
    return result;
  }

  @Post('admins/:id/password')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1)
  async resetAdminPassword(
    @Param('id', ParseUUIDPipe) adminId: string,
    @Body() body: ResetPasswordDto,
    @Request() req: AdminRequestUser
  ) {
    const result = await this.adminService.resetAdminPassword({
      admin_id: adminId,
      new_password: body.newPassword
    });
    this.audit.publish({
      actor: req.user.adminId,
      action: AUDIT_ACTIONS.ADMIN_PASSWORD_RESET,
      targetType: 'admin',
      targetId: adminId,
      requestId: req.requestId,
      ip: req.ip,
      detail: { byAdmin: true }
    });
    return result;
  }

  @Delete('admins/:id')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1)
  async deleteAdmin(@Param('id', ParseUUIDPipe) adminId: string, @Request() req: AdminRequestUser) {
    const target = await this.adminService.deleteAdmin({ admin_id: adminId }, req.user.adminId);
    this.audit.publish({
      actor: req.user.adminId,
      action: AUDIT_ACTIONS.ADMIN_ADMIN_DELETE,
      targetType: 'admin',
      targetId: adminId,
      requestId: req.requestId,
      ip: req.ip,
      detail: { username: target.username, role: target.role, byAdmin: true }
    });
    return ok({});
  }

  // ---------- 用户管理（读：超管/运营；写：仅超管） ----------

  @Get('users')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1, 2)
  async listUsers(@Query() query: UserListQueryDto) {
    const result = await this.adminService.listUsers({
      page: query.page ?? 1,
      page_size: query.pageSize ?? 20,
      keyword: query.keyword ?? '',
      role: query.role ?? -1,
      status: query.status ?? ''
    });
    return {
      total: result.total ?? 0,
      items: (result.items ?? []).map((u: UserItem) => ({
        id: u.id,
        username: u.username,
        email: u.email,
        role: u.role,
        status: u.status,
        bannedAt: u.banned_at,
        bannedBy: u.banned_by,
        createdAt: u.created_at
      }))
    };
  }

  @Get('users/:id')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1, 2)
  async getUser(@Param('id', ParseUUIDPipe) userId: string) {
    const result = await this.adminService.getUser({ user_id: userId });
    const u = result.data;
    return {
      id: u.id,
      username: u.username,
      email: u.email,
      role: u.role,
      status: u.status,
      bannedAt: u.banned_at,
      bannedBy: u.banned_by,
      createdAt: u.created_at
    };
  }

  @Post('users/:id/ban')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1)
  async banUser(
    @Param('id', ParseUUIDPipe) userId: string,
    @Body() body: BanUserDto,
    @Request() req: AdminRequestUser
  ) {
    const reason = body.reason ?? 'admin.ban';
    const result = await this.adminService.banUser({ user_id: userId, reason }, req.user.adminId);
    await this.sessionService.revokeAllSessions(userId);
    this.audit.publish({
      actor: req.user.adminId,
      action: AUDIT_ACTIONS.ADMIN_BAN_USER,
      targetType: 'user',
      targetId: userId,
      requestId: req.requestId,
      ip: req.ip,
      detail: { reason }
    });
    return result;
  }

  @Post('users/:id/unban')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1)
  async unbanUser(@Param('id', ParseUUIDPipe) userId: string, @Request() req: AdminRequestUser) {
    const result = await this.adminService.unbanUser({ user_id: userId }, req.user.adminId);
    this.audit.publish({
      actor: req.user.adminId,
      action: AUDIT_ACTIONS.ADMIN_UNBAN_USER,
      targetType: 'user',
      targetId: userId,
      requestId: req.requestId,
      ip: req.ip
    });
    return result;
  }

  @Post('users/:id/role')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1)
  async setUserRole(
    @Param('id', ParseUUIDPipe) userId: string,
    @Body() body: UserRoleDto,
    @Request() req: AdminRequestUser
  ) {
    const result = await this.adminService.setUserRole(
      { user_id: userId, role: body.role },
      req.user.adminId
    );
    this.audit.publish({
      actor: req.user.adminId,
      action: AUDIT_ACTIONS.ADMIN_ROLE_CHANGE,
      targetType: 'user',
      targetId: userId,
      requestId: req.requestId,
      ip: req.ip,
      detail: { role: body.role }
    });
    return result;
  }

  // ---------- 直播间全局管理 ----------

  @Get('live/rooms')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1, 2)
  async listLiveRooms(@Query() query: LiveRoomListQueryDto) {
    const result = await this.adminService.listLiveRooms({
      page: query.page ?? 1,
      page_size: query.pageSize ?? 20,
      keyword: query.keyword ?? '',
      status: query.status ?? 0,
      type: query.type ?? -1,
      start_time_ms: query.startTime ?? '',
      end_time_ms: query.endTime ?? ''
    });
    return {
      total: result.total ?? 0,
      items: result.items ?? []
    };
  }

  @Get('live/rooms/:roomId')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1, 2)
  async getLiveRoom(@Param('roomId') roomId: string) {
    const result = await this.adminService.getLiveRoom({ room_id: roomId });
    return result.data;
  }

  @Delete('live/rooms/:roomId')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1)
  async deleteLiveRoom(@Param('roomId') roomId: string, @Request() req: AdminRequestUser) {
    await this.janus.destroyRoom(roomId);
    await this.liveAdminService.deleteRoom(roomId);
    this.audit.publish({
      actor: req.user.adminId,
      action: AUDIT_ACTIONS.DELETE_LIVE,
      targetType: 'room',
      targetId: roomId,
      requestId: req.requestId,
      ip: req.ip,
      detail: { byAdmin: true }
    });
    return ok({});
  }

  @Get('live/recordings')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1, 2)
  async listRecordings(@Query() query: RoomScopedListQueryDto) {
    const result = await this.adminService.listRecordings({
      page: query.page ?? 1,
      page_size: query.pageSize ?? 20,
      keyword: query.keyword ?? '',
      room_id: query.roomId ?? ''
    });
    return {
      total: result.total ?? 0,
      items: result.items ?? []
    };
  }

  /**
   * 批量删除录像：`by=room` 按房间删、`by=video` 按录像 id 删。
   * 审计动作区分 video.delete_rooms / video.delete_ids（沿用 S12 既有枚举）。
   */
  @Post('live/recordings/delete')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1)
  async deleteRecordings(@Body() body: DeleteRecordingsDto, @Request() req: AdminRequestUser) {
    const ids = body.ids.filter(Boolean);
    if (ids.length === 0) return ok({ deleted: 0 });
    const invalid =
      body.by === 'video' ? ids.find(id => !UUID_RE.test(id)) : ids.find(id => id.length > 50);
    if (invalid) throw new BadRequestException(`非法 id: ${invalid}`);
    if (body.by === 'video') {
      await this.liveAdminService.deleteVideosByIds(ids);
      this.audit.publish({
        actor: req.user.adminId,
        action: AUDIT_ACTIONS.DELETE_VIDEO_IDS,
        targetType: 'video',
        targetId: ids.join(','),
        requestId: req.requestId,
        ip: req.ip,
        detail: { byAdmin: true, count: ids.length }
      });
    } else {
      await this.liveAdminService.deleteVideosByRoomIds(ids);
      this.audit.publish({
        actor: req.user.adminId,
        action: AUDIT_ACTIONS.DELETE_VIDEO_ROOMS,
        targetType: 'room',
        targetId: ids.join(','),
        requestId: req.requestId,
        ip: req.ip,
        detail: { byAdmin: true, count: ids.length }
      });
    }
    return ok({ deleted: ids.length });
  }

  @Get('live/coursewares')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1, 2)
  async listCoursewares(@Query() query: RoomScopedListQueryDto) {
    const result = await this.adminService.listCoursewares({
      page: query.page ?? 1,
      page_size: query.pageSize ?? 20,
      keyword: query.keyword ?? '',
      room_id: query.roomId ?? ''
    });
    return {
      total: result.total ?? 0,
      items: result.items ?? []
    };
  }

  @Delete('live/coursewares/:id')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1)
  async deleteCourseware(@Param('id', ParseUUIDPipe) id: string, @Request() req: AdminRequestUser) {
    await this.liveAdminService.deleteCourseware(id);
    this.audit.publish({
      actor: req.user.adminId,
      action: AUDIT_ACTIONS.DELETE_COURSEWARE,
      targetType: 'courseware',
      targetId: id,
      requestId: req.requestId,
      ip: req.ip,
      detail: { byAdmin: true }
    });
    return ok({});
  }

  // ---------- 数据看板 / 审计日志（只读） ----------

  @Get('dashboard/stats')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1, 2)
  async dashboardStats() {
    const result = await this.adminService.getDashboardStats();
    return result.data;
  }

  @Get('audit/logs')
  @UseGuards(AdminJwtAuthGuard, AdminRolesGuard)
  @AdminRoles(1, 2)
  async listAuditLogs(@Query() query: AuditLogQueryDto) {
    const result = await this.adminService.listAuditLogs({
      page: query.page ?? 1,
      page_size: query.pageSize ?? 50,
      action: query.action ?? '',
      actor: query.actor ?? '',
      from_ms: query.from !== undefined ? String(query.from) : '',
      to_ms: query.to !== undefined ? String(query.to) : ''
    });
    return {
      total: result.total ?? 0,
      items: (result.items ?? []).map(row => {
        let detail: unknown = null;
        if (row.detail) {
          try {
            detail = JSON.parse(row.detail);
          } catch {
            detail = row.detail;
          }
        }
        return {
          id: row.id,
          occurredAt: row.occurredAt,
          actor: row.actor,
          action: row.action,
          targetType: row.targetType,
          targetId: row.targetId,
          requestId: row.requestId,
          ip: row.ip,
          detail
        };
      })
    };
  }
}
