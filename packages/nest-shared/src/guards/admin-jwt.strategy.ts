import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { ADMIN_TOKEN_CHECKER, type AdminTokenChecker } from './admin-token-checker';

interface AdminAuthUser {
  adminId: string;
  username: string;
  role: number;
}

interface AdminJwtPayload {
  sub: string;
  username: string;
  role: number;
  ver?: number;
}

@Injectable()
export class AdminJwtStrategy extends PassportStrategy(Strategy, 'admin-jwt') {
  constructor(
    config: ConfigService,
    @Inject(ADMIN_TOKEN_CHECKER) private readonly checker: AdminTokenChecker
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get('JWT_SECRET'),
      audience: 'admin'
    });
  }

  async validate(payload: AdminJwtPayload): Promise<AdminAuthUser> {
    const state = await this.checker.getState(payload.sub);
    if (!state || state.status !== 'active' || (payload.ver ?? 0) !== state.tokenVersion) {
      throw new UnauthorizedException({ code: 4001, message: '登录已失效，请重新登录' });
    }
    return {
      adminId: payload.sub,
      username: payload.username,
      role: payload.role
    };
  }
}
