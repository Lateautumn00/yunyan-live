/**
 * 作者：项目组 ｜ 修改时间：2026-11-27 ｜ 文件作用：服务端脱敏单元测试
 * （需求 admin-console-requirements.md §2.3.4；覆盖 maskEmail/maskIp/按角色裁决）。
 */
import { describe, expect, it } from 'vitest';
import { ipForRole, maskEmail, maskIp } from './masking';

describe('maskEmail', () => {
  it('保留本地部分前 2 字符', () => {
    expect(maskEmail('alice@example.com')).toBe('al***@example.com');
  });

  it('单字符本地部分保留 1 位', () => {
    expect(maskEmail('a@example.com')).toBe('a***@example.com');
  });

  it('无 @ 或空串不抛错', () => {
    expect(maskEmail('')).toBe('');
    expect(maskEmail('not-an-email')).toBe('***');
  });
});

describe('maskIp', () => {
  it('IPv4 保留前三段', () => {
    expect(maskIp('192.168.1.42')).toBe('192.168.1.*');
  });

  it('IPv6 保留前两组', () => {
    expect(maskIp('2001:db8::1')).toBe('2001:db8:*');
  });

  it('空串返回空串', () => {
    expect(maskIp('')).toBe('');
  });
});

describe('按角色裁决（服务端出参层）', () => {
  it('列表邮箱对所有角色统一脱敏（超管看完整值走详情 reveal）', () => {
    expect(maskEmail('alice@example.com')).toBe('al***@example.com');
  });

  it('运营拿不到完整 IP，超管可以', () => {
    expect(ipForRole('10.0.0.7', 2)).toBe('10.0.0.*');
    expect(ipForRole('10.0.0.7', 1)).toBe('10.0.0.7');
  });
});
