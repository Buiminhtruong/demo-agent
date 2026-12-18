import { Platform } from 'react-native';

/**
 * Short device label sent with login (shown in the server's session/audit lists).
 * Platform only: no device name, model or other personal data.
 */
export function deviceLabel(os: string = Platform.OS): string {
  if (os === 'ios') return 'iOS app';
  if (os === 'android') return 'Android app';
  return 'Web';
}
