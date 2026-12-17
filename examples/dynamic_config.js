const { initialize, isEnabled, getDynamicConfig } = require('../lib');

// Point the SDK at a project that holds dynamic configurations. Needs a client token
// for the environment to read; the sandbox project `dynamic-config-test` has the
// configuration `llm-routing` and five flags enabled in development.
const url = process.env.UNLEASH_URL || 'https://sandbox.getunleash.io/enterprise/api/';
// Client token for the sandbox development environment (all projects).
const apiToken = process.env.UNLEASH_API_TOKEN || '*:development.413f8c8055698bd7f4fa694c6fe22981c56004a8efa206b593cb79aa';

const configName = 'llm-routing';
const flagName = 'dynamic-config-flag-1';
const fallback = { model: 'fallback-model', maxTokens: 1 };

const unleash = initialize({
  appName: 'dynamic-config-example',
  url,
  refreshInterval: 10000,
  customHeaders: { Authorization: apiToken },
  experimentalDynamicConfig: {
    refreshInterval: 2000,
  },
});

unleash.on('error', console.error);
unleash.on('warn', console.log);
unleash.on('ready', () => console.log('flags ready'));
unleash.on('dynamicConfigReady', () => console.log('dynamic configs ready'));
unleash.on('dynamicConfigChanged', (configs) =>
  console.log(`dynamic configs changed: ${configs.map((c) => c.name).join(', ')}`),
);

console.log(`Polling flags and dynamic configs from: ${url}`);

setInterval(() => {
  const config = getDynamicConfig(configName, { userId: '1232' }, fallback);
  console.log(`${flagName}=${isEnabled(flagName)} ${configName}=${JSON.stringify(config)}`);
}, 2000);
