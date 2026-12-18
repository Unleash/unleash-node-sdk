import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdirp } from 'mkdirp';
import nock from 'nock';
import { afterEach, expect, test, vi } from 'vitest';
import { InMemStorageProvider } from '..';
import { resolveDynamicConfig } from '../dynamic-config';
import { Unleash, UnleashEvents } from '../unleash';
import { PayloadType } from '../variant';

const getUrl = () => `http://config-test-${Math.round(Math.random() * 100000)}.app/`;

function getRandomBackupPath() {
  const path = join(tmpdir(), `test-tmp-${Math.round(Math.random() * 100000)}`);
  mkdirp.sync(path);
  return path;
}

const jsonVariant = (name: string, value: unknown) => ({
  name,
  weight: 1000,
  weightType: 'variable',
  stickiness: 'default',
  payload: { type: 'json', value: JSON.stringify(value) },
});

const rollout = (
  variant: ReturnType<typeof jsonVariant>,
  constraints: unknown[] = [],
  segments: number[] = [],
) => ({
  name: 'flexibleRollout',
  constraints,
  segments,
  parameters: { rollout: '100', stickiness: 'default', groupId: 'llm-routing' },
  variants: [variant],
});

// The shape /api/client/dynamic-configs serves: overrides first, the value for everyone last.
const llmRouting = {
  name: 'llm-routing',
  type: 'config',
  project: 'default',
  enabled: true,
  impressionData: false,
  strategies: [
    rollout(jsonVariant('3:override-1', { model: 'haiku' }), [
      { contextName: 'region', operator: 'IN', values: ['eu'] },
    ]),
    rollout(jsonVariant('3:override-2', { model: 'haiku-mini' }), [], [7]),
    rollout(jsonVariant('3:value', { model: 'sonnet' })),
  ],
};

const freeTier = {
  id: 7,
  name: 'free',
  constraints: [{ contextName: 'tier', operator: 'IN', values: ['free'] }],
};

const flag = { name: 'feature', enabled: true, strategies: [{ name: 'default', constraints: [] }] };

const flagFeatures = { version: 2, features: [flag] };
const dynamicConfigFeatures = { version: 2, features: [llmRouting], segments: [freeTier] };

const unleashWithConfigs = (url: string, options: Record<string, unknown> = {}) =>
  new Unleash({
    appName: 'foo',
    disableMetrics: true,
    skipInstanceCountWarning: true,
    url,
    backupPath: getRandomBackupPath(),
    storageProvider: new InMemStorageProvider(),
    experimentalDynamicConfig: {
      refreshInterval: 60_000,
      storageProvider: new InMemStorageProvider(),
    },
    ...options,
  });

const dynamicConfigsLoaded = (unleash: Unleash) =>
  new Promise<void>((resolve) => unleash.once(UnleashEvents.Synchronized, () => resolve()));

afterEach(() => nock.cleanAll());

test('resolveDynamicConfig reads the value and version out of a config variant', () => {
  expect(
    resolveDynamicConfig({
      name: '3:override-1',
      enabled: true,
      payload: { type: PayloadType.JSON, value: '{"model":"haiku"}' },
    }),
  ).toEqual({ value: { model: 'haiku' }, version: 3 });
});

test.each([
  ['a disabled variant', { name: 'disabled', enabled: false }],
  ['a variant without a payload', { name: '3:value', enabled: true }],
  [
    'a non-JSON payload',
    { name: '3:value', enabled: true, payload: { type: PayloadType.STRING, value: 'x' } },
  ],
  [
    'a variant name without a version',
    { name: 'value', enabled: true, payload: { type: PayloadType.JSON, value: '{}' } },
  ],
  [
    'an unparseable payload',
    { name: '3:value', enabled: true, payload: { type: PayloadType.JSON, value: '{' } },
  ],
  [
    'a null payload',
    { name: '3:value', enabled: true, payload: { type: PayloadType.JSON, value: 'null' } },
  ],
])('resolveDynamicConfig gives nothing for %s', (_, variant) => {
  expect(resolveDynamicConfig(variant)).toBeUndefined();
});

test('getDynamicConfig serves the override matching the context, through constraints and segments, and the value for everyone otherwise', async () => {
  const url = getUrl();
  nock(url).get('/client/features').reply(200, flagFeatures);
  nock(url).get('/client/dynamic-configs').reply(200, dynamicConfigFeatures);
  const unleash = unleashWithConfigs(url);
  await dynamicConfigsLoaded(unleash);

  expect(unleash.getDynamicConfig('llm-routing', { properties: { region: 'eu' } }, {})).toEqual({
    model: 'haiku',
  });
  expect(unleash.getDynamicConfig('llm-routing', { properties: { tier: 'free' } }, {})).toEqual({
    model: 'haiku-mini',
  });
  expect(unleash.getDynamicConfig('llm-routing', {}, {})).toEqual({ model: 'sonnet' });
  unleash.destroy();
});

test('getDynamicConfig falls back for an unknown configuration and for a flag, which is not a configuration', async () => {
  const url = getUrl();
  nock(url).get('/client/features').reply(200, flagFeatures);
  nock(url).get('/client/dynamic-configs').reply(200, dynamicConfigFeatures);
  const unleash = unleashWithConfigs(url);
  await dynamicConfigsLoaded(unleash);

  expect(unleash.getDynamicConfig('unknown', {}, { model: 'fallback' })).toEqual({
    model: 'fallback',
  });
  expect(unleash.getDynamicConfig('feature', {}, 'fallback')).toEqual('fallback');
  expect(unleash.isEnabled('llm-routing')).toBe(false);
  unleash.destroy();
});

test('ready and synchronized wait for configurations as well as flags', async () => {
  const url = getUrl();
  nock(url).get('/client/features').reply(200, flagFeatures);
  nock(url).get('/client/dynamic-configs').delay(200).reply(200, dynamicConfigFeatures);
  const unleash = unleashWithConfigs(url);
  const warnings: string[] = [];
  unleash.on(UnleashEvents.Warn, (message) => warnings.push(message));
  await new Promise<void>((resolve) => unleash.once(UnleashEvents.Changed, resolve));

  expect(unleash.getDynamicConfig('llm-routing', {}, { model: 'fallback' })).toEqual({
    model: 'fallback',
  });
  expect(warnings).toEqual([expect.stringContaining("getDynamicConfig('llm-routing')")]);

  await new Promise<void>((resolve) => unleash.once(UnleashEvents.Synchronized, resolve));
  expect(unleash.isEnabled('feature')).toBe(true);
  expect(unleash.getDynamicConfig('llm-routing', {}, { model: 'fallback' })).toEqual({
    model: 'sonnet',
  });
  unleash.destroy();
});

test('getDynamicConfig falls back with a warning when dynamic configuration is not enabled', () => {
  const url = getUrl();
  nock(url).get('/client/features').reply(200, flagFeatures);
  const unleash = new Unleash({
    appName: 'foo',
    disableMetrics: true,
    skipInstanceCountWarning: true,
    url,
    backupPath: getRandomBackupPath(),
    disableAutoStart: true,
  });
  const warnings: string[] = [];
  unleash.on(UnleashEvents.Warn, (message) => warnings.push(message));
  expect(unleash.getDynamicConfig('llm-routing', {}, { model: 'fallback' })).toEqual({
    model: 'fallback',
  });
  expect(warnings).toEqual([expect.stringContaining('experimentalDynamicConfig')]);
  unleash.destroy();
});

test('flags and configurations poll on their own intervals: frequent flag polls fetch configurations once', async () => {
  const url = getUrl();
  let flagPolls = 0;
  let dynamicConfigPolls = 0;
  nock(url)
    .persist()
    .get('/client/features')
    .reply(200, () => {
      flagPolls += 1;
      return flagFeatures;
    });
  nock(url)
    .persist()
    .get('/client/dynamic-configs')
    .reply(200, () => {
      dynamicConfigPolls += 1;
      return dynamicConfigFeatures;
    });
  const unleash = unleashWithConfigs(url, { refreshInterval: 10 });
  await dynamicConfigsLoaded(unleash);
  await new Promise<void>((resolve) => {
    unleash.on(UnleashEvents.Changed, () => {
      if (flagPolls >= 5) resolve();
    });
  });

  expect(dynamicConfigPolls).toBe(1);
  unleash.destroy();
});

test('configurations keep their own ETag and answer 304 with no change', async () => {
  const url = getUrl();
  let notModified = 0;
  nock(url).persist().get('/client/features').reply(200, flagFeatures);
  nock(url).get('/client/dynamic-configs').reply(200, dynamicConfigFeatures, { ETag: '"42:v1"' });
  nock(url)
    .persist()
    .get('/client/dynamic-configs')
    .matchHeader('If-None-Match', '"42:v1"')
    .reply(304, () => {
      notModified += 1;
      return '';
    });
  const unleash = unleashWithConfigs(url, {
    experimentalDynamicConfig: { refreshInterval: 20, storageProvider: new InMemStorageProvider() },
  });
  await dynamicConfigsLoaded(unleash);
  await vi.waitFor(() => expect(notModified).toBeGreaterThan(0));

  expect(unleash.getDynamicConfig('llm-routing', {}, {})).toEqual({ model: 'sonnet' });
  unleash.destroy();
});

test('serving a configuration reports its version in bucket.dynamicConfigs and nothing in bucket.toggles', async () => {
  const url = getUrl();
  nock(url).get('/client/features').reply(200, flagFeatures);
  nock(url).get('/client/dynamic-configs').reply(200, dynamicConfigFeatures);
  nock(url).post('/client/register').reply(200, '');
  let sent: { bucket: { toggles: unknown; dynamicConfigs: unknown } } | undefined;
  nock(url)
    .post('/client/metrics', (body) => {
      sent = body;
      return true;
    })
    .reply(200, '');
  const unleash = unleashWithConfigs(url, { disableMetrics: false, metricsInterval: 60_000 });
  await dynamicConfigsLoaded(unleash);

  unleash.getDynamicConfig('llm-routing', { properties: { region: 'eu' } }, {});
  unleash.getDynamicConfig('llm-routing', {}, {});
  unleash.getDynamicConfig('llm-routing', {}, {});
  unleash.getDynamicConfig('unknown', {}, {});
  await unleash.flushMetrics();

  expect(sent?.bucket.dynamicConfigs).toEqual({ 'llm-routing': { '3': 3 } });
  expect(sent?.bucket.toggles).toEqual({});
  unleash.destroy();
});

test('configurations are backed up under their own key and restored before the network answers', async () => {
  const url = getUrl();
  const flagStorage = new InMemStorageProvider();
  const dynamicConfigStorage = new InMemStorageProvider();
  nock(url).persist().get('/client/features').reply(200, flagFeatures);
  nock(url).get('/client/dynamic-configs').reply(200, dynamicConfigFeatures);
  const first = unleashWithConfigs(url, {
    storageProvider: flagStorage,
    experimentalDynamicConfig: { storageProvider: dynamicConfigStorage },
  });
  await dynamicConfigsLoaded(first);
  first.destroy();

  expect(await flagStorage.get('foo')).toMatchObject({ features: [flag] });
  expect(await dynamicConfigStorage.get('foo-dynamic-configs')).toMatchObject({
    features: [llmRouting],
    segments: [freeTier],
  });

  nock(url).get('/client/dynamic-configs').delay(500).reply(200, dynamicConfigFeatures);
  const second = unleashWithConfigs(url, {
    storageProvider: flagStorage,
    experimentalDynamicConfig: { storageProvider: dynamicConfigStorage },
  });
  await new Promise<void>((resolve) => second.once(UnleashEvents.Ready, resolve));
  expect(second.getDynamicConfig('llm-routing', {}, {})).toEqual({ model: 'sonnet' });
  second.destroy();
});

test('ready fires once configurations are usable, also when they come only from the backup', async () => {
  const url = getUrl();
  const dynamicConfigStorage = new InMemStorageProvider();
  await dynamicConfigStorage.set('foo-dynamic-configs', dynamicConfigFeatures);
  nock(url).persist().get('/client/features').reply(200, flagFeatures);
  nock(url).persist().get('/client/dynamic-configs').reply(500, '');
  const unleash = unleashWithConfigs(url, {
    experimentalDynamicConfig: { storageProvider: dynamicConfigStorage },
  });
  unleash.on(UnleashEvents.Warn, () => {});
  await new Promise<void>((resolve) => unleash.once(UnleashEvents.Ready, resolve));

  expect(unleash.getDynamicConfig('llm-routing', {}, {})).toEqual({ model: 'sonnet' });
  expect(unleash.isEnabled('feature')).toBe(true);
  expect(unleash.isSynchronized()).toBe(false);
  unleash.destroy();
});

test('configurations default to the flag storage provider under their own key, with their own bootstrapOverride', async () => {
  const url = getUrl();
  const storage = new InMemStorageProvider();
  await storage.set('foo-dynamic-configs', dynamicConfigFeatures);
  nock(url).persist().get('/client/features').reply(200, flagFeatures);
  nock(url).persist().get('/client/dynamic-configs').reply(500, '');
  const unleash = unleashWithConfigs(url, {
    storageProvider: storage,
    bootstrapOverride: true,
    experimentalDynamicConfig: { bootstrapOverride: false },
  });
  unleash.on(UnleashEvents.Warn, () => {});
  await new Promise<void>((resolve) => unleash.once(UnleashEvents.Ready, resolve));

  expect(unleash.getDynamicConfig('llm-routing', {}, {})).toEqual({ model: 'sonnet' });
  expect(await storage.get('foo')).toMatchObject({ features: [flag] });
  // @ts-expect-error private
  expect(unleash.repository.bootstrapOverride).toBe(true);
  // @ts-expect-error private
  expect(unleash.dynamicConfigRepository.bootstrapOverride).toBe(false);
  unleash.destroy();
});

test('configurations can be bootstrapped, separately from flags', async () => {
  const url = getUrl();
  nock(url).persist().get('/client/features').reply(200, flagFeatures);
  nock(url).get('/client/dynamic-configs').delay(500).reply(200, dynamicConfigFeatures);
  const unleash = unleashWithConfigs(url, {
    experimentalDynamicConfig: {
      storageProvider: new InMemStorageProvider(),
      bootstrap: { data: [llmRouting], segments: [freeTier] },
    },
  });
  await dynamicConfigsLoaded(unleash);

  expect(unleash.getDynamicConfig('llm-routing', { properties: { tier: 'free' } }, {})).toEqual({
    model: 'haiku-mini',
  });
  unleash.destroy();
});
