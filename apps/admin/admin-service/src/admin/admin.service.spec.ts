import { describe, expect, it, vi } from 'vitest';
import { status } from '@grpc/grpc-js';
import { RpcException } from '@nestjs/microservices';
import { AdminService } from './admin.service';
import type { AdminsService } from './admins.service';

/**
 * 回归点：adminLogin 的信封必须与 HTTP 层约定的 AdminData 结构对齐——
 * 管理员信息放在 data 里，顶层只有 access_token / expires_in。
 * 曾经把字段平铺在顶层，gRPC 序列化后 data 为空，网关读 `result.data.id` 直接 500。
 */
function build(adminOverride?: Record<string, unknown>) {
  const admin = {
    id: 'admin-1',
    username: 'admin',
    email: null,
    role: 1,
    status: 'active',
    lastLoginAt: null,
    createdAt: new Date('2026-10-01T00:00:00.000Z'),
    ...adminOverride
  };
  const admins = {
    verifyCredentials: vi.fn().mockResolvedValue(adminOverride === null ? null : admin),
    touchLastLogin: vi.fn().mockResolvedValue(undefined)
  };
  const service = new AdminService(
    admins as unknown as AdminsService,
    {} as never,
    {} as never,
    {} as never,
    {} as never
  );
  return { service, admins };
}

describe('AdminService.adminLogin 信封', () => {
  it('管理员信息放在 data，顶层只含 access_token / expires_in', async () => {
    const { service } = build();
    const res = await service.adminLogin({ username: 'admin', password: 'x' });

    expect(res.access_token).toBe('');
    expect(res.expires_in).toBe(0);
    expect(res.data).toMatchObject({
      id: 'admin-1',
      username: 'admin',
      email: '',
      role: 1,
      status: 'active',
      created_at: '2026-10-01T00:00:00.000Z'
    });
    // 平铺字段不应再出现（否则说明信封回退了）
    expect((res as unknown as Record<string, unknown>).id).toBeUndefined();
  });

  it('凭据错误 → UNAUTHENTICATED', async () => {
    const { service } = build(null as unknown as Record<string, unknown>);
    const err = await service.adminLogin({ username: 'admin', password: 'bad' }).catch(e => e);
    expect(err).toBeInstanceOf(RpcException);
    expect((err.getError() as { code: number }).code).toBe(status.UNAUTHENTICATED);
  });

  it('账号停用 → FAILED_PRECONDITION', async () => {
    const { service } = build({ status: 'disabled' });
    const err = await service.adminLogin({ username: 'admin', password: 'x' }).catch(e => e);
    expect(err).toBeInstanceOf(RpcException);
    expect((err.getError() as { code: number }).code).toBe(status.FAILED_PRECONDITION);
  });
});

/**
 * 回归点（P1a 线上事故 2026-11-27）：趋势类端点必须返回 `{ code, msg, data }` 且业务结果在
 * data 里。曾写成 `ok(result)` 把 points/roleDist 平铺到顶层，控制器读 `result.data` 得
 * undefined，响应缺 data → 前端 `data.points.length` 直接渲染崩溃。
 */
describe('AdminService 趋势类端点信封', () => {
  function buildTrend() {
    const trendPayload = { points: [{ bucket: '2026-11-01', total: 1, teachers: 1, students: 0 }] };
    const usersAdmin = { registrationTrend: vi.fn().mockResolvedValue(trendPayload) };
    const liveAdmin = {
      getRoomTrend: vi.fn().mockResolvedValue(trendPayload),
      getAttendanceOverview: vi.fn().mockResolvedValue({ avgAttendanceRate: 0.9 })
    };
    const service = new AdminService(
      {} as never,
      usersAdmin as never,
      liveAdmin as never,
      {} as never,
      {} as never
    );
    return { service, usersAdmin, liveAdmin };
  }

  it('registrationTrend：结果包在 data，顶层不平铺 points', async () => {
    const { service } = buildTrend();
    const res = await service.registrationTrend({ from_ms: 0, to_ms: 1, granularity: 'day' });
    expect(res.data.points).toHaveLength(1);
    expect((res as unknown as Record<string, unknown>).points).toBeUndefined();
  });

  it('getRoomTrend / getAttendanceOverview：同样 data 包装', async () => {
    const { service } = buildTrend();
    const trend = await service.getRoomTrend({ from_ms: 0, to_ms: 1, granularity: 'day' });
    expect(trend.data.points).toHaveLength(1);
    expect((trend as unknown as Record<string, unknown>).points).toBeUndefined();

    const att = await service.getAttendanceOverview({ from_ms: 0, to_ms: 1 });
    expect(att.data.avgAttendanceRate).toBe(0.9);
    expect((att as unknown as Record<string, unknown>).avgAttendanceRate).toBeUndefined();
  });
});
