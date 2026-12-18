import type { ClientFeaturesResponse } from '../feature';
import type { BootstrapOptions } from '../repository/bootstrap-provider';
import type { StorageProvider } from '../repository/storage-provider';
import type { Variant } from '../variant';

export const DYNAMIC_CONFIG_PATH = './client/dynamic-configs';

export const DEFAULT_DYNAMIC_CONFIG_REFRESH_INTERVAL = 60 * 1000;

export interface DynamicConfigOptions {
  /** How often to poll for configuration changes, in milliseconds. Defaults to 60 seconds. */
  refreshInterval?: number;
  /** Bootstrap source for configurations, in the client features format the config endpoint serves. */
  bootstrap?: BootstrapOptions;
  /** Whether the bootstrap replaces a configuration backup. Defaults to true, independently of the flag setting. */
  bootstrapOverride?: boolean;
  /**
   * Where the last fetched configurations are backed up, under their own key.
   * Defaults to the flag storage provider, or a file in backupPath when none is given.
   */
  storageProvider?: StorageProvider<ClientFeaturesResponse>;
}

export interface ResolvedDynamicConfig {
  value: unknown;
  version: number;
}

/** The key the config backup is stored under, so it never overwrites the flag backup of the same app. */
export const dynamicConfigStorageKey = (appName: string): string => `${appName}-dynamic-configs`;

const VARIANT_NAME = /^(\d+):/;

/**
 * Reads a configuration out of the variant the engine selected. The server sends each
 * configuration value as a JSON variant named `<version>:<label>`; the version prefix is how the
 * SDK learns which version it served, until the server sends the version as its own field.
 */
export const resolveDynamicConfig = (variant: Variant): ResolvedDynamicConfig | undefined => {
  if (!variant.enabled || !variant.payload || variant.payload.type !== 'json') {
    return undefined;
  }
  const match = VARIANT_NAME.exec(variant.name);
  if (!match) {
    return undefined;
  }
  try {
    const value = JSON.parse(variant.payload.value);
    // a configuration must give the application something to use; null is treated as no value
    return value === null ? undefined : { value, version: Number(match[1]) };
  } catch {
    return undefined;
  }
};
