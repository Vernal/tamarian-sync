import { describe, expect, it } from "vitest";
import { mainPhotoIndex, orderPhotos } from "../src/images/order.ts";

const f = (fileName: string, tags: string[] = [], large = true) => ({
  fileName,
  fileType: "jpg",
  tags,
  largeImageUrl: large ? `https://img.example/${fileName}?l` : null,
  mediumImageUrl: `https://img.example/${fileName}?m`,
});

describe("orderPhotos", () => {
  it("puts the untagged default first, room shots last, ties by file name", () => {
    const out = orderPhotos([
      f("z-room.jpg", ["roomshot"]),
      f("c.jpg", ["detail"]),
      f("main.jpg"),
      f("b.jpg", ["angle"]),
      f("x.jpg", ["ripple"]),
      f("a2.jpg", ["room"]),
      f("weird.jpg", ["something-new"]),
    ]);
    expect(out.map((p) => p.fileName)).toEqual(["main.jpg", "b.jpg", "c.jpg", "x.jpg", "weird.jpg", "a2.jpg", "z-room.jpg"]);
  });

  it("uses the medium image when there's no large original, and flags it", () => {
    const [p] = orderPhotos([f("a.jpg", [], false)]);
    expect(p).toMatchObject({ url: "https://img.example/a.jpg?m", hasOriginal: false });
  });

  it("skips files that aren't images or have no URL", () => {
    const out = orderPhotos([
      { fileName: "spec.pdf", fileType: "pdf", largeImageUrl: "https://x/spec.pdf" },
      { fileName: "nothing.jpg", fileType: "jpg" },
      f("ok.jpg"),
    ]);
    expect(out.map((p) => p.fileName)).toEqual(["ok.jpg"]);
  });
});

describe("mainPhotoIndex", () => {
  it("picks the first room shot for the gallery card", () => {
    const photos = orderPhotos([f("main.jpg"), f("b.jpg", ["angle"]), f("r1.jpg", ["room"]), f("r2.jpg", ["roomshot"])]);
    expect(photos[mainPhotoIndex(photos)]!.fileName).toBe("r1.jpg");
  });

  it("falls back to the first photo when there's no room shot", () => {
    expect(mainPhotoIndex(orderPhotos([f("main.jpg"), f("b.jpg", ["angle"])]))).toBe(0);
  });
});
