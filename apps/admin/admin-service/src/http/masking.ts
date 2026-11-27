/**
 * 作者：项目组 ｜ 修改时间：2026-11-27 ｜ 文件作用：admin-service 出参层敏感字段脱敏
 * （需求 admin-console-requirements.md §2.3.4 / §7.2「服务端脱敏」）。
 * 裁决在服务端完成：运营（role=2）任何请求都拿不到完整邮箱/IP；超管（role=1）默认也拿脱敏值，
 * 仅显式 reveal 时返回完整值并记 admin.view_sensitive 审计。禁止仅靠前端遮蔽。
 */

/** 邮箱脱敏：ab***@example.com（本地部分保留前 2 字符，不足则保留 1 字符）。 */
export function maskEmail(email: string): string {
  if (!email) return '';
  const at = email.indexOf('@');
  if (at <= 0) return '***';
  const local = email.slice(0, at);
  const domain = email.slice(at);
  const keep = local.length >= 2 ? 2 : 1;
  return `${local.slice(0, keep)}***${domain}`;
}

/** IP 脱敏：IPv4 保留前三段 `1.2.3.*`；IPv6 保留前两组 `2001:db8:*`；其余整体掩码。 */
export function maskIp(ip: string): string {
  if (!ip) return '';
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
    const parts = ip.split('.');
    return `${parts[0]}.${parts[1]}.${parts[2]}.*`;
  }
  if (ip.includes(':')) {
    const groups = ip.split(':');
    return `${groups[0]}:${groups[1]}:*`;
  }
  return '***';
}

/** 按管理员角色裁决 IP 出参：非超管一律脱敏。 */
export function ipForRole(ip: string, role: number): string {
  return role === 1 ? ip : maskIp(ip);
}
