import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger
} from '@nestjs/common';
import { REDIS_CLIENT } from '@yunyan-live/nest-shared';

interface RedisLike {
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
}

/**
 * 登录限流（5 次 / 60s，按客户端 IP，Redis 计数）：
 * 多实例共享窗口；Redis 故障时 fail-open（记录错误日志）。
 * 只挂在 POST /admin/login，其它端点不受影响。
 */
@Injectable()
export class LoginThrottleGuard implements CanActivate {
  static readonly LIMIT = 5;
  static readonly WINDOW_SECONDS = 60;

  private readonly logger = new Logger(LoginThrottleGuard.name);

  constructor(@Inject(REDIS_CLIENT) private readonly redis: RedisLike) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context
      .switchToHttp()
      .getRequest<{ ip?: string; socket?: { remoteAddress?: string } }>();
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const key = `admin:login:throttle:${ip}`;
    try {
      const hits = await this.redis.incr(key);
      if (hits === 1) await this.redis.expire(key, LoginThrottleGuard.WINDOW_SECONDS);
      if (hits > LoginThrottleGuard.LIMIT) {
        throw new HttpException('登录过于频繁，请稍后再试', HttpStatus.TOO_MANY_REQUESTS);
      }
      return true;
    } catch (err) {
      if (err instanceof HttpException) throw err;
      this.logger.error(`throttle redis unavailable, fail-open: ${String(err)}`);
      return true;
    }
  }
}
