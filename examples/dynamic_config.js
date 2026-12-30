const { initialize, isEnabled, getDynamicConfig } = require('../lib');

// Point the SDK at an Unleash instance that serves dynamic configurations. Needs a
// client token for the environment to read, for example the sandbox project
// `dynamic-config-test`, which has the configuration `llm-routing` and five flags
// enabled in development.
const url = process.env.UNLEASH_URL || 'https://sandbox.getunleash.io/enterprise/api/';
const apiToken = process.env.UNLEASH_API_TOKEN;
if (!apiToken) {
  console.error('Set UNLEASH_API_TOKEN to a client token for the environment to read');
  process.exit(1);
}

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
// ready and synchronized cover flags and dynamic configs
unleash.on('ready', () => console.log('ready'));
unleash.on('synchronized', () => console.log('synchronized'));

console.log(`Polling flags and dynamic configs from: ${url}`);

setInterval(() => {
  const config = getDynamicConfig(configName, { userId: '1232' }, fallback);
  console.log(`${flagName}=${isEnabled(flagName)} ${configName}=${JSON.stringify(config)}`);
}, 2000);
