import { Transform } from 'class-transformer';
import {
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength
} from 'class-validator';

const emptyToUndefined = ({ value }: { value: unknown }): unknown =>
  value === '' || value === null ? undefined : value;

const toNumberOrUndefined = ({ value }: { value: unknown }): number | undefined => {
  if (value === '' || value === null || value === undefined) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
};

const PASSWORD_RULES = {
  message: '密码需10-128位且同时包含字母和数字'
};

export class LoginDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  username: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  password: string;
}

export class CreateAdminDto {
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  @Matches(/^[a-zA-Z0-9_.-]+$/, { message: '用户名仅允许字母、数字、_ . -' })
  username: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsEmail()
  @MaxLength(200)
  email?: string;

  @IsString()
  @MinLength(10)
  @MaxLength(128)
  @Matches(/^(?=.*[A-Za-z])(?=.*\d)/, PASSWORD_RULES)
  password: string;

  @Transform(toNumberOrUndefined)
  @IsOptional()
  @IsIn([1, 2])
  role?: number;
}

export class AdminRoleDto {
  @IsIn([1, 2])
  role: number;
}

export class AdminStatusDto {
  @IsIn(['active', 'disabled'])
  status: string;
}

export class ChangeOwnPasswordDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  oldPassword: string;

  @IsString()
  @MinLength(10)
  @MaxLength(128)
  @Matches(/^(?=.*[A-Za-z])(?=.*\d)/, PASSWORD_RULES)
  newPassword: string;
}

export class ResetPasswordDto {
  @IsString()
  @MinLength(10)
  @MaxLength(128)
  @Matches(/^(?=.*[A-Za-z])(?=.*\d)/, PASSWORD_RULES)
  newPassword: string;
}

/** A5 敏感操作：封禁原因全站必填（不提供「或仅弹窗」路径） */
export class BanUserDto {
  @Transform(emptyToUndefined)
  @IsString()
  @MaxLength(200)
  reason: string;
}

/** U6 强制下线（admin-console P0）：原因必填（A5 敏感操作全站必填） */
export class ForceOfflineDto {
  @Transform(emptyToUndefined)
  @IsString()
  @MaxLength(200)
  reason: string;
}

export class UserRoleDto {
  @IsIn([1, 2])
  role: number;
}

/** A5 敏感操作：删除原因全站必填，进审计 detail */
export class DeleteRecordingsDto {
  @IsIn(['room', 'video'])
  by: 'room' | 'video';

  @IsArray()
  @IsString({ each: true })
  ids: string[];

  @Transform(emptyToUndefined)
  @IsString()
  @MaxLength(200)
  reason: string;
}

export class AdminListQueryDto {
  @Transform(toNumberOrUndefined)
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @Transform(toNumberOrUndefined)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  keyword?: string;
}

export class UserListQueryDto extends AdminListQueryDto {
  @Transform(toNumberOrUndefined)
  @IsOptional()
  @IsIn([1, 2])
  role?: number;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(['active', 'banned'])
  status?: string;

  /** 注册时间窗起（epoch ms，含）；admin-console U1 */
  @Transform(toNumberOrUndefined)
  @IsOptional()
  @IsInt()
  @Min(0)
  createdFrom?: number;

  /** 注册时间窗止（epoch ms，含）；admin-console U1 */
  @Transform(toNumberOrUndefined)
  @IsOptional()
  @IsInt()
  @Min(0)
  createdTo?: number;

  /** 邮箱域筛选（如 example.com，匹配 *@domain）；admin-console U1 */
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  emailDomain?: string;

  /** 在线状态筛选：1=会话在线 0=离线；缺省=不筛。Redis 不可用时服务端拒绝而非假装离线 */
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsIn(['1', '0'])
  online?: string;

  /** keyset 游标（createdAt ms|id）；缺省走 OFFSET。admin-console U1 对齐 F16 */
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  cursor?: string;
}

export class LiveRoomListQueryDto extends AdminListQueryDto {
  @Transform(toNumberOrUndefined)
  @IsOptional()
  @IsInt()
  status?: number;

  @Transform(toNumberOrUndefined)
  @IsOptional()
  @IsInt()
  type?: number;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  startTime?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  endTime?: string;
}

export class RoomScopedListQueryDto extends AdminListQueryDto {
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  roomId?: string;

  /** 上传/录制时间窗起（epoch ms，含）；M1/M4 */
  @Transform(toNumberOrUndefined)
  @IsOptional()
  @IsInt()
  @Min(0)
  from?: number;

  /** 上传/录制时间窗止（epoch ms，含）；M1/M4 */
  @Transform(toNumberOrUndefined)
  @IsOptional()
  @IsInt()
  @Min(0)
  to?: number;
}

export class AuditLogQueryDto {
  @Transform(toNumberOrUndefined)
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @Transform(toNumberOrUndefined)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  action?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  actor?: string;

  @Transform(toNumberOrUndefined)
  @IsOptional()
  @IsInt()
  from?: number;

  @Transform(toNumberOrUndefined)
  @IsOptional()
  @IsInt()
  to?: number;
}
