import { describe, expect, it, vi } from "vitest";
import { decodeCanvasRecord } from "../../src/core/imageTranslation/canvasArgs.js";
import { installDualTranImageTranslationHook } from "../../src/imageTranslation/pageHook.js";

function createFakeWindow() {
  const listeners = new Map();
  const posted = [];
  const drawCalls = [];

  class FakeCtx2D {
    drawImage(...args) {
      drawCalls.push(args);
      return "draw-ok";
    }
  }
  class FakeOffscreenCtx2D {
    drawImage(...args) {
      drawCalls.push(args);
      return "offscreen-draw-ok";
    }
  }
  class FakeCanvas {
    constructor() {
      this.width = 800;
      this.height = 1200;
      this.attributes = new Map();
    }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }
    getAttribute(name) {
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    }
  }
  class FakeOffscreenCanvas {
    constructor(width, height) {
      this.width = width || 800;
      this.height = height || 1200;
      this.bitmap = new FakeImageBitmap();
    }
    getContext() {
      return new FakeOffscreenCtx2D();
    }
    transferToImageBitmap() {
      return this.bitmap;
    }
  }
  class FakeImage {
    constructor(src) {
      this.tagName = "IMG";
      this.src = src;
      this.currentSrc = src;
      this.naturalWidth = 800;
      this.naturalHeight = 1200;
    }
  }
  class FakeImageBitmap {}

  const win = {
    location: { hostname: "reader.example.com" },
    CanvasRenderingContext2D: FakeCtx2D,
    OffscreenCanvasRenderingContext2D: FakeOffscreenCtx2D,
    HTMLCanvasElement: FakeCanvas,
    OffscreenCanvas: FakeOffscreenCanvas,
    HTMLImageElement: FakeImage,
    ImageBitmap: FakeImageBitmap,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) || [];
      const index = list.indexOf(fn);
      if (index >= 0) list.splice(index, 1);
    },
    postMessage(message) {
      posted.push(message);
    },
    createImageBitmap: vi.fn(async () => new FakeImageBitmap()),
  };
  win.window = win;

  function dispatchMessage(data) {
    for (const fn of [...(listeners.get("message") || [])]) fn({ data, source: win });
  }

  return {
    win,
    posted,
    drawCalls,
    listeners,
    dispatchMessage,
    FakeCtx2D,
    FakeOffscreenCtx2D,
    FakeCanvas,
    FakeOffscreenCanvas,
    FakeImage,
    FakeImageBitmap,
  };
}

const TOKEN = "token-12345678";

function enable(fake) {
  fake.dispatchMessage({ __dualtranImageHook: 1, type: "enable", token: TOKEN });
}

describe("image translation MAIN-world page hook", () => {
  it("stays inert until enabled and then records drawImage source + args on the canvas", () => {
    const fake = createFakeWindow();
    installDualTranImageTranslationHook(fake.win);
    const ctx = new fake.FakeCtx2D();
    const canvas = new fake.FakeCanvas();
    ctx.canvas = canvas;
    const img = new fake.FakeImage("https://cdn.example.com/page-1.webp");

    // Before enable: drawImage still works, but nothing is recorded or posted.
    expect(ctx.drawImage(img, 0, 0, 800, 1200)).toBe("draw-ok");
    expect(canvas.getAttribute("data-dualtran-canvas")).toBeNull();
    expect(fake.posted.filter((message) => message.type === "canvasDraw")).toHaveLength(0);

    // Enabling with the wrong token is ignored.
    fake.dispatchMessage({ __dualtranImageHook: 1, type: "enable", token: "bad" });
    ctx.drawImage(img, 0, 0, 800, 1200);
    expect(canvas.getAttribute("data-dualtran-canvas")).toBeNull();

    enable(fake);
    expect(ctx.drawImage(img, 0, 0, 800, 1200)).toBe("draw-ok");
    const record = decodeCanvasRecord(canvas.getAttribute("data-dualtran-canvas"));
    expect(record).toMatchObject({
      url: "https://cdn.example.com/page-1.webp",
      imageWidth: 800,
      imageHeight: 1200,
      dx: 0,
      dy: 0,
      dWidth: 800,
      dHeight: 1200,
      canvasWidth: 800,
      canvasHeight: 1200,
    });
    expect(canvas.getAttribute("data-dualtran-canvas-id")).toBeTruthy();
    const posted = fake.posted.filter((message) => message.type === "canvasDraw");
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({
      __dualtranImageHook: 1,
      token: TOKEN,
      canvasId: canvas.getAttribute("data-dualtran-canvas-id"),
    });
    expect(posted[0].record.url).toBe("https://cdn.example.com/page-1.webp");
  });

  it("records 9-argument source rectangles and offscreen canvases", () => {
    const fake = createFakeWindow();
    installDualTranImageTranslationHook(fake.win);
    enable(fake);
    const ctx = new fake.FakeCtx2D();
    const canvas = new fake.FakeCanvas();
    canvas.width = 400;
    canvas.height = 600;
    ctx.canvas = canvas;
    const img = new fake.FakeImage("https://cdn.example.com/page-2.jpg");
    ctx.drawImage(img, 0, 100, 800, 1000, 0, 0, 400, 500);
    const record = decodeCanvasRecord(canvas.getAttribute("data-dualtran-canvas"));
    expect(record).toMatchObject({
      hasSourceRect: true,
      sx: 0,
      sy: 100,
      sWidth: 800,
      sHeight: 1000,
      dx: 0,
      dy: 0,
      dWidth: 400,
      dHeight: 500,
      canvasWidth: 400,
      canvasHeight: 600,
    });

    const offscreen = new fake.FakeOffscreenCanvas(300, 400);
    const offCtx = new fake.FakeOffscreenCtx2D();
    offCtx.canvas = offscreen;
    offCtx.drawImage(img, 0, 0, 300, 400);
    fake.dispatchMessage({ __dualtranImageHook: 1, type: "disable", token: TOKEN });
    const before = fake.posted.filter((message) => message.type === "canvasDraw").length;
    ctx.drawImage(img, 0, 0, 800, 1200);
    expect(fake.posted.filter((message) => message.type === "canvasDraw").length).toBe(before);
  });

  it("maps ImageBitmaps created via createImageBitmap back to their source URL", async () => {
    const fake = createFakeWindow();
    const originalCreateImageBitmap = fake.win.createImageBitmap;
    installDualTranImageTranslationHook(fake.win);
    enable(fake);
    const img = new fake.FakeImage("https://cdn.example.com/bitmap-source.png");
    const bitmap = await fake.win.createImageBitmap(img);
    const ctx = new fake.FakeCtx2D();
    const canvas = new fake.FakeCanvas();
    ctx.canvas = canvas;
    ctx.drawImage(bitmap, 0, 0, 800, 1200);
    const record = decodeCanvasRecord(canvas.getAttribute("data-dualtran-canvas"));
    expect(record.url).toBe("https://cdn.example.com/bitmap-source.png");
    expect(originalCreateImageBitmap).toHaveBeenCalledWith(img);
  });
});
