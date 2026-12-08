import type { RequestOptions } from "../core/client";
import { MaxToolIterationsError } from "../core/errors";
import type { Completions } from "../resources/chat";
import { isRecord, prepareRequest } from "../resources/shared";
import type {
    ChatCompletion,
    ChatCompletionCreateParamsNonStreaming,
    ChatCompletionMessage,
    ChatCompletionMessageParam,
    DevUpBilling,
    TokenUsage,
} from "../types";

/** Default upper bound on model turns executed by `chat.completions.runTools()`. */
export const DEFAULT_MAX_TOOL_ITERATIONS = 10;

/** Context passed to each tool's `run()` handler during `chat.completions.runTools()`. */
export interface ToolRunContext {
    /** Caller's abort signal, when provided. */
    signal?: AbortSignal;
    /** Identifier of the tool call being executed. */
    toolCallId: string;
}

/** A tool declaration paired with a local `run()` implementation for `chat.completions.runTools()`. */
export interface RunnableToolFunction<TArgs = any> {
    type: "function";
    function: {
        name: string;
        description?: string;
        parameters?: Record<string, unknown>;
        strict?: boolean;
        /** Optional custom parser for the raw JSON arguments string; defaults to `JSON.parse`. */
        parse?: (argsJson: string) => TArgs;
        /** Local tool handler. Thrown errors are serialized back to the model as a tool error result. */
        run: (args: TArgs, context: ToolRunContext) => unknown | Promise<unknown>;
    };
}

/**
 * Parameters for `client.chat.completions.runTools()`.
 *
 * Every iteration of the tool loop sends a separate billed `POST /v1/chat/completions` request.
 */
export interface ChatCompletionToolRunParams
    extends Omit<ChatCompletionCreateParamsNonStreaming, "tools"> {
    /** Runnable function tools available to the model. */
    tools: RunnableToolFunction[];
    /**
     * Maximum number of model completion iterations before throwing {@link MaxToolIterationsError}.
     * Defaults to {@link DEFAULT_MAX_TOOL_ITERATIONS} (10).
     */
    maxIterations?: number;
}

/** Result returned by `client.chat.completions.runTools()`. */
export interface ChatCompletionToolRunResult {
    /** The final completion without pending tool calls. */
    finalCompletion: ChatCompletion;
    /** The assistant message from the final completion. */
    finalMessage: ChatCompletionMessage;
    /** The text content of `finalMessage`, or `null`. */
    finalContent: string | null;
    /** Complete message history produced during the run (including assistant and tool messages). */
    messages: ChatCompletionMessageParam[];
    /** Every chat completion returned across all iterations, in order. */
    completions: ChatCompletion[];
    /** Number of model iterations executed. */
    iterations: number;
    /** Aggregated token usage summed across all iterations. */
    usage: TokenUsage;
    /** Per-iteration `_devup` billing records, in order. */
    devups: DevUpBilling[];
}

interface UsageTotals {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    reusedPromptTokens: number;
    hasReusedPromptTokens: boolean;
    reasoningTokens: number;
    hasReasoningTokens: boolean;
}

function addUsage(totals: UsageTotals, usage: TokenUsage | undefined): void {
    if (!usage) return;
    totals.promptTokens += usage.prompt_tokens ?? 0;
    totals.completionTokens += usage.completion_tokens ?? 0;
    totals.totalTokens += usage.total_tokens ?? 0;
    if (typeof usage.prompt_tokens_details?.cached_tokens === "number") {
        totals.hasReusedPromptTokens = true;
        totals.reusedPromptTokens += usage.prompt_tokens_details.cached_tokens;
    }
    if (typeof usage.completion_tokens_details?.reasoning_tokens === "number") {
        totals.hasReasoningTokens = true;
        totals.reasoningTokens += usage.completion_tokens_details.reasoning_tokens;
    }
}

function snapshotUsage(totals: UsageTotals): TokenUsage {
    const out: TokenUsage = {
        prompt_tokens: totals.promptTokens,
        completion_tokens: totals.completionTokens,
        total_tokens: totals.totalTokens,
    };
    if (totals.hasReusedPromptTokens) {
        out.prompt_tokens_details = { cached_tokens: totals.reusedPromptTokens };
    }
    if (totals.hasReasoningTokens) {
        out.completion_tokens_details = { reasoning_tokens: totals.reasoningTokens };
    }
    return out;
}

function throwIfAborted(signal: AbortSignal | null | undefined): void {
    if (signal?.aborted) {
        throw signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
    }
}

function serializeToolOutput(value: unknown): string {
    if (typeof value === "string") return value;
    if (value === undefined) return "";
    return JSON.stringify(value) ?? "";
}

function serializeToolError(error: unknown): string {
    const message = error instanceof Error && error.message ? error.message : String(error);
    return JSON.stringify({ error: message });
}

interface WireToolCall {
    id: string;
    name: string;
    arguments: string;
}

function extractToolCalls(message: ChatCompletionMessage): WireToolCall[] {
    if (!Array.isArray(message.tool_calls)) return [];
    const out: WireToolCall[] = [];
    for (const item of message.tool_calls) {
        if (!isRecord(item)) continue;
        const id = typeof item.id === "string" ? item.id : "";
        const fn = isRecord(item.function) ? item.function : null;
        const name = fn && typeof fn.name === "string" ? fn.name : "";
        const args = fn && typeof fn.arguments === "string" ? fn.arguments : "{}";
        out.push({ id, name, arguments: args });
    }
    return out;
}

/**
 * Executes a bounded multi-turn chat tool loop.
 *
 * Each iteration is a separate billed `POST /v1/chat/completions` request using the
 * unchanged `BILLED_POST_RETRY` policy. Throwing tools return a structured error JSON
 * message to the model without retrying the tool or the model call.
 */
export async function runChatTools(
    completionsApi: Completions,
    params: ChatCompletionToolRunParams & RequestOptions,
    options?: RequestOptions,
): Promise<ChatCompletionToolRunResult> {
    const { body, options: requestOptions } = prepareRequest(params, options);
    const { tools, maxIterations: rawMaxIterations, ...restBody } = body;

    const maxIterations = rawMaxIterations ?? DEFAULT_MAX_TOOL_ITERATIONS;
    if (typeof maxIterations !== "number" || !Number.isInteger(maxIterations) || maxIterations < 1) {
        throw new RangeError("maxIterations must be an integer greater than or equal to 1.");
    }
    if (!Array.isArray(tools)) {
        throw new TypeError("tools must be an array of runnable function tools.");
    }

    const toolMap = new Map<string, RunnableToolFunction>();
    const wireTools: Record<string, unknown>[] = [];
    for (const tool of tools) {
        if (!isRecord(tool) || tool.type !== "function" || !isRecord(tool.function) || typeof tool.function.name !== "string") {
            throw new TypeError("Each tool must be a function tool with a string name and a run() handler.");
        }
        if (typeof tool.function.run !== "function") {
            throw new TypeError(`Tool "${tool.function.name}" must provide a run() function.`);
        }
        toolMap.set(tool.function.name, tool);
        wireTools.push({
            type: "function",
            function: {
                name: tool.function.name,
                ...(tool.function.description !== undefined ? { description: tool.function.description } : {}),
                ...(tool.function.parameters !== undefined ? { parameters: tool.function.parameters } : {}),
                ...(tool.function.strict !== undefined ? { strict: tool.function.strict } : {}),
            },
        });
    }

    const signal = requestOptions.signal ?? undefined;
    const messages: ChatCompletionMessageParam[] = [...restBody.messages];
    const completions: ChatCompletion[] = [];
    const devups: DevUpBilling[] = [];
    const usageTotals: UsageTotals = {
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        reusedPromptTokens: 0,
        hasReusedPromptTokens: false,
        reasoningTokens: 0,
        hasReasoningTokens: false,
    };

    for (let iteration = 1; iteration <= maxIterations; iteration++) {
        throwIfAborted(signal);

        const completion = await completionsApi.create(
            {
                ...restBody,
                messages: [...messages],
                tools: wireTools,
                stream: false,
            },
            requestOptions,
        );

        completions.push(completion);
        if (completion._devup) devups.push(completion._devup);
        addUsage(usageTotals, completion.usage);

        const choice = completion.choices[0];
        const assistantMessage: ChatCompletionMessage = choice?.message ?? {
            role: "assistant",
            content: null,
        };
        messages.push(assistantMessage);

        const toolCalls = extractToolCalls(assistantMessage);
        if (toolCalls.length === 0) {
            return {
                finalCompletion: completion,
                finalMessage: assistantMessage,
                finalContent: typeof assistantMessage.content === "string" ? assistantMessage.content : null,
                messages,
                completions,
                iterations: iteration,
                usage: snapshotUsage(usageTotals),
                devups,
            };
        }

        if (iteration === maxIterations) {
            throw new MaxToolIterationsError({
                maxIterations,
                messages,
                completions,
                usage: snapshotUsage(usageTotals),
                devups,
            });
        }

        for (const call of toolCalls) {
            throwIfAborted(signal);
            const tool = toolMap.get(call.name);
            let content: string;
            if (!tool) {
                content = serializeToolError(new Error(`Unknown tool "${call.name}".`));
            } else {
                try {
                    const parsedArgs = tool.function.parse
                        ? tool.function.parse(call.arguments)
                        : JSON.parse(call.arguments.trim() === "" ? "{}" : call.arguments);
                    const output = await tool.function.run(parsedArgs, {
                        signal,
                        toolCallId: call.id,
                    });
                    content = serializeToolOutput(output);
                } catch (error: unknown) {
                    if (signal?.aborted) throw signal.reason ?? error;
                    content = serializeToolError(error);
                }
            }
            messages.push({
                role: "tool",
                tool_call_id: call.id,
                content,
            });
        }
    }

    throw new MaxToolIterationsError({
        maxIterations,
        messages,
        completions,
        usage: snapshotUsage(usageTotals),
        devups,
    });
}
