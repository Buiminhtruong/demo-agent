import type { Role } from '@shisetsu/shared';
import type { Request } from 'express';

/** Authenticated caller of an API. */
export interface AuthUser {
  id: string;
  role: Role;
  facilityId: string;
  /** Region of the user's facility; 本社 (headquarters) → null. */
  regionId: string | null;
}

/** Scope of the object being acted on (used by `PermissionsService.can`). */
export interface PermissionTarget {
  facilityId?: string;
  regionId?: string | null;
}

export type AuthenticatedRequest = Request & {
  user?: AuthUser;
  /** Bearer token of the session that authenticated this request (set by the session resolver). */
  sessionToken?: string;
};

/**
 * Resolves the caller from the request; null = not authenticated (the guard answers 401).
 * Never take an identity from a self-declared header or query parameter.
 */
export interface CurrentUserResolver {
  resolve(req: Request): Promise<AuthUser | null>;
}

export const CURRENT_USER_RESOLVER = Symbol('CURRENT_USER_RESOLVER');
