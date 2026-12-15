// Type tests, checked by `tsc --noEmit -p tsconfig.test.json` (lines marked @ts-expect-error must NOT compile).
// The runtime part only makes sure the file loads; the checks are done by the compiler.
import { describe, expect, expectTypeOf, it } from "vitest";
import DevupAI, {
    ChatCompletionStream,
    DEFAULT_MAX_TOOL_ITERATIONS,
    ERROR_CODES,
    LengthFinishReasonError,
    MaxToolIterationsError,
    NOTICE_CODES,
    Stream,
    StructuredOutputParseError,
    jsonSchemaResponseFormat,
    parseRateLimit,
    standardSchemaResponseFormat,
    zodResponseFormat,
    type APIPromise,
    type ChatCompletion,
    type ChatCompletionChunk,
    type ChatCompletionCostEstimate,
    type ChatCompletionCountTokensParams,
    type ChatCompletionCreateParams,
    type ChatCompletionDeltaChunk,
    type ChatCompletionNotice,
    type ChatCompletionTokenCountResponse,
    type ChatCompletionToolRunResult,
    type DevUpBilling,
    type DevUpStreamBilling,
    type DevupAPIError,
    type EmbeddingCreateResponse,
    type ErrorCode,
    type ErrorResponse,
    type KnownErrorCode,
    type KnownNoticeCode,
    type ModelObject,
    type NoticeCode,
    type ParsedChatCompletion,
    type RateLimitInfo,
    type ReferenceAudioUploadResponse,
    type RerankCreateParams,
    type ResponseObject,
    type ResponseStreamEvent,
    type TokenUsage,
    type TranscriptionResponse,
    type TranscriptionVerboseResponse,
    type VideoParams,
    type VideoParamsInputs,
    type VideoParamsOption,
    type VideoParamsReferenceKind,
    type VideoParamsResolution,
    type WithResponse,
} from "../src/index";
import * as z from "zod";
// @ts-expect-error ChatCompletionBillingChunk was removed in 4.0.0
import type { ChatCompletionBillingChunk } from "../src/index";
import { createDevupAI } from "../src/provider";
import { MODEL_A, MODEL_B, TEST_KEY } from "./helpers/mock-fetch";

/** Compile-only: never called. */
function typeChecks(client: DevupAI): void {
    // stream_options compiles and selects the stream overload.
    const streamPromise = client.chat.completions.create({
        model: MODEL_A,
        messages: [{ role: "user", content: "Hi" }],
        stream: true,
        stream_options: { include_usage: true },
    });
    expectTypeOf(streamPromise).toEqualTypeOf<APIPromise<Stream<ChatCompletionChunk>>>();

    const params: ChatCompletionCreateParams = { model: MODEL_A, messages: [], stream_options: { include_usage: true } };
    void params;

    // Non-stream overload.
    const jsonPromise = client.chat.completions.create({ model: MODEL_A, messages: [] });
    expectTypeOf(jsonPromise).toEqualTypeOf<APIPromise<ChatCompletion>>();
    expectTypeOf(jsonPromise.withResponse()).toEqualTypeOf<Promise<WithResponse<ChatCompletion>>>();

    // Usage on the chunk without a cast; service_tier, system_fingerprint typed.
    const onChunk = (chunk: ChatCompletionChunk): number | undefined => {
        const tier: string | null | undefined = chunk.service_tier;
        const fp: string | undefined = chunk.system_fingerprint;
        void tier;
        void fp;
        return chunk.usage?.total_tokens;
    };
    void onChunk;
    expectTypeOf<ChatCompletionChunk["usage"]>().toEqualTypeOf<TokenUsage | undefined>();
    expectTypeOf<ChatCompletionChunk["_devup"]>().toEqualTypeOf<DevUpStreamBilling | undefined>();

    // "_devup" in chunk does not narrow to a billing-only member: choices stay available.
    const narrow = (chunk: ChatCompletionChunk): ChatCompletionChunk["choices"] => {
        if ("_devup" in chunk) return chunk.choices;
        return chunk.choices;
    };
    void narrow;

    // The deprecated alias is the same single type.
    expectTypeOf<ChatCompletionDeltaChunk>().toEqualTypeOf<ChatCompletionChunk>();

    // TokenUsage: no top-level reasoning_tokens.
    const usage: TokenUsage = {
        prompt_tokens: 1,
        completion_tokens: 1,
        total_tokens: 2,
        // @ts-expect-error reasoning_tokens lives in completion_tokens_details
        reasoning_tokens: 1,
    };
    void usage;

    // DevUpBilling: every field optional.
    const billing: DevUpBilling = {};
    void billing;
    const chat: ChatCompletion = { id: "x", object: "chat.completion", created: 1, model: MODEL_A, choices: [] };
    expectTypeOf(chat._devup).toEqualTypeOf<DevUpBilling | undefined>();

    // ModelObject.owned_by is a plain string.
    expectTypeOf<ModelObject["owned_by"]>().toEqualTypeOf<string>();

    // ModelObject.family (4.3.0) is an optional string: present only for a model that belongs to a family.
    expectTypeOf<ModelObject["family"]>().toEqualTypeOf<string | undefined>();
    const withoutFamily: Pick<ModelObject, "family"> = {};
    const withFamily: Pick<ModelObject, "family"> = { family: "fixture-family" };
    expectTypeOf(withoutFamily.family).toEqualTypeOf<string | undefined>();
    expectTypeOf(withFamily.family).toEqualTypeOf<string | undefined>();

    // ModelObject.lifecycle (4.4.1) is optional: present only for a model scheduled for retirement.
    expectTypeOf<ModelObject["lifecycle"]>().toEqualTypeOf<{ status: "deprecated"; sunset_at: string } | undefined>();
    const active: Pick<ModelObject, "lifecycle"> = {};
    const retiring: Pick<ModelObject, "lifecycle"> = { lifecycle: { status: "deprecated", sunset_at: "2027-01-31T00:00:00Z" } };
    expectTypeOf(active.lifecycle).toEqualTypeOf<{ status: "deprecated"; sunset_at: string } | undefined>();
    expect(retiring.lifecycle?.sunset_at).toBe("2027-01-31T00:00:00Z");

    // Rerank: return_documents is optional.
    const rerank: RerankCreateParams = { model: MODEL_B, query: "q", documents: ["a"] };
    void client.rerank.create(rerank);

    // Embeddings: number[] or a base64 string.
    expectTypeOf<NonNullable<EmbeddingCreateResponse["data"][number]["embedding"]>>().toEqualTypeOf<number[] | string>();

    // Transcriptions: overloads follow response_format; _devup and verbose fields are typed.
    const file = new Blob();
    expectTypeOf(client.audio.transcriptions.create({ file, response_format: "text" })).toEqualTypeOf<APIPromise<string>>();
    expectTypeOf(client.audio.transcriptions.create({ file, response_format: "verbose_json" })).toEqualTypeOf<APIPromise<TranscriptionVerboseResponse>>();
    expectTypeOf(client.audio.transcriptions.create({ file })).toEqualTypeOf<APIPromise<TranscriptionResponse>>();
    expectTypeOf<TranscriptionResponse["_devup"]>().toEqualTypeOf<DevUpBilling>();
    const verbose = (r: TranscriptionVerboseResponse): string | undefined => r.words?.[0]?.word ?? r.language ?? r.task;
    void verbose;

    // Responses: JSON and stream overloads, typed events.
    expectTypeOf(client.responses.create({ model: MODEL_A, input: "Hi" })).toEqualTypeOf<APIPromise<ResponseObject>>();
    expectTypeOf(client.responses.create({ model: MODEL_A, input: "Hi", stream: true })).toEqualTypeOf<APIPromise<Stream<ResponseStreamEvent>>>();
    const onEvent = (event: ResponseStreamEvent): string | undefined => {
        if (event.type === "error") {
            const code: string = event.code;
            return code;
        }
        return event.delta;
    };
    void onEvent;

    // models.retrieve and images.download signatures.
    expectTypeOf(client.models.retrieve(MODEL_A)).toEqualTypeOf<APIPromise<ModelObject>>();
    expectTypeOf(client.images.download("https://api.devupai.com/v1/images/proxy?d=a&s=b")).toEqualTypeOf<APIPromise<Response>>();
    expectTypeOf(client.images.download("https://api.devupai.com/v1/images/proxy?d=a&s=b", { headers: { Range: "bytes=0-1" } })).toEqualTypeOf<APIPromise<Response>>();
    // @ts-expect-error images.download takes the URL string, not the 3.x { url } object
    void client.images.download({ url: "https://example.com/a.png" });
    // @ts-expect-error images.proxy was renamed to images.download in 4.0.0, with no alias
    void client.images.proxy;

    // Error code is a plain string, never a union of codes.
    expectTypeOf<DevupAPIError["code"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<ErrorResponse["error"]["code"]>().toEqualTypeOf<string>();

    // Request options: second argument, or mixed into params (3.x).
    void client.balance.retrieve({ timeout: 1, maxRetries: 0, headers: { "X-A": "1" }, signal: null });
    void client.chat.completions.create({ model: MODEL_A, messages: [], timeout: 1 }, { streamIdleTimeout: 5 });

    // The ai integration has no completionModel.
    const integration = createDevupAI({ apiKey: TEST_KEY, models: [{ id: MODEL_A, supports: { structured_output: true } }] });
    // @ts-expect-error completionModel was removed in 4.0.0
    void integration.completionModel;

    // 4.4.0 additions: countTokens, parse, stream, runTools, uploadReference, rateLimit, codes, video_params.
    const countParams: ChatCompletionCountTokensParams = {
        model: MODEL_A,
        messages: [{ role: "developer", content: "Be concise." }],
        top_logprobs: 3,
        logit_bias: { "42": 1 },
        metadata: { tag: "v44" },
        verbosity: "low",
        safety_identifier: "user-hash",
        prompt_cache_key: "prefix-1",
        prompt_cache_options: { mode: "explicit", ttl: "5m" },
    };
    const countPromise = client.chat.completions.countTokens(countParams);
    expectTypeOf(countPromise).toEqualTypeOf<APIPromise<ChatCompletionTokenCountResponse>>();
    expectTypeOf<ChatCompletionTokenCountResponse["estimate"]>().toEqualTypeOf<ChatCompletionCostEstimate>();
    expectTypeOf<ChatCompletionTokenCountResponse["notices"]>().toEqualTypeOf<ChatCompletionNotice[] | undefined>();

    const schema = z.object({ answer: z.string(), score: z.number() });
    const parsedPromise = client.chat.completions.parse({
        model: MODEL_A,
        messages: [{ role: "user", content: "Hi" }],
        response_format: zodResponseFormat(schema, "answer_schema"),
    });
    expectTypeOf(parsedPromise).toEqualTypeOf<APIPromise<ParsedChatCompletion<{ answer: string; score: number }>>>();

    const jsonParsed = client.chat.completions.parse({
        model: MODEL_A,
        messages: [{ role: "user", content: "Hi" }],
        response_format: jsonSchemaResponseFormat({ type: "object" }, "plain", {
            validate: (raw) => ({ ok: Boolean(raw) }),
        }),
    });
    expectTypeOf(jsonParsed).toEqualTypeOf<APIPromise<ParsedChatCompletion<{ ok: boolean }>>>();

    const stdFormat = standardSchemaResponseFormat(
        {
            "~standard": {
                version: 1 as const,
                vendor: "test",
                validate: (v: unknown) => ({ value: v as { ok: boolean } }),
            },
        },
        { type: "object" },
        "std",
    );
    expectTypeOf(
        client.chat.completions.parse({
            model: MODEL_A,
            messages: [{ role: "user", content: "Hi" }],
            response_format: stdFormat,
        }),
    ).toEqualTypeOf<APIPromise<ParsedChatCompletion<{ ok: boolean }>>>();

    const helperStream = client.chat.completions.stream({
        model: MODEL_A,
        messages: [{ role: "user", content: "Hi" }],
    });
    expectTypeOf(helperStream).toEqualTypeOf<ChatCompletionStream<null>>();
    expectTypeOf(helperStream.finalDevup()).toEqualTypeOf<Promise<DevUpStreamBilling | null>>();
    expectTypeOf(helperStream.rateLimit).toEqualTypeOf<RateLimitInfo | null>();

    const toolRunPromise = client.chat.completions.runTools({
        model: MODEL_A,
        messages: [{ role: "user", content: "Hi" }],
        maxIterations: DEFAULT_MAX_TOOL_ITERATIONS,
        tools: [{ type: "function", function: { name: "noop", run: () => "ok" } }],
    });
    expectTypeOf(toolRunPromise).toEqualTypeOf<Promise<ChatCompletionToolRunResult>>();

    const uploadPromise = client.audio.uploadReference({ file: new Blob(), filename: "sample.wav" });
    expectTypeOf(uploadPromise).toEqualTypeOf<APIPromise<ReferenceAudioUploadResponse>>();

    expectTypeOf<WithResponse<ChatCompletion>["rateLimit"]>().toEqualTypeOf<RateLimitInfo | null>();
    expectTypeOf<Stream<ChatCompletionChunk>["rateLimit"]>().toEqualTypeOf<RateLimitInfo | null>();
    expectTypeOf<DevupAPIError["rateLimit"]>().toEqualTypeOf<RateLimitInfo | null>();
    expectTypeOf(parseRateLimit(new Headers())).toEqualTypeOf<RateLimitInfo | null>();

    expectTypeOf<ModelObject["video_params"]>().toEqualTypeOf<VideoParams | undefined>();
    expectTypeOf<VideoParams["resolutions"]>().toEqualTypeOf<VideoParamsResolution[] | undefined>();
    expectTypeOf<VideoParams["options"]>().toEqualTypeOf<VideoParamsOption[] | undefined>();
    expectTypeOf<VideoParams["inputs"]>().toEqualTypeOf<VideoParamsInputs | undefined>();
    expectTypeOf<NonNullable<NonNullable<VideoParamsInputs["references"]>["kinds"]["video"]>>().toEqualTypeOf<VideoParamsReferenceKind>();

    // Open unions for NoticeCode and ErrorCode accept both known codes and future codes.
    const knownNotice: KnownNoticeCode = NOTICE_CODES[0];
    const openNotice: NoticeCode = "future_notice_code";
    const knownError: KnownErrorCode = ERROR_CODES[0];
    const openError: ErrorCode = "future_error_code";
    void [knownNotice, openNotice, knownError, openError, LengthFinishReasonError, StructuredOutputParseError, MaxToolIterationsError];
}

describe("type tests (compile-time; see tsconfig.test.json)", () => {
    it("the type-check module loads", () => {
        expect(typeof typeChecks).toBe("function");
        expect(Stream).toBeDefined();
        const unused: ChatCompletionBillingChunk | undefined = undefined;
        expect(unused).toBeUndefined();
    });
});
