// Bridge to the Android app's IntervalAlarm plugin (android/app/src/main/java/app/ontrack/harshy/interval/).
// The phone schedules the check-ins itself (they fire with the app closed), rings in alarm mode, and keeps the
// check-in on screen until it's done in strict mode. Older app versions don't have the plugin: nativeIJ() is false
// and the web fallback (an in-app prompt while Ontrack is open) is used instead.
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { isNative } from './native';

export interface IJPending { slot?: number; style?: 'notify' | 'alarm'; strict?: boolean; ringing?: boolean }
export interface IJPermissions { notifications: boolean; exactAlarm: boolean; fullScreen: boolean; overlay: boolean; battery: boolean }
export type IJPermissionKind = keyof IJPermissions;

interface IntervalAlarmPlugin {
  configure(o: { enabled: boolean; style: 'notify' | 'alarm'; strict: boolean; sound: boolean; vibrate: boolean; slots: number[]; days: number[]; headline: string }): Promise<{ next?: number }>;
  getPending(): Promise<IJPending>;
  stopRinging(): Promise<void>;
  /** ring again (and keep ringing) without reopening anything: the third time you stop writing */
  ring(): Promise<void>;
  complete(o: { slot: number }): Promise<void>;
  /** snooze: rings again in 5–15 minutes (strict comes back strict; apps before android-9 ignore it) */
  later(o: { minutes: number; strict?: boolean }): Promise<{ at?: number }>;
  /** android-11+: drop a snoozed check-in's re-ring and countdown (writing it now) */
  cancelSnooze(): Promise<void>;
  /** android-11+: keep the screen on (Focus mode) */
  keepAwake(o: { on: boolean }): Promise<void>;
  /** android-11+: remember light/dark for the next cold start */
  theme(o: { dark: boolean; bg: string }): Promise<void>;
  testNow(o: { style: 'notify' | 'alarm'; strict: boolean; seconds: number }): Promise<void>;
  permissions(): Promise<IJPermissions>;
  openPermission(o: { kind: IJPermissionKind }): Promise<void>;
  addListener(event: 'checkin', cb: (p: IJPending) => void): Promise<PluginListenerHandle>;
}

export const IntervalAlarm = registerPlugin<IntervalAlarmPlugin>('IntervalAlarm');
/** true in an Android app new enough to have the alarm */
export const nativeIJ = () => isNative && Capacitor.isPluginAvailable('IntervalAlarm');
