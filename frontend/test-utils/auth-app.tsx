import type { MfaChallengeResponse } from '@shisetsu/shared';
import RootLayout from '../app/_layout';
import ChangePasswordScreen from '../app/change-password';
import ForgotPasswordScreen from '../app/forgot-password';
import HomeScreen from '../app/index';
import LoginScreen from '../app/login';
import ResetPasswordScreen from '../app/reset-password';
import VerifyScreen from '../app/verify';
import type { Session } from '../src/auth/storage';

/** Every route of the app, for `renderRouter`. */
export const appRoutes = {
  _layout: RootLayout,
  index: HomeScreen,
  login: LoginScreen,
  verify: VerifyScreen,
  'forgot-password': ForgotPasswordScreen,
  'change-password': ChangePasswordScreen,
  'reset-password': ResetPasswordScreen,
};

export const staffSession: Session = {
  token: 'session-token',
  expiresAt: '2099-01-01T00:00:00.000Z',
  user: {
    id: 'u-staff',
    employeeCode: 'T-STAFF-01',
    name: 'Staff One',
    displayName: null,
    role: 'staff',
  },
  passwordChangeRequired: false,
};

export const managerSession: Session = {
  ...staffSession,
  token: 'manager-token',
  user: { ...staffSession.user, id: 'u-fac', employeeCode: 'T-FAC-01', role: 'facility_manager' },
};

/** A fresh challenge whose resend becomes possible `resendInSeconds` after `now`. */
export function challengeFor(now: number, resendInSeconds = 60): MfaChallengeResponse {
  return {
    mfaRequired: true,
    challengeId: 'challenge-1',
    maskedEmail: 'k***@aiai-cc.co.jp',
    expiresAt: new Date(now + 10 * 60_000).toISOString(),
    resendAvailableAt: new Date(now + resendInSeconds * 1000).toISOString(),
  };
}
