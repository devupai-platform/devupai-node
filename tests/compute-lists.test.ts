// Lists and forward-compatible types: the DEVUP list object passed through, cursors sent as given, an unknown
// future value accepted at run time and in the types, and ids typed as plain strings.
import { describe, expect, expectTypeOf, it } from "vitest";
import type {
    ComputeAvailability,
    ComputeCredentialKind,
    ComputeGpuType,
    ComputeInstance,
    ComputeInstanceList,
    ComputeInstanceStatus,
    ComputeTemplate,
    ComputeVolume,
} from "../src/index";
import { sequence } from "./helpers/mock-fetch";
import {
    CPU_INSTANCE_ID,
    CREDENTIAL,
    GPU_TYPE_LIST,
    INSTANCE,
    TEMPLATE_LIST,
    VOLUME,
    computeJson,
    computeSetup,
} from "./helpers/compute-fixtures";

describe("compute lists", () => {
    it("the list object is passed through: object, data, has_more, first_id, last_id", async () => {
        const page = { object: "list", data: [INSTANCE], has_more: true, first_id: INSTANCE.id, last_id: INSTANCE.id };
        const { client } = computeSetup(() => computeJson(page));
        const result = await client.compute.instances.list();
        expect(result).toStrictEqual(page);
    });

    it("the documented loop pages with after = last_id while has_more", async () => {
        const second = { ...INSTANCE, id: "cpu_fixture0002" };
        const { client, mock } = computeSetup(
            sequence(
                computeJson({ object: "list", data: [INSTANCE], has_more: true, first_id: INSTANCE.id, last_id: INSTANCE.id }),
                computeJson({ object: "list", data: [second], has_more: false, first_id: second.id, last_id: second.id }),
            ),
        );
        const seen: string[] = [];
        let after: string | undefined;
        for (;;) {
            const page: ComputeInstanceList = await client.compute.instances.list({ after });
            seen.push(...page.data.map((item) => item.id));
            if (!page.has_more || page.last_id === null) break;
            after = page.last_id;
        }
        expect(seen).toEqual([CPU_INSTANCE_ID, "cpu_fixture0002"]);
        expect(new URL(mock.calls[0]!.url).search).toBe("");
        expect(new URL(mock.calls[1]!.url).searchParams.get("after")).toBe(CPU_INSTANCE_ID);
    });

    it("an empty page has null first_id and last_id", async () => {
        const empty = { object: "list", data: [], has_more: false, first_id: null, last_id: null };
        const { client } = computeSetup(() => computeJson(empty));
        expect(await client.compute.volumes.list()).toStrictEqual(empty);
    });
});

describe("forward-compatible values", () => {
    it("an unknown status, availability, kind or volume type is accepted at run time", async () => {
        const futureInstance = { ...INSTANCE, status: "fixture_future_status", credential: { kind: "fixture_future_kind" } };
        const futureType = { ...GPU_TYPE_LIST.data[0]!, availability: "fixture_future_level" };
        const futureVolume = { ...VOLUME, type: "fixture_future_type" };
        const futureCredential = { ...CREDENTIAL, kind: "fixture_future_kind" };
        const futureTemplate = { ...TEMPLATE_LIST.data[0]!, type: "fixture_future_type", source: "fixture_future_source" };
        const { client } = computeSetup(
            sequence(
                computeJson(futureInstance),
                computeJson({ ...GPU_TYPE_LIST, data: [futureType] }),
                computeJson(futureVolume),
                computeJson(futureCredential),
                computeJson({ ...TEMPLATE_LIST, data: [futureTemplate] }),
            ),
        );
        expect((await client.compute.instances.retrieve(CPU_INSTANCE_ID)).status).toBe("fixture_future_status");
        expect((await client.compute.gpuTypes.list()).data[0]!.availability).toBe("fixture_future_level");
        expect((await client.compute.volumes.retrieve(VOLUME.id)).type).toBe("fixture_future_type");
        expect((await client.compute.instances.credentials.retrieve(CPU_INSTANCE_ID)).kind).toBe("fixture_future_kind");
        expect((await client.compute.templates.list()).data[0]!.source).toBe("fixture_future_source");
    });

    it("the response enums are open in the types, and ids are plain strings", () => {
        expectTypeOf<"fixture_future_status">().toMatchTypeOf<ComputeInstanceStatus>();
        expectTypeOf<"running">().toMatchTypeOf<ComputeInstanceStatus>();
        expectTypeOf<"fixture_future_level">().toMatchTypeOf<ComputeAvailability>();
        expectTypeOf<"fixture_future_kind">().toMatchTypeOf<ComputeCredentialKind>();
        expectTypeOf<ComputeInstance["status"]>().toEqualTypeOf<ComputeInstanceStatus>();
        expectTypeOf<ComputeInstance["id"]>().toEqualTypeOf<string>();
        expectTypeOf<ComputeGpuType["id"]>().toEqualTypeOf<string>();
        expectTypeOf<ComputeVolume["id"]>().toEqualTypeOf<string>();
        expectTypeOf<ComputeTemplate["id"]>().toEqualTypeOf<string>();
        expectTypeOf<string>().toMatchTypeOf<ComputeVolume["type"]>();
    });
});
