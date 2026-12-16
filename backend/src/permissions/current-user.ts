import { Injectable } from '@nestjs/common';
import type { Role } from '@shisetsu/shared';
import type { Request } from 'express';

/** Người gọi API đã xác thực. */
export interface AuthUser {
  id: string;
  role: Role;
  facilityId: string;
  /** Khu vực của cơ sở người đó; 本社 → null. */
  regionId: string | null;
}

/** Phạm vi của đối tượng bị thao tác (dùng cho `PermissionsService.can`). */
export interface PermissionTarget {
  facilityId?: string;
  regionId?: string | null;
}

export type AuthenticatedRequest = Request & { user?: AuthUser };

/** Lấy danh tính người gọi từ request; null = chưa xác thực (guard trả 401). */
export interface CurrentUserResolver {
  resolve(req: Request): Promise<AuthUser | null>;
}

export const CURRENT_USER_RESOLVER = Symbol('CURRENT_USER_RESOLVER');

/**
 * Resolver mặc định khi CHƯA có đăng nhập: luôn null → mọi API (trừ @Public) trả 401.
 * TODO(#22228): thay bằng resolver đọc phiên/token đăng nhập, dùng
 * `PermissionsService.loadAuthUser()` (người dùng bị khóa/nghỉ → null → 401).
 * Không bao giờ lấy danh tính từ header/query tự khai báo.
 */
@Injectable()
export class NullCurrentUserResolver implements CurrentUserResolver {
  async resolve(): Promise<AuthUser | null> {
    return null;
  }
}
