import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSiteAdapter } from "../../src/core/videoSubtitle/sites.js";
import { DEFAULT_VIDEO_SUBTITLE_STYLE } from "../../src/core/videoSubtitle/style.js";
import { createVideoSubtitleController } from "../../src/videoSubtitle/controller.js";

const JSON3_BODY = JSON.stringify({
  events: [
    { tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: "Hello" }] },
    { tStartMs: 1000, dDurationMs: 1000, segs: [{ utf8: "World" }] },
    { tStartMs: 2000, dDurationMs: 1000, segs: [{ utf8: "(music)" }] },
  ],
});

const JSON3_TWO_CUES = JSON.stringify({
  events: [
    { tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: "Alpha" }] },
    { tStartMs: 1000, dDurationMs: 1000, segs: [{ utf8: "Beta" }] },
  ],
});

function baseConfig(overrides = {}) {
  return {
    videoSubtitleEnabled: true,
    videoSubtitleAutoEnable: true,
    videoSubtitleQuickButton: true,
    videoSubtitleYoutubeAutoEnable: true,
    videoSubtitleService: "google",
    videoSubtitleDisplayMode: "dual",
    videoSubtitleTranslationPosition: "bottom",
    videoSubtitleLearningMode: false,
    videoSubtitleHumanPreferred: true,
    videoSubtitleFilterAmbient: true,
    videoSubtitleYoutubePreTranslate: true,
    videoSubtitleYoutubeMergeAsr: true,
    videoSubtitleStyle: { ...DEFAULT_VIDEO_SUBTITLE_STYLE },
    whereToDisplayTranslatedText: "newLine",
    targetLanguage: "zh-CN",
    ...overrides,
  };
}

function createConfig(values) {
  const listeners = [];
  return {
    values,
    get(name) {
      return values[name];
    },
    set(name, value) {
      values[name] = value;
      listeners.forEach((callback) => callback(name, value));
    },
    onChanged(callback) {
      listeners.push(callback);
    },
  };
}

function tracksMessage(overrides = {}) {
  return {
    __dualtranVideoSubtitle: 1,
    type: "tracks",
    payload: {
      videoId: "vid1",
      isLive: false,
      tracks: [
        {
          languageCode: "en",
          kind: "",
          name: "English",
          baseUrl: "https://www.youtube.com/api/timedtext?v=vid1&lang=en",
        },
      ],
      ...overrides,
    },
  };
}

const flush = async (rounds = 8) => {
  for (let i = 0; i < rounds; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

function setup(overrides = {}, depsOverrides = {}) {
  document.head.innerHTML = "";
  document.body.innerHTML = `
    <div id="movie_player">
      <div class="ytp-caption-window-container"><span class="ytp-caption-window">native</span></div>
      <video></video>
    </div>`;
  const videoEl = document.querySelector("video");
  let fakeTime = 0;
  Object.defineProperty(videoEl, "currentTime", {
    configurable: true,
    get: () => fakeTime,
    set: (value) => {
      fakeTime = Number(value) || 0;
    },
  });
  Object.defineProperty(videoEl, "paused", { configurable: true, get: () => true });

  const config = createConfig(baseConfig(overrides));
  const translateGoogle = vi.fn(async ({ texts }) => ({
    results: texts.map((text) => `译:${text}`),
    outcomes: texts.map(() => ({ status: "complete" })),
  }));
  const translateAi = vi.fn(async ({ content }) =>
    content.replace(/<译泽 id="([^"]+)">([\s\S]*?)<\/译泽>/g, (match, id, text) => `<译泽 id="${id}">AI:${text}</译泽>`)
  );
  const requestTrack = vi.fn(async (url) => (String(url).includes("vid2") ? JSON3_TWO_CUES : JSON3_BODY));
  const openOptions = vi.fn();
  const controller = createVideoSubtitleController({
    document,
    win: window,
    config,
    hostname: "www.youtube.com",
    adapter: getSiteAdapter("www.youtube.com"),
    t: (key) => key,
    translateGoogle,
    translateAi,
    requestTrack,
    openOptions,
    getTargetLanguage: () => config.get("targetLanguage") || "zh-CN",
    now: () => 1000,
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
    requestAnimationFrame: null,
    AbortControllerImpl: AbortController,
    ...depsOverrides,
  });
  return { controller, config, videoEl, translateGoogle, translateAi, requestTrack, openOptions };
}

function host() {
  return document.querySelector("dualtran-video-subtitle-host");
}

function setTime(videoEl, time) {
  videoEl.currentTime = time;
  videoEl.dispatchEvent(new Event("timeupdate"));
}

let activeController = null;
beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  if (activeController) activeController.stop();
  activeController = null;
  document.body.innerHTML = "";
  document.head.innerHTML = "";
  document.documentElement.removeAttribute("data-dualtran-video-subtitle");
});

describe("video subtitle controller — opt-in lifecycle", () => {
  it("does nothing at all when videoSubtitleEnabled is false", () => {
    const ctx = setup({ videoSubtitleEnabled: false });
    activeController = ctx.controller;
    ctx.controller.start();
    expect(host()).toBeNull();
    expect(ctx.requestTrack).not.toHaveBeenCalled();
    expect(document.documentElement.hasAttribute("data-dualtran-video-subtitle")).toBe(false);
  });

  it("activates on enable, mounts the overlay and hides native captions once cues exist", async () => {
    const ctx = setup();
    activeController = ctx.controller;
    ctx.controller.start();
    expect(host()).toBeTruthy();
    expect(ctx.controller._getState().active).toBe(true);

    ctx.controller._handlePageMessageData(tracksMessage());
    await flush();
    expect(ctx.requestTrack).toHaveBeenCalledTimes(1);
    expect(ctx.requestTrack.mock.calls[0][0]).toContain("fmt=json3");
    expect(document.documentElement.getAttribute("data-dualtran-video-subtitle")).toBe("1");
    expect(document.getElementById("dualtran-video-subtitle-native-css")).toBeTruthy();

    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    const root = host().shadowRoot;
    expect(root.querySelector(".dt-source").textContent).toBe("Hello");
    expect(root.querySelector(".dt-translation").textContent).toBe("译:Hello");
  });

  it("deactivates cleanly: removes host, native hiding and restores DOM", async () => {
    const ctx = setup();
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(tracksMessage());
    await flush();
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    expect(host()).toBeTruthy();

    ctx.config.set("videoSubtitleEnabled", false);
    expect(host()).toBeNull();
    expect(document.documentElement.hasAttribute("data-dualtran-video-subtitle")).toBe(false);
    expect(document.getElementById("dualtran-video-subtitle-native-css")).toBeNull();
  });
});

describe("video subtitle controller — display modes and style", () => {
  it("shows translation-only mode and source placeholder until the translation arrives", async () => {
    let resolveGoogle;
    const ctx = setup(
      { videoSubtitleDisplayMode: "translation" },
      {
        translateGoogle: vi.fn(
          ({ texts }) =>
            new Promise((resolve) => {
              resolveGoogle = () =>
                resolve({ results: texts.map((text) => `译:${text}`), outcomes: texts.map(() => ({ status: "complete" })) });
            })
        ),
      }
    );
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(tracksMessage());
    await flush();
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    const root = host().shadowRoot;
    expect(root.querySelector(".dt-source").textContent).toBe("");
    expect(root.querySelector(".dt-translation").textContent).toBe("Hello");
    resolveGoogle();
    await flush();
    ctx.controller._renderTick();
    expect(root.querySelector(".dt-translation").textContent).toBe("译:Hello");
  });

  it("applies order, learning mode and full style variable updates", async () => {
    const ctx = setup();
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(tracksMessage());
    await flush();
    setTime(ctx.videoEl, 0.5);

    ctx.config.set("videoSubtitleTranslationPosition", "top");
    ctx.config.set("videoSubtitleLearningMode", true);
    ctx.config.set("videoSubtitleStyle", {
      ...DEFAULT_VIDEO_SUBTITLE_STYLE,
      sourceTextColor: "#ff0000",
      sourceFontSize: 150,
      backgroundColor: "#102030",
      backgroundOpacity: 50,
      textShadowType: "outline",
    });
    ctx.controller._renderTick();
    const root = host().shadowRoot;
    const windowEl = root.querySelector(".dt-sub-window");
    expect(windowEl.classList.contains("dt-translation-first")).toBe(true);
    expect(windowEl.classList.contains("dt-learning")).toBe(true);
    expect(host().style.getPropertyValue("--dt-sub-source-color")).toBe("#FF0000");
    expect(host().style.getPropertyValue("--dt-sub-source-size")).toBe("30px");
    expect(host().style.getPropertyValue("--dt-sub-bg")).toBe("rgba(16, 32, 48, 0.5)");
    expect(host().style.getPropertyValue("--dt-sub-text-shadow")).toContain("-1px -1px 0 #000");

    root.querySelector(".dt-sub-window").click();
    expect(windowEl.classList.contains("dt-learning-revealed")).toBe(true);
  });

  it("inherits the page display mode when set to inherit", async () => {
    const ctx = setup({
      videoSubtitleDisplayMode: "inherit",
      whereToDisplayTranslatedText: "replaceOriginal",
    });
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(tracksMessage());
    await flush();
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    const root = host().shadowRoot;
    expect(root.querySelector(".dt-source").textContent).toBe("");
    expect(root.querySelector(".dt-translation").textContent).toBe("译:Hello");
  });
});

describe("video subtitle controller — cue filtering and track selection", () => {
  it("filters ambient-only cues and rebuilds when the setting is turned off", async () => {
    const ctx = setup();
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(tracksMessage());
    await flush();
    setTime(ctx.videoEl, 2.5);
    ctx.controller._renderTick();
    expect(ctx.controller._getState().cues.map((cue) => cue.text)).toEqual(["Hello", "World"]);
    expect(host().shadowRoot.querySelector(".dt-source").textContent).toBe("");

    ctx.config.set("videoSubtitleFilterAmbient", false);
    ctx.controller._renderTick();
    expect(ctx.controller._getState().cues.map((cue) => cue.text)).toEqual(["Hello", "World", "(music)"]);
    expect(host().shadowRoot.querySelector(".dt-source").textContent).toBe("(music)");
  });

  it("merges short ASR cues when the track is auto-generated", async () => {
    const ctx = setup();
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(
      tracksMessage({
        tracks: [
          {
            languageCode: "en",
            kind: "asr",
            name: "English (auto)",
            baseUrl: "https://www.youtube.com/api/timedtext?v=vid1&lang=en&kind=asr",
          },
        ],
      })
    );
    await flush();
    const cues = ctx.controller._getState().cues;
    expect(cues.length).toBe(1);
    expect(cues[0].text).toBe("Hello World");
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    expect(host().shadowRoot.querySelector(".dt-source").textContent).toBe("Hello World");
  });

  it("skips translation when a target-language track exists", async () => {
    const ctx = setup();
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(
      tracksMessage({
        tracks: [
          {
            languageCode: "zh-CN",
            kind: "",
            name: "Chinese",
            baseUrl: "https://www.youtube.com/api/timedtext?v=vid1&lang=zh-CN",
          },
        ],
      })
    );
    await flush();
    expect(ctx.controller._getState().skipTranslation).toBe(true);
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    expect(host().shadowRoot.querySelector(".dt-source").textContent).toBe("Hello");
    expect(ctx.translateGoogle).not.toHaveBeenCalled();
  });

  it("resets cues when the SPA switches to another video", async () => {
    const ctx = setup();
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(tracksMessage());
    await flush();
    expect(ctx.controller._getState().cues[0].text).toBe("Hello");

    ctx.controller._handlePageMessageData({
      __dualtranVideoSubtitle: 1,
      type: "tracks",
      payload: {
        videoId: "vid2",
        isLive: false,
        tracks: [
          {
            languageCode: "en",
            kind: "",
            name: "English",
            baseUrl: "https://www.youtube.com/api/timedtext?v=vid2&lang=en",
          },
        ],
      },
    });
    await flush();
    expect(ctx.controller._getState().videoId).toBe("vid2");
    expect(ctx.controller._getState().cues.map((cue) => cue.text)).toEqual(["Alpha", "Beta"]);
    expect(ctx.requestTrack).toHaveBeenCalledTimes(2);
  });

  it("uses the YouTube platform translation when DualTran pre-translation is off", async () => {
    const ctx = setup({ videoSubtitleYoutubePreTranslate: false }, {
      requestTrack: vi.fn(async (url) => {
        if (String(url).includes("tlang=")) {
          return JSON.stringify({
            events: [
              { tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: "平台甲" }] },
              { tStartMs: 1000, dDurationMs: 1000, segs: [{ utf8: "平台乙" }] },
            ],
          });
        }
        return JSON3_BODY;
      }),
    });
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(tracksMessage());
    await flush();
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    expect(host().shadowRoot.querySelector(".dt-translation").textContent).toBe("平台甲");
  });

  it("shows the no-subtitle and live status without rendering an overlay", async () => {
    const ctx = setup();
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(tracksMessage({ tracks: [] }));
    await flush();
    expect(ctx.controller._getState().noSubtitles).toBe(true);
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    expect(host().shadowRoot.querySelector(".dt-source").textContent).toBe("");
    host().shadowRoot.querySelector(".dt-sub-quick").click();
    expect(host().shadowRoot.querySelector(".dt-sub-status").textContent).toBe("videoSubtitleNoSubtitles");

    ctx.controller._handlePageMessageData(tracksMessage({ videoId: "live1", isLive: true }));
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    expect(ctx.controller._getState().isLiveVideo).toBe(true);
    expect(host().shadowRoot.querySelector(".dt-sub-status").textContent).toBe("videoSubtitleLiveUnsupported");
  });

  it("ignores malformed page messages", async () => {
    const ctx = setup();
    activeController = ctx.controller;
    ctx.controller.start();
    expect(ctx.controller._handlePageMessageData(null)).toBe(false);
    expect(ctx.controller._handlePageMessageData({ __dualtranVideoSubtitle: 1, type: "tracks", payload: null })).toBe(false);
    expect(
      ctx.controller._handlePageMessageData({
        __dualtranVideoSubtitle: 1,
        type: "tracks",
        payload: { videoId: "v", isLive: false, tracks: [{ languageCode: "en" }] },
      })
    ).toBe(true);
    await flush();
    expect(ctx.requestTrack).not.toHaveBeenCalled();
  });
});

describe("video subtitle controller — translation pipeline", () => {
  it("never translates while auto-enable is off and starts after a session toggle", async () => {
    const ctx = setup({ videoSubtitleAutoEnable: false });
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(tracksMessage());
    await flush();
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    expect(ctx.translateGoogle).not.toHaveBeenCalled();
    expect(host().shadowRoot.querySelector(".dt-source").textContent).toBe("");

    const root = host().shadowRoot;
    root.querySelector(".dt-sub-quick").click();
    const toggle = root.querySelector(".dt-sub-panel-toggle");
    expect(toggle.textContent).toBe("videoSubtitleQuickEnableThisTime");
    toggle.click();
    await flush();
    ctx.controller._renderTick();
    expect(host().shadowRoot.querySelector(".dt-source").textContent).toBe("Hello");
    expect(host().shadowRoot.querySelector(".dt-translation").textContent).toBe("译:Hello");
    expect(toggle.textContent).toBe("videoSubtitleQuickDisableThisTime");
  });

  it("writes quick-panel controls to config and respects 'never show'", async () => {
    const ctx = setup();
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(tracksMessage());
    await flush();
    const root = host().shadowRoot;
    const quickBtn = root.querySelector(".dt-sub-quick");
    quickBtn.click();
    const panel = root.querySelector(".dt-sub-panel");
    expect(panel.hidden).toBe(false);

    const displaySelect = panel.querySelector(".dt-sub-panel-display");
    displaySelect.value = "translation";
    displaySelect.dispatchEvent(new Event("change"));
    expect(ctx.config.values.videoSubtitleDisplayMode).toBe("translation");

    const positionSelect = panel.querySelector(".dt-sub-panel-position");
    positionSelect.value = "top";
    positionSelect.dispatchEvent(new Event("change"));
    expect(ctx.config.values.videoSubtitleTranslationPosition).toBe("top");

    const opacity = panel.querySelector(".dt-sub-panel-opacity");
    opacity.value = "40";
    opacity.dispatchEvent(new Event("input"));
    expect(ctx.config.values.videoSubtitleStyle.backgroundOpacity).toBe(40);

    panel.querySelector(".dt-sub-panel-settings").click();
    expect(ctx.openOptions).toHaveBeenCalledTimes(1);

    panel.querySelector(".dt-sub-panel-never-show").click();
    expect(ctx.config.values.videoSubtitleQuickButton).toBe(false);
    expect(quickBtn.hidden).toBe(true);
  });

  it("uses the AI service with the <译泽> protocol", async () => {
    const ctx = setup({ videoSubtitleService: "ai" });
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(tracksMessage());
    await flush();
    expect(ctx.translateGoogle).not.toHaveBeenCalled();
    expect(ctx.translateAi).toHaveBeenCalledTimes(1);
    const content = ctx.translateAi.mock.calls[0][0].content;
    expect(content).toContain('<译泽 id="cue-0">Hello</译泽>');
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    expect(host().shadowRoot.querySelector(".dt-translation").textContent).toBe("AI:Hello");
  });

  it("splits an incomplete AI batch in half and retries once", async () => {
    const translateAi = vi.fn(async ({ content }) => {
      if (content.includes('id="cue-0"') && content.includes('id="cue-1"')) {
        return '<译泽 id="cue-0">甲</译泽>';
      }
      if (content.includes('id="cue-1"')) return '<译泽 id="cue-1">乙</译泽>';
      return content.replace(/<译泽 id="([^"]+)">([\s\S]*?)<\/译泽>/g, (match, id, text) => `<译泽 id="${id}">甲:${text}</译泽>`);
    });
    const ctx = setup({ videoSubtitleService: "ai" }, { translateAi, requestTrack: vi.fn(async () => JSON3_TWO_CUES) });
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(tracksMessage());
    await flush();
    expect(translateAi.mock.calls.length).toBe(3);
    setTime(ctx.videoEl, 1.5);
    ctx.controller._renderTick();
    expect(host().shadowRoot.querySelector(".dt-translation").textContent).toBe("乙");
  });

  it("surfaces AI configuration errors and keeps the original subtitle visible", async () => {
    const translateAi = vi.fn(async () => {
      throw new Error("Choose an AI provider in settings before translating.");
    });
    const ctx = setup({ videoSubtitleService: "ai" }, { translateAi });
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(tracksMessage());
    await flush();
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    expect(host().shadowRoot.querySelector(".dt-source").textContent).toBe("Hello");
    expect(ctx.controller._getState().lastError).toBe("Choose an AI provider in settings before translating.");
    host().shadowRoot.querySelector(".dt-sub-quick").click();
    expect(host().shadowRoot.querySelector(".dt-sub-status").textContent).toBe(
      "Choose an AI provider in settings before translating."
    );
  });

  it("keeps the original text and pauses prefetch after a Google failure", async () => {
    const translateGoogle = vi.fn(async () => {
      throw new Error("network down");
    });
    const ctx = setup({}, { translateGoogle });
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(tracksMessage());
    await flush();
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    expect(ctx.controller._getState().lastError).toBe("network down");
    expect(host().shadowRoot.querySelector(".dt-source").textContent).toBe("Hello");
    const callsAfterFailure = translateGoogle.mock.calls.length;
    setTime(ctx.videoEl, 1.5);
    ctx.controller._renderTick();
    await flush();
    expect(translateGoogle.mock.calls.length).toBe(callsAfterFailure);
  });

  it("does not re-request cues that are already translated after a seek", async () => {
    const ctx = setup();
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(tracksMessage());
    await flush();
    const firstCalls = ctx.translateGoogle.mock.calls.length;
    expect(firstCalls).toBe(1);
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    await flush();
    expect(ctx.translateGoogle.mock.calls.length).toBe(1);
  });
});
