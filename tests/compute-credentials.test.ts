// Credentials: util.inspect / console.log show the secret as '***'; the data keeps the real value
// (`.secret`, JSON.stringify). No secret in errors or debug events.
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import type { DebugEvent } from "../src/index";
import { errorResponse, sequence } from "./helpers/mock-fetch";
import {
    CPU_INSTANCE_BODY,
    CREATED_INSTANCE,
    CREDENTIAL,
    FIXTURE_SECRET,
    GPU_INSTANCE_ID,
    computeJson,
    computeSetup,
} from "./helpers/compute-fixtures";

const INSPECT = Symbol.for("nodejs.util.inspect.custom");

describe("credentials.retrieve", () => {
    it("inspect masks the secret as '***'; .secret and JSON.stringify give the real value", async () => {
        const { client } = computeSetup(() => computeJson(CREDENTIAL));
        const credential = await client.compute.instances.credentials.retrieve(GPU_INSTANCE_ID);
        const text = inspect(credential);
        expect(text).not.toContain(FIXTURE_SECRET);
        expect(text).toContain("secret: '***'");
        expect(text).toContain(GPU_INSTANCE_ID);
        expect(credential.secret).toBe(FIXTURE_SECRET);
        expect(JSON.parse(JSON.stringify(credential))).toStrictEqual(CREDENTIAL);
        expect(Object.keys(credential)).toEqual(Object.keys(CREDENTIAL));
        expect(Object.getOwnPropertyDescriptor(credential, INSPECT)?.enumerable).toBe(false);
        expect(credential).toEqual(CREDENTIAL);
    });

    it("withResponse() data is masked the same way", async () => {
        const { client } = computeSetup(() => computeJson(CREDENTIAL));
        const { data, requestId } = await client.compute.instances.credentials.retrieve(GPU_INSTANCE_ID).withResponse();
        expect(inspect(data)).not.toContain(FIXTURE_SECRET);
        expect(data.secret).toBe(FIXTURE_SECRET);
        expect(requestId).toBe("req_0123456789abcdef0123456789abcdef");
    });

    it("an error of the credential read never contains a secret", async () => {
        const { client } = computeSetup(() => errorResponse(404, "credential_not_available"), { maxRetries: 0 });
        const err = await client.compute.instances.credentials.retrieve(GPU_INSTANCE_ID).catch((e: unknown) => e);
        expect(inspect(err)).not.toContain(FIXTURE_SECRET);
    });
});

describe("the credential of a created instance", () => {
    it("inspect of the instance and of its credential masks the secret; the data keeps it", async () => {
        const { client } = computeSetup(() => computeJson(CREATED_INSTANCE, { status: 201 }));
        const instance = await client.compute.instances.create(CPU_INSTANCE_BODY);
        expect(inspect(instance, { depth: 5 })).not.toContain(FIXTURE_SECRET);
        expect(inspect(instance.credential)).toContain("secret: '***'");
        expect(instance.credential?.secret).toBe(FIXTURE_SECRET);
        expect(JSON.parse(JSON.stringify(instance))).toStrictEqual(CREATED_INSTANCE);
        const viaWithResponse = await client.compute.instances.create(CPU_INSTANCE_BODY).withResponse();
        expect(inspect(viaWithResponse.data, { depth: 5 })).not.toContain(FIXTURE_SECRET);
        expect(viaWithResponse.data.credential?.secret).toBe(FIXTURE_SECRET);
    });

    it("a credential that is null or has no secret is left as it is", async () => {
        const noSecret = { ...CREATED_INSTANCE, credential: { kind: "jupyter", login: null } };
        const nullCredential = { ...CREATED_INSTANCE, credential: null };
        const { client } = computeSetup(sequence(computeJson(noSecret, { status: 201 }), computeJson(nullCredential, { status: 201 })));
        const a = await client.compute.instances.create(CPU_INSTANCE_BODY);
        expect(a.credential).toStrictEqual({ kind: "jupyter", login: null });
        expect(Object.getOwnPropertySymbols(a.credential!)).toEqual([]);
        const b = await client.compute.instances.create(CPU_INSTANCE_BODY);
        expect(b.credential).toBeNull();
    });

    it("onDebug events of a retried create never contain the secret", async () => {
        const events: DebugEvent[] = [];
        const { client } = computeSetup(
            sequence(errorResponse(503, "compute_temporarily_unavailable", "Fixture message.", { "retry-after-ms": "0" }), computeJson(CREATED_INSTANCE, { status: 201 })),
            { onDebug: (event) => events.push(event), maxRetries: 1 },
        );
        await client.compute.instances.create(CPU_INSTANCE_BODY);
        expect(events).toHaveLength(1);
        expect(JSON.stringify(events)).not.toContain(FIXTURE_SECRET);
    });
});
