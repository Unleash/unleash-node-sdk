import type { Context } from './context';

export enum UnleashEvents {
  Ready = 'ready',
  Error = 'error',
  Warn = 'warn',
  Unchanged = 'unchanged',
  Changed = 'changed',
  Synchronized = 'synchronized',
  Count = 'count',
  CountVariant = 'countVariant',
  CountDynamicConfig = 'countDynamicConfig',
  DynamicConfigReady = 'dynamicConfigReady',
  DynamicConfigChanged = 'dynamicConfigChanged',
  Sent = 'sent',
  Registered = 'registered',
  Impression = 'impression',
  Mode = 'mode',
}

export interface ImpressionEvent {
  eventType: 'isEnabled' | 'getVariant';
  context: Context;
  enabled: boolean;
  featureName: string;
  variant?: string;
}

// Wrapper to provide type checking.
export function createImpressionEvent(evt: ImpressionEvent): ImpressionEvent {
  return evt;
}
