import { APIPromise, type WithResponse } from "../core/api-promise";
import {
    BILLED_POST_RETRY,
    DEFAULT_RETRY,
    NON_IDEMPOTENT_POST_RETRY,
    type APIClient,
    type APIRequest,
    type RequestOptions,
} from "../core/client";
import { DevupAPIError } from "../core/errors";
import { IDEMPOTENCY_KEY_PATTERN } from "../internal/spec-constants";
import type {
    ComputeChargeList,
    ComputeChargeListParams,
    ComputeCpuTypeList,
    ComputeCpuTypeListParams,
    ComputeCreatedInstance,
    ComputeGpuTypeList,
    ComputeGpuTypeListParams,
    ComputeInstance,
    ComputeInstanceCreateParams,
    ComputeInstanceCredential,
    ComputeInstanceList,
    ComputeInstanceListParams,
    ComputeLimits,
    ComputeLoadRetrieveParams,
    ComputeLoadSeries,
    ComputeQuote,
    ComputeQuoteCreateParams,
    ComputeRegionList,
    ComputeTemplateList,
    ComputeTemplateListParams,
    ComputeUsageRetrieveParams,
    ComputeUsageTotals,
    ComputeVolume,
    ComputeVolumeCreateParams,
    ComputeVolumeDeleted,
    ComputeVolumeList,
    ComputeVolumeListParams,
} from "../types";
import { APIResource, isRecord, mergeRequestOptions, rejectedAPIPromise } from "./shared";

/** Options of a compute create (`instances.create`, `volumes.create`). */
export interface ComputeCreateRequestOptions extends RequestOptions {
    /**
     * The `Idempotency-Key` of this create: 1 to 128 letters, digits, `_` or `-`. Left out, the
     * SDK makes a new random UUID for each create call. Pass the key of an earlier create
     * (`promise.idempotencyKey` or `error.idempotencyKey`) to send that same create again
     * safely while the key is kept (`idempotency_window_hours` in `compute.limits.retrieve()`):
     * the API returns the first answer and starts nothing new. A value that does not match the
     * pattern is refused before any request is sent.
     */
    idempotencyKey?: string;
}

/** The result of {@link ComputeCreatePromise.withResponse}. */
export type ComputeCreateWithResponse<T> = WithResponse<T> & {
    /** The `Idempotency-Key` sent with the create. */
    idempotencyKey: string;
    /** `true` when the answer is the stored answer of an earlier create with the same key (`Idempotent-Replayed: true`). */
    idempotentReplayed: boolean;
};

/**
 * The promise returned by a compute create. It is an {@link APIPromise} that also carries the
 * `Idempotency-Key` of the create, readable at once, before the answer arrives: keep it to send
 * the same create again safely after a timeout or a 409 `duplicate_request`.
 */
export class ComputeCreatePromise<T> extends APIPromise<T> {
    /**
     * The `Idempotency-Key` sent with this create (the same on every retry the SDK makes).
     * Empty only when the SDK refused the call before sending it because the given key does
     * not match the pattern.
     */
    readonly idempotencyKey: string;
    #withKey: Promise<ComputeCreateWithResponse<T>> | null = null;

    /**
     * @param source Resolves with the data and the response of the create.
     * @param idempotencyKey The `Idempotency-Key` sent with it.
     */
    constructor(source: Promise<WithResponse<T>>, idempotencyKey: string) {
        super(source);
        this.idempotencyKey = idempotencyKey;
    }

    /** Resolves with the data, the response, the `Idempotency-Key` sent and whether the answer was a replay. */
    override withResponse(): Promise<ComputeCreateWithResponse<T>> {
        if (this.#withKey === null) {
            const idempotencyKey = this.idempotencyKey;
            this.#withKey = super.withResponse().then((result) => ({
                ...result,
                idempotencyKey,
                idempotentReplayed: result.response.headers.get("idempotent-replayed")?.trim().toLowerCase() === "true",
            }));
        }
        return this.#withKey;
    }
}

const INVALID_ID_MESSAGE = "id must be a non-empty string, as returned by the create or the list.";
const INVALID_IDEMPOTENCY_KEY_MESSAGE = "idempotencyKey must be 1 to 128 letters, digits, _ or -.";
const INSPECT_CUSTOM = Symbol.for("nodejs.util.inspect.custom");

/** True when `id` cannot name an instance or a volume (the call is then refused before sending). */
function isInvalidId(id: unknown): boolean {
    return typeof id !== "string" || id === "" || id === "." || id === "..";
}

/** The local refusal of an id that cannot name an instance or a volume: no request is sent. */
function refuseId<T>(): APIPromise<T> {
    return rejectedAPIPromise<T>(new DevupAPIError(0, INVALID_ID_MESSAGE, { code: "validation_error", param: "id" }));
}

/** The query of a compute call: strings as given, numbers as text, `undefined` and `null` left out. */
function toQuery(params: object | undefined): Record<string, string | undefined> {
    const query: Record<string, string | undefined> = {};
    if (!isRecord(params)) return query;
    for (const [name, value] of Object.entries(params)) {
        if (typeof value === "string") query[name] = value;
        else if (typeof value === "number" || typeof value === "boolean") query[name] = String(value);
    }
    return query;
}

/** `util.inspect` and `console.log` show the object with its `secret` as `'***'`. */
function inspectWithMaskedSecret(
    this: Record<string, unknown>,
    _depth: number,
    options: unknown,
    inspect?: (value: unknown, options?: unknown) => string,
): string {
    const shown = { ...this, secret: "***" };
    return typeof inspect === "function" ? inspect(shown, options) : JSON.stringify(shown);
}

/**
 * Masks `secret` in `util.inspect` and `console.log` output. The hook is a non-enumerable symbol
 * property: `JSON.stringify(value)` and `value.secret` still give the real secret.
 */
function maskSecret(value: unknown): void {
    if (!isRecord(value) || !Object.prototype.hasOwnProperty.call(value, "secret")) return;
    Object.defineProperty(value, INSPECT_CUSTOM, {
        value: inspectWithMaskedSecret,
        enumerable: false,
        writable: true,
        configurable: true,
    });
}

/** An {@link APIPromise} whose data gets its secret masked in `util.inspect` output. */
function withMaskedSecret<T>(promise: APIPromise<T>, target: (data: T) => unknown): APIPromise<T> {
    return new APIPromise<T>(
        promise.withResponse().then((result) => {
            maskSecret(target(result.data));
            return result;
        }),
    );
}

/** Sets `idempotencyKey` on an error of a create, so the caller can send the same create again. */
function tagError(error: unknown, idempotencyKey: string): unknown {
    if (error instanceof DevupAPIError && !Object.prototype.hasOwnProperty.call(error, "idempotencyKey")) {
        Object.defineProperty(error, "idempotencyKey", { value: idempotencyKey, enumerable: true });
    }
    return error;
}

/**
 * The `Idempotency-Key` of a create and its request options with the key in the headers, or the
 * local refusal of a key that does not match the pattern. The key is made once per call and put in
 * the headers of the call, so every retry of the SDK sends the same key. An `Idempotency-Key`
 * given in `headers` is replaced, so the key returned is always the key sent.
 */
function prepareCreate(options: ComputeCreateRequestOptions | undefined): { key: string; options: RequestOptions } | DevupAPIError {
    const { idempotencyKey, ...requestOptions } = options ?? {};
    const given: unknown = idempotencyKey;
    let key: string;
    if (given === undefined || given === null) {
        key = globalThis.crypto.randomUUID();
    } else if (typeof given === "string" && IDEMPOTENCY_KEY_PATTERN.test(given)) {
        key = given;
    } else {
        // The message never repeats the value.
        return new DevupAPIError(0, INVALID_IDEMPOTENCY_KEY_MESSAGE, { code: "idempotency_key_required", param: "idempotencyKey" });
    }
    return { key, options: mergeRequestOptions(requestOptions, { headers: { "Idempotency-Key": key } }) };
}

/** Sends a prepared create; `onData` runs on the parsed answer before it is returned. */
function sendCreate<T>(
    client: APIClient,
    req: APIRequest,
    idempotencyKey: string,
    onData?: (data: T) => void,
): ComputeCreatePromise<T> {
    const source = client.json<T>(req).withResponse().then(
        (result) => {
            onData?.(result.data);
            return result;
        },
        (error: unknown) => {
            throw tagError(error, idempotencyKey);
        },
    );
    return new ComputeCreatePromise<T>(source, idempotencyKey);
}

/** The local refusal of a create whose `idempotencyKey` does not match the pattern: no request is sent. */
function refuseCreate<T>(error: DevupAPIError): ComputeCreatePromise<T> {
    return new ComputeCreatePromise<T>(Promise.reject(error), "");
}

/** GPU types: `GET /compute/gpu-types`. */
export class ComputeGpuTypes extends APIResource {
    /**
     * Lists the GPU types, with their availability, countries and price per GPU hour (DZD, at
     * most 6 decimals). Types that are not offered now are listed only with
     * `{ include: "unavailable" }`.
     *
     * @example
     * ```ts
     * const { data } = await client.compute.gpuTypes.list();
     * ```
     */
    list(params?: ComputeGpuTypeListParams, options?: RequestOptions): APIPromise<ComputeGpuTypeList> {
        return this._client.json<ComputeGpuTypeList>({
            method: "GET",
            path: "/compute/gpu-types",
            query: toQuery(params),
            auth: "compute",
            retry: DEFAULT_RETRY,
            options: mergeRequestOptions(undefined, options),
        });
    }
}

/** CPU types: `GET /compute/cpu-types`. */
export class ComputeCpuTypes extends APIResource {
    /**
     * Lists the CPU types, with their sizes (`sizes[].vcpu_count`), availability, countries and
     * prices (DZD, at most 6 decimals).
     *
     * @example
     * ```ts
     * const { data } = await client.compute.cpuTypes.list();
     * ```
     */
    list(params?: ComputeCpuTypeListParams, options?: RequestOptions): APIPromise<ComputeCpuTypeList> {
        return this._client.json<ComputeCpuTypeList>({
            method: "GET",
            path: "/compute/cpu-types",
            query: toQuery(params),
            auth: "compute",
            retry: DEFAULT_RETRY,
            options: mergeRequestOptions(undefined, options),
        });
    }
}

/** Regions: `GET /compute/regions`. */
export class ComputeRegions extends APIResource {
    /**
     * Lists the regions, with the network volume types each one offers.
     *
     * @example
     * ```ts
     * const { data } = await client.compute.regions.list();
     * ```
     */
    list(options?: RequestOptions): APIPromise<ComputeRegionList> {
        return this._client.json<ComputeRegionList>({
            method: "GET",
            path: "/compute/regions",
            auth: "compute",
            retry: DEFAULT_RETRY,
            options: mergeRequestOptions(undefined, options),
        });
    }
}

/** Templates: `GET /compute/templates`. */
export class ComputeTemplates extends APIResource {
    /**
     * Lists the templates an instance can start from (`{ type: "gpu" }` by default, or
     * `{ type: "cpu" }`). With `gpu_type`, each GPU template says whether it supports that type.
     *
     * @example
     * ```ts
     * const { data } = await client.compute.templates.list({ type: "cpu" });
     * ```
     */
    list(params?: ComputeTemplateListParams, options?: RequestOptions): APIPromise<ComputeTemplateList> {
        return this._client.json<ComputeTemplateList>({
            method: "GET",
            path: "/compute/templates",
            query: toQuery(params),
            auth: "compute",
            retry: DEFAULT_RETRY,
            options: mergeRequestOptions(undefined, options),
        });
    }
}

/** Quotes: `POST /compute/quotes`. */
export class ComputeQuotes extends APIResource {
    /**
     * Prices a GPU instance, a CPU instance or a network volume configuration before you create
     * it. Nothing is created or started, so the call is sent again after the same transient
     * errors as a read.
     *
     * @example
     * ```ts
     * const { data } = await client.compute.cpuTypes.list();
     * const type = data[0];
     * const quote = await client.compute.quotes.create({
     *     type: "cpu",
     *     cpu_type: type.id,
     *     vcpu_count: type.sizes[0].vcpu_count,
     *     container_disk_gb: DISK_GB, // your choice
     * });
     * ```
     */
    create(body: ComputeQuoteCreateParams, options?: RequestOptions): APIPromise<ComputeQuote> {
        return this._client.json<ComputeQuote>({
            method: "POST",
            path: "/compute/quotes",
            body,
            auth: "compute",
            retry: DEFAULT_RETRY,
            options: mergeRequestOptions(undefined, options),
        });
    }
}

/** Account limits: `GET /compute/limits`. */
export class ComputeLimitsResource extends APIResource {
    /**
     * Retrieves the account's compute limits and readiness: live instances and network volumes
     * against their limits, consent to the compute data terms, first top-up, and the balance.
     *
     * @example
     * ```ts
     * const limits = await client.compute.limits.retrieve();
     * ```
     */
    retrieve(options?: RequestOptions): APIPromise<ComputeLimits> {
        return this._client.json<ComputeLimits>({
            method: "GET",
            path: "/compute/limits",
            auth: "compute",
            retry: DEFAULT_RETRY,
            options: mergeRequestOptions(undefined, options),
        });
    }
}

/** Usage: `GET /compute/usage`. */
export class ComputeUsageResource extends APIResource {
    /**
     * Retrieves the account's compute charges per day or per month, as DZD strings with 6
     * decimals, passed through exactly as the API returns them.
     *
     * @example
     * ```ts
     * const usage = await client.compute.usage.retrieve({ granularity: "day" });
     * ```
     */
    retrieve(params?: ComputeUsageRetrieveParams, options?: RequestOptions): APIPromise<ComputeUsageTotals> {
        return this._client.json<ComputeUsageTotals>({
            method: "GET",
            path: "/compute/usage",
            query: toQuery(params),
            auth: "compute",
            retry: DEFAULT_RETRY,
            options: mergeRequestOptions(undefined, options),
        });
    }
}

/** Instance credentials: `GET /compute/instances/{id}/credentials`. */
export class ComputeInstanceCredentials extends APIResource {
    /**
     * Retrieves the sign-in credential of an instance (the owner's read; the compute API key
     * needs write access to instances). `console.log` and `util.inspect` show `secret` as
     * `'***'`; `credential.secret` and `JSON.stringify(credential)` give the real value. Never
     * log or store the secret in plain text.
     *
     * @param id - The instance id.
     *
     * @example
     * ```ts
     * const credential = await client.compute.instances.credentials.retrieve("gpu_<instance-id>");
     * ```
     */
    retrieve(id: string, options?: RequestOptions): APIPromise<ComputeInstanceCredential> {
        if (isInvalidId(id)) return refuseId<ComputeInstanceCredential>();
        const promise = this._client.json<ComputeInstanceCredential>({
            method: "GET",
            path: `/compute/instances/${encodeURIComponent(id)}/credentials`,
            auth: "compute",
            retry: DEFAULT_RETRY,
            options: mergeRequestOptions(undefined, options),
        });
        return withMaskedSecret(promise, (data) => data);
    }
}

/** Instance charges: `GET /compute/instances/{id}/charges`. */
export class ComputeInstanceCharges extends APIResource {
    /**
     * Lists the charge and credit lines of an instance. Amounts are DZD strings with 6 decimals,
     * passed through exactly as the API returns them. Page with `after` (the `last_id` of the
     * previous page) while `has_more` is `true`.
     *
     * @param id - The instance id.
     *
     * @example
     * ```ts
     * const page = await client.compute.instances.charges.list("cpu_<instance-id>");
     * ```
     */
    list(id: string, params?: ComputeChargeListParams, options?: RequestOptions): APIPromise<ComputeChargeList> {
        if (isInvalidId(id)) return refuseId<ComputeChargeList>();
        return this._client.json<ComputeChargeList>({
            method: "GET",
            path: `/compute/instances/${encodeURIComponent(id)}/charges`,
            query: toQuery(params),
            auth: "compute",
            retry: DEFAULT_RETRY,
            options: mergeRequestOptions(undefined, options),
        });
    }
}

/** Instance load: `GET /compute/instances/{id}/load`. */
export class ComputeInstanceLoad extends APIResource {
    /**
     * Retrieves the CPU, memory and GPU load of an instance over a period, step by step.
     *
     * @param id - The instance id.
     *
     * @example
     * ```ts
     * const load = await client.compute.instances.load.retrieve("gpu_<instance-id>", { resolution: "1h" });
     * ```
     */
    retrieve(id: string, params?: ComputeLoadRetrieveParams, options?: RequestOptions): APIPromise<ComputeLoadSeries> {
        if (isInvalidId(id)) return refuseId<ComputeLoadSeries>();
        return this._client.json<ComputeLoadSeries>({
            method: "GET",
            path: `/compute/instances/${encodeURIComponent(id)}/load`,
            query: toQuery(params),
            auth: "compute",
            retry: DEFAULT_RETRY,
            options: mergeRequestOptions(undefined, options),
        });
    }
}

/** Instances: `/compute/instances`. */
export class ComputeInstances extends APIResource {
    /** The sign-in credential of an instance. */
    readonly credentials: ComputeInstanceCredentials;
    /** The charge lines of an instance. */
    readonly charges: ComputeInstanceCharges;
    /** The load of an instance. */
    readonly load: ComputeInstanceLoad;

    constructor(client: APIClient) {
        super(client);
        this.credentials = new ComputeInstanceCredentials(client);
        this.charges = new ComputeInstanceCharges(client);
        this.load = new ComputeInstanceLoad(client);
    }

    /**
     * Creates a GPU or a CPU instance. The SDK sends an `Idempotency-Key` with every create: a new
     * random UUID per call unless you pass `idempotencyKey`, and the same key on every retry it
     * makes. Keep `promise.idempotencyKey` (or `error.idempotencyKey`): after a timeout or a 409
     * `duplicate_request`, send the same create again with that key, and, while the key is kept
     * (`idempotency_window_hours` in `compute.limits.retrieve()`), the API returns the first
     * answer without starting a second instance. The SDK sends a create again only after a 429
     * or 503 answer, or when the connection was never opened; never after a 409.
     *
     * With `auto_terminate_after_minutes`, the instance is deleted by itself that many minutes
     * after its first start; the answer gives the time as `auto_terminate_at`. It is deleted at
     * this time or shortly after. Charges end when it is deleted. A compute API key
     * that has reached its spending cap is refused with a 402 `budget_exhausted`
     * (`PaymentRequiredError`).
     *
     * The answer carries the sign-in credential once. `console.log` and `util.inspect` show its
     * `secret` as `'***'`; the field itself keeps the real value.
     *
     * @example
     * ```ts
     * const promise = client.compute.instances.create(
     *     { type: "cpu", cpu_type: "<cpu-type-id>", vcpu_count: VCPU_COUNT }, // a size from cpuTypes.list()
     *     { timeout: CREATE_TIMEOUT_MS }, // your own setting
     * );
     * const key = promise.idempotencyKey; // keep it to retry this create safely
     * const instance = await promise;
     * ```
     */
    create(body: ComputeInstanceCreateParams, options?: ComputeCreateRequestOptions): ComputeCreatePromise<ComputeCreatedInstance> {
        const prepared = prepareCreate(options);
        if (prepared instanceof DevupAPIError) return refuseCreate<ComputeCreatedInstance>(prepared);
        return sendCreate<ComputeCreatedInstance>(
            this._client,
            {
                method: "POST",
                path: "/compute/instances",
                body,
                auth: "compute",
                retry: BILLED_POST_RETRY,
                options: prepared.options,
            },
            prepared.key,
            (data) => maskSecret(isRecord(data) ? data.credential : undefined),
        );
    }

    /**
     * Lists the instances, newest first. Page with `after` (the `last_id` of the previous page)
     * while `has_more` is `true`.
     *
     * @example
     * ```ts
     * const page = await client.compute.instances.list({ status: "running" });
     * ```
     */
    list(params?: ComputeInstanceListParams, options?: RequestOptions): APIPromise<ComputeInstanceList> {
        return this._client.json<ComputeInstanceList>({
            method: "GET",
            path: "/compute/instances",
            query: toQuery(params),
            auth: "compute",
            retry: DEFAULT_RETRY,
            options: mergeRequestOptions(undefined, options),
        });
    }

    /**
     * Retrieves one instance.
     *
     * @param id - The instance id.
     *
     * @example
     * ```ts
     * const instance = await client.compute.instances.retrieve("gpu_<instance-id>");
     * ```
     */
    retrieve(id: string, options?: RequestOptions): APIPromise<ComputeInstance> {
        if (isInvalidId(id)) return refuseId<ComputeInstance>();
        return this._client.json<ComputeInstance>({
            method: "GET",
            path: `/compute/instances/${encodeURIComponent(id)}`,
            auth: "compute",
            retry: DEFAULT_RETRY,
            options: mergeRequestOptions(undefined, options),
        });
    }

    /**
     * Stops a running instance. A stopped instance is billed at its stopped price. The SDK sends
     * it again only after a 429 or 503 answer, or when the connection was never opened.
     *
     * @param id - The instance id.
     *
     * @example
     * ```ts
     * const instance = await client.compute.instances.stop("gpu_<instance-id>");
     * ```
     */
    stop(id: string, options?: RequestOptions): APIPromise<ComputeInstance> {
        if (isInvalidId(id)) return refuseId<ComputeInstance>();
        return this._client.json<ComputeInstance>({
            method: "POST",
            path: `/compute/instances/${encodeURIComponent(id)}/stop`,
            auth: "compute",
            retry: NON_IDEMPOTENT_POST_RETRY,
            options: mergeRequestOptions(undefined, options),
        });
    }

    /**
     * Starts a stopped instance. The SDK sends it again only after a 429 or 503 answer, or when
     * the connection was never opened.
     *
     * @param id - The instance id.
     *
     * @example
     * ```ts
     * const instance = await client.compute.instances.start("gpu_<instance-id>");
     * ```
     */
    start(id: string, options?: RequestOptions): APIPromise<ComputeInstance> {
        if (isInvalidId(id)) return refuseId<ComputeInstance>();
        return this._client.json<ComputeInstance>({
            method: "POST",
            path: `/compute/instances/${encodeURIComponent(id)}/start`,
            auth: "compute",
            retry: NON_IDEMPOTENT_POST_RETRY,
            options: mergeRequestOptions(undefined, options),
        });
    }

    /**
     * Deletes an instance; the answer shows it `terminating` or `terminated`. The
     * SDK sends it again only after a 429 or 503 answer, or when the connection was never opened.
     *
     * @param id - The instance id.
     *
     * @example
     * ```ts
     * const instance = await client.compute.instances.delete("cpu_<instance-id>");
     * ```
     */
    delete(id: string, options?: RequestOptions): APIPromise<ComputeInstance> {
        if (isInvalidId(id)) return refuseId<ComputeInstance>();
        return this._client.json<ComputeInstance>({
            method: "DELETE",
            path: `/compute/instances/${encodeURIComponent(id)}`,
            auth: "compute",
            retry: NON_IDEMPOTENT_POST_RETRY,
            options: mergeRequestOptions(undefined, options),
        });
    }
}

/** Network volumes: `/compute/volumes`. */
export class ComputeVolumes extends APIResource {
    /**
     * Creates a network volume in a region. As for instances, the SDK sends an `Idempotency-Key`
     * with every create (a new random UUID per call unless you pass `idempotencyKey`, the same key
     * on every retry it makes), and `promise.idempotencyKey` / `error.idempotencyKey` give it back.
     *
     * @example
     * ```ts
     * const volume = await client.compute.volumes.create({ name: "datasets", size_gb: SIZE_GB, region: "dc_<region-id>" });
     * ```
     */
    create(body: ComputeVolumeCreateParams, options?: ComputeCreateRequestOptions): ComputeCreatePromise<ComputeVolume> {
        const prepared = prepareCreate(options);
        if (prepared instanceof DevupAPIError) return refuseCreate<ComputeVolume>(prepared);
        return sendCreate<ComputeVolume>(
            this._client,
            {
                method: "POST",
                path: "/compute/volumes",
                body,
                auth: "compute",
                retry: BILLED_POST_RETRY,
                options: prepared.options,
            },
            prepared.key,
        );
    }

    /**
     * Lists the network volumes, newest first. Page with `after` (the `last_id` of the previous
     * page) while `has_more` is `true`.
     *
     * @example
     * ```ts
     * const page = await client.compute.volumes.list();
     * ```
     */
    list(params?: ComputeVolumeListParams, options?: RequestOptions): APIPromise<ComputeVolumeList> {
        return this._client.json<ComputeVolumeList>({
            method: "GET",
            path: "/compute/volumes",
            query: toQuery(params),
            auth: "compute",
            retry: DEFAULT_RETRY,
            options: mergeRequestOptions(undefined, options),
        });
    }

    /**
     * Retrieves one network volume.
     *
     * @param id - The network volume id.
     *
     * @example
     * ```ts
     * const volume = await client.compute.volumes.retrieve("vol_<volume-id>");
     * ```
     */
    retrieve(id: string, options?: RequestOptions): APIPromise<ComputeVolume> {
        if (isInvalidId(id)) return refuseId<ComputeVolume>();
        return this._client.json<ComputeVolume>({
            method: "GET",
            path: `/compute/volumes/${encodeURIComponent(id)}`,
            auth: "compute",
            retry: DEFAULT_RETRY,
            options: mergeRequestOptions(undefined, options),
        });
    }

    /**
     * Deletes a network volume that no instance uses. A volume an instance uses answers 409
     * `network_volume_in_use`. The SDK sends it again only after a 429 or 503 answer, or when the
     * connection was never opened: a delete that already succeeded would answer 404.
     *
     * @param id - The network volume id.
     *
     * @example
     * ```ts
     * const deleted = await client.compute.volumes.delete("vol_<volume-id>");
     * ```
     */
    delete(id: string, options?: RequestOptions): APIPromise<ComputeVolumeDeleted> {
        if (isInvalidId(id)) return refuseId<ComputeVolumeDeleted>();
        return this._client.json<ComputeVolumeDeleted>({
            method: "DELETE",
            path: `/compute/volumes/${encodeURIComponent(id)}`,
            auth: "compute",
            retry: NON_IDEMPOTENT_POST_RETRY,
            options: mergeRequestOptions(undefined, options),
        });
    }
}

/**
 * DEVUP Compute: GPU and CPU instances and network volumes, with the compute API key
 * (`computeApiKey` or the `DEVUP_COMPUTE_KEY` environment variable). Server-side only: keep the
 * compute API key on your server; the compute endpoints do not answer browser cross-origin
 * requests. Every call runs under the client `timeout` or a per-call `timeout`.
 */
export class Compute extends APIResource {
    /** GPU types, with availability and prices. */
    readonly gpuTypes: ComputeGpuTypes;
    /** CPU types, with sizes and prices. */
    readonly cpuTypes: ComputeCpuTypes;
    /** Regions for network volumes. */
    readonly regions: ComputeRegions;
    /** Templates an instance starts from. */
    readonly templates: ComputeTemplates;
    /** Prices of a configuration before a create. */
    readonly quotes: ComputeQuotes;
    /** The account's compute limits and readiness. */
    readonly limits: ComputeLimitsResource;
    /** Compute charges per day or month. */
    readonly usage: ComputeUsageResource;
    /** GPU and CPU instances. */
    readonly instances: ComputeInstances;
    /** Network volumes. */
    readonly volumes: ComputeVolumes;

    constructor(client: APIClient) {
        super(client);
        this.gpuTypes = new ComputeGpuTypes(client);
        this.cpuTypes = new ComputeCpuTypes(client);
        this.regions = new ComputeRegions(client);
        this.templates = new ComputeTemplates(client);
        this.quotes = new ComputeQuotes(client);
        this.limits = new ComputeLimitsResource(client);
        this.usage = new ComputeUsageResource(client);
        this.instances = new ComputeInstances(client);
        this.volumes = new ComputeVolumes(client);
    }
}
