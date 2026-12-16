// Money: the SDK never computes, rounds or converts a `_dzd` figure. Strings come out byte-equal; numbers keep their
// value and their 6-decimal text form.
import { describe, expect, it } from "vitest";
import { CHARGE_LIST, CPU_INSTANCE_ID, LIMITS, QUOTE, QUOTE_BODY, USAGE, VOLUME, computeJson, computeSetup } from "./helpers/compute-fixtures";

/** Every `_dzd` value found in `value`, with its path. */
function dzdFields(value: unknown, at = "$"): Array<[string, unknown]> {
    if (Array.isArray(value)) return value.flatMap((item, i) => dzdFields(item, `${at}[${i}]`));
    if (typeof value !== "object" || value === null) return [];
    return Object.entries(value).flatMap(([key, item]) => {
        const here = `${at}.${key}`;
        const nested = dzdFields(item, here);
        return key.endsWith("_dzd") ? [[here, item] as [string, unknown], ...nested] : nested;
    });
}

describe("compute money fields", () => {
    it("6-decimal strings (usage and charges) come out byte-equal", async () => {
        const { client } = computeSetup((req) => computeJson(req.url.includes("/charges") ? CHARGE_LIST : USAGE));
        const usage = await client.compute.usage.retrieve();
        const charges = await client.compute.instances.charges.list(CPU_INSTANCE_ID);
        const strings = [...dzdFields(usage), ...dzdFields(charges)].filter(([, v]) => typeof v === "string");
        expect(strings.length).toBeGreaterThan(0);
        expect(dzdFields(usage)).toEqual(dzdFields(USAGE));
        expect(dzdFields(charges)).toEqual(dzdFields(CHARGE_LIST));
        for (const [where, v] of strings) expect(v as string, where).toMatch(/^\d+\.\d{6}$/);
    });

    it("6-decimal numbers (quote, limits, volume) keep their value and their text form", async () => {
        const { client } = computeSetup((req) =>
            computeJson(req.url.endsWith("/quotes") ? QUOTE : req.url.endsWith("/limits") ? LIMITS : VOLUME),
        );
        const quote = await client.compute.quotes.create(QUOTE_BODY);
        const limits = await client.compute.limits.retrieve();
        const volume = await client.compute.volumes.retrieve(VOLUME.id);
        for (const [got, sent] of [[quote, QUOTE], [limits, LIMITS], [volume, VOLUME]] as const) {
            expect(dzdFields(got)).toEqual(dzdFields(sent));
            expect(JSON.stringify(got)).toBe(JSON.stringify(sent));
        }
        const sixDecimals = dzdFields(QUOTE).filter(([, v]) => typeof v === "number" && /^\d+\.\d{6}$/.test(String(v)));
        expect(sixDecimals.length).toBeGreaterThan(0);
    });

    it("the answer text is parsed as JSON only: the response body and the data agree byte for byte", async () => {
        const { client } = computeSetup(() => computeJson(USAGE));
        const { data, response } = await client.compute.usage.retrieve().withResponse();
        expect(response.bodyUsed).toBe(true);
        expect(JSON.stringify(data)).toBe(JSON.stringify(USAGE));
    });
});
