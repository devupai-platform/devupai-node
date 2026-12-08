import {
    BILLED_POST_RETRY,
    DEFAULT_RETRY,
    type APIClient,
    type RequestOptions,
    type StreamConfig,
} from "../core/client";
import { APIPromise, type WithResponse } from "../core/api-promise";
import type { Stream } from "../core/streaming";
import { ChatCompletionStream, type ChatCompletionStreamParams } from "../lib/chat-stream";
import {
    isAutoParseableResponseFormat,
    parseCompletionChoices,
    type AutoParseableResponseFormat,
} from "../lib/schema";
import {
    runChatTools,
    type ChatCompletionToolRunParams,
    type ChatCompletionToolRunResult,
} from "../lib/tool-runner";
import type {
    ChatCompletion,
    ChatCompletionChunk,
    ChatCompletionCountTokensParams,
    ChatCompletionCreateParams,
    ChatCompletionCreateParamsNonStreaming,
    ChatCompletionCreateParamsStreaming,
    ChatCompletionTokenCountResponse,
    ParsedChatCompletion,
} from "../types";
import {
    APIResource,
    DEFAULT_STREAM_ERROR_MESSAGE,
    isRecord,
    prepareRequest,
    stringOrUndefined,
} from "./shared";

/** Parameters accepted by `client.chat.completions.parse()`. */
export type ChatCompletionParseParams<T = unknown> = Omit<
    ChatCompletionCreateParamsNonStreaming,
    "response_format"
> & {
    response_format: AutoParseableResponseFormat<T> | NonNullable<ChatCompletionCreateParams["response_format"]>;
};

/**
 * Reads the error event of a chat completion stream: an object with an `error`
 * object and no `choices`. Any other frame is a regular chunk.
 */
const chatStreamConfig: StreamConfig = {
    errorFrame(frame) {
        if (!isRecord(frame) || "choices" in frame || !isRecord(frame.error)) return null;
        const error = frame.error;
        return {
            message: stringOrUndefined(error.message) ?? DEFAULT_STREAM_ERROR_MESSAGE,
            code: stringOrUndefined(error.code),
            type: stringOrUndefined(error.type),
            param: stringOrUndefined(error.param) ?? null,
        };
    },
};

/** Chat completions: `POST /chat/completions`. */
export class Completions extends APIResource {
    /**
     * Creates a model response for the given chat conversation.
     *
     * With `stream: true` the result is a {@link Stream} of {@link ChatCompletionChunk}s;
     * send `stream_options: { include_usage: true }` to receive token usage on the final
     * chunk. An error event inside the stream is thrown as a `DevupAPIError` carrying the
     * error `code` and the request id of the stream.
     *
     * Request options (`signal`, `timeout`, `maxRetries`, `headers`, `streamIdleTimeout`)
     * can be passed as the second argument, or inside `params` as in 3.x; the second
     * argument wins.
     *
     * @example
     * ```ts
     * const completion = await client.chat.completions.create({
     *     model: "<model-id>",
     *     messages: [{ role: "user", content: "Hello" }],
     * });
     * ```
     */
    create(
        params: ChatCompletionCreateParamsStreaming & RequestOptions,
        options?: RequestOptions,
    ): APIPromise<Stream<ChatCompletionChunk>>;
    create(
        params: ChatCompletionCreateParamsNonStreaming & RequestOptions,
        options?: RequestOptions,
    ): APIPromise<ChatCompletion>;
    create(
        params: ChatCompletionCreateParams & RequestOptions,
        options?: RequestOptions,
    ): APIPromise<Stream<ChatCompletionChunk> | ChatCompletion>;
    create(
        params: (ChatCompletionCreateParams | ChatCompletionCreateParamsNonStreaming) & RequestOptions,
        options?: RequestOptions,
    ): APIPromise<Stream<ChatCompletionChunk> | ChatCompletion> {
        const { body, options: requestOptions } = prepareRequest(params, options);
        const request = {
            method: "POST" as const,
            path: "/chat/completions",
            body,
            auth: true,
            options: requestOptions,
            retry: BILLED_POST_RETRY,
        };
        if (body.stream === true) {
            return this._client.stream<ChatCompletionChunk>(request, chatStreamConfig);
        }
        return this._client.json<ChatCompletion>(request);
    }

    /**
     * Estimates the input token count and cost in DZD for a chat completion request without
     * running the model (`POST /chat/completions/count_tokens`).
     *
     * This endpoint is not billed and uses the standard non-billed retry policy.
     */
    countTokens(
        params: ChatCompletionCountTokensParams & RequestOptions,
        options?: RequestOptions,
    ): APIPromise<ChatCompletionTokenCountResponse> {
        const { body, options: requestOptions } = prepareRequest(params, options);
        return this._client.json<ChatCompletionTokenCountResponse>({
            method: "POST",
            path: "/chat/completions/count_tokens",
            body,
            auth: true,
            options: requestOptions,
            retry: DEFAULT_RETRY,
        });
    }

    /**
     * Sends a single non-streaming chat completion request and parses the structured output
     * into `choices[].message.parsed`.
     *
     * Accepts a schema built with `zodResponseFormat` (Zod v4),
     * `standardSchemaResponseFormat`, `jsonSchemaResponseFormat`, or a plain `json_schema`
     * `response_format` object. Never retries on local validation or length failures: one
     * call is one billed request under the standard billed POST retry policy.
     */
    parse<T = unknown>(
        params: ChatCompletionParseParams<T> & RequestOptions,
        options?: RequestOptions,
    ): APIPromise<ParsedChatCompletion<T>> {
        const { body, options: requestOptions } = prepareRequest(params, options);
        const originalFormat = body.response_format;

        const source: Promise<WithResponse<ParsedChatCompletion<T>>> = (async () => {
            const requestBody: Record<string, unknown> = {
                ...body,
                stream: false,
            };
            if (isAutoParseableResponseFormat<T>(originalFormat)) {
                requestBody.response_format = await originalFormat.resolveResponseFormat();
            }

            const withRes = await this._client
                .json<ChatCompletion>({
                    method: "POST",
                    path: "/chat/completions",
                    body: requestBody,
                    auth: true,
                    options: requestOptions,
                    retry: BILLED_POST_RETRY,
                })
                .withResponse();

            const parsed = await parseCompletionChoices<T>(withRes.data, originalFormat, {
                requestId: withRes.requestId,
                warnings: withRes.warnings,
            });
            return { ...withRes, data: parsed };
        })();

        return new APIPromise<ParsedChatCompletion<T>>(source);
    }

    /**
     * Starts a managed chat completion stream with typed events, chunk accumulation,
     * `finalChatCompletion()` / `finalContent()` / `finalMessage()` / `finalUsage()` /
     * `finalDevup()`, optional structured-output parsing, and `abort()`.
     *
     * Automatically sets `stream: true` and `stream_options.include_usage: true`.
     */
    stream<T = null>(
        params: ChatCompletionStreamParams<T> & RequestOptions,
        options?: RequestOptions,
    ): ChatCompletionStream<T> {
        return new ChatCompletionStream<T>(this._client, chatStreamConfig, params, options);
    }

    /**
     * Runs a bounded multi-turn tool-calling loop until the model returns a reply without
     * tool calls or `maxIterations` (default: 10) is reached.
     *
     * Every iteration sends a separate billed `POST /v1/chat/completions` request.
     */
    runTools(
        params: ChatCompletionToolRunParams & RequestOptions,
        options?: RequestOptions,
    ): Promise<ChatCompletionToolRunResult> {
        return runChatTools(this, params, options);
    }
}

/** Chat resource. */
export class Chat extends APIResource {
    /** Chat completions. */
    readonly completions: Completions;

    constructor(client: APIClient) {
        super(client);
        this.completions = new Completions(client);
    }
}
