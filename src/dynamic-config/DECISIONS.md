# Dynamic configuration in the SDK: decisions

## 1. Configurations poll separately from flags

Configurations come from `/api/client/dynamic-configs`, polled by a second
repository with its own interval, ETag, backup and bootstrap. Flags change
often and are small; configurations are large and change rarely. One poll
loop would make every flag change re-download every configuration, or slow
flags down to the configuration cadence. The two loops share nothing but the
URL, headers and the HTTP client. Configurations only poll, never stream.

The repository is the same class as for flags, given an endpoint path and a
storage key. The config endpoint answers in the client features format on
purpose, so the SDK keeps one parser, one store and one evaluation engine.

## 2. Configurations are opt-in

Polling starts only when `experimentalDynamicConfig` is given. The endpoint
exists on enterprise servers behind a flag; polling it by default would make
every other server answer 404 and back off for nothing. The options live in
one experimental object so later additions (typed schemas, streaming) do not
spread over the top-level config.

Backup and bootstrap are configured per repository. `bootstrapOverride` for
configurations is its own option with its own default, so protecting the flag
backup does not change how configuration bootstrap behaves. The configuration
storage provider defaults to the flag one, under a separate key, so a custom
store (for example Redis) holds both unless told otherwise.

## 3. `getDynamicConfig` returns the value and requires a fallback

`getDynamicConfig(name, context, fallback)` returns the configuration value, nothing
else. The fallback is required: a configuration drives behaviour, so there is
no sensible SDK-wide default as `false` is for a flag. Until configurations
are ready, when a configuration is unknown, or when its payload cannot be
read, the fallback is returned. So is it when dynamic configuration is not
enabled at all: like every other evaluation call in the SDK, `getDynamicConfig`
never throws, a misconfiguration is a warning, not an exception on the request
path. Typed values from the configuration's JSON
schema are the next step.

## 4. The version is an SDK concern, reported in metrics

The server names each value variant `<version>:<label>`. The SDK parses the
version out and counts, per configuration, how often each version was served
in `bucket.dynamicConfigs[name][version]` of the usual metrics report. That tells
the server which SDKs lag behind. The version is not returned to the
application. The `dynamicConfigs` field is only sent when non-empty, so servers
that do not know it keep receiving the report they expect. Serving a
configuration counts nothing in `bucket.toggles`: a configuration is not a
flag and should not appear in flag metrics.

## 5. `ready` and `synchronized` cover configurations, no new events

When dynamic configuration is enabled, `ready` fires once flags and
configurations both have data from any source, and `synchronized` once both
have been fetched from the server, so `startUnleash` waits for both. There is
no separate event: every event added to an SDK has to be mirrored across all
SDKs and can never be removed, and the only real need here is a way to wait
until configurations are usable.

The price is startup coupling: an opted-in application whose configuration
endpoint is unavailable does not become ready, and a slow configuration
response delays flag availability at boot. We accept that: an application
that asked for configurations is not ready without them. After startup the
two poll loops stay independent.
