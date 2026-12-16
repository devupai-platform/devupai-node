/**
 * Public request and response types of the DEVUP AI API.
 *
 * Every type here is an alias of the schema generated from the OpenAPI document
 * (`src/internal/openapi-schema.ts`, produced by `npm run generate:types`). A schema that
 * takes additional properties (a model's own options) is narrowed with `OmitKnown`, never
 * with the built-in `Omit`, so its named fields keep their types.
 * Fields that carry files in multipart requests are typed as `Blob | File | Uint8Array`.
 */

import type { components, operations } from "./internal/openapi-schema";

type Schemas = components["schemas"];
type Operations = operations;

/** A file sent in a multipart request. */
type BinaryInput = Blob | File | Uint8Array;

/**
 * Removes the named keys `K` from `T` and keeps everything else, including an index
 * signature. The built-in `Omit` maps over `keyof T`, which an index signature widens to
 * `string | number`: the named fields would then lose their types (`model` would become an
 * optional `unknown`). This key-remapping form keeps them.
 */
type OmitKnown<T, K extends PropertyKey> = { [P in keyof T as P extends K ? never : P]: T[P] };

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

/** Billing metadata and notices attached to a response (`_devup`). Every field is optional; check for it before reading it. */
export type DevUpBilling = Schemas["DevUpBilling"];

/** Billing and timing metadata attached to the final chunk or event of a billed stream (`_devup`). */
export type DevUpStreamBilling = Schemas["DevUpStreamBilling"];

/** Token usage of a chat completion. */
export type TokenUsage = Schemas["TokenUsage"];

/** The body of an HTTP error response. `error.code` is a string; the codes you can act on are listed at https://docs.devupai.com/docs/errors. */
export type ErrorResponse = Schemas["ErrorResponse"];

// ---------------------------------------------------------------------------
// Chat completions
// ---------------------------------------------------------------------------

/** One part of a chat message's `content` array. */
export type ChatContentPart = Schemas["ChatContentPart"];

/** A text part of a chat message. */
export type ChatContentPartText = Schemas["ChatContentPartText"];

/** An image part of a chat message. */
export type ChatContentPartImageUrl = Schemas["ChatContentPartImageUrl"];

/** A PDF part of a chat message. */
export type ChatContentPartFile = Schemas["ChatContentPartFile"];

/** A message sent in `messages` of `POST /v1/chat/completions`. */
export type ChatCompletionMessageParam = Schemas["ChatCompletionRequest"]["messages"][number];

/** A message returned in `choices[].message` of a chat completion. */
export type ChatCompletionMessage = Schemas["ChatMessage"];

/** One choice of a chat completion. */
export type ChatCompletionChoice = Schemas["ChatCompletionResponse"]["choices"][number];

/** The response of `POST /v1/chat/completions` without streaming. */
export type ChatCompletion = Schemas["ChatCompletionResponse"];

/** The request body of `POST /v1/chat/completions`. */
export type ChatCompletionCreateParams = Schemas["ChatCompletionRequest"];

/** The request body of `POST /v1/chat/completions/count_tokens`. */
export type ChatCompletionCountTokensParams = ChatCompletionCreateParams;

/** An informational notice returned by `POST /v1/chat/completions/count_tokens`. */
export type ChatCompletionNotice = Schemas["ChatCompletionNotice"];

/** Cost and output-token estimate returned by `POST /v1/chat/completions/count_tokens`. */
export type ChatCompletionCostEstimate = Schemas["ChatCompletionCostEstimate"];

/** The response of `POST /v1/chat/completions/count_tokens`. */
export type ChatCompletionTokenCountResponse = Schemas["ChatCompletionTokenCountResponse"];

/** A chat completion message augmented with the parsed structured output value. */
export type ParsedChatCompletionMessage<T> = ChatCompletionMessage & {
    /** The parsed structured output value, or `null` when the model refused or no schema was requested. */
    parsed: T | null;
};

/** One choice of a parsed chat completion. */
export type ParsedChatCompletionChoice<T> = Omit<ChatCompletionChoice, "message"> & {
    message?: ParsedChatCompletionMessage<T>;
};

/** The response of `chat.completions.parse()` and schema-backed `chat.completions.stream().finalChatCompletion()`. */
export type ParsedChatCompletion<T> = Omit<ChatCompletion, "choices"> & {
    choices: ParsedChatCompletionChoice<T>[];
};

/** The request body of a streaming chat completion (`stream: true`). */
export type ChatCompletionCreateParamsStreaming = Omit<ChatCompletionCreateParams, "stream"> & {
    stream: true;
};

/** The request body of a chat completion without streaming. */
export type ChatCompletionCreateParamsNonStreaming = Omit<ChatCompletionCreateParams, "stream"> & {
    stream?: false;
};

/**
 * One event of a chat completion stream. When the model completes its reply, the last
 * chunk has an empty `choices` array and carries `usage`.
 */
export type ChatCompletionChunk = Schemas["ChatCompletionChunk"];

/** One choice of a chat completion chunk. */
export type ChatCompletionChunkChoice = ChatCompletionChunk["choices"][number];

/** The part of the message added by one chunk. */
export type ChatCompletionChunkDelta = ChatCompletionChunkChoice["delta"];

/**
 * @deprecated Use {@link ChatCompletionChunk}. Kept so code written for 3.x compiles.
 */
export type ChatCompletionDeltaChunk = ChatCompletionChunk;

/** The error event a chat completion stream sends when an error occurs after the stream has started. */
export type ChatCompletionStreamError = Schemas["ChatCompletionStreamError"];

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

/** The request body of `POST /v1/responses`. */
export type ResponseCreateParams = Schemas["ResponsesRequest"];

/** The request body of a streaming Responses request (`stream: true`). */
export type ResponseCreateParamsStreaming = Omit<ResponseCreateParams, "stream"> & {
    stream: true;
};

/** The request body of a Responses request without streaming. */
export type ResponseCreateParamsNonStreaming = Omit<ResponseCreateParams, "stream"> & {
    stream?: false;
};

/** The response of `POST /v1/responses`, also carried by some stream events in `response`. */
export type ResponseObject = Schemas["ResponsesResponse"];

/** The event types a `POST /v1/responses` stream sends. */
export type ResponseStreamEventType = Schemas["ResponsesStreamEventType"];

/** The last event of a Responses stream whose response could not be completed (`type: "error"`). */
export type ResponseStreamErrorEvent = Schemas["ResponsesStreamErrorEvent"];

/**
 * Any event of a Responses stream other than `error`: one of the listed types, or another
 * `response.*` event type of the OpenAI-compatible Responses API. Typed this way (and not as
 * any string) so that checking `type === "error"` selects {@link ResponseStreamErrorEvent}.
 */
type ResponseStreamDataEvent = Schemas["ResponsesStreamEvent"] & {
    type: Exclude<ResponseStreamEventType, "error"> | `response.${string}`;
};

/**
 * One event of a `POST /v1/responses` stream (`stream: true`). Switch on `type`;
 * `case "error"` gives a {@link ResponseStreamErrorEvent}. Skip any type your code does not handle.
 */
export type ResponseStreamEvent = ResponseStreamDataEvent | ResponseStreamErrorEvent;

// ---------------------------------------------------------------------------
// Embeddings and rerank
// ---------------------------------------------------------------------------

/** The request body of `POST /v1/embeddings`. */
export type EmbeddingCreateParams = Schemas["EmbeddingRequest"];

/** The response of `POST /v1/embeddings`. Each `embedding` is a `number[]`, or a base64 string when `encoding_format` is `base64`. */
export type EmbeddingCreateResponse = Schemas["EmbeddingResponse"];

/** The request body of `POST /v1/rerank`. */
export type RerankCreateParams = Schemas["RerankRequest"];

/** The response of `POST /v1/rerank`. */
export type RerankCreateResponse = Schemas["RerankResponse"];

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

/**
 * The request body of `POST /v1/images/generations` (JSON).
 *
 * Besides the fields listed here, a model can take options of its own, listed in
 * `image_params.options` of its model object ({@link ImageParams}): send each one under its
 * own name. A structured option (`kind` `structured`) is sent as a JSON value.
 */
export type ImageGenerateParams = Schemas["ImageGenerationRequest"];

/** The response of an image generation or edit. */
export type ImageGenerateResponse = Schemas["ImageGenerationResponse"];

/** An input image given as an object: `{ image_url }`, where the value is an HTTPS URL or a data URI. */
export type ImageInputUrl = Schemas["ImageInputUrl"];

/**
 * The fields of an image edit sent as JSON to `POST /v1/images/edits`: every input image
 * (`images`, `image`, `mask`, `markup`) is an HTTPS URL or a data URI, as a string or as `{ image_url }`.
 * A model's own options ({@link ImageParams}) are sent under their own names; a structured
 * option is sent as a JSON value.
 */
export type ImageEditJsonParams = Schemas["ImageEditJsonRequest"];

/** One input of a multipart image edit: a file, or an HTTPS URL or data URI as text. */
export type ImageEditInput = BinaryInput | string;

/**
 * The fields of an image edit sent as `multipart/form-data` to `POST /v1/images/edits`.
 *
 * A model's own options ({@link ImageParams}) are sent under their own names, as text
 * fields: a switch as `true` or `false`, a number as decimal text, and a structured option
 * (an object or a list) as one field whose value is its JSON text.
 */
export type ImageEditParams = OmitKnown<Schemas["ImageEditRequest"], "image" | "mask" | "markup"> & {
    /**
     * The image to edit, or several images in order; the first is the one a mask or markup
     * applies to. On some models the first image is edited and the others guide the edit:
     * `image_params.inputs.image.roles` of the model gives the role of each position
     * (`source` or `reference`), and `inputs.image.min` / `max` how many images it takes.
     */
    image?: ImageEditInput | ImageEditInput[];
    /**
     * A mask with the same width and height as the first image, marking the part to edit.
     * Only some models take a mask (`image_params.inputs.mask`); some need one on every
     * edit (`inputs.mask_required`). The format is the one the model lists in
     * `inputs.mask_format`: `alpha`, a PNG whose transparent areas mark the part to edit,
     * or `black_and_white`, an image where white marks the part to edit and black the part
     * to keep. Not with `markup`.
     */
    mask?: ImageEditInput;
    /**
     * On models that take it (`image_params.inputs.markup`): a transparent PNG with the same
     * width and height as the first image, with marks drawn over it that show the edit. Not
     * with `mask`.
     */
    markup?: ImageEditInput;
};

/**
 * The image options of a model (`image_params` of {@link ModelObject}): the image endpoints
 * it is served on, the options it takes with the values it accepts, the input images an
 * edit takes, and how it takes a prompt. Present on models that list image options.
 */
export type ImageParams = Schemas["ImageParams"];

/**
 * One option of a model in `image_params.options`. Without `kind`, it is a field of
 * {@link ImageGenerateParams}; with `kind`, it is an option of the model's own, sent under
 * the name in `field`.
 */
export type ImageParamsOption = Schemas["ImageParamsOption"];

/**
 * What an image edit takes besides the prompt (`image_params.inputs`): how many input
 * images and their roles, whether a mask or markup is taken or needed, and the mask format.
 */
export type ImageParamsInputs = Schemas["ImageParamsInputs"];

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------

/** The request body of `POST /v1/audio/speech`. */
export type SpeechCreateParams = Schemas["SpeechRequest"];

/** The response of `POST /v1/audio/speech`. */
export type SpeechResponse = Schemas["SpeechResponse"];

/** The fields of a transcription, sent as `multipart/form-data`. */
export type TranscriptionCreateParams = Omit<Schemas["TranscriptionRequest"], "file"> & {
    /** The audio file to transcribe. */
    file: BinaryInput;
};

/** The JSON response of a transcription (`response_format` `json`). */
export type TranscriptionResponse = Schemas["TranscriptionResponse"];

/** The JSON response of a transcription with `response_format` `verbose_json`. */
export type TranscriptionVerboseResponse = Schemas["TranscriptionVerboseResponse"];

/** Parameters for uploading a reference audio clip via `POST /v1/audio/upload-reference`. */
export interface ReferenceAudioUploadParams {
    /** The reference audio file (MP3, WAV, or M4A). */
    file: BinaryInput;
    /** Optional filename to attach to the multipart `file` part. */
    filename?: string;
}

/** The response of `POST /v1/audio/upload-reference`. */
export type ReferenceAudioUploadResponse = Schemas["ReferenceAudioUploadResponse"];

// ---------------------------------------------------------------------------
// Video
// ---------------------------------------------------------------------------

/** The request body of `POST /v1/video/generations`. */
export type VideoGenerationCreateParams = Schemas["VideoGenerationRequest"];

/** The first or last frame of a video: an HTTPS URL or a data URI, as a string or as `{ image_url }`. */
export type VideoFrameImage = Schemas["VideoFrameImage"];

/** A reference image of a video generation. */
export type VideoReferenceImage = Schemas["VideoReferenceImage"];

/** A reference video of a video generation. */
export type VideoReferenceVideo = Schemas["VideoReferenceVideo"];

/** A reference audio file of a video generation. */
export type VideoReferenceAudio = Schemas["VideoReferenceAudio"];

/** A voice audio sample attached to a reference item. */
export type VideoReferenceVoiceAudio = Schemas["VideoReferenceVoiceAudio"];

/** The fields of a video generation sent as `multipart/form-data`, as the API describes them. */
export type VideoGenerationFormRequest = Schemas["VideoGenerationFormRequest"];

/** One media input of a multipart video generation: a file, or an HTTPS URL or data URI as text. */
export type VideoMediaInput = BinaryInput | string;

/**
 * The fields of a video generation sent as `multipart/form-data`: the frames and reference
 * files are sent as files. A `reference_*` field takes one item or an array of items.
 */
export type VideoGenerationCreateFormParams = Omit<
    VideoGenerationFormRequest,
    "image" | "last_frame_image" | "reference_images" | "reference_videos" | "reference_audios"
> & {
    /** The first frame of the video. */
    image?: VideoMediaInput;
    /** The last frame of the video. */
    last_frame_image?: VideoMediaInput;
    /** Reference images, in order. */
    reference_images?: VideoMediaInput | VideoMediaInput[];
    /** Reference videos, in order. */
    reference_videos?: VideoMediaInput | VideoMediaInput[];
    /** Reference audio files, in order. */
    reference_audios?: VideoMediaInput | VideoMediaInput[];
};

/** One key point of a video edit in `key_points` mode. */
export type VideoKeyPoint = {
    x: number;
    y: number;
    type: "positive" | "negative";
};

/** The fields of a video edit, sent as `multipart/form-data`. */
export type VideoEditCreateParams = Omit<Schemas["VideoEditRequest"], "video" | "mask" | "key_points"> & {
    /** Source video file for editing. */
    video: BinaryInput;
    /** Mask video for region-based editing. */
    mask?: BinaryInput;
    /** Key points for `key_points` mode: a JSON string or an array (sent as a JSON string). */
    key_points?: string | VideoKeyPoint[];
};

/** The response of a video generation or edit. */
export type VideoGenerationResponse = Schemas["VideoGenerationResponse"];

/** Video generation options supported by a model (`video_params` of {@link ModelObject}). */
export type VideoParams = Schemas["VideoParams"];

/** One resolution preset listed in `video_params.resolutions`. */
export type VideoParamsResolution = Schemas["VideoParamsResolution"];

/** One video option listed in `video_params.options`. */
export type VideoParamsOption = Schemas["VideoParamsOption"];

/** Input frame and reference limits listed in `video_params.inputs`. */
export type VideoParamsInputs = Schemas["VideoParamsInputs"];

/** Per-kind limits for reference media listed in `video_params.inputs.references.kinds`. */
export type VideoParamsReferenceKind = Schemas["VideoParamsReferenceKind"];

// ---------------------------------------------------------------------------
// Models, account and health
// ---------------------------------------------------------------------------

/** One model of `GET /v1/models`. On models that list image options, `image_params` gives them ({@link ImageParams}). */
export type ModelObject = Schemas["ModelObject"];

/** The response of `GET /v1/models`. */
export type ModelListResponse = Schemas["ModelListResponse"];

/** The response of `GET /v1/user/balance`. */
export type BalanceResponse = Schemas["BalanceResponse"];

/** The response of `GET /v1/me`: the profile of the account that owns the API key. */
export type AccountProfile = Schemas["AccountProfile"];

/** Where to fetch the account's profile picture (`GET /v1/me/avatar`), and its current `etag`. */
export type AccountAvatar = Schemas["AccountAvatar"];

/** The response of `GET /health`. */
export type HealthResponse = Schemas["HealthResponse"];

// ---------------------------------------------------------------------------
// Compute (client.compute.*)
// ---------------------------------------------------------------------------

/**
 * A response value with the values known today, open to a value added later: autocomplete
 * offers the known ones, and a new one is still accepted (the SDK never rejects it at run time).
 */
type Open<T extends string> = T | (string & {});

/** The query parameters of a compute operation (all optional). */
type ComputeQuery<K extends keyof Operations> = NonNullable<Operations[K]["parameters"]["query"]>;

/** A page of a compute list: `object`, `data`, `has_more`, `first_id` and `last_id`. */
type ComputeListOf<T> = Schemas["ComputeListBase"] & { data: T[] };

/** How available a compute type is now (`high`, `medium`, `low`, `unavailable`, or a later value). */
export type ComputeAvailability = Open<Schemas["ComputeAvailability"]>;

/** A network volume type (`standard`, `high_performance`, or a later value). */
export type ComputeVolumeType = Open<Schemas["ComputeVolume"]["type"]>;

/** The kind of sign-in credential of an instance (`jupyter`, `api_key`, `admin_password`, or a later value). */
export type ComputeCredentialKind = Open<Schemas["ComputeInstanceCredential"]["kind"]>;

/** The status of a compute instance (`pending`, `running`, `stopping`, `stopped`, `terminating`, `terminated`, `failed`, or a later value). */
export type ComputeInstanceStatus = Open<Schemas["ComputeInstanceStatus"]>;

/** One GPU type of `GET /v1/compute/gpu-types`. Its `id` is a plain string, as the catalog lists it. */
export type ComputeGpuType = OmitKnown<Schemas["ComputeGpuType"], "availability"> & { availability: ComputeAvailability };

/** The response of `GET /v1/compute/gpu-types`. */
export type ComputeGpuTypeList = ComputeListOf<ComputeGpuType>;

/** The query of `GET /v1/compute/gpu-types`. */
export type ComputeGpuTypeListParams = ComputeQuery<"listComputeGpuTypes">;

/** One size of a CPU type: send its `vcpu_count` when you create a CPU instance. */
export type ComputeCpuSize = Schemas["ComputeCpuSize"];

/** One CPU type of `GET /v1/compute/cpu-types`. Its `id` is a plain string, as the catalog lists it. */
export type ComputeCpuType = OmitKnown<Schemas["ComputeCpuType"], "availability"> & { availability: ComputeAvailability };

/** The response of `GET /v1/compute/cpu-types`. */
export type ComputeCpuTypeList = ComputeListOf<ComputeCpuType>;

/** The query of `GET /v1/compute/cpu-types`. */
export type ComputeCpuTypeListParams = ComputeQuery<"listComputeCpuTypes">;

/** One region of `GET /v1/compute/regions`. */
export type ComputeRegion = OmitKnown<Schemas["ComputeRegion"], "volume_types"> & { volume_types: ComputeVolumeType[] };

/** The response of `GET /v1/compute/regions`. */
export type ComputeRegionList = ComputeListOf<ComputeRegion>;

/** One template of `GET /v1/compute/templates`. Send its `id` as `template` when you create an instance. */
export type ComputeTemplate = OmitKnown<Schemas["ComputeTemplate"], "type" | "source" | "credential_kind"> & {
    type: Open<Schemas["ComputeTemplate"]["type"]>;
    source: Open<Schemas["ComputeTemplate"]["source"]>;
    credential_kind?: ComputeCredentialKind;
};

/** The response of `GET /v1/compute/templates`. */
export type ComputeTemplateList = ComputeListOf<ComputeTemplate>;

/** The query of `GET /v1/compute/templates`. */
export type ComputeTemplateListParams = ComputeQuery<"listComputeTemplates">;

/** The body of `POST /v1/compute/quotes`: a GPU instance, a CPU instance or a network volume configuration. */
export type ComputeQuoteCreateParams = Schemas["ComputeQuoteRequest"];

/** The response of `POST /v1/compute/quotes`: the prices of the configuration, in DZD with at most 6 decimals. */
export type ComputeQuote = Schemas["ComputeQuote"];

/** The response of `GET /v1/compute/limits`: the account's compute limits, consent and readiness. */
export type ComputeLimits = Schemas["ComputeLimits"];

/** The response of `GET /v1/compute/usage`: compute charges per day or month, as 6-decimal DZD strings. */
export type ComputeUsageTotals = OmitKnown<Schemas["ComputeUsageTotals"], "granularity"> & {
    granularity: Open<Schemas["ComputeUsageTotals"]["granularity"]>;
};

/** The query of `GET /v1/compute/usage`. */
export type ComputeUsageRetrieveParams = ComputeQuery<"getComputeUsage">;

/** A compute instance. Its `status` accepts a value added later. */
export type ComputeInstance = OmitKnown<Schemas["ComputeInstance"], "status" | "credential"> & {
    status: ComputeInstanceStatus;
    /** The kind of sign-in credential the instance has, or null. Read the credential with `instances.credentials.retrieve(id)`. */
    credential: { kind: ComputeCredentialKind } | null;
};

/** The response of `GET /v1/compute/instances`. */
export type ComputeInstanceList = ComputeListOf<ComputeInstance>;

/** The query of `GET /v1/compute/instances`. */
export type ComputeInstanceListParams = ComputeQuery<"listComputeInstances">;

/** The body of `POST /v1/compute/instances`: a GPU or a CPU instance. */
export type ComputeInstanceCreateParams = Schemas["ComputeInstanceCreateRequest"];

/**
 * The sign-in credential returned once, by the create. `secret` is absent when it cannot be read
 * now: read it later with `instances.credentials.retrieve(id)`. `console.log` and `util.inspect`
 * show `secret` as `'***'`; the field itself keeps the real value.
 */
export type ComputeCreatedInstanceCredential = {
    kind: ComputeCredentialKind;
    /** The login name, when the kind has one. */
    login: string | null;
    /** The secret. Store it safely and never log it. */
    secret?: string;
};

/** The response of `POST /v1/compute/instances`: the instance, with its sign-in credential once. */
export type ComputeCreatedInstance = OmitKnown<ComputeInstance, "credential"> & {
    credential?: ComputeCreatedInstanceCredential | null;
};

/**
 * The response of `GET /v1/compute/instances/{id}/credentials`. `console.log` and `util.inspect`
 * show `secret` as `'***'`; the field itself keeps the real value.
 */
export type ComputeInstanceCredential = OmitKnown<Schemas["ComputeInstanceCredential"], "kind"> & { kind: ComputeCredentialKind };

/** One line of `GET /v1/compute/instances/{id}/charges`. Amounts are 6-decimal DZD strings. */
export type ComputeCharge = OmitKnown<Schemas["ComputeCharge"], "type" | "billed_status"> & {
    type: Open<"charge" | "credit">;
    billed_status: Open<"running" | "stopped"> | null;
};

/** The response of `GET /v1/compute/instances/{id}/charges`. */
export type ComputeChargeList = ComputeListOf<ComputeCharge> & { range: Schemas["ComputeUsageRange"] };

/** The query of `GET /v1/compute/instances/{id}/charges`. */
export type ComputeChargeListParams = ComputeQuery<"listComputeInstanceCharges">;

/** The response of `GET /v1/compute/instances/{id}/load`. */
export type ComputeLoadSeries = OmitKnown<Schemas["ComputeLoadSeries"], "resolution"> & {
    resolution: Open<Schemas["ComputeLoadSeries"]["resolution"]>;
};

/** The query of `GET /v1/compute/instances/{id}/load`. */
export type ComputeLoadRetrieveParams = ComputeQuery<"getComputeInstanceLoad">;

/** A network volume. */
export type ComputeVolume = OmitKnown<Schemas["ComputeVolume"], "type"> & { type: ComputeVolumeType };

/** The response of `GET /v1/compute/volumes`. */
export type ComputeVolumeList = ComputeListOf<ComputeVolume>;

/** The query of `GET /v1/compute/volumes`. */
export type ComputeVolumeListParams = ComputeQuery<"listComputeVolumes">;

/** The body of `POST /v1/compute/volumes`. */
export type ComputeVolumeCreateParams = Schemas["ComputeVolumeCreateRequest"];

/** The response of `DELETE /v1/compute/volumes/{id}`. */
export type ComputeVolumeDeleted = Schemas["ComputeVolumeDeleted"];
