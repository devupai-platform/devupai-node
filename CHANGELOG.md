# Changelog

All notable changes to the `devupai` package are listed here. Earlier 3.x
entries are in [docs/v3/CHANGELOG_V3.md](https://github.com/devupai-platform/devupai-node/blob/main/docs/v3/CHANGELOG_V3.md).

## [4.6.0]

No breaking changes. Adds the automatic delete time of compute instances, the
spending cap of the compute API key, the idempotency window and a `name` filter
to `client.compute`. Upgrade with `npm install devupai@latest`.

### Added

- `auto_terminate_after_minutes` on `client.compute.instances.create()`: the
  instance is deleted by itself that many minutes after its first start. The
  allowed range is set by DEVUP AI; a value outside it answers 400
  `validation_error`.
- `auto_terminate_at` on every compute instance: Unix seconds, or `null` when
  no time was set. It is deleted at this time or shortly after. Charges end
  when it is deleted.
- `idempotency_window_hours`, `spending_cap_dzd` and `spending_cap_used_dzd` on
  `client.compute.limits.retrieve()`. A create sent again with the same
  `Idempotency-Key` returns the first answer while the key is kept. Both cap
  fields are `null` when the compute API key has no spending cap.
- A `name` filter on `client.compute.instances.list()`: only the instances
  whose `name` is exactly that value.
- 402 `budget_exhausted` (`PaymentRequiredError`) on `instances.create()`,
  `instances.start()` and `volumes.create()` when the compute API key has
  reached its spending cap; the code was already in `ERROR_CODES`. The running
  instances created with the key are stopped shortly after the cap is reached.
  Stopped instances and volumes are still charged, so the charges can go a
  little past the cap.

### Docs

- README: the new create option, `auto_terminate_at`, the limits fields, the
  `name` filter, the `budget_exhausted` row in the compute errors table, and
  how long an `Idempotency-Key` is kept. The bundled types follow API
  reference 1.11.0.

## [4.5.0]

No breaking changes. The SDK now drives DEVUP Compute from your code: GPU and
CPU instances, network volumes, the catalog, quotes and account limits, with a
compute API key and safe retries of every create. Upgrade with
`npm install devupai@latest`.

### Added

- `client.compute`: `gpuTypes.list()`, `cpuTypes.list()`, `regions.list()`,
  `templates.list()`, `quotes.create()`, `limits.retrieve()` and
  `usage.retrieve()`; `instances.create()`, `list()`, `retrieve()`, `stop()`,
  `start()` and `delete()`, with `instances.credentials.retrieve()`,
  `instances.charges.list()` and `instances.load.retrieve()`; and
  `volumes.create()`, `list()`, `retrieve()` and `delete()`. Server-side only.
- The `computeApiKey` client option, or the `DEVUP_COMPUTE_KEY` environment
  variable. The compute API key is sent only to the compute endpoints, and the
  model API key is never sent to them.
- Safe creates: `instances.create()` and `volumes.create()` send an
  `Idempotency-Key` (a new UUID for each call, or your own `idempotencyKey`)
  and the same key on every retry. `promise.idempotencyKey`,
  `error.idempotencyKey` and `withResponse()` (`idempotencyKey`,
  `idempotentReplayed`) give it back, so a create that timed out can be sent
  again without starting a second instance or volume.
- `console.log` and `util.inspect` show the client's API key and the `secret`
  of an instance credential as `'***'`; the fields keep their real values.
- `MissingAPIKeyError`, a subclass of `AuthenticationError`: the SDK refused a
  call before sending it because the key it needs was not given.
- The 34 compute error codes in `ERROR_CODES`, and the compute types
  (`ComputeInstance`, `ComputeVolume`, `ComputeQuote` and the others).

### Changed

- `apiKey` is optional in the type: a client without it refuses model methods
  locally with `MissingAPIKeyError`.

### Docs

- README: a Compute section (keys, quotes, safe retries, the credential,
  lists, errors) and compute rows in the configuration and retries tables. The
  bundled types follow API reference 1.10.0.

## [4.4.1]

No breaking changes. Model objects now include the retirement schedule the
API returns. Upgrade with `npm install devupai@latest`.

### Added

- `lifecycle` on model objects (`client.models.list()` and
  `client.models.retrieve()`): `{ status, sunset_at }`, present only when the
  model is scheduled for retirement. From `sunset_at` on, the model is no
  longer listed and requests to it return HTTP 410 `model_retired`.

### Docs

- Money figures in DZD (`cost_dzd`, `balance_dzd` and the others) are
  described as given to 6 decimals, and rerank `relevance_score` as returned
  as the model gives it.

## [4.4.0]

No breaking changes. Full parity with the DEVUP AI API (OpenAPI 1.7.0), plus
ergonomic helpers for structured outputs, streaming, tool loops, token
counting, and voice reference uploads. Core SDK keeps zero runtime
dependencies (`zod` v4 is an optional peer dependency). Upgrade with
`npm install devupai@latest`.

### Added

- `client.chat.completions.countTokens()` for
  `POST /v1/chat/completions/count_tokens`: estimate input tokens and DZD cost
  before sending a chat completion, without running the model or incurring a
  charge. Exports `ChatCompletionCountTokensParams`,
  `ChatCompletionTokenCountResponse`, `ChatCompletionCostEstimate`, and
  `ChatCompletionNotice`.
- `client.chat.completions.parse()` for typed structured outputs with
  `zodResponseFormat()` (Zod v4 optional peer dependency),
  `standardSchemaResponseFormat()`, and `jsonSchemaResponseFormat()`. Returns
  `choices[].message.parsed` (`null` on `message.refusal`), throws typed
  `LengthFinishReasonError` on `finish_reason: "length"`, and throws
  `StructuredOutputParseError` on local validation failures without retrying
  the billed request.
- `client.chat.completions.stream()` returning `ChatCompletionStream<T>`:
  automatically sends `stream: true` and `stream_options: { include_usage: true }`,
  emits `content`, `reasoning`, `toolCall`, `chunk`, `error`, and `end`,
  accumulates the final completion (`finalChatCompletion()`, `finalContent()`,
  `finalMessage()`, `finalUsage()`, `finalDevup()`), supports optional schema
  parsing and `abort()`, and surfaces in-band errors after HTTP 200 as the
  typed `DevupAPIError`.
- `client.chat.completions.runTools()` for bounded multi-turn tool execution
  with `DEFAULT_MAX_TOOL_ITERATIONS` (10), `MaxToolIterationsError`, abort
  propagation, aggregated token `usage`, per-turn `_devup` list, and
  tool-error feedback to the model. Every iteration sends a separate billed
  request under the unchanged billed retry policy.
- `client.audio.uploadReference()` for `POST /v1/audio/upload-reference`:
  upload an MP3, WAV, or M4A clip for voice-cloning speech requests. Exports
  `ReferenceAudioUploadParams` and `ReferenceAudioUploadResponse`.
- Typed `rateLimit` (`RateLimitInfo | null`) and `parseRateLimit(headers)` on
  `.withResponse()`, `Stream`, `ChatCompletionStream`, and `DevupAPIError`,
  parsed from `X-RateLimit-*` response headers.
- `NOTICE_CODES` (`KnownNoticeCode`, `NoticeCode`) and `ERROR_CODES`
  (`KnownErrorCode`, `ErrorCode`) constants covering documented customer-facing
  notice and public API error codes as open string unions.
- Full OpenAPI 1.7.0 type updates: `"developer"` message role, `refusal` on
  `ChatCompletionMessage` and `ChatCompletionChunkDelta`, `top_logprobs`,
  `logit_bias`, `metadata`, `verbosity`, `safety_identifier`,
  `prompt_cache_key`, `prompt_cache_options`, `DevUpBilling.latency_ms`,
  `DevUpStreamBilling` (`latency_ms`, `ttft_ms`) on `ChatCompletionChunk._devup`
  and `ResponseStreamEvent._devup`, and `ModelObject.video_params` with
  `VideoParams`, `VideoParamsResolution`, `VideoParamsOption`,
  `VideoParamsInputs`, and `VideoParamsReferenceKind`.

## [4.3.1]

No breaking changes. A request whose answer carries `x-should-retry: false`
is not sent again. Upgrade with `npm install devupai@latest`.

### Changed

- The `DevupAI` client does not send a request again when its answer carries
  `x-should-retry: false`, whatever the status, the method or `maxRetries`.
  This applies to every method, to `.withResponse()` calls and to streams.
  The error you receive is the same as before. Any other value of the
  header, or no header, keeps the retries described in the README;
  `x-should-retry: true` adds no retries.

## [4.3.0]

No breaking changes. An HTTP 415 answer is now an
`UnsupportedMediaTypeError`, so its `name` is `UnsupportedMediaTypeError`
instead of `DevupAPIError`; it is still an instance of `DevupAPIError`.

### Added

- `UnsupportedMediaTypeError` for HTTP 415 answers. It extends
  `DevupAPIError`, so existing `instanceof DevupAPIError` checks keep working.
- `family` on model objects: a short key for the model's family, present when
  the model belongs to one.

### Changed

- Type descriptions and examples match the current API reference, including
  HTTP 413 on `audio.speech.create()` and `inference.run()`, and the
  documented error codes `DEVUP_COMPUTE_ERROR` (502), `server_error` (500)
  and `request_outcome_pending` (409).
- Supports every Node.js 22 release: `engines.node` is now `>=22.0.0` (was
  `>=22.12.0`).

### Docs

- The `ConflictError` and `InternalServerError` descriptions now say when to
  check a request's outcome before sending it again.

## [4.2.0]

No breaking changes to method signatures. Retries on billed requests are
narrower; see "Changed". HTTP 400, 402, 413 and 422 errors are now instances
of their own `DevupAPIError` subclasses, so their `name` is the subclass name.
The image request types accept any extra key, so a misspelled option name
compiles and is sent as is.

### Added

- `image_params` on `ModelObject`, from `client.models.list()` and
  `client.models.retrieve(id)`: a model's image options with the values they
  take, the image endpoints it is served on, the input images an edit takes,
  the mask format, and its prompt rule. New types `ImageParams`,
  `ImageParamsOption`, and `ImageParamsInputs`.
- `client.images.generate()` and `client.images.edit()` accept, without a
  type error, the options of a model's own that it lists in
  `image_params.options`, under their own name (their values are typed
  `unknown`; `image_params` describes them). A structured value (a list or an
  object) is sent as a JSON value, and as one JSON field in
  `multipart/form-data`. `ImageEditParams` keeps `model` required.
- Error subclasses `BadRequestError` (400), `PaymentRequiredError` (402),
  `PayloadTooLargeError` (413), and `UnprocessableEntityError` (422). All
  extend `DevupAPIError`; the existing classes and `instanceof` checks are
  unchanged. `error.code` names the reason, for example
  `missing_required_parameter` or `payload_too_large`.
- `npm run sync:spec -- --from <path>` copies the API description from the
  given file.

### Changed

- Retries of the `DevupAI` client on billed requests (chat completions,
  Responses, embeddings, rerank, `images.generate()`, `images.edit()`, speech,
  transcriptions, video, and `inference.run()`): only 429 and 503 answers,
  with `Retry-After` honoured, and a connection that could not be opened are
  retried. A 408, 502 or 504 answer, or a connection lost after the request
  may have been sent, is returned to the caller, because the request may
  already have been processed and charged. Other requests keep the previous
  retries. `maxRetries` is unchanged, and `maxRetries: 0` still turns retries
  off. Calls made through `devupai/ai` keep the AI SDK's own retries; the
  README shows how to turn them off.
- The bundled API description and the generated types match the current API:
  - options of a model's own, and `image_params` on the model object;
  - HTTP 400 `missing_required_parameter` for a required option, image, or
    mask;
  - prompt rules per model: no prompt, an optional prompt, and a longest
    prompt counted in Unicode code points (an emoji counts as one);
  - input image limits per model, mask formats (`alpha`, `black_and_white`),
    and models that need a mask;
  - HTTP 400 `content_policy_violation` on both image endpoints, not charged;
  - HTTP 413 `payload_too_large` on embeddings, rerank, Responses, and
    transcriptions above 10,485,760 bytes (10 MiB);
  - HTTP 404 `reference_audio_not_found` on speech, for a reference clip that
    is not one of this account's clips;
  - HTTP 404 `model_not_found` for a model string that is malformed or longer
    than 200 characters;
  - HTTP 400 `invalid_value` for a multipart image field sent more than once.

### Fixed

- The README native inference example uses `"<model-id>"` and names the model
  types that endpoint serves, instead of an embeddings model.
- An `If-None-Match` header given in `headers` on a `GET` call gets the same
  result on a 304 Not Modified as `ifNoneMatch` (`null`, or the 304 `Response`
  for a method that returns a `Response`), instead of throwing.

### Docs

- README sections on model options and `image_params`, request size limits,
  retries and `Retry-After`, notice codes (`X-DEVUP-Warnings`) and messages
  (`_devup.warnings`), the `usage` chunk that ends every chat completion
  stream, the HTTP 403 of an expired generated-file link (generate the file
  again), the free sizes of `black-forest-labs/FLUX-1-schnell`, the new error
  classes, and the API behaviour since 4.1.0.
- The README states that new enum values may be added; the enum types stay as
  they are in this release.

## [4.1.0]

No breaking changes.

### Added

- `client.images.edit()` accepts a JSON form (`ImageEditJsonParams`): every
  input image is an `https://` URL or a `data:` URI, as a string or as
  `{ image_url }`. Several images are allowed in both forms (`images` or
  `image`; the first is the one a `mask` or `markup` applies to), and `markup`
  is a new optional input. The SDK sends JSON when no input is a file and
  `multipart/form-data` when any input is a file.
- Video generation with files: `client.video.generations.create()` sends
  `multipart/form-data` when any of `image`, `last_frame_image`,
  `reference_images`, `reference_videos`, or `reference_audios` is a file
  (`VideoGenerationCreateFormParams`); with strings only it sends JSON as
  before. New types `VideoGenerationFormRequest`, `VideoFrameImage`,
  `VideoReferenceImage`, `VideoReferenceVideo`, `VideoReferenceAudio`,
  `VideoReferenceVoiceAudio`, `VideoMediaInput`, and
  `VideoGenerationCreateFormParams`.
- `client.me.retrieve()` for `GET /v1/me` and `client.me.avatar()` for the
  account picture, with an `ifNoneMatch` option. Types `AccountProfile` and
  `AccountAvatar`.
- `client.inference.run()` accepts a `FormData` payload, sent as
  `multipart/form-data`, and the request option `responseType: "binary"`,
  which resolves to the native `Response` with its body unread.
- Transcriptions: `prompt`, `temperature`, and `timestamp_granularities`.
- `clientRequestId` (the `x-client-request-id` header) on `withResponse()`,
  on streams, and on `DevupAPIError`.
- `ifNoneMatch` on `client.models.list()` and `client.models.retrieve(id)`:
  the call resolves to `null` when the API answers 304 Not Modified, and
  `withResponse()` gives the 304 response and its `ETag`.
- Request and response types regenerated from the current API description:
  image options, `/v1/images/edits`, video options, frames, and reference
  media.

### Fixed

- `images.edit()` posts to `POST /v1/images/edits`, the endpoint the API
  documents for edits, and sends every field its type allows. The request and
  response shapes are unchanged.
- The README examples for Next.js use the current `ai` 7 helpers.
- The retry sentence lists 408.
- The links to the migration guide and the 3.x changelog work on npmjs.com.

## [4.0.0]

A major release. Upgrade steps, with before and after code, are in
[MIGRATION_V3_TO_V4.md](https://github.com/devupai-platform/devupai-node/blob/main/MIGRATION_V3_TO_V4.md).

### Breaking changes

- **Node.js 22.12.0 or later** (`engines.node` is `>=22.12.0`).
- **`devupai/ai` is rewritten for the Vercel AI SDK 7.** The peers are now
  `@ai-sdk/openai-compatible` `>=3 <4` and `@ai-sdk/provider` `>=4 <5`, both
  optional, and both are needed to use the integration. The integration is
  ESM-only (no `require` entry) and returns V4 model types (`LanguageModelV4`,
  `EmbeddingModelV4`, `ImageModelV4`). `completionModel` and
  `textEmbeddingModel` are removed (use `embeddingModel`); `imageModel` rejects
  input images and masks. A missing API key throws `LoadAPIKeyError` when a
  request is made. The settings type is `DevupAIIntegrationSettings` and the
  integration type `DevupAIIntegration`; the 3.x type names remain as
  deprecated aliases.
- **`ChatCompletionChunk` is one type.** `ChatCompletionBillingChunk` is
  removed, so `"_devup" in chunk` no longer narrows. The last chunk of a
  completed reply has an empty `choices` array and carries `usage`.
  `ChatCompletionDeltaChunk` remains as a deprecated alias of
  `ChatCompletionChunk`.
- **An error reported inside a stream throws.** Chat completion and Responses
  streams throw a `DevupAPIError` (with the error's `code` and the stream's
  `requestId`) instead of yielding the error as a chunk.
- **`images.proxy` renamed to `images.download(url)`**, with no alias. It takes
  the URL string itself (for example a `data[].url` value) instead of
  `{ url }`, and fetches a generated image or video file from the URL returned
  by the API. It accepts only URLs on the API's own origin, without a user name
  or password, and throws a `DevupAPIError` with code `invalid_url` ("images.download
  only fetches URLs returned by the API.") for any other URL, before a request
  is sent. It returns the native `Response` and never sends the API key.
- **`ModelObject.owned_by`** is typed `string`.
- **`DevUpBilling`:** `cost_dzd` and `balance_dzd` are optional, and `_devup` is
  optional on the responses where it can be absent.
- **`TokenUsage`:** the top-level `reasoning_tokens` field is removed; read
  `completion_tokens_details.reasoning_tokens`. `prompt_tokens_details` keeps
  `cached_tokens` only.
- **Embeddings:** `data[].embedding` is `number[] | string` (a base64 string
  when the request sets `encoding_format: "base64"`).
- **Every method returns an `APIPromise<T>`**, a `Promise` subclass. Code that
  awaits the result is unchanged.
- **Default retries and timeout.** Transient errors (408, 429, 502, 503, 504, network) are retried with backoff; set `maxRetries` to change it.
  The default `timeout` is 600000 ms (10 minutes) per call.
- **Typed timeouts and aborts.** A timeout throws `APITimeoutError` instead of
  a raw `AbortError`. A call whose `signal` is already aborted rejects before a
  request is sent, with the signal's reason. `timeout: 0` throws a `TypeError`.
  For streams, `timeout` covers only the time until the response headers
  arrive; `streamIdleTimeout` bounds the time a stream may go without data.
- **Error messages and classes.** An error response with an empty body has the
  message `HTTP <status>`. A successful response whose body is not valid JSON
  throws a `DevupAPIError` ("The response body is not valid JSON."). A network
  error in the middle of a stream throws an `APIConnectionError`.
- **Header values.** An `apiKey` or a header value that contains a line break
  or a NUL character throws a `TypeError`, before a request is sent.
- **`DevupAI` resource properties are `readonly`.**

### Notes

- `message.content` can be `null` (for example on replies with tool calls);
  check it before use. Before and after code is in
  [MIGRATION_V3_TO_V4.md](https://github.com/devupai-platform/devupai-node/blob/main/MIGRATION_V3_TO_V4.md#15-messagecontent-can-be-null).

### Added

- `client.responses.create()` for `POST /v1/responses`, with JSON responses and
  `stream: true` (a typed `ResponseStreamEvent` union).
- `client.models.retrieve(id)`; ids that contain `/` are encoded by the SDK.
- `.withResponse()` on every call: `{ data, response, requestId, warnings }`.
  Streams expose `response`, `requestId`, and `warnings`.
- `warnings`: informational notices about how the request was handled, read
  from the `X-DEVUP-Warnings` header, on `withResponse()`, streams, and errors.
- Error subclasses: `AuthenticationError` (401), `PermissionDeniedError` (403),
  `NotFoundError` (404), `ConflictError` (409), `RateLimitError` (429),
  `InternalServerError` (500 and up), `APIConnectionError`, and
  `APITimeoutError`. All extend `DevupAPIError`, so existing
  `instanceof DevupAPIError` checks keep working.
- `DevupAPIError` gains `param`, `retryAfterMs`, and `warnings`.
- Client options `maxRetries`, `timeout`, `streamIdleTimeout`, `fetch`, and
  `onDebug`. Request options `maxRetries` and `streamIdleTimeout`.
- Request options can be passed as a second argument to every method. Passing
  them inside the request parameters, as in 3.x, still works.
- `stream_options` on chat completion requests, and typed `usage`,
  `service_tier`, and `system_fingerprint` on `ChatCompletionChunk`.
- Transcriptions: `_devup` and the `verbose_json` fields.
- `User-Agent: devupai-node/<version>` on every request.
- `DevupAI` is also available as a named export.
- `devupai/ai`: a `models` setting that takes model data from
  `GET /v1/models` and uses each model's `supports.structured_output` flag; a
  `fetch` setting; `streamText` reports `usage` (streaming requests send
  `stream_options: { include_usage: true }`); `User-Agent` on every request.
- Request and response types are generated from the DEVUP AI OpenAPI
  specification (`npm run sync:spec`, `npm run generate:types`,
  `npm run check:types`).

### Fixed

- `models.list()` sends the API key.
- `rerank.create()`: `return_documents` is optional.
- A stream event that cannot be parsed is skipped and reported to `onDebug`
  as a `malformed_frame` event.
- An already-aborted `signal` is honoured, and abort listeners are removed
  when a call ends.

### Removed

- `ChatCompletionBillingChunk`.
- `TokenUsage.reasoning_tokens` (top level).
- `completionModel`, `textEmbeddingModel`, and image edits in `devupai/ai`.
- The `generate:provenance` script.
