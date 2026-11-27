import { Injectable, Inject, OnModuleInit } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ClientGrpc } from '@nestjs/microservices';
import { firstValueFrom, Observable } from 'rxjs';
import * as bcrypt from 'bcryptjs';
import { status } from '@grpc/grpc-js';
import {
  ChangePasswordDto,
  grpcError,
  JWT_EXPIRES_IN_SECONDS,
  LoginDto,
  ok,
  RegisterDto,
  ResetPasswordDto
} from '@yunyan-live/nest-shared';
import { UsersService } from '../users/users.service';
import { decryptPassword } from './password-crypto';

interface MailServiceClient {
  verifyCode(data: {
    email: string;
    code: string;
  }): Observable<{ code: string; msg: string; valid: boolean }>;
  /** U7：发送验证码邮件（admin 后台触发的密码重置邮件复用此流程） */
  sendCode(data: { email: string }): Observable<{ code: string; msg: string }>;
}

@Injectable()
export class AuthService implements OnModuleInit {
  private mailService: MailServiceClient;

  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
    @Inject('MAIL_GRPC') private mailClient: ClientGrpc
  ) {}

  onModuleInit() {
    this.mailService = this.mailClient.getService<MailServiceClient>('MailService');
  }

  async login(dto: LoginDto) {
    const password = decryptPassword(dto.password);
    const user = await this.usersService.findByEmail(dto.email);
    if (!user) throw grpcError(status.NOT_FOUND, '用户不存在');

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) throw grpcError(status.UNAUTHENTICATED, '密码错误');

    // 批次 7b/7c：封禁语义①「禁登录」——banned_at 非空即拒（0008 迁移列）。
    // 放在密码校验之后，避免向非账号持有人泄露封禁状态。
    if (user.bannedAt) throw grpcError(status.PERMISSION_DENIED, '账号已被封禁');

    const token = this.jwtService.sign({ sub: user.id, email: user.email, role: user.role });
    return ok({
      access_token: token,
      expires_in: JWT_EXPIRES_IN_SECONDS,
      guid: user.id,
      role: user.role
    });
  }

  async register(dto: RegisterDto) {
    const password = decryptPassword(dto.password);
    const emailExists = await this.usersService.findByEmail(dto.email);
    if (emailExists) throw grpcError(status.ALREADY_EXISTS, '邮箱已存在');

    const result = await firstValueFrom<{ valid: boolean }>(
      this.mailService.verifyCode({ email: dto.email, code: dto.code })
    );
    if (!result.valid) throw grpcError(status.INVALID_ARGUMENT, '验证码无效或已过期');

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await this.usersService.create({
      username: dto.userName,
      email: dto.email,
      passwordHash,
      role: dto.role || 2
    });

    return ok({
      guid: user.id
    });
  }

  async resetPassword(dto: ResetPasswordDto) {
    const password = decryptPassword(dto.password);
    const user = await this.usersService.findByEmail(dto.email);
    if (!user) throw grpcError(status.NOT_FOUND, '邮箱未注册');

    const result = await firstValueFrom<{ valid: boolean }>(
      this.mailService.verifyCode({ email: dto.email, code: dto.code })
    );
    if (!result.valid) throw grpcError(status.INVALID_ARGUMENT, '验证码无效或已过期');

    const passwordHash = await bcrypt.hash(password, 10);
    await this.usersService.updatePassword(user.id, passwordHash);

    // S6: 返回 guid 供网关吊销该用户全部会话
    return ok({ guid: user.id });
  }

  /**
   * U7（admin-console P1a-8）：触发密码重置验证码邮件。
   * 复用 mail-service SendCode（含 60s 冷却）——admin-service 不直发邮件；
   * 邮箱未注册也返回成功（不向触发方泄露账号存在性，与自助流程一致）。
   */
  async sendResetEmail(email: string) {
    try {
      await firstValueFrom<{ code: string; msg: string }>(this.mailService.sendCode({ email }));
    } catch {
      // SMTP/Redis 故障按现有策略 log-and-continue（与网关 /mail/sendCode 一致），不抛给触发方
    }
    return ok({});
  }

  async changePassword(dto: ChangePasswordDto, userId: string) {
    const oldPassword = decryptPassword(dto.oldPassword);
    const password = decryptPassword(dto.password);
    const user = await this.usersService.findById(userId);
    if (!user) throw grpcError(status.NOT_FOUND, '用户不存在');

    const valid = await bcrypt.compare(oldPassword, user.passwordHash);
    if (!valid) throw grpcError(status.INVALID_ARGUMENT, '旧密码错误');

    if (oldPassword === password) {
      throw grpcError(status.INVALID_ARGUMENT, '新密码不能与旧密码相同');
    }

    const passwordHash = await bcrypt.hash(password, 10);
    await this.usersService.updatePassword(userId, passwordHash);

    return ok();
  }

  async getUser(userId: string) {
    const user = await this.usersService.findById(userId);
    if (!user) throw grpcError(status.NOT_FOUND, '用户不存在');

    return ok({
      data: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role
      }
    });
  }

  async updateUserName(userId: string, username: string) {
    const user = await this.usersService.findById(userId);
    if (!user) throw grpcError(status.NOT_FOUND, '用户不存在');

    await this.usersService.updateUsername(userId, username);
    return ok();
  }

  async batchGetUsers(userIds: string[]) {
    const users = await this.usersService.findByIds(userIds);
    return ok({
      data: users.map(u => ({
        id: u.id,
        username: u.username,
        email: u.email,
        role: u.role
      }))
    });
  }

  async searchTeachers(keyword: string) {
    const users = await this.usersService.searchTeachers(keyword);
    return ok({
      data: users.map(u => ({
        id: u.id,
        username: u.username,
        email: u.email,
        role: u.role
      }))
    });
  }
}
