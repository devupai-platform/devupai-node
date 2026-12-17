/**
 * Compute test fixtures: obviously fake keys, ids that match the public id patterns, and one
 * answer per compute response schema (each one validated against the vendored spec in
 * tests/compute-contract.test.ts). Money values have 6 decimals in their shortest form, so a
 * byte-equal round trip is meaningful.
 */
import DevupAI, {
    type ClientOptions,
    type ComputeChargeList,
    type ComputeCpuTypeList,
    type ComputeCreatedInstance,
    type ComputeGpuTypeList,
    type ComputeInstance,
    type ComputeInstanceCredential,
    type ComputeInstanceList,
    type ComputeLimits,
    type ComputeLoadSeries,
    type ComputeQuote,
    type ComputeRegionList,
    type ComputeTemplateList,
    type ComputeUsageTotals,
    type ComputeVolume,
    type ComputeVolumeDeleted,
    type ComputeVolumeList,
    type DebugEvent,
} from "../../src/index";
import { TEST_KEY, mockFetch, type Handler, type MockFetch } from "./mock-fetch";

/** A fake compute API key (never the real key prefix). */
export const COMPUTE_KEY = "fixture-compute-key";
/** The fake model API key of the other tests. */
export const MODEL_KEY = TEST_KEY;
/** A fake credential secret: it must never appear in inspect output, errors or debug events. */
export const FIXTURE_SECRET = "fixture-credential-secret";

export const GPU_TYPE_ID = "fixture-gpu-a";
export const CPU_TYPE_ID = "fixture-cpu-a";
export const TEMPLATE_ID = "fixture-template";
export const REGION_ID = "dc_fixtureaaaaa";
export const GPU_INSTANCE_ID = "gpu_fixture0001";
export const CPU_INSTANCE_ID = "cpu_fixture0001";
export const VOLUME_ID = "vol_fixture0001";
export const CHARGE_ID = "chg_fixtureaaaaa";
/** A user-assigned country code: obviously not a real placement. */
const COUNTRY = "XX";

function listOf<T extends { id: string }>(item: T): { object: "list"; data: T[]; has_more: false; first_id: string; last_id: string } {
    return { object: "list", data: [item], has_more: false, first_id: item.id, last_id: item.id };
}

export const GPU_TYPE_LIST: ComputeGpuTypeList = listOf({
    id: GPU_TYPE_ID,
    object: "compute.gpu_type",
    name: "Fixture GPU A",
    category: "Fixture",
    vram_gb: 1,
    max_gpu_count: 1,
    availability: "high",
    offered: true,
    countries: [COUNTRY],
    price_per_hour_dzd: 1.234567,
});

export const CPU_TYPE_LIST: ComputeCpuTypeList = listOf({
    id: CPU_TYPE_ID,
    object: "compute.cpu_type",
    name: "Fixture CPU A",
    category: "Fixture",
    memory_gb_per_vcpu: 1,
    vcpu_min: 1,
    vcpu_max: 1,
    price_per_vcpu_hour_dzd: 1.234567,
    sizes: [{ vcpu_count: 1, memory_gb: 1, price_per_hour_dzd: 1.234567 }],
    availability: "medium",
    offered: true,
    countries: [COUNTRY],
});

export const REGION_LIST: ComputeRegionList = listOf({
    id: REGION_ID,
    object: "compute.region",
    name: "Fixture Region",
    country: COUNTRY,
    volume_types: ["standard"],
    s3_compatible: false,
});

export const TEMPLATE_LIST: ComputeTemplateList = listOf({
    id: TEMPLATE_ID,
    object: "compute.template",
    type: "cpu",
    name: "Fixture Template",
    category: "Fixture",
    author: "Fixture",
    logo_url: "https://example.com/fixture.png",
    source: "devup",
    ssh: true,
    jupyter: false,
    web: false,
});

export const QUOTE: ComputeQuote = {
    object: "compute.quote",
    type: "cpu",
    cpu_type: CPU_TYPE_ID,
    vcpu_count: 1,
    container_disk_gb: 1,
    compute_per_hour_dzd: 1.234567,
    running_disk_per_hour_dzd: 0.123456,
    running_per_hour_dzd: 1.358023,
    stopped_per_hour_dzd: 0.123456,
    first_hour_hold_dzd: 1.358023,
    rates: {
        disk_running_per_gb_month_dzd: 2.345678,
        disk_stopped_per_gb_month_dzd: 2.345678,
        volume_standard_per_gb_month_dzd: 3.456789,
        volume_large_per_gb_month_dzd: null,
        volume_large_min_gb: 1,
    },
};

export const LIMITS: ComputeLimits = {
    object: "compute.limits",
    max_live_instances: null,
    live_instances: 0,
    max_network_volumes: null,
    network_volumes: 0,
    consent: { accepted: true, version: "fixture-terms", countries: [COUNTRY] },
    top_up_ready: true,
    access_restricted: false,
    balance_dzd: 12.345678,
    ssh_key_set: false,
    idempotency_window_hours: 1,
    spending_cap_dzd: null,
    spending_cap_used_dzd: null,
};

/** The limits seen with a compute API key that has a spending cap (fixture amounts). */
export const CAPPED_LIMITS: ComputeLimits = {
    ...LIMITS,
    spending_cap_dzd: 2.345678,
    spending_cap_used_dzd: 1.234567,
};

const SUMS = {
    gpu_dzd: "1.234567",
    cpu_dzd: "2.345678",
    volume_dzd: "0.123456",
    credits_dzd: "0.000000",
    total_dzd: "3.703701",
    gpu_running_seconds: 1,
    cpu_running_seconds: 1,
    stopped_seconds: 0,
};

export const USAGE: ComputeUsageTotals = {
    object: "compute.usage_totals",
    granularity: "day",
    range: { start_at: 1, end_at: 2 },
    buckets: [],
    totals: SUMS,
};

export const INSTANCE: ComputeInstance = {
    id: CPU_INSTANCE_ID,
    object: "compute.instance",
    type: "cpu",
    name: "fixture-instance",
    status: "running",
    gpu_type: null,
    gpu_count: null,
    cpu_type: CPU_TYPE_ID,
    vcpu_count: 1,
    memory_gb: 1,
    container_disk_gb: 1,
    volume_disk_gb: 0,
    network_volume: null,
    region: null,
    template: null,
    access: { ssh: true, jupyter: false, web: false },
    credential: null,
    connection: null,
    web_url: null,
    web_ready: false,
    price: {
        compute_per_hour_dzd: 1.234567,
        running_per_hour_dzd: 1.358023,
        stopped_per_hour_dzd: 0.123456,
        stopped_minimum_applies: false,
    },
    hf_token_set: null,
    created_at: 1,
    started_at: null,
    ended_at: null,
    auto_terminate_at: null,
};

/** An instance created with `auto_terminate_after_minutes` (fixture times, in Unix seconds). */
export const AUTO_TERMINATE_INSTANCE: ComputeInstance = {
    ...INSTANCE,
    started_at: 1,
    auto_terminate_at: 2,
};

export const INSTANCE_LIST: ComputeInstanceList = listOf(INSTANCE);

export const CREATED_INSTANCE: ComputeCreatedInstance = {
    ...INSTANCE,
    id: GPU_INSTANCE_ID,
    type: "gpu",
    status: "pending",
    gpu_type: GPU_TYPE_ID,
    gpu_count: 1,
    cpu_type: null,
    vcpu_count: null,
    memory_gb: null,
    template: { id: TEMPLATE_ID, name: "Fixture Template", model: null },
    credential: { kind: "jupyter", login: null, secret: FIXTURE_SECRET },
};

export const CREDENTIAL: ComputeInstanceCredential = {
    object: "compute.instance_credential",
    instance_id: GPU_INSTANCE_ID,
    kind: "jupyter",
    login: null,
    secret: FIXTURE_SECRET,
};

export const CHARGE_LIST: ComputeChargeList = {
    ...listOf({
        id: CHARGE_ID,
        object: "compute.usage_charge" as const,
        type: "charge",
        billed_status: "running",
        period_start_at: 1,
        period_end_at: 2,
        seconds: 1,
        amount_dzd: "1.234567",
        compute_dzd: "1.111111",
        disk_dzd: "0.123456",
        stopped_minimum_applied: false,
        rates: { compute_per_hour_dzd: "1.234567", container_disk_gb: 1, volume_disk_gb: 0 },
        trigger: "fixture",
    }),
    range: { start_at: 1, end_at: 2 },
};

export const LOAD: ComputeLoadSeries = {
    object: "compute.load_series",
    instance_id: GPU_INSTANCE_ID,
    resolution: "1h",
    gpu_count: 1,
    points: [],
    range: { start_at: 1, end_at: 2 },
    samples_since_at: null,
};

export const VOLUME: ComputeVolume = {
    id: VOLUME_ID,
    object: "compute.volume",
    name: "fixture-volume",
    size_gb: 1,
    type: "standard",
    region: { id: REGION_ID, name: "Fixture Region", country: COUNTRY },
    price_per_month_dzd: 1,
    price_per_hour_dzd: 0.001369,
    in_use: false,
    created_at: 1,
};

export const VOLUME_LIST: ComputeVolumeList = listOf(VOLUME);

export const VOLUME_DELETED: ComputeVolumeDeleted = { id: VOLUME_ID, object: "compute.volume", deleted: true };

/** Every compute fixture with the spec schema it must match. */
export const FIXTURES_BY_SCHEMA: ReadonlyArray<readonly [string, unknown]> = [
    ["ComputeGpuTypeList", GPU_TYPE_LIST],
    ["ComputeCpuTypeList", CPU_TYPE_LIST],
    ["ComputeRegionList", REGION_LIST],
    ["ComputeTemplateList", TEMPLATE_LIST],
    ["ComputeQuote", QUOTE],
    ["ComputeLimits", LIMITS],
    ["ComputeLimits", CAPPED_LIMITS],
    ["ComputeUsageTotals", USAGE],
    ["ComputeInstance", INSTANCE],
    ["ComputeInstance", AUTO_TERMINATE_INSTANCE],
    ["ComputeInstanceList", INSTANCE_LIST],
    ["ComputeCreatedInstance", CREATED_INSTANCE],
    ["ComputeInstanceCredential", CREDENTIAL],
    ["ComputeChargeList", CHARGE_LIST],
    ["ComputeLoadSeries", LOAD],
    ["ComputeVolume", VOLUME],
    ["ComputeVolumeList", VOLUME_LIST],
    ["ComputeVolumeDeleted", VOLUME_DELETED],
];

/** The bodies sent by the fixtures of the three compute POST bodies. */
export const CPU_INSTANCE_BODY = { type: "cpu", cpu_type: CPU_TYPE_ID, vcpu_count: 1 } as const;
export const GPU_INSTANCE_BODY = { type: "gpu", gpu_type: GPU_TYPE_ID, template: TEMPLATE_ID } as const;
export const VOLUME_BODY = { name: "fixture-volume", size_gb: 1, region: REGION_ID } as const;
export const QUOTE_BODY = { type: "cpu", cpu_type: CPU_TYPE_ID, vcpu_count: 1, container_disk_gb: 1 } as const;

/** A fixture value for `auto_terminate_after_minutes` (the allowed range is set by DEVUP AI, not by the SDK). */
export const FIXTURE_AUTO_TERMINATE_AFTER_MINUTES = 1;
/** The two instance create bodies with `auto_terminate_after_minutes`. */
export const CPU_AUTO_TERMINATE_BODY = { ...CPU_INSTANCE_BODY, auto_terminate_after_minutes: FIXTURE_AUTO_TERMINATE_AFTER_MINUTES } as const;
export const GPU_AUTO_TERMINATE_BODY = { ...GPU_INSTANCE_BODY, auto_terminate_after_minutes: FIXTURE_AUTO_TERMINATE_AFTER_MINUTES } as const;

/** A JSON answer with the compute answer headers (request id and `Cache-Control: no-store`). */
export function computeJson(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
    return new Response(JSON.stringify(body), {
        status: init.status ?? 200,
        headers: {
            "content-type": "application/json",
            "Cache-Control": "no-store",
            "x-request-id": "req_0123456789abcdef0123456789abcdef",
            ...init.headers,
        },
    });
}

export interface ComputeSetup {
    client: DevupAI;
    mock: MockFetch;
    events: DebugEvent[];
}

/** A client with both keys (unless overridden) on a recording `fetch`. */
export function computeSetup(handler: Handler, options: Partial<ClientOptions> = {}): ComputeSetup {
    const mock = mockFetch(handler);
    const events: DebugEvent[] = [];
    const client = new DevupAI({
        apiKey: MODEL_KEY,
        computeApiKey: COMPUTE_KEY,
        fetch: mock.fetch,
        onDebug: (event) => events.push(event),
        ...options,
    });
    return { client, mock, events };
}

/** One call per compute method family, used by the per-method tests. */
export interface ComputeCall {
    name: string;
    method: "GET" | "POST" | "DELETE";
    /** The path after `/v1`, without the query. */
    path: string;
    kind: "read" | "create" | "action";
    answer: unknown;
    run: (client: DevupAI) => Promise<unknown>;
}

/** Every one of the 20 compute operations, with the answer the mock gives it. */
export const COMPUTE_CALLS: readonly ComputeCall[] = [
    { name: "gpuTypes.list", method: "GET", path: "/compute/gpu-types", kind: "read", answer: GPU_TYPE_LIST, run: (c) => c.compute.gpuTypes.list() },
    { name: "cpuTypes.list", method: "GET", path: "/compute/cpu-types", kind: "read", answer: CPU_TYPE_LIST, run: (c) => c.compute.cpuTypes.list() },
    { name: "regions.list", method: "GET", path: "/compute/regions", kind: "read", answer: REGION_LIST, run: (c) => c.compute.regions.list() },
    { name: "templates.list", method: "GET", path: "/compute/templates", kind: "read", answer: TEMPLATE_LIST, run: (c) => c.compute.templates.list() },
    { name: "quotes.create", method: "POST", path: "/compute/quotes", kind: "read", answer: QUOTE, run: (c) => c.compute.quotes.create(QUOTE_BODY) },
    { name: "limits.retrieve", method: "GET", path: "/compute/limits", kind: "read", answer: LIMITS, run: (c) => c.compute.limits.retrieve() },
    { name: "usage.retrieve", method: "GET", path: "/compute/usage", kind: "read", answer: USAGE, run: (c) => c.compute.usage.retrieve() },
    { name: "instances.create", method: "POST", path: "/compute/instances", kind: "create", answer: CREATED_INSTANCE, run: (c) => c.compute.instances.create(CPU_INSTANCE_BODY) },
    { name: "instances.list", method: "GET", path: "/compute/instances", kind: "read", answer: INSTANCE_LIST, run: (c) => c.compute.instances.list() },
    { name: "instances.retrieve", method: "GET", path: `/compute/instances/${CPU_INSTANCE_ID}`, kind: "read", answer: INSTANCE, run: (c) => c.compute.instances.retrieve(CPU_INSTANCE_ID) },
    { name: "instances.stop", method: "POST", path: `/compute/instances/${CPU_INSTANCE_ID}/stop`, kind: "action", answer: INSTANCE, run: (c) => c.compute.instances.stop(CPU_INSTANCE_ID) },
    { name: "instances.start", method: "POST", path: `/compute/instances/${CPU_INSTANCE_ID}/start`, kind: "action", answer: INSTANCE, run: (c) => c.compute.instances.start(CPU_INSTANCE_ID) },
    { name: "instances.delete", method: "DELETE", path: `/compute/instances/${CPU_INSTANCE_ID}`, kind: "action", answer: INSTANCE, run: (c) => c.compute.instances.delete(CPU_INSTANCE_ID) },
    { name: "instances.credentials.retrieve", method: "GET", path: `/compute/instances/${GPU_INSTANCE_ID}/credentials`, kind: "read", answer: CREDENTIAL, run: (c) => c.compute.instances.credentials.retrieve(GPU_INSTANCE_ID) },
    { name: "instances.charges.list", method: "GET", path: `/compute/instances/${CPU_INSTANCE_ID}/charges`, kind: "read", answer: CHARGE_LIST, run: (c) => c.compute.instances.charges.list(CPU_INSTANCE_ID) },
    { name: "instances.load.retrieve", method: "GET", path: `/compute/instances/${GPU_INSTANCE_ID}/load`, kind: "read", answer: LOAD, run: (c) => c.compute.instances.load.retrieve(GPU_INSTANCE_ID) },
    { name: "volumes.create", method: "POST", path: "/compute/volumes", kind: "create", answer: VOLUME, run: (c) => c.compute.volumes.create(VOLUME_BODY) },
    { name: "volumes.list", method: "GET", path: "/compute/volumes", kind: "read", answer: VOLUME_LIST, run: (c) => c.compute.volumes.list() },
    { name: "volumes.retrieve", method: "GET", path: `/compute/volumes/${VOLUME_ID}`, kind: "read", answer: VOLUME, run: (c) => c.compute.volumes.retrieve(VOLUME_ID) },
    { name: "volumes.delete", method: "DELETE", path: `/compute/volumes/${VOLUME_ID}`, kind: "action", answer: VOLUME_DELETED, run: (c) => c.compute.volumes.delete(VOLUME_ID) },
];
