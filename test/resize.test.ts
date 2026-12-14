import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { makeCard, makeDetail } from "../src/images/resize.ts";

describe("resize", () => {
  it("makes an 800px card and a 2000px-long-edge detail as WebP", async () => {
    const src = await sharp({ create: { width: 3000, height: 4500, channels: 3, background: "#3355aa" } }).jpeg().toBuffer();
    const card = await sharp(await makeCard(src)).metadata();
    const detail = await sharp(await makeDetail(src)).metadata();
    expect(card).toMatchObject({ format: "webp", width: 800 });
    expect(detail).toMatchObject({ format: "webp", height: 2000 });
  });

  it("never enlarges a small original", async () => {
    const src = await sharp({ create: { width: 600, height: 400, channels: 3, background: "#aa5533" } }).png().toBuffer();
    expect(await sharp(await makeDetail(src)).metadata()).toMatchObject({ width: 600, height: 400 });
  });
});
