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

export class BanUserDto {
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}

export class UserRoleDto {
  @IsIn([1, 2])
  role: number;
}

export class DeleteRecordingsDto {
  @IsIn(['room', 'video'])
  by: 'room' | 'video';

  @IsArray()
  @IsString({ each: true })
  ids: string[];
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
