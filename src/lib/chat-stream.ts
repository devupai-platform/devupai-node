import {
    BILLED_POST_RETRY,
    type APIClient,
    type RequestOptions,
    type StreamConfig,
} from "../core/client";
import type { RateLimitInfo } from "../core/errors";
import type { Stream } from "../core/streaming";
import { prepareRequest } from "../resources/shared";
import type {
    ChatCompletion,
    ChatCompletionChunk,
    ChatCompletionCreateParams,
    ChatCompletionMessage,
    DevUpStreamBilling,
    ParsedChatCompletion,
    ParsedChatCompletionChoice,
    ParsedChatCompletionMessage,
    TokenUsage,
} from "../types";
import {
    isAutoParseableResponseFormat,
    isSchemaResponseFormat,
    parseCompletionChoices,
    type AutoParseableResponseFormat,
} from "./schema";

/** A function tool call reconstructed from streamed delta chunks. */
export interface AccumulatedToolCall {
    index: number;
    id: string;
    type: "function";
    function: {
        name: string;
        arguments: string;
    };
}

/** Event callbacks supported by {@link ChatCompletionStream}. */
export interface ChatStreamEvents {
    /** Emitted for each non-empty `delta.content` string with the accumulated text snapshot. */
    content: (delta: string, snapshot: string) => void;
    /** Emitted for each non-empty `delta.reasoning_content` string with the accumulated reasoning snapshot. */
    reasoning: (delta: string, snapshot: string) => void;
    /** Emitted once for each completed tool call with its accumulated arguments. */
    toolCall: (toolCall: AccumulatedToolCall) => void;
    /** Emitted for every received chunk with the current accumulated completion snapshot. */
    chunk: (chunk: ChatCompletionChunk, snapshot: ChatCompletion) => void;
    /** Emitted when the stream fails (including in-band API errors after HTTP 200). */
    error: (error: unknown) => void;
    /** Emitted once when the stream completes without error. */
    end: () => void;
}

/** Parameters accepted by `client.chat.completions.stream()`. */
export type ChatCompletionStreamParams<T = null> = Omit<
    ChatCompletionCreateParams,
    "stream" | "response_format"
> & {
    stream?: true;
    response_format?: AutoParseableResponseFormat<T> | ChatCompletionCreateParams["response_format"];
};

interface ListenerEntry {
    fn: (...args: any[]) => void;
    once: boolean;
}

interface ChoiceAccumulator {
    index: number;
    role: ChatCompletionMessage["role"];
    content: string | null;
    reasoningContent: string | null | undefined;
    refusal: string | null | undefined;
    finishReason: ChatCompletion["choices"][number]["finish_reason"] | null;
    toolCalls: Map<number, AccumulatedToolCall>;
    emittedToolCalls: Set<number>;
}

/**
 * Managed chat completion stream helper returned by `client.chat.completions.stream()`.
 *
 * Sets `stream: true` and `stream_options.include_usage: true`, ignores SSE comments,
 * emits typed delta events, accumulates the full completion, and surfaces in-band errors
 * after HTTP 200 as the exact typed `DevupAPIError`.
 */
export class ChatCompletionStream<T = null> implements AsyncIterable<ChatCompletionChunk> {
    readonly #client: APIClient;
    readonly #streamConfig: StreamConfig;
    readonly #body: Record<string, unknown>;
    readonly #options: RequestOptions;
    readonly #responseFormat: AutoParseableResponseFormat<T> | Record<string, unknown> | undefined;
    readonly #hasSchema: boolean;
    readonly #controller: AbortController;
    readonly #listeners = new Map<keyof ChatStreamEvents, Set<ListenerEntry>>();

    #requestId: string | null = null;
    #clientRequestId: string | null = null;
    #warnings: string[] = [];
    #rateLimit: RateLimitInfo | null = null;
    #innerStream: Stream<ChatCompletionChunk> | null = null;
    #aborted = false;
    #iterated = false;

    #id = "";
    #created = 0;
    #model = "";
    #serviceTier: string | null | undefined = undefined;
    #systemFingerprint: string | undefined = undefined;
    #usage: TokenUsage | null = null;
    #devup: DevUpStreamBilling | null = null;
    #choices = new Map<number, ChoiceAccumulator>();

    readonly #donePromise: Promise<ParsedChatCompletion<T>>;
    #resolveDone!: (value: ParsedChatCompletion<T>) => void;
    #rejectDone!: (reason: unknown) => void;
    #finished = false;
    #runPromise: Promise<void> | null = null;

    #queue: ChatCompletionChunk[] = [];
    #queueClosed = false;
    #hasQueueError = false;
    #queueError: unknown = undefined;
    #waiter: {
        resolve: (result: IteratorResult<ChatCompletionChunk, void>) => void;
        reject: (error: unknown) => void;
    } | null = null;

    constructor(
        client: APIClient,
        streamConfig: StreamConfig,
        params: ChatCompletionStreamParams<T> & RequestOptions,
        options?: RequestOptions,
    ) {
        this.#client = client;
        this.#streamConfig = streamConfig;
        const { body, options: requestOptions } = prepareRequest(params, options);
        const rawFormat = (body as { response_format?: unknown }).response_format;
        this.#responseFormat =
            rawFormat !== undefined && rawFormat !== null
                ? (rawFormat as AutoParseableResponseFormat<T> | Record<string, unknown>)
                : undefined;
        this.#hasSchema = isSchemaResponseFormat(rawFormat);
        this.#body = { ...body };
        this.#options = requestOptions;
        this.#controller = new AbortController();

        this.#donePromise = new Promise<ParsedChatCompletion<T>>((resolve, reject) => {
            this.#resolveDone = resolve;
            this.#rejectDone = reject;
        });
        // Prevent unhandled rejections when callers consume errors exclusively via `.on("error")`
        // or `for await` without awaiting `final*()`.
        this.#donePromise.catch(() => undefined);

        queueMicrotask(() => {
            this.#runPromise = this.#run();
            this.#runPromise.catch(() => undefined);
        });
    }

    /** Value of the `x-request-id` response header, once headers have arrived. */
    get requestId(): string | null {
        return this.#requestId;
    }

    /** Value of the `x-client-request-id` response header, once headers have arrived. */
    get clientRequestId(): string | null {
        return this.#clientRequestId;
    }

    /** Informational notices from the `X-DEVUP-Warnings` response header. */
    get warnings(): string[] {
        return this.#warnings;
    }

    /** Parsed `X-RateLimit-*` response headers, or `null` when absent. */
    get rateLimit(): RateLimitInfo | null {
        return this.#rateLimit;
    }

    /** Registers a listener for a stream event. */
    on<E extends keyof ChatStreamEvents>(event: E, listener: ChatStreamEvents[E]): this {
        let set = this.#listeners.get(event);
        if (!set) {
            set = new Set();
            this.#listeners.set(event, set);
        }
        set.add({ fn: listener as (...args: any[]) => void, once: false });
        return this;
    }

    /** Registers a one-shot listener for a stream event. */
    once<E extends keyof ChatStreamEvents>(event: E, listener: ChatStreamEvents[E]): this {
        let set = this.#listeners.get(event);
        if (!set) {
            set = new Set();
            this.#listeners.set(event, set);
        }
        set.add({ fn: listener as (...args: any[]) => void, once: true });
        return this;
    }

    /** Removes a previously registered listener. */
    off<E extends keyof ChatStreamEvents>(event: E, listener: ChatStreamEvents[E]): this {
        const set = this.#listeners.get(event);
        if (!set) return this;
        for (const entry of set) {
            if (entry.fn === listener) set.delete(entry);
        }
        return this;
    }

    /** Aborts the request and cancels any open response stream. */
    abort(): void {
        if (this.#aborted) return;
        this.#aborted = true;
        this.#queue.length = 0;
        this.#innerStream?.abort();
        if (!this.#controller.signal.aborted) {
            this.#controller.abort(new DOMException("The stream was aborted.", "AbortError"));
        }
        this.#closeQueue();
    }

    /** Resolves with the accumulated final completion (with `message.parsed` when a schema was provided). */
    finalChatCompletion(): Promise<ParsedChatCompletion<T>> {
        return this.#donePromise;
    }

    /** Resolves with the final assistant text content of choice 0, or `null`. */
    async finalContent(): Promise<string | null> {
        const completion = await this.#donePromise;
        const content = completion.choices[0]?.message?.content;
        return typeof content === "string" ? content : null;
    }

    /** Resolves with the final assistant message of choice 0. */
    async finalMessage(): Promise<ParsedChatCompletionMessage<T>> {
        const completion = await this.#donePromise;
        const message = completion.choices[0]?.message;
        if (!message) {
            throw new Error("The stream completed without a choice message.");
        }
        return message;
    }

    /** Resolves with the final token usage reported by the stream, or `null`. */
    async finalUsage(): Promise<TokenUsage | null> {
        await this.#donePromise;
        return this.#usage;
    }

    /** Resolves with the final `_devup` stream billing and timing object, or `null`. */
    async finalDevup(): Promise<DevUpStreamBilling | null> {
        await this.#donePromise;
        return this.#devup;
    }

    async *[Symbol.asyncIterator](): AsyncGenerator<ChatCompletionChunk, void, undefined> {
        if (this.#iterated) {
            throw new Error("A stream can be iterated only once.");
        }
        this.#iterated = true;
        try {
            while (true) {
                if (this.#queue.length > 0) {
                    yield this.#queue.shift()!;
                    continue;
                }
                if (this.#hasQueueError) {
                    throw this.#queueError;
                }
                if (this.#queueClosed) {
                    return;
                }
                const next = await new Promise<IteratorResult<ChatCompletionChunk, void>>((resolve, reject) => {
                    this.#waiter = { resolve, reject };
                });
                if (next.done) return;
                yield next.value;
            }
        } finally {
            if (!this.#queueClosed) {
                this.abort();
            }
            if (this.#aborted && this.#runPromise) {
                await this.#runPromise.catch(() => undefined);
            }
        }
    }

    async #run(): Promise<void> {
        try {
            if (this.#aborted) {
                this.#finishError(this.#controller.signal.reason, false);
                return;
            }
            const existingStreamOptions =
                typeof this.#body.stream_options === "object" &&
                this.#body.stream_options !== null &&
                !Array.isArray(this.#body.stream_options)
                    ? (this.#body.stream_options as Record<string, unknown>)
                    : {};
            const requestBody: Record<string, unknown> = {
                ...this.#body,
                stream: true,
                stream_options: {
                    ...existingStreamOptions,
                    include_usage: true,
                },
            };

            if (isAutoParseableResponseFormat<T>(this.#responseFormat)) {
                requestBody.response_format = await this.#responseFormat.resolveResponseFormat();
            }

            if (this.#aborted) {
                this.#finishError(this.#controller.signal.reason, false);
                return;
            }

            const userSignal = this.#options.signal ?? undefined;
            const combinedSignal = userSignal
                ? AbortSignal.any([userSignal, this.#controller.signal])
                : this.#controller.signal;

            const withRes = await this.#client
                .stream<ChatCompletionChunk>(
                    {
                        method: "POST",
                        path: "/chat/completions",
                        body: requestBody,
                        auth: true,
                        options: {
                            ...this.#options,
                            signal: combinedSignal,
                        },
                        retry: BILLED_POST_RETRY,
                    },
                    this.#streamConfig,
                )
                .withResponse();

            this.#requestId = withRes.requestId;
            this.#clientRequestId = withRes.clientRequestId;
            this.#warnings = withRes.warnings;
            this.#rateLimit = withRes.rateLimit;
            this.#innerStream = withRes.data;

            if (this.#aborted) {
                this.#innerStream.abort();
                this.#finishError(this.#controller.signal.reason, false);
                return;
            }

            for await (const chunk of withRes.data) {
                if (this.#aborted) break;
                this.#ingestChunk(chunk);
                this.#pushChunk(chunk);
            }

            if (this.#aborted) {
                this.#finishError(this.#controller.signal.reason, false);
                return;
            }

            // Flush any remaining tool calls that did not arrive alongside a finish_reason.
            const choice0 = this.#choices.get(0);
            if (choice0) this.#flushToolCalls(choice0);

            const completion = this.#snapshotCompletion();
            let finalCompletion: ParsedChatCompletion<T>;
            if (this.#hasSchema) {
                finalCompletion = await parseCompletionChoices<T>(completion, this.#responseFormat, {
                    requestId: this.#requestId,
                    warnings: this.#warnings,
                });
            } else {
                const choices: ParsedChatCompletionChoice<T>[] = completion.choices.map((choice) => ({
                    ...choice,
                    message: choice.message ? ({ ...choice.message, parsed: null } as ParsedChatCompletionMessage<T>) : undefined,
                }));
                finalCompletion = { ...completion, choices };
            }

            // Preserve stream _devup (including ttft_ms and nullable cost_dzd/balance_dzd) on finalCompletion.
            if (this.#devup !== null) {
                (finalCompletion as { _devup?: unknown })._devup = this.#devup;
            }

            this.#finishSuccess(finalCompletion);
        } catch (error: unknown) {
            this.#finishError(error, !this.#aborted);
        }
    }

    #ingestChunk(chunk: ChatCompletionChunk): void {
        if (chunk.id) this.#id = chunk.id;
        if (typeof chunk.created === "number") this.#created = chunk.created;
        if (chunk.model) this.#model = chunk.model;
        if (chunk.service_tier !== undefined) this.#serviceTier = chunk.service_tier;
        if (chunk.system_fingerprint !== undefined) this.#systemFingerprint = chunk.system_fingerprint;
        if (chunk.usage !== undefined) this.#usage = chunk.usage;
        if (chunk._devup !== undefined) this.#devup = chunk._devup;

        for (const choiceDelta of chunk.choices) {
            const idx = choiceDelta.index ?? 0;
            let acc = this.#choices.get(idx);
            if (!acc) {
                acc = {
                    index: idx,
                    role: "assistant",
                    content: null,
                    reasoningContent: undefined,
                    refusal: undefined,
                    finishReason: null,
                    toolCalls: new Map(),
                    emittedToolCalls: new Set(),
                };
                this.#choices.set(idx, acc);
            }

            const delta = choiceDelta.delta;
            if (delta) {
                if (delta.role) {
                    acc.role = delta.role as ChatCompletionMessage["role"];
                }
                if (typeof delta.content === "string") {
                    acc.content = (acc.content ?? "") + delta.content;
                    if (idx === 0 && delta.content.length > 0) {
                        this.#emit("content", delta.content, acc.content);
                    }
                }
                if (typeof delta.reasoning_content === "string") {
                    acc.reasoningContent = (acc.reasoningContent ?? "") + delta.reasoning_content;
                    if (idx === 0 && delta.reasoning_content.length > 0) {
                        this.#emit("reasoning", delta.reasoning_content, acc.reasoningContent);
                    }
                }
                if (typeof delta.refusal === "string") {
                    acc.refusal = (acc.refusal ?? "") + delta.refusal;
                }
                if (Array.isArray(delta.tool_calls)) {
                    for (const tcDelta of delta.tool_calls) {
                        const tcIndex = tcDelta.index ?? 0;
                        if (idx === 0) {
                            for (const [prevIdx, prevCall] of [...acc.toolCalls.entries()].sort((a, b) => a[0] - b[0])) {
                                if (prevIdx < tcIndex && !acc.emittedToolCalls.has(prevIdx)) {
                                    acc.emittedToolCalls.add(prevIdx);
                                    this.#emit("toolCall", cloneToolCall(prevCall));
                                }
                            }
                        }
                        let entry = acc.toolCalls.get(tcIndex);
                        if (!entry) {
                            entry = {
                                index: tcIndex,
                                id: "",
                                type: "function",
                                function: { name: "", arguments: "" },
                            };
                            acc.toolCalls.set(tcIndex, entry);
                        }
                        if (typeof tcDelta.id === "string" && tcDelta.id.length > 0) {
                            entry.id = tcDelta.id;
                        }
                        if (tcDelta.function) {
                            if (typeof tcDelta.function.name === "string") {
                                entry.function.name += tcDelta.function.name;
                            }
                            if (typeof tcDelta.function.arguments === "string") {
                                entry.function.arguments += tcDelta.function.arguments;
                            }
                        }
                    }
                }
            }

            if (choiceDelta.finish_reason !== undefined && choiceDelta.finish_reason !== null) {
                acc.finishReason = choiceDelta.finish_reason;
                if (idx === 0) this.#flushToolCalls(acc);
            }
        }

        if ((this.#listeners.get("chunk")?.size ?? 0) > 0) {
            this.#emit("chunk", chunk, this.#snapshotCompletion());
        }
    }

    #flushToolCalls(acc: ChoiceAccumulator): void {
        for (const [tcIndex, call] of [...acc.toolCalls.entries()].sort((a, b) => a[0] - b[0])) {
            if (!acc.emittedToolCalls.has(tcIndex)) {
                acc.emittedToolCalls.add(tcIndex);
                this.#emit("toolCall", cloneToolCall(call));
            }
        }
    }

    #snapshotCompletion(): ChatCompletion {
        const sortedChoices = [...this.#choices.values()].sort((a, b) => a.index - b.index);
        const choices: ChatCompletion["choices"] = sortedChoices.map((acc) => {
            const toolCalls = [...acc.toolCalls.values()]
                .sort((a, b) => a.index - b.index)
                .map((tc) => ({
                    id: tc.id,
                    type: tc.type,
                    function: {
                        name: tc.function.name,
                        arguments: tc.function.arguments,
                    },
                }));
            const message: ChatCompletionMessage = {
                role: acc.role,
                content: acc.content,
                ...(acc.reasoningContent !== undefined ? { reasoning_content: acc.reasoningContent } : {}),
                ...(acc.refusal !== undefined ? { refusal: acc.refusal } : {}),
                ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
            };
            return {
                index: acc.index,
                message,
                ...(acc.finishReason !== null && acc.finishReason !== undefined
                    ? { finish_reason: acc.finishReason }
                    : {}),
            };
        });

        const completion: ChatCompletion = {
            id: this.#id,
            object: "chat.completion",
            created: this.#created,
            model: this.#model,
            choices,
            ...(this.#serviceTier !== undefined ? { service_tier: this.#serviceTier } : {}),
            ...(this.#systemFingerprint !== undefined ? { system_fingerprint: this.#systemFingerprint } : {}),
            ...(this.#usage !== null ? { usage: this.#usage } : {}),
        };
        if (this.#devup !== null) {
            (completion as { _devup?: unknown })._devup = this.#devup;
        }
        return completion;
    }

    #emit<E extends keyof ChatStreamEvents>(event: E, ...args: Parameters<ChatStreamEvents[E]>): void {
        const set = this.#listeners.get(event);
        if (!set || set.size === 0) return;
        for (const entry of [...set]) {
            if (entry.once) set.delete(entry);
            entry.fn(...args);
        }
    }

    #pushChunk(chunk: ChatCompletionChunk): void {
        if (this.#queueClosed) return;
        if (this.#waiter) {
            const waiter = this.#waiter;
            this.#waiter = null;
            waiter.resolve({ value: chunk, done: false });
        } else {
            this.#queue.push(chunk);
        }
    }

    #closeQueue(): void {
        if (this.#queueClosed) return;
        this.#queueClosed = true;
        if (this.#waiter) {
            const waiter = this.#waiter;
            this.#waiter = null;
            waiter.resolve({ value: undefined, done: true });
        }
    }

    #failQueue(error: unknown): void {
        if (this.#queueClosed) return;
        this.#hasQueueError = true;
        this.#queueError = error;
        this.#queueClosed = true;
        if (this.#waiter) {
            const waiter = this.#waiter;
            this.#waiter = null;
            waiter.reject(error);
        }
    }

    #finishSuccess(value: ParsedChatCompletion<T>): void {
        if (this.#finished) return;
        this.#finished = true;
        this.#closeQueue();
        this.#resolveDone(value);
        this.#emit("end");
    }

    #finishError(error: unknown, emitError: boolean): void {
        if (this.#finished) return;
        this.#finished = true;
        this.#failQueue(error);
        this.#rejectDone(error);
        if (emitError) {
            this.#emit("error", error);
        }
    }
}

function cloneToolCall(call: AccumulatedToolCall): AccumulatedToolCall {
    return {
        index: call.index,
        id: call.id,
        type: call.type,
        function: {
            name: call.function.name,
            arguments: call.function.arguments,
        },
    };
}
