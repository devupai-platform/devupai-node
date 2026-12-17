import type {
    ChatCompletion,
    ChatCompletionMessageParam,
    DevUpBilling,
    TokenUsage,
} from "../types";

/** Fields of the `error` object in an API error response. */
export interface APIErrorData {
    type?: string;
    code?: string;
    param?: string | null;
}

/** Parsed `X-RateLimit-*` response headers for request and token rate limits. */
export interface RateLimitInfo {
    /** Request limit per window (`X-RateLimit-Limit`), or `null` when absent. */
    limit: number | null;
    /** Remaining requests in the current window (`X-RateLimit-Remaining`), or `null` when absent. */
    remaining: number | null;
    /** Window reset timestamp (`X-RateLimit-Reset`), or `null` when absent. */
    reset: number | null;
    /** Token limit per window (`X-RateLimit-Limit-Tokens`), or `null` when absent. */
    limitTokens: number | null;
    /** Remaining tokens in the current window (`X-RateLimit-Remaining-Tokens`), or `null` when absent. */
    remainingTokens: number | null;
    /** Token window reset timestamp (`X-RateLimit-Reset-Tokens`), or `null` when absent. */
    resetTokens: number | null;
}

function parseHeaderNumber(headers: Headers, name: string): number | null {
    const raw = headers.get(name);
    if (raw === null) return null;
    const trimmed = raw.trim();
    if (trimmed === "" || !/^\d+(\.\d+)?$/.test(trimmed)) return null;
    const value = Number(trimmed);
    return Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * Parses `X-RateLimit-*` response headers into a {@link RateLimitInfo} object.
 * Returns `null` when none of the rate-limit headers are present with valid numbers.
 */
export function parseRateLimit(headers: Headers): RateLimitInfo | null {
    const limit = parseHeaderNumber(headers, "x-ratelimit-limit");
    const remaining = parseHeaderNumber(headers, "x-ratelimit-remaining");
    const reset = parseHeaderNumber(headers, "x-ratelimit-reset");
    const limitTokens = parseHeaderNumber(headers, "x-ratelimit-limit-tokens");
    const remainingTokens = parseHeaderNumber(headers, "x-ratelimit-remaining-tokens");
    const resetTokens = parseHeaderNumber(headers, "x-ratelimit-reset-tokens");
    if (
        limit === null &&
        remaining === null &&
        reset === null &&
        limitTokens === null &&
        remainingTokens === null &&
        resetTokens === null
    ) {
        return null;
    }
    return { limit, remaining, reset, limitTokens, remainingTokens, resetTokens };
}

function toOptionalString(value: unknown): string | undefined {
    if (typeof value === "string") return value;
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    return undefined;
}

function headersToRecord(headers: Headers | undefined): Record<string, string> {
    const record: Record<string, string> = {};
    if (headers) {
        headers.forEach((value, key) => {
            record[key.toLowerCase()] = value;
        });
    }
    return record;
}

/**
 * Reads the wait requested by the API before a new attempt, in milliseconds.
 * Uses `retry-after-ms` first, then `Retry-After` (seconds or an HTTP date).
 * Returns `null` when neither header contains a usable value.
 */
export function parseRetryAfterMs(headers: Headers, now: number = Date.now()): number | null {
    const ms = headers.get("retry-after-ms");
    if (ms !== null && ms.trim() !== "") {
        const value = Number(ms.trim());
        if (Number.isFinite(value) && value >= 0) return value;
    }
    const retryAfter = headers.get("retry-after");
    if (retryAfter === null) return null;
    const trimmed = retryAfter.trim();
    if (trimmed === "") return null;
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
        return Number(trimmed) * 1000;
    }
    const date = Date.parse(trimmed);
    if (Number.isFinite(date)) return Math.max(0, date - now);
    return null;
}

/**
 * Parses the `X-DEVUP-Warnings` header: informational notices about how the
 * request was handled. Returns an empty array when the header is absent.
 */
export function parseWarnings(headers: Headers): string[] {
    const raw = headers.get("x-devup-warnings");
    if (!raw) return [];
    return raw
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
}

/**
 * Error thrown by the DEVUP AI API client.
 *
 * `status` is the HTTP status, or `0` when no response was received
 * (connection error or timeout).
 */
export class DevupAPIError extends Error {
    /** HTTP status, or `0` when no response was received. */
    readonly status: number;
    /** Error type from the response body, when present. */
    readonly type: string | undefined;
    /** Error code from the response body, when present. */
    readonly code: string | undefined;
    /** Request parameter the error refers to, when present. */
    readonly param: string | null;
    /** Value of the `x-request-id` response header. */
    readonly requestId: string | null;
    /** Value of the `x-client-request-id` response header. */
    readonly clientRequestId: string | null;
    /** Raw value of the `Retry-After` response header. */
    readonly retryAfter: string | null;
    /** Wait requested by the API before a new attempt, in milliseconds. */
    readonly retryAfterMs: number | null;
    /** Informational notices from the `X-DEVUP-Warnings` response header. */
    readonly warnings: string[];
    /** Parsed `X-RateLimit-*` headers from the response, or `null` when absent. */
    readonly rateLimit: RateLimitInfo | null;
    /** Response headers, with lower-cased names. */
    readonly headers: Record<string, string>;
    /** Underlying error, when there is one. */
    override readonly cause: unknown;
    /**
     * The `Idempotency-Key` of the compute create (`client.compute.instances.create`,
     * `client.compute.volumes.create`) this error comes from: send the same create again with
     * this key (`{ idempotencyKey }`) to retry it safely. Set only on errors of those creates.
     */
    declare readonly idempotencyKey?: string;

    constructor(
        status: number,
        message: string,
        errorData?: APIErrorData,
        headers?: Headers,
        cause?: unknown
    ) {
        super(message);
        this.name = "DevupAPIError";
        this.status = status;
        this.type = toOptionalString(errorData?.type);
        this.code = toOptionalString(errorData?.code);
        this.param = typeof errorData?.param === "string" ? errorData.param : null;
        this.cause = cause;
        this.headers = headersToRecord(headers);
        this.requestId = this.headers["x-request-id"] || null;
        this.clientRequestId = this.headers["x-client-request-id"] || null;
        this.retryAfter = this.headers["retry-after"] || null;
        this.retryAfterMs = headers ? parseRetryAfterMs(headers) : null;
        this.warnings = headers ? parseWarnings(headers) : [];
        this.rateLimit = headers ? parseRateLimit(headers) : null;
        Object.setPrototypeOf(this, new.target.prototype);
    }
}

/** HTTP 400: the request is not valid as sent. `code` and `param` name the reason and the field. */
export class BadRequestError extends DevupAPIError {
    constructor(...args: ConstructorParameters<typeof DevupAPIError>) {
        super(...args);
        this.name = "BadRequestError";
    }
}

/** HTTP 401: the API key is missing or not valid. */
export class AuthenticationError extends DevupAPIError {
    constructor(...args: ConstructorParameters<typeof DevupAPIError>) {
        super(...args);
        this.name = "AuthenticationError";
    }
}

/**
 * The SDK refused the call before sending it because the key it needs was not given
 * (`status` is `0`, `code` is `missing_api_key`). `param` names the option to set: `apiKey`
 * for a model method, `computeApiKey` (or the `DEVUP_COMPUTE_KEY` environment variable) for a
 * compute method.
 */
export class MissingAPIKeyError extends AuthenticationError {
    constructor(...args: ConstructorParameters<typeof DevupAPIError>) {
        super(...args);
        this.name = "MissingAPIKeyError";
    }
}

/**
 * HTTP 402: the account balance (`code` `insufficient_balance`), or the budget of a scoped
 * credential (`budget_exhausted`), does not cover the request. On compute requests,
 * `compute_top_up_required` means the first top-up of the account is not done yet, and
 * `budget_exhausted` also means the compute API key has reached its spending cap.
 */
export class PaymentRequiredError extends DevupAPIError {
    constructor(...args: ConstructorParameters<typeof DevupAPIError>) {
        super(...args);
        this.name = "PaymentRequiredError";
    }
}

/**
 * HTTP 403: the API key is not permitted to perform this request. On compute requests, `code`
 * names the reason, such as `compute_key_required` (a model API key was sent),
 * `compute_scope_insufficient` (the compute API key lacks that access) or
 * `compute_consent_required` (accept the compute data terms in the dashboard first).
 */
export class PermissionDeniedError extends DevupAPIError {
    constructor(...args: ConstructorParameters<typeof DevupAPIError>) {
        super(...args);
        this.name = "PermissionDeniedError";
    }
}

/** HTTP 404: the requested resource does not exist. */
export class NotFoundError extends DevupAPIError {
    constructor(...args: ConstructorParameters<typeof DevupAPIError>) {
        super(...args);
        this.name = "NotFoundError";
    }
}

/**
 * HTTP 409: the outcome of this request is not confirmed yet (`request_outcome_pending`).
 * Do not send it again: contact support with `requestId`.
 *
 * On a compute create, `duplicate_request` means a create with the same `Idempotency-Key` is
 * still in progress: wait, then send the same create again with the same key
 * (`error.idempotencyKey`). The SDK never retries a 409 by itself. Other compute codes, such as
 * `invalid_instance_state` or `network_volume_in_use`, name the state that refused the request.
 */
export class ConflictError extends DevupAPIError {
    constructor(...args: ConstructorParameters<typeof DevupAPIError>) {
        super(...args);
        this.name = "ConflictError";
    }
}

/** HTTP 413: the request body is larger than the endpoint takes. Send a smaller body. */
export class PayloadTooLargeError extends DevupAPIError {
    constructor(...args: ConstructorParameters<typeof DevupAPIError>) {
        super(...args);
        this.name = "PayloadTooLargeError";
    }
}

/**
 * HTTP 415: the model does not accept the content type of the request. Check the `Content-Type` header and the
 * body format against the API reference.
 */
export class UnsupportedMediaTypeError extends DevupAPIError {
    constructor(...args: ConstructorParameters<typeof DevupAPIError>) {
        super(...args);
        this.name = "UnsupportedMediaTypeError";
    }
}

/** HTTP 422: the request is well formed, but a value in it cannot be processed. `code` and `param` name it. */
export class UnprocessableEntityError extends DevupAPIError {
    constructor(...args: ConstructorParameters<typeof DevupAPIError>) {
        super(...args);
        this.name = "UnprocessableEntityError";
    }
}

/** HTTP 429: too many requests. `retryAfterMs` gives the wait, when present. */
export class RateLimitError extends DevupAPIError {
    constructor(...args: ConstructorParameters<typeof DevupAPIError>) {
        super(...args);
        this.name = "RateLimitError";
    }
}

/**
 * HTTP 500 or above. After a 500 or 502 (`server_error`, `DEVUP_COMPUTE_ERROR`) the request may already have
 * been processed and billed: check its outcome before sending it again.
 */
export class InternalServerError extends DevupAPIError {
    constructor(...args: ConstructorParameters<typeof DevupAPIError>) {
        super(...args);
        this.name = "InternalServerError";
    }
}

/** No response was received from the API (`status` is `0`). */
export class APIConnectionError extends DevupAPIError {
    constructor(...args: ConstructorParameters<typeof DevupAPIError>) {
        super(...args);
        this.name = "APIConnectionError";
    }
}

/** The request did not complete within its timeout (`status` is `0`). */
export class APITimeoutError extends APIConnectionError {
    constructor(...args: ConstructorParameters<typeof DevupAPIError>) {
        super(...args);
        this.name = "APITimeoutError";
    }
}

/**
 * Creates the error for an HTTP status, using the matching subclass of
 * {@link DevupAPIError}.
 */
export function makeAPIError(
    status: number,
    message: string,
    errorData: APIErrorData | undefined,
    headers: Headers | undefined
): DevupAPIError {
    if (status === 400) return new BadRequestError(status, message, errorData, headers);
    if (status === 401) return new AuthenticationError(status, message, errorData, headers);
    if (status === 402) return new PaymentRequiredError(status, message, errorData, headers);
    if (status === 403) return new PermissionDeniedError(status, message, errorData, headers);
    if (status === 404) return new NotFoundError(status, message, errorData, headers);
    if (status === 409) return new ConflictError(status, message, errorData, headers);
    if (status === 413) return new PayloadTooLargeError(status, message, errorData, headers);
    if (status === 415) return new UnsupportedMediaTypeError(status, message, errorData, headers);
    if (status === 422) return new UnprocessableEntityError(status, message, errorData, headers);
    if (status === 429) return new RateLimitError(status, message, errorData, headers);
    if (status >= 500) return new InternalServerError(status, message, errorData, headers);
    return new DevupAPIError(status, message, errorData, headers);
}

/**
 * Thrown by `chat.completions.parse()` and schema-backed `chat.completions.stream()`
 * when the model stops with `finish_reason: "length"` before completing the JSON output.
 */
export class LengthFinishReasonError extends Error {
    /** The raw chat completion returned by the API. */
    readonly completion: ChatCompletion;
    /** Value of the `x-request-id` response header, when available. */
    readonly requestId: string | null;
    /** Informational notices from the `X-DEVUP-Warnings` response header. */
    readonly warnings: string[];

    constructor(
        completion: ChatCompletion,
        options?: { message?: string; requestId?: string | null; warnings?: string[] },
    ) {
        super(options?.message ?? 'Could not parse response content because the length limit was reached (finish_reason: "length").');
        this.name = "LengthFinishReasonError";
        this.completion = completion;
        this.requestId = options?.requestId ?? completion._devup?.request_id ?? null;
        this.warnings = options?.warnings ?? [];
        Object.setPrototypeOf(this, new.target.prototype);
    }
}

/**
 * Thrown by `chat.completions.parse()` and schema-backed `chat.completions.stream()`
 * when local JSON parsing or schema validation fails on an HTTP 200 completion.
 */
export class StructuredOutputParseError extends Error {
    /** Raw `message.content` text that failed parsing or validation, or `null` when absent. */
    readonly rawContent: string | null;
    /** Value of the `x-request-id` response header, when available. */
    readonly requestId: string | null;
    /** Notice codes from the `X-DEVUP-Warnings` response header. */
    readonly warnings: string[];
    /** Notice messages from `_devup.warnings` on the completion. */
    readonly notices: string[];
    /** The raw chat completion returned by the API. */
    readonly completion: ChatCompletion;
    /** Underlying parse or validation error, when present. */
    override readonly cause: unknown;

    constructor(
        message: string,
        options: {
            rawContent: string | null;
            completion: ChatCompletion;
            requestId?: string | null;
            warnings?: string[];
            notices?: string[];
            cause?: unknown;
        },
    ) {
        super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
        this.name = "StructuredOutputParseError";
        this.rawContent = options.rawContent;
        this.completion = options.completion;
        this.requestId = options.requestId ?? options.completion._devup?.request_id ?? null;
        this.warnings = options.warnings ?? [];
        this.notices = options.notices ?? options.completion._devup?.warnings ?? [];
        this.cause = options.cause;
        Object.setPrototypeOf(this, new.target.prototype);
    }
}

/**
 * Thrown by `chat.completions.runTools()` when the tool loop reaches `maxIterations`
 * and the assistant's latest message still requests tool calls.
 */
export class MaxToolIterationsError extends Error {
    /** The configured iteration limit that was reached. */
    readonly maxIterations: number;
    /** Conversation messages accumulated up to the iteration limit. */
    readonly messages: ChatCompletionMessageParam[];
    /** Every completion returned before the limit was reached. */
    readonly completions: ChatCompletion[];
    /** Aggregated token usage across all completed turns. */
    readonly usage: TokenUsage;
    /** Per-turn `_devup` billing records in call order. */
    readonly devups: DevUpBilling[];

    constructor(options: {
        maxIterations: number;
        messages: ChatCompletionMessageParam[];
        completions: ChatCompletion[];
        usage: TokenUsage;
        devups: DevUpBilling[];
        message?: string;
    }) {
        super(options.message ?? `Tool execution reached maxIterations (${options.maxIterations}) with pending tool calls.`);
        this.name = "MaxToolIterationsError";
        this.maxIterations = options.maxIterations;
        this.messages = options.messages;
        this.completions = options.completions;
        this.usage = options.usage;
        this.devups = options.devups;
        Object.setPrototypeOf(this, new.target.prototype);
    }
}
