import { LengthFinishReasonError, StructuredOutputParseError } from "../core/errors";
import { isRecord } from "../resources/shared";
import type {
    ChatCompletion,
    ChatCompletionMessage,
    ParsedChatCompletion,
    ParsedChatCompletionChoice,
    ParsedChatCompletionMessage,
} from "../types";

/** Options shared by all structured-output schema builders. */
export interface ResponseFormatSchemaOptions {
    /** Enforce strict JSON schema adherence on the API. Defaults to `true`. */
    strict?: boolean;
    /** Optional description sent inside `response_format.json_schema.description`. */
    description?: string;
}

/** Options for {@link jsonSchemaResponseFormat}. */
export interface JsonSchemaResponseFormatOptions<T> extends ResponseFormatSchemaOptions {
    /** Optional local validator/transformer applied to the parsed JSON value. */
    validate?: (value: unknown) => T;
}

/** Structural shape of a Zod v4 schema (zero runtime dependency on `zod`). */
export interface ZodV4SchemaLike<T = unknown> {
    readonly _zod: object;
    safeParse(input: unknown): { success: true; data: T } | { success: false; error: unknown };
}

/** Infers the output type of a Zod v4 schema. */
export type InferZodOutput<S> = S extends {
    safeParse(input: unknown): { success: true; data: infer T } | { success: false; error: unknown };
}
    ? T
    : unknown;

/** A Standard Schema v1 validation issue. */
export interface StandardSchemaIssue {
    readonly message: string;
    readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>;
}

/** Result of a Standard Schema v1 `validate()` call. */
export type StandardSchemaResult<Output> =
    | { readonly value: Output; readonly issues?: undefined }
    | { readonly issues: ReadonlyArray<StandardSchemaIssue> };

/** Structural shape of a Standard Schema v1 object (https://standardschema.dev). */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
    readonly "~standard": {
        readonly version: 1;
        readonly vendor: string;
        readonly validate: (
            value: unknown,
        ) => StandardSchemaResult<Output> | Promise<StandardSchemaResult<Output>>;
        readonly types?: {
            readonly input: Input;
            readonly output: Output;
        };
    };
}

/** Infers the output type of a Standard Schema v1 object. */
export type InferStandardOutput<S> = S extends {
    readonly "~standard": {
        readonly types?: { readonly output: infer T };
        readonly validate: (value: unknown) => infer R;
    };
}
    ? [unknown] extends [T]
        ? Awaited<R> extends { readonly value: infer V }
            ? V
            : unknown
        : T
    : unknown;

/** Wire shape sent to `POST /v1/chat/completions` in `response_format`. */
export interface ResolvedJsonSchemaResponseFormat {
    type: "json_schema";
    json_schema: {
        name: string;
        description?: string;
        strict: boolean;
        schema: Record<string, unknown>;
    };
}

/**
 * A structured-output `response_format` paired with a local parser/validator.
 * Built with {@link zodResponseFormat}, {@link standardSchemaResponseFormat}, or
 * {@link jsonSchemaResponseFormat}.
 */
export interface AutoParseableResponseFormat<T> {
    readonly type: "json_schema";
    readonly json_schema: {
        name: string;
        description?: string;
        strict?: boolean;
        schema?: Record<string, unknown>;
    };
    parse(content: string): T | Promise<T>;
    resolveResponseFormat(): Promise<ResolvedJsonSchemaResponseFormat>;
}

/** Narrowing helper for {@link AutoParseableResponseFormat}. */
export function isAutoParseableResponseFormat<T = unknown>(
    value: unknown,
): value is AutoParseableResponseFormat<T> {
    return (
        isRecord(value) &&
        value.type === "json_schema" &&
        isRecord(value.json_schema) &&
        typeof value.parse === "function" &&
        typeof value.resolveResponseFormat === "function"
    );
}

/** True when a raw or auto-parseable `response_format` requests JSON schema output. */
export function isSchemaResponseFormat(value: unknown): boolean {
    if (isAutoParseableResponseFormat(value)) return true;
    return isRecord(value) && value.type === "json_schema";
}

function assertValidSchemaName(name: string): void {
    if (typeof name !== "string" || name.trim() === "") {
        throw new TypeError("response_format schema name must be a non-empty string.");
    }
}

function describeValidationError(error: unknown): string {
    if (error instanceof Error && error.message) return error.message;
    if (typeof error === "string" && error) return error;
    return "output did not match schema";
}

function stripMetaSchema(raw: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(raw)) {
        if (key === "$schema") continue;
        out[key] = value;
    }
    return out;
}

/**
 * Builds an {@link AutoParseableResponseFormat} from a Zod v4 schema.
 *
 * Uses `toJSONSchema` from the caller's installed `zod` (`>=4.0.0 <5.0.0`, optional peer
 * dependency) so `devupai` stays free of runtime dependencies. Zod v3 is not supported;
 * use {@link standardSchemaResponseFormat} or {@link jsonSchemaResponseFormat} instead.
 */
export function zodResponseFormat<S extends ZodV4SchemaLike>(
    schema: S,
    name: string,
    options?: ResponseFormatSchemaOptions,
): AutoParseableResponseFormat<InferZodOutput<S>> {
    assertValidSchemaName(name);
    if (isRecord(schema) && "_def" in schema && !("_zod" in schema)) {
        throw new TypeError(
            "zodResponseFormat requires Zod v4 (>=4.0.0 <5.0.0), which provides toJSONSchema. " +
                "For Zod v3 or other validation libraries, use standardSchemaResponseFormat(schema, jsonSchema, name) " +
                "or jsonSchemaResponseFormat(jsonSchema, name, { validate }).",
        );
    }
    if (!isRecord(schema) || !("_zod" in schema) || typeof schema.safeParse !== "function") {
        throw new TypeError(
            "zodResponseFormat expects a Zod v4 schema. " +
                "Alternatively, use standardSchemaResponseFormat(schema, jsonSchema, name) " +
                "or jsonSchemaResponseFormat(jsonSchema, name, { validate }).",
        );
    }

    const strict = options?.strict ?? true;
    const description = options?.description;
    let resolvedSchemaPromise: Promise<Record<string, unknown>> | null = null;

    const resolveJsonSchema = (): Promise<Record<string, unknown>> => {
        if (!resolvedSchemaPromise) {
            resolvedSchemaPromise = (async () => {
                let zodModule: { toJSONSchema?: (input: unknown) => unknown };
                try {
                    zodModule = (await import("zod")) as { toJSONSchema?: (input: unknown) => unknown };
                } catch (cause) {
                    throw new Error(
                        'Could not load optional peer dependency "zod" (>=4.0.0 <5.0.0). ' +
                            "Install zod v4, or use standardSchemaResponseFormat or jsonSchemaResponseFormat.",
                        { cause },
                    );
                }
                if (typeof zodModule.toJSONSchema !== "function") {
                    throw new TypeError(
                        "The installed zod package does not export toJSONSchema (Zod v4 is required). " +
                            "Upgrade to zod v4, or use standardSchemaResponseFormat or jsonSchemaResponseFormat.",
                    );
                }
                const generated = zodModule.toJSONSchema(schema);
                if (!isRecord(generated)) {
                    throw new TypeError("zod.toJSONSchema did not return a JSON Schema object.");
                }
                return stripMetaSchema(generated);
            })();
        }
        return resolvedSchemaPromise;
    };

    return {
        type: "json_schema",
        json_schema: {
            name,
            ...(description !== undefined ? { description } : {}),
            strict,
        },
        parse(content: string): InferZodOutput<S> {
            const raw: unknown = JSON.parse(content);
            const result = schema.safeParse(raw);
            if (!result.success) {
                throw result.error;
            }
            return result.data as InferZodOutput<S>;
        },
        async resolveResponseFormat(): Promise<ResolvedJsonSchemaResponseFormat> {
            const jsonSchema = await resolveJsonSchema();
            return {
                type: "json_schema",
                json_schema: {
                    name,
                    ...(description !== undefined ? { description } : {}),
                    strict,
                    schema: jsonSchema,
                },
            };
        },
    };
}

/**
 * Builds an {@link AutoParseableResponseFormat} from any Standard Schema v1 validator
 * paired with an explicit JSON Schema object.
 */
export function standardSchemaResponseFormat<S extends StandardSchemaV1>(
    schema: S,
    jsonSchema: Record<string, unknown>,
    name: string,
    options?: ResponseFormatSchemaOptions,
): AutoParseableResponseFormat<InferStandardOutput<S>> {
    assertValidSchemaName(name);
    if (!isRecord(jsonSchema)) {
        throw new TypeError("jsonSchema must be a plain JSON Schema object.");
    }
    const standard = isRecord(schema) ? schema["~standard"] : undefined;
    if (!isRecord(standard) || standard.version !== 1 || typeof standard.validate !== "function") {
        throw new TypeError('Expected a Standard Schema v1 object with a "~standard" property.');
    }

    const strict = options?.strict ?? true;
    const description = options?.description;
    const cleanSchema = stripMetaSchema(jsonSchema);

    return {
        type: "json_schema",
        json_schema: {
            name,
            ...(description !== undefined ? { description } : {}),
            strict,
            schema: cleanSchema,
        },
        async parse(content: string): Promise<InferStandardOutput<S>> {
            const raw: unknown = JSON.parse(content);
            const result = await schema["~standard"].validate(raw);
            if (result.issues && result.issues.length > 0) {
                const summary = result.issues.map((issue) => issue.message).join("; ");
                const err = new Error(summary || "Output did not match Standard Schema.");
                Object.assign(err, { issues: result.issues });
                throw err;
            }
            return (result as { readonly value: InferStandardOutput<S> }).value;
        },
        async resolveResponseFormat(): Promise<ResolvedJsonSchemaResponseFormat> {
            return {
                type: "json_schema",
                json_schema: {
                    name,
                    ...(description !== undefined ? { description } : {}),
                    strict,
                    schema: cleanSchema,
                },
            };
        },
    };
}

/**
 * Builds an {@link AutoParseableResponseFormat} from a plain JSON Schema and an optional
 * local validator function.
 */
export function jsonSchemaResponseFormat<T = unknown>(
    schema: Record<string, unknown>,
    name: string,
    options?: JsonSchemaResponseFormatOptions<T>,
): AutoParseableResponseFormat<T> {
    assertValidSchemaName(name);
    if (!isRecord(schema)) {
        throw new TypeError("schema must be a plain JSON Schema object.");
    }
    if (options?.validate !== undefined && typeof options.validate !== "function") {
        throw new TypeError("options.validate must be a function when provided.");
    }

    const strict = options?.strict ?? true;
    const description = options?.description;
    const validate = options?.validate;
    const cleanSchema = stripMetaSchema(schema);

    return {
        type: "json_schema",
        json_schema: {
            name,
            ...(description !== undefined ? { description } : {}),
            strict,
            schema: cleanSchema,
        },
        parse(content: string): T {
            const raw: unknown = JSON.parse(content);
            return validate ? validate(raw) : (raw as T);
        },
        async resolveResponseFormat(): Promise<ResolvedJsonSchemaResponseFormat> {
            return {
                type: "json_schema",
                json_schema: {
                    name,
                    ...(description !== undefined ? { description } : {}),
                    strict,
                    schema: cleanSchema,
                },
            };
        },
    };
}

/** Metadata carried alongside a completion when parsing structured outputs. */
export interface ParseResponseMeta {
    requestId: string | null;
    warnings: string[];
}

/**
 * Applies S-3 structured-output parsing rules to a `ChatCompletion`:
 * - `finish_reason === "length"` throws {@link LengthFinishReasonError};
 * - non-empty `message.refusal` sets `message.parsed = null` without throwing;
 * - invalid JSON or schema validation failure throws {@link StructuredOutputParseError}.
 */
export async function parseCompletionChoices<T>(
    completion: ChatCompletion,
    responseFormat: AutoParseableResponseFormat<T> | Record<string, unknown> | undefined,
    meta: ParseResponseMeta,
): Promise<ParsedChatCompletion<T>> {
    const requestId = meta.requestId ?? completion._devup?.request_id ?? null;
    const warnings = meta.warnings;
    const notices = completion._devup?.warnings ?? [];
    const parsedChoices: ParsedChatCompletionChoice<T>[] = [];

    for (const choice of completion.choices) {
        if (choice.finish_reason === "length") {
            throw new LengthFinishReasonError(completion, { requestId, warnings });
        }
        const message = choice.message as ChatCompletionMessage | undefined;
        if (!message) {
            parsedChoices.push({ ...choice, message: undefined });
            continue;
        }
        if (typeof message.refusal === "string" && message.refusal.length > 0) {
            const parsedMessage: ParsedChatCompletionMessage<T> = { ...message, parsed: null };
            parsedChoices.push({ ...choice, message: parsedMessage });
            continue;
        }
        if (typeof message.content !== "string") {
            throw new StructuredOutputParseError(
                "Could not parse structured output: assistant message has no text content.",
                {
                    rawContent: null,
                    completion,
                    requestId,
                    warnings,
                    notices,
                },
            );
        }

        let parsed: T;
        try {
            if (isAutoParseableResponseFormat<T>(responseFormat)) {
                parsed = await responseFormat.parse(message.content);
            } else {
                parsed = JSON.parse(message.content) as T;
            }
        } catch (cause) {
            throw new StructuredOutputParseError(
                `Could not parse structured output: ${describeValidationError(cause)}`,
                {
                    rawContent: message.content,
                    completion,
                    requestId,
                    warnings,
                    notices,
                    cause,
                },
            );
        }

        const parsedMessage: ParsedChatCompletionMessage<T> = { ...message, parsed };
        parsedChoices.push({ ...choice, message: parsedMessage });
    }

    return {
        ...completion,
        choices: parsedChoices,
    };
}
