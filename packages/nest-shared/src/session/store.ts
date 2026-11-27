import { Inject, Injectable, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { randomUUID } from 'crypto';
import { REDIS_CLIENT } from '../redis/token';
import { validateSession } from './kick';
import {
  KickPayload,
  SESSION_KICK_CHANNEL,
  SESSION_TTL_SECONDS,
  SessionState,
  sessionKey
} from './constants';

@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name);

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async createSession(guid: string): Promise<{ sid: string; oldSid: string | null }> {
    const sid = randomUUID();
    try {
      const oldSid = await this.redis.get(sessionKey(guid));
      await this.redis.set(sessionKey(guid), sid, 'EX', SESSION_TTL_SECONDS);
      if (oldSid && oldSid !== sid) {
        const payload: KickPayload = { guid, oldSid };
        await this.redis.publish(SESSION_KICK_CHANNEL, JSON.stringify(payload));
        this.logger.log(`Session replaced for guid=${guid}, kicked old sid=${oldSid}`);
      }
      return { sid, oldSid: oldSid ?? null };
    } catch (err) {
      // Redis outage: still hand out the new sid (fail-open), the old client keeps
      // working until Redis recovers — same trade-off as validateSid.
      this.logger.error(`createSession failed for guid=${guid}: ${String(err)}`);
      return { sid, oldSid: null };
    }
  }

  async validateSid(guid: string, sid: string | undefined): Promise<SessionState> {
    return validateSession(this.redis, guid, sid, err =>
      this.logger.error(`validateSid fail-open for guid=${guid}: ${String(err)}`)
    );
  }

  async removeSession(guid: string, sid: string | undefined): Promise<void> {
    if (!sid) return;
    try {
      const current = await this.redis.get(sessionKey(guid));
      if (current === sid) {
        await this.redis.del(sessionKey(guid));
      }
    } catch (err) {
      this.logger.error(`removeSession failed for guid=${guid}: ${String(err)}`);
    }
  }

  /**
   * S6 改密/重置密码后吊销该用户全部会话：广播顶下线（踢掉 WS 在线连接）并删除记录。
   * HTTP 侧后续请求 validateSid 变 expired；不带 sid 也能吊销（重置密码入口无登录态）。
   * admin-console P0-4：返回成败标记——Redis 故障时 ok=false（degraded），
   * 调用方（强制下线/封禁）须如实反馈与记审计，不得把失败记成成功。
   */
  async revokeAllSessions(guid: string): Promise<{ ok: boolean; hadSession: boolean }> {
    try {
      const current = await this.redis.get(sessionKey(guid));
      if (current) {
        const payload: KickPayload = { guid, oldSid: current };
        await this.redis.publish(SESSION_KICK_CHANNEL, JSON.stringify(payload));
        this.logger.log(`Sessions revoked for guid=${guid}, kicked sid=${current}`);
      }
      await this.redis.del(sessionKey(guid));
      return { ok: true, hadSession: current !== null };
    } catch (err) {
      this.logger.error(`revokeAllSessions failed for guid=${guid}: ${String(err)}`);
      return { ok: false, hadSession: false };
    }
  }

  async touchSession(guid: string): Promise<void> {
    try {
      await this.redis.expire(sessionKey(guid), SESSION_TTL_SECONDS);
    } catch (err) {
      this.logger.error(`touchSession failed for guid=${guid}: ${String(err)}`);
    }
  }

  /**
   * admin-console P0：批量查询会话在线状态（U1 列表「在线状态」列与 online 筛选）。
   * 返回 Map<guid, 在线>；Redis 故障返回 null（降级），调用方须展示「暂不可用」而非 0/离线。
   */
  async getOnlineStatus(guids: string[]): Promise<Map<string, boolean> | null> {
    if (guids.length === 0) return new Map();
    try {
      const values = await this.redis.mget(guids.map(sessionKey));
      return new Map(guids.map((guid, i) => [guid, values[i] !== null]));
    } catch (err) {
      this.logger.error(`getOnlineStatus failed: ${String(err)}`);
      return null;
    }
  }

  /**
   * admin-console P0：扫描当前全部会话在线 guid（U1 online=1 筛选）。
   * 单会话模型 + TTL 7 天，在线规模 = 近 7 天登录用户，SCAN 无 KEYS 阻塞风险。
   * 返回 null 表示 Redis 故障（调用方须报「暂不可用」，不得当作无人在线）。
   */
  async listOnlineGuids(): Promise<string[] | null> {
    const guids: string[] = [];
    try {
      let cursor = '0';
      do {
        const [next, keys] = await this.redis.scan(cursor, 'MATCH', 'session:*', 'COUNT', 1000);
        cursor = next;
        for (const key of keys) guids.push(key.slice('session:'.length));
      } while (cursor !== '0');
      return guids;
    } catch (err) {
      this.logger.error(`listOnlineGuids failed: ${String(err)}`);
      return null;
    }
  }
}
