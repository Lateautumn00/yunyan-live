import { describe, expect, it, vi } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BadRequestException, HttpException, UnauthorizedException } from '@nestjs/common';
import { status } from '@grpc/grpc-js';
import { AdminJwtStrategy } from '@yunyan-live/nest-shared';
import {
  AdminListQueryDto,
  AuditLogQueryDto,
  BanUserDto,
  ChangeOwnPasswordDto,
  CreateAdminDto,
  DeleteRecordingsDto,
  ForceOfflineDto,
  ResetPasswordDto
} from './dto/admin-http.dto';
import { LoginThrottleGuard } from './login-throttle.guard';
import { AdminsService } from '../admin/admins.service';
import { AdminService } from '../admin/admin.service';

async function errorsOf<T extends object>(cls: new () => T, plain: Record<string, unknown>) {
  const dto = plainToInstance(cls, plain);
  return (await validate(dto)).map(e => e.property);
}

describe('HTTP DTO 校验', () => {
  it('弱密码被拒（CreateAdminDto / ChangeOwnPasswordDto / ResetPasswordDto）', async () => {
    expect(await errorsOf(CreateAdminDto, { username: 'ops01', password: 'short' })).toContain(
      'password'
    );
    expect(
      await errorsOf(CreateAdminDto, { username: 'ops01', password: 'alllettersonly' })
    ).toContain('password');
    expect(await errorsOf(CreateAdminDto, { username: 'ops01', password: '1234567890' })).toContain(
      'password'
    );
    expect(
      await errorsOf(ChangeOwnPasswordDto, { oldPassword: 'x', newPassword: 'weak' })
    ).toContain('newPassword');
    expect(await errorsOf(ResetPasswordDto, { newPassword: 'weak' })).toContain('newPassword');
  });

  it('合法密码 + 空串 role 回归为 undefined（不会 400）', async () => {
    const errors = await errorsOf(CreateAdminDto, {
      username: 'ops01',
      password: 'Passw0rd2026',
      role: ''
    });
    expect(errors).toEqual([]);
    const dto = plainToInstance(CreateAdminDto, { username: 'ops01', role: '' });
    expect(dto.role).toBeUndefined();
  });

  it('非法用户名被拒', async () => {
    expect(
      await errorsOf(CreateAdminDto, { username: 'bad user!', password: 'Passw0rd2026' })
    ).toContain('username');
    expect(await errorsOf(CreateAdminDto, { username: 'ab', password: 'Passw0rd2026' })).toContain(
      'username'
    );
  });

  it('pageSize 钳制：>100 直接 400，空串回落默认', async () => {
    expect(await errorsOf(AdminListQueryDto, { page: '1', pageSize: '9999' })).toContain(
      'pageSize'
    );
    expect(await errorsOf(AdminListQueryDto, { page: '0', pageSize: '20' })).toContain('page');
    expect(await errorsOf(AuditLogQueryDto, { pageSize: '9999' })).toContain('pageSize');
    expect(await errorsOf(AuditLogQueryDto, { pageSize: '200' })).toEqual([]);
    const dto = plainToInstance(AdminListQueryDto, { pageSize: '' });
    expect(dto.pageSize).toBeUndefined();
  });

  it('录像删除 DTO：ids 逐个字符串，条件校验在 controller；A5 原因必填', async () => {
    const dto = plainToInstance(DeleteRecordingsDto, {
      by: 'video',
      ids: ['not-a-uuid'],
      reason: '违规内容'
    });
    expect(await validate(dto)).toEqual([]);
    expect(await errorsOf(DeleteRecordingsDto, { by: 'other', ids: [] })).toContain('by');
    // A5：缺 reason 校验失败（敏感操作原因全站必填）
    expect(await errorsOf(DeleteRecordingsDto, { by: 'video', ids: [] })).toContain('reason');
  });

  // A5/U6：封禁与强制下线原因必填（不提供「或仅弹窗」路径）
  it('封禁/强制下线 DTO：reason 必填', async () => {
    expect(await errorsOf(BanUserDto, {})).toContain('reason');
    expect(await errorsOf(BanUserDto, { reason: '' })).toContain('reason');
    expect(await errorsOf(BanUserDto, { reason: '刷屏骚扰' })).toEqual([]);
    expect(await errorsOf(ForceOfflineDto, {})).toContain('reason');
    expect(await errorsOf(ForceOfflineDto, { reason: '异地登录' })).toEqual([]);
  });
});

function throttleCtx(ip?: string) {
  return {
    switchToHttp: () => ({ getRequest: () => ({ ip, socket: { remoteAddress: '10.0.0.9' } }) })
  } as never;
}

describe('LoginThrottleGuard', () => {
  it('首次命中设置 60s 窗口', async () => {
    const redis = { incr: vi.fn().mockResolvedValue(1), expire: vi.fn().mockResolvedValue(1) };
    const guard = new LoginThrottleGuard(redis);
    await expect(guard.canActivate(throttleCtx('1.2.3.4'))).resolves.toBe(true);
    expect(redis.expire).toHaveBeenCalledWith('admin:login:throttle:1.2.3.4', 60);
  });

  it('超过 5 次 → 429', async () => {
    const redis = { incr: vi.fn().mockResolvedValue(6), expire: vi.fn() };
    const guard = new LoginThrottleGuard(redis);
    const err = await guard.canActivate(throttleCtx('1.2.3.4')).catch(e => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(429);
  });

  it('无 ip 时回落 socket 地址', async () => {
    const redis = { incr: vi.fn().mockResolvedValue(2), expire: vi.fn() };
    const guard = new LoginThrottleGuard(redis);
    await expect(guard.canActivate(throttleCtx(undefined))).resolves.toBe(true);
    expect(redis.incr).toHaveBeenCalledWith('admin:login:throttle:10.0.0.9');
  });

  it('Redis 故障 fail-open', async () => {
    const redis = {
      incr: vi.fn().mockRejectedValue(new Error('conn refused')),
      expire: vi.fn()
    };
    const guard = new LoginThrottleGuard(redis);
    await expect(guard.canActivate(throttleCtx('1.2.3.4'))).resolves.toBe(true);
  });
});

function strategy(checker: {
  getState: (id: string) => Promise<{ tokenVersion: number; status: string } | null>;
}) {
  const config = { get: () => 'test-secret' } as never;
  return new AdminJwtStrategy(config, checker as never);
}

describe('AdminJwtStrategy token 版本吊销（fail-closed）', () => {
  const payload = { sub: 'a1', username: 'admin', role: 1, ver: 3 };

  it('版本一致且启用 → 放行', async () => {
    const s = strategy({
      getState: vi.fn().mockResolvedValue({ tokenVersion: 3, status: 'active' })
    });
    await expect(s.validate(payload)).resolves.toEqual({
      adminId: 'a1',
      username: 'admin',
      role: 1
    });
  });

  it('改密后 ver 不匹配 → 4001', async () => {
    const s = strategy({
      getState: vi.fn().mockResolvedValue({ tokenVersion: 4, status: 'active' })
    });
    const err = await s.validate(payload).catch(e => e);
    expect(err).toBeInstanceOf(UnauthorizedException);
    expect((err.getResponse() as { code: number }).code).toBe(4001);
  });

  it('停用账号 → 4001', async () => {
    const s = strategy({
      getState: vi.fn().mockResolvedValue({ tokenVersion: 3, status: 'disabled' })
    });
    await expect(s.validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('账号不存在 → 4001', async () => {
    const s = strategy({ getState: vi.fn().mockResolvedValue(null) });
    await expect(s.validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('老 token 无 ver 时只有 tokenVersion=0 才放行', async () => {
    const legacy = { ...payload };
    delete (legacy as { ver?: number }).ver;
    const zero = strategy({
      getState: vi.fn().mockResolvedValue({ tokenVersion: 0, status: 'active' })
    });
    await expect(zero.validate(legacy)).resolves.toMatchObject({ adminId: 'a1' });

    const bumped = strategy({
      getState: vi.fn().mockResolvedValue({ tokenVersion: 1, status: 'active' })
    });
    await expect(bumped.validate(legacy)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

type Em = {
  query: ReturnType<typeof vi.fn>;
  findOne: ReturnType<typeof vi.fn>;
  count: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
};

function adminsServiceWith(em: Partial<Em>) {
  const repo = {
    manager: { transaction: (fn: (e: Em) => Promise<unknown>) => fn(em as Em) }
  };
  return new AdminsService(repo as never);
}

describe('AdminsService.removeGuarded', () => {
  const actor = 'actor-uuid';

  it('删自己直接拒绝，不进事务', async () => {
    const svc = adminsServiceWith({});
    await expect(svc.removeGuarded(actor, actor)).resolves.toBe('self');
  });

  it('目标不存在 → not_found', async () => {
    const em: Em = {
      query: vi.fn(),
      findOne: vi.fn().mockResolvedValue(null),
      count: vi.fn(),
      delete: vi.fn()
    };
    await expect(adminsServiceWith(em).removeGuarded('missing', actor)).resolves.toBe('not_found');
    expect(em.query).toHaveBeenCalledWith('SELECT pg_advisory_xact_lock(hashtext($1))', [
      'admins:superadmin'
    ]);
  });

  it('最后一个启用超管 → last_superadmin', async () => {
    const em: Em = {
      query: vi.fn(),
      findOne: vi.fn().mockResolvedValue({ id: 'x', role: 1, status: 'active' }),
      count: vi.fn().mockResolvedValue(1),
      delete: vi.fn()
    };
    await expect(adminsServiceWith(em).removeGuarded('x', actor)).resolves.toBe('last_superadmin');
    expect(em.delete).not.toHaveBeenCalled();
  });

  it('还有其它启用超管 → 可删', async () => {
    const em: Em = {
      query: vi.fn(),
      findOne: vi.fn().mockResolvedValue({ id: 'x', role: 1, status: 'active' }),
      count: vi.fn().mockResolvedValue(2),
      delete: vi.fn()
    };
    await expect(adminsServiceWith(em).removeGuarded('x', actor)).resolves.toBe('ok');
    expect(em.delete).toHaveBeenCalled();
  });

  it('停用超管不参与最后超管守卫', async () => {
    const em: Em = {
      query: vi.fn(),
      findOne: vi.fn().mockResolvedValue({ id: 'x', role: 1, status: 'disabled' }),
      count: vi.fn(),
      delete: vi.fn()
    };
    await expect(adminsServiceWith(em).removeGuarded('x', actor)).resolves.toBe('ok');
  });
});

describe('AdminsService.list 分页钳制', () => {
  function listWith() {
    const qb = {
      andWhere: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      take: vi.fn().mockReturnThis(),
      getManyAndCount: vi.fn().mockResolvedValue([[], 0])
    };
    const repo = { createQueryBuilder: () => qb };
    return { qb, svc: new AdminsService(repo as never) };
  }

  it('pageSize 超上限钳到 100，page<1 钳到 1', async () => {
    const { qb, svc } = listWith();
    await svc.list({ page: 0, pageSize: 9999 });
    expect(qb.skip).toHaveBeenCalledWith(0);
    expect(qb.take).toHaveBeenCalledWith(100);
  });

  it('正常分页不被改写', async () => {
    const { qb, svc } = listWith();
    await svc.list({ page: 2, pageSize: 50 });
    expect(qb.skip).toHaveBeenCalledWith(50);
    expect(qb.take).toHaveBeenCalledWith(50);
  });
});

function adminService(admins: Record<string, unknown>) {
  return new AdminService(admins as never, {} as never, {} as never, {} as never, {} as never);
}

describe('AdminService 密码与删除语义', () => {
  it('changeOwnPassword 旧密码错误 → INVALID_ARGUMENT', async () => {
    const admins = {
      findById: vi.fn().mockResolvedValue({ id: 'a1', username: 'admin', role: 1 }),
      changePassword: vi.fn().mockResolvedValue(false)
    };
    const err = await adminService(admins)
      .changeOwnPassword({ admin_id: 'a1', old_password: 'bad', new_password: 'Passw0rd2026' })
      .catch(e => e);
    expect(err.getError().code).toBe(status.INVALID_ARGUMENT);
    expect(admins.changePassword).toHaveBeenCalledWith('a1', 'bad', 'Passw0rd2026');
  });

  it('changeOwnPassword 成功返回带 token_version 的 admin', async () => {
    const row = {
      id: 'a1',
      username: 'admin',
      email: null,
      role: 1,
      status: 'active',
      lastLoginAt: null,
      createdAt: new Date('2026-11-01T00:00:00.000Z'),
      tokenVersion: 5
    };
    const admins = {
      findById: vi.fn().mockResolvedValue(row),
      changePassword: vi.fn().mockResolvedValue(true)
    };
    const res = await adminService(admins).changeOwnPassword({
      admin_id: 'a1',
      old_password: 'OldPassw0rd',
      new_password: 'Passw0rd2026'
    });
    expect(res.data).toMatchObject({ id: 'a1', username: 'admin', token_version: 5 });
  });

  it('resetAdminPassword 拒绝跨超管重置', async () => {
    const admins = {
      findById: vi.fn().mockResolvedValue({ id: 'a2', username: 'root', role: 1 }),
      resetPassword: vi.fn()
    };
    const err = await adminService(admins)
      .resetAdminPassword({ admin_id: 'a2', new_password: 'Passw0rd2026' })
      .catch(e => e);
    expect(err.getError().code).toBe(status.PERMISSION_DENIED);
    expect(admins.resetPassword).not.toHaveBeenCalled();
  });

  it('resetAdminPassword 运营账号可重置', async () => {
    const admins = {
      findById: vi.fn().mockResolvedValue({ id: 'a3', username: 'ops', role: 2 }),
      resetPassword: vi.fn().mockResolvedValue(undefined)
    };
    await adminService(admins).resetAdminPassword({
      admin_id: 'a3',
      new_password: 'Passw0rd2026'
    });
    expect(admins.resetPassword).toHaveBeenCalledWith('a3', 'Passw0rd2026');
  });

  it('deleteAdmin 返回 username/role 供审计', async () => {
    const admins = {
      findById: vi.fn().mockResolvedValue({ id: 'a3', username: 'ops', role: 2 }),
      removeGuarded: vi.fn().mockResolvedValue('ok')
    };
    await expect(adminService(admins).deleteAdmin({ admin_id: 'a3' }, 'actor')).resolves.toEqual({
      username: 'ops',
      role: 2
    });
  });

  it('deleteAdmin 自删 / 最后超管 → 对应 gRPC 错误', async () => {
    const self = {
      findById: vi.fn().mockResolvedValue({ id: 'a1', username: 'admin', role: 1 }),
      removeGuarded: vi.fn().mockResolvedValue('self')
    };
    const selfErr = await adminService(self)
      .deleteAdmin({ admin_id: 'a1' }, 'a1')
      .catch(e => e);
    expect(selfErr.getError().code).toBe(status.INVALID_ARGUMENT);

    const last = {
      findById: vi.fn().mockResolvedValue({ id: 'a1', username: 'admin', role: 1 }),
      removeGuarded: vi.fn().mockResolvedValue('last_superadmin')
    };
    const lastErr = await adminService(last)
      .deleteAdmin({ admin_id: 'a1' }, 'actor')
      .catch(e => e);
    expect(lastErr.getError().code).toBe(status.FAILED_PRECONDITION);
  });
});

describe('录像删除 id 条件校验', () => {
  async function buildController(live: Record<string, unknown>) {
    const { AdminHttpController } = await import('./admin-http.controller');
    return new AdminHttpController(
      {} as never,
      live as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { publish: vi.fn() } as never
    );
  }

  const req = { user: { adminId: 'a1' }, requestId: 'r1', ip: '1.1.1.1' };

  it('by=video 时非 uuid 抛 400', async () => {
    const controller = await buildController({
      deleteVideosByIds: vi.fn(),
      deleteVideosByRoomIds: vi.fn()
    });
    const err = await controller
      .deleteRecordings({ by: 'video', ids: ['oops'] } as never, req as never)
      .catch(e => e);
    expect(err).toBeInstanceOf(BadRequestException);
  });

  it('by=room 时超长 id 抛 400，短 id 放行', async () => {
    const deleteVideosByRoomIds = vi.fn();
    const controller = await buildController({
      deleteVideosByIds: vi.fn(),
      deleteVideosByRoomIds
    });
    const err = await controller
      .deleteRecordings({ by: 'room', ids: ['x'.repeat(51)] } as never, req as never)
      .catch(e => e);
    expect(err).toBeInstanceOf(BadRequestException);

    await controller.deleteRecordings({ by: 'room', ids: ['room-1'] } as never, req as never);
    expect(deleteVideosByRoomIds).toHaveBeenCalledWith(['room-1']);
  });
});
