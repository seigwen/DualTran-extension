import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTouchGesture } from "../../src/contentScript/imageTranslation/touchGesture.js";

function makeImg({ w = 400, h = 300, src = "https://example.com/a.png" } = {}) {
  const img = document.createElement("img");
  img.src = src;
  Object.defineProperty(img, "naturalWidth", { value: w, configurable: true });
  Object.defineProperty(img, "naturalHeight", { value: h, configurable: true });
  img.getBoundingClientRect = () => ({ left: 0, top: 0, right: w, bottom: h, width: w, height: h });
  document.body.appendChild(img);
  return img;
}

function touchEvent(type, target, points = []) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", { value: points, configurable: true });
  Object.defineProperty(event, "changedTouches", { value: points, configurable: true });
  return event;
}

async function advance(ms) {
  await vi.advanceTimersByTimeAsync(ms);
}

beforeEach(() => {
  vi.useFakeTimers();
  document.documentElement.innerHTML = "<head></head><body></body>";
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("touch translation gesture", () => {
  function setup({ enabled = true, state = "original" } = {}) {
    const onLongPress = vi.fn();
    const onRestore = vi.fn();
    let currentEnabled = enabled;
    let currentState = state;
    const gesture = createTouchGesture({
      document,
      win: window,
      getEnabled: () => currentEnabled,
      getState: () => currentState,
      minSize: 100,
      onLongPress,
      onRestore,
    });
    gesture.enable();
    return {
      gesture,
      onLongPress,
      onRestore,
      setEnabled: (value) => {
        currentEnabled = value;
      },
      setState: (value) => {
        currentState = value;
      },
    };
  }

  it("translates after a ~500ms long press and suppresses the context menu", async () => {
    const { onLongPress, onRestore } = setup();
    const img = makeImg();
    img.dispatchEvent(touchEvent("touchstart", img, [{ clientX: 10, clientY: 10 }]));
    await advance(499);
    expect(onLongPress).not.toHaveBeenCalled();
    await advance(1);
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onLongPress).toHaveBeenCalledWith(img);
    expect(onRestore).not.toHaveBeenCalled();

    const contextmenu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    document.dispatchEvent(contextmenu);
    expect(contextmenu.defaultPrevented).toBe(true);
    const second = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    document.dispatchEvent(second);
    expect(second.defaultPrevented).toBe(false);
  });

  it("cancels when the finger moves or lifts before the threshold", async () => {
    const { onLongPress } = setup();
    const img = makeImg();
    img.dispatchEvent(touchEvent("touchstart", img, [{ clientX: 10, clientY: 10 }]));
    document.dispatchEvent(touchEvent("touchmove", document.body, [{ clientX: 45, clientY: 10 }]));
    await advance(1000);
    expect(onLongPress).not.toHaveBeenCalled();

    img.dispatchEvent(touchEvent("touchstart", img, [{ clientX: 10, clientY: 10 }]));
    img.dispatchEvent(touchEvent("touchend", img, []));
    await advance(1000);
    expect(onLongPress).not.toHaveBeenCalled();

    img.dispatchEvent(touchEvent("touchstart", img, [{ clientX: 10, clientY: 10 }]));
    img.dispatchEvent(touchEvent("touchcancel", img, []));
    await advance(1000);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it("tolerates tiny finger jitter and ignores small targets", async () => {
    const { onLongPress } = setup();
    const img = makeImg();
    img.dispatchEvent(touchEvent("touchstart", img, [{ clientX: 10, clientY: 10 }]));
    document.dispatchEvent(touchEvent("touchmove", document.body, [{ clientX: 13, clientY: 12 }]));
    await advance(500);
    expect(onLongPress).toHaveBeenCalledTimes(1);

    onLongPress.mockClear();
    const small = makeImg({ w: 60, h: 60 });
    small.dispatchEvent(touchEvent("touchstart", small, [{ clientX: 10, clientY: 10 }]));
    await advance(500);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it("restores on long-press when already translated and on tap of the translated clone", async () => {
    const { onLongPress, onRestore, setState } = setup({ state: "translated" });
    const original = makeImg();
    original.dispatchEvent(touchEvent("touchstart", original, [{ clientX: 10, clientY: 10 }]));
    await advance(500);
    expect(onRestore).toHaveBeenCalledWith(original);
    expect(onLongPress).not.toHaveBeenCalled();

    onRestore.mockClear();
    const clone = document.createElement("img");
    clone.className = "dualtran-img-translated";
    clone.dualtranOriginalImage = original;
    document.body.appendChild(clone);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    clone.dispatchEvent(click);
    expect(onRestore).toHaveBeenCalledWith(original);
    expect(click.defaultPrevented).toBe(true);
    setState("translated");
  });

  it("stays inert while disabled and stops pending timers on disable", async () => {
    const { gesture, onLongPress, setEnabled } = setup({ enabled: false });
    const img = makeImg();
    img.dispatchEvent(touchEvent("touchstart", img, [{ clientX: 10, clientY: 10 }]));
    await advance(500);
    expect(onLongPress).not.toHaveBeenCalled();

    setEnabled(true);
    img.dispatchEvent(touchEvent("touchstart", img, [{ clientX: 10, clientY: 10 }]));
    gesture.disable();
    await advance(500);
    expect(onLongPress).not.toHaveBeenCalled();
  });
});
