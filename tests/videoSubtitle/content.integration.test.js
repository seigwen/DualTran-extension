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
    videoSubtitleSiteOverrides: {},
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

// ── P2: generic HTML5 <track> path + hook-site captures + site overrides ───

function createFakeTextTrack({
  kind = "subtitles",
  language = "en",
  label = "",
  isDefault = false,
  mode = "disabled",
  cues = [],
} = {}) {
  const track = {
    kind,
    language,
    label,
    default: isDefault,
    mode,
    _listeners: {},
    _cuesThrows: false,
    addEventListener(type, fn) {
      (this._listeners[type] || (this._listeners[type] = [])).push(fn);
    },
    removeEventListener(type, fn) {
      const list = this._listeners[type] || [];
      const index = list.indexOf(fn);
      if (index >= 0) list.splice(index, 1);
    },
    _emit(type) {
      for (const fn of (this._listeners[type] || []).slice()) fn({ type, target: this });
    },
  };
  Object.defineProperty(track, "cues", {
    configurable: true,
    get() {
      if (track._cuesThrows) throw new Error("SecurityError: cross-origin cues");
      return track._cuesValue;
    },
    set(value) {
      track._cuesValue = value;
    },
  });
  track._cuesValue = cues;
  return track;
}

function createFakeTextTrackList(tracks = []) {
  const listeners = {};
  const list = {
    length: 0,
    addEventListener(type, fn) {
      (listeners[type] || (listeners[type] = [])).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = listeners[type] || [];
      const index = arr.indexOf(fn);
      if (index >= 0) arr.splice(index, 1);
    },
    _emit(type) {
      for (const fn of (listeners[type] || []).slice()) fn({ type, target: list });
    },
    _setTracks(next) {
      for (let i = 0; i < list.length; i++) delete list[i];
      next.forEach((track, index) => {
        list[index] = track;
      });
      list.length = next.length;
    },
    _add(track) {
      list[list.length] = track;
      list.length += 1;
      list._emit("addtrack");
    },
    _removeAt(index) {
      const next = [];
      for (let i = 0; i < list.length; i++) if (i !== index) next.push(list[i]);
      list._setTracks(next);
      list._emit("removetrack");
    },
  };
  list._setTracks(tracks);
  return list;
}

function setupControllerOnHost(hostname, { html, configOverrides = {}, tracks = null, trackElements = [], depsOverrides = {} }) {
  document.head.innerHTML = "";
  document.body.innerHTML = html;
  const videoEl = document.querySelector("video");
  if (videoEl) {
    let fakeTime = 0;
    Object.defineProperty(videoEl, "currentTime", {
      configurable: true,
      get: () => fakeTime,
      set: (value) => {
        fakeTime = Number(value) || 0;
      },
    });
    Object.defineProperty(videoEl, "paused", { configurable: true, get: () => true });
    for (const el of trackElements) videoEl.appendChild(el);
    if (tracks) {
      const list = createFakeTextTrackList(tracks);
      Object.defineProperty(videoEl, "textTracks", { configurable: true, get: () => list });
      const controller = buildController({ hostname, configOverrides, depsOverrides });
      return { ...controller, videoEl, trackList: list };
    }
  }
  const controller = buildController({ hostname, configOverrides, depsOverrides });
  return { ...controller, videoEl };
}

function buildController({ hostname, configOverrides, depsOverrides }) {
  const config = createConfig(baseConfig({ videoSubtitleSiteOverrides: {}, ...configOverrides }));
  const translateGoogle = vi.fn(async ({ texts }) => ({
    results: texts.map((text) => `译:${text}`),
    outcomes: texts.map(() => ({ status: "complete" })),
  }));
  const translateAi = vi.fn(async () => "");
  const requestTrack = vi.fn(async () => JSON3_BODY);
  const openOptions = vi.fn();
  const controller = createVideoSubtitleController({
    document,
    win: window,
    config,
    hostname,
    adapter: getSiteAdapter(hostname),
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
  return { controller, config, translateGoogle, translateAi, requestTrack, openOptions };
}

const TRACK_HTML = `<div class="generic-player" style="position: relative"><video></video></div>`;

describe("video subtitle controller — generic HTML5 <track> path", () => {
  it("loads readable textTracks cues, mounts on the video parent, translates and hides the track", async () => {
    const enTrack = createFakeTextTrack({
      kind: "subtitles",
      language: "en",
      label: "English",
      mode: "showing",
      cues: [{ startTime: 0, endTime: 2, text: "<c>Hello</c> &amp; bye" }],
    });
    const ctx = setupControllerOnHost("video.example.com", { html: TRACK_HTML, tracks: [enTrack] });
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._renderTick();
    await flush();

    expect(host()).toBeTruthy();
    expect(host().parentElement.className).toBe("generic-player");
    expect(ctx.controller._getState().adapter).toBe("generic-track");
    expect(ctx.controller._getState().cues.map((cue) => cue.text)).toEqual(["Hello & bye"]);
    expect(enTrack.mode).toBe("hidden");
    expect(ctx.requestTrack).not.toHaveBeenCalled();

    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    await flush();
    const root = host().shadowRoot;
    expect(root.querySelector(".dt-source").textContent).toBe("Hello & bye");
    expect(root.querySelector(".dt-translation").textContent).toBe("译:Hello & bye");
    expect(document.documentElement.hasAttribute("data-dualtran-video-subtitle")).toBe(false);
  });

  it("prefers subtitles tracks, then the default track, over captions", async () => {
    const captions = createFakeTextTrack({
      kind: "captions",
      language: "fr",
      isDefault: true,
      cues: [{ startTime: 0, endTime: 2, text: "FR" }],
    });
    const subtitles1 = createFakeTextTrack({
      kind: "subtitles",
      language: "en",
      cues: [{ startTime: 0, endTime: 2, text: "EN" }],
    });
    const subtitles2 = createFakeTextTrack({
      kind: "subtitles",
      language: "es",
      isDefault: true,
      cues: [{ startTime: 0, endTime: 2, text: "ES" }],
    });
    const ctx = setupControllerOnHost("video.example.com", { html: TRACK_HTML, tracks: [captions, subtitles1, subtitles2] });
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._renderTick();
    await flush();

    expect(ctx.controller._getState().cues.map((cue) => cue.text)).toEqual(["ES"]);
    expect(subtitles2.mode).toBe("hidden");
    expect(subtitles1.mode).toBe("disabled");
    expect(captions.mode).toBe("disabled");
  });

  it("skips translation when the selected text track already matches the target language", async () => {
    const zhTrack = createFakeTextTrack({
      kind: "subtitles",
      language: "zh-CN",
      cues: [{ startTime: 0, endTime: 2, text: "中文字幕" }],
    });
    const ctx = setupControllerOnHost("video.example.com", { html: TRACK_HTML, tracks: [zhTrack] });
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._renderTick();
    await flush();

    expect(ctx.controller._getState().skipTranslation).toBe(true);
    expect(ctx.translateGoogle).not.toHaveBeenCalled();
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    expect(host().shadowRoot.querySelector(".dt-source").textContent).toBe("中文字幕");
    expect(host().shadowRoot.querySelector(".dt-translation").textContent).toBe("");
  });

  it("silently skips cross-origin or throwing tracks and reports an unreadable status", async () => {
    const crossTrack = createFakeTextTrack({ kind: "subtitles", language: "en", cues: null });
    const trackEl = document.createElement("track");
    trackEl.setAttribute("kind", "subtitles");
    trackEl.setAttribute("srclang", "en");
    trackEl.setAttribute("src", "https://cdn.other.example/subs.vtt");
    const ctx = setupControllerOnHost("video.example.com", {
      html: TRACK_HTML,
      tracks: [crossTrack],
      trackElements: [trackEl],
    });
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._renderTick();
    await flush();

    expect(ctx.controller._getState().noSubtitles).toBe(true);
    expect(ctx.controller._getState().textTrackUnreadable).toBe(true);
    expect(ctx.translateGoogle).not.toHaveBeenCalled();
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    expect(host().shadowRoot.querySelector(".dt-source").textContent).toBe("");
    host().shadowRoot.querySelector(".dt-sub-quick").click();
    expect(host().shadowRoot.querySelector(".dt-sub-status").textContent).toBe("videoSubtitleSubtitlesUnreadable");

    const throwingTrack = createFakeTextTrack({ kind: "subtitles", language: "en", cues: [] });
    throwingTrack._cuesThrows = true;
    const ctx2 = setupControllerOnHost("video.example.com", { html: TRACK_HTML, tracks: [throwingTrack] });
    activeController = ctx2.controller;
    ctx2.controller.start();
    ctx2.controller._renderTick();
    await flush();
    expect(ctx2.controller._getState().textTrackUnreadable).toBe(true);
    expect(ctx2.translateGoogle).not.toHaveBeenCalled();
  });

  it("re-selects tracks after dynamic add/removetrack/change events", async () => {
    const ctx = setupControllerOnHost("video.example.com", { html: TRACK_HTML, tracks: [] });
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._renderTick();
    await flush();
    expect(ctx.controller._getState().loaded).toBe(true);
    expect(ctx.controller._getState().noSubtitles).toBe(true);

    const zhTrack = createFakeTextTrack({
      kind: "subtitles",
      language: "zh-CN",
      cues: [{ startTime: 0, endTime: 2, text: "动态中文" }],
    });
    ctx.trackList._add(zhTrack);
    ctx.controller._renderTick();
    await flush();
    expect(ctx.controller._getState().cues.map((cue) => cue.text)).toEqual(["动态中文"]);
    expect(ctx.controller._getState().skipTranslation).toBe(true);
    expect(zhTrack.mode).toBe("hidden");

    const enTrack = createFakeTextTrack({
      kind: "subtitles",
      language: "en",
      isDefault: true,
      cues: [{ startTime: 0, endTime: 2, text: "Dynamic EN" }],
    });
    ctx.trackList._add(enTrack);
    ctx.trackList._emit("change");
    ctx.controller._renderTick();
    await flush();
    expect(ctx.controller._getState().cues.map((cue) => cue.text)).toEqual(["Dynamic EN"]);
    expect(ctx.controller._getState().skipTranslation).toBe(false);
    expect(enTrack.mode).toBe("hidden");
    expect(zhTrack.mode).toBe("disabled");

    ctx.trackList._removeAt(1);
    ctx.controller._renderTick();
    await flush();
    expect(ctx.controller._getState().cues.map((cue) => cue.text)).toEqual(["动态中文"]);
    expect(ctx.controller._getState().skipTranslation).toBe(true);
  });

  it("restores the original text track mode when the master switch turns off", async () => {
    const enTrack = createFakeTextTrack({
      kind: "subtitles",
      language: "en",
      mode: "showing",
      cues: [{ startTime: 0, endTime: 2, text: "Hello" }],
    });
    const ctx = setupControllerOnHost("video.example.com", { html: TRACK_HTML, tracks: [enTrack] });
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._renderTick();
    await flush();
    expect(enTrack.mode).toBe("hidden");
    expect(host()).toBeTruthy();

    ctx.config.set("videoSubtitleEnabled", false);
    expect(host()).toBeNull();
    expect(enTrack.mode).toBe("showing");
  });

  it("does not mount any UI on a generic page without a <video>", async () => {
    const ctx = setupControllerOnHost("video.example.com", { html: `<div id="no-video"></div>` });
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._renderTick();
    await flush();
    expect(host()).toBeNull();
    expect(ctx.requestTrack).not.toHaveBeenCalled();
    expect(ctx.translateGoogle).not.toHaveBeenCalled();
  });
});

const NETFLIX_HTML = `<div class="watch-video" style="position: relative"><div class="player-timedtext">native</div><video></video></div>`;
const BILIBILI_HTML = `<div id="bilibili-player" class="bpx-player-container" style="position: relative"><div class="bpx-player-subtitle-panel">native</div><video></video></div>`;
const TTML_BODY = `<?xml version="1.0" encoding="utf-8"?>
<tt xmlns="http://www.w3.org/ns/ttml"><body><div>
  <p begin="00:00:00.000" end="00:00:02.000">Bonjour <span>tout le monde</span></p>
  <p begin="2s" end="4s">Deuxieme ligne</p>
</div></body></tt>`;
const BILIBILI_BODY = JSON.stringify({
  body: [
    { from: 0, to: 2, content: "你好，世界" },
    { from: 2, to: 4, content: "第二行" },
  ],
});

function capturedMessage(url, body, extra = {}) {
  return {
    __dualtranVideoSubtitle: 1,
    type: "subtitleResponse",
    payload: { url, body, ok: true, ...extra },
  };
}

describe("video subtitle controller — hook-site captured responses", () => {
  it("loads a captured Bilibili JSON response and hides its native caption panel", async () => {
    const ctx = setupControllerOnHost("www.bilibili.com", { html: BILIBILI_HTML });
    activeController = ctx.controller;
    ctx.controller.start();
    const accepted = ctx.controller._handlePageMessageData(
      capturedMessage("https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/fixture.json?lang=en", BILIBILI_BODY)
    );
    expect(accepted).toBe(true);
    await flush();

    const state = ctx.controller._getState();
    expect(state.adapter).toBe("bilibili");
    expect(state.cues.map((cue) => cue.text)).toEqual(["你好，世界", "第二行"]);
    expect(state.currentTrack.languageCode).toBe("en");
    expect(state.skipTranslation).toBe(false);

    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    await flush();
    expect(host().shadowRoot.querySelector(".dt-source").textContent).toBe("你好，世界");
    expect(host().shadowRoot.querySelector(".dt-translation").textContent).toBe("译:你好，世界");
    expect(document.documentElement.getAttribute("data-dualtran-video-subtitle")).toBe("1");
    expect(document.getElementById("dualtran-video-subtitle-native-css").textContent).toContain(
      ".bpx-player-subtitle-panel-text"
    );

    const translateCalls = ctx.translateGoogle.mock.calls.length;
    ctx.controller._handlePageMessageData(
      capturedMessage("https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/fixture.json?lang=en", BILIBILI_BODY)
    );
    await flush();
    expect(ctx.translateGoogle.mock.calls.length).toBe(translateCalls);
  });

  it("parses a captured Netflix TTML response and ignores non-subtitle JSON", async () => {
    const ctx = setupControllerOnHost("www.netflix.com", { html: NETFLIX_HTML });
    activeController = ctx.controller;
    ctx.controller.start();
    const ignored = ctx.controller._handlePageMessageData(
      capturedMessage("https://www.netflix.com/api/timedtext?v=1", '{"status":"ok"}')
    );
    expect(ignored).toBe(false);
    expect(ctx.controller._getState().cues).toEqual([]);

    const accepted = ctx.controller._handlePageMessageData(
      capturedMessage("https://www.netflix.com/api/timedtext?v=1&t=abc&lang=fr", TTML_BODY)
    );
    expect(accepted).toBe(true);
    await flush();
    const state = ctx.controller._getState();
    expect(state.cues.map((cue) => cue.text)).toEqual(["Bonjour tout le monde", "Deuxieme ligne"]);
    expect(state.currentTrack.languageCode).toBe("fr");
    setTime(ctx.videoEl, 2.5);
    ctx.controller._renderTick();
    await flush();
    expect(host().shadowRoot.querySelector(".dt-source").textContent).toBe("Deuxieme ligne");
    expect(host().shadowRoot.querySelector(".dt-translation").textContent).toBe("译:Deuxieme ligne");
  });

  it("keeps P1 YouTube behaviour: tracks messages still load JSON3 via requestTrack", async () => {
    const ctx = setup();
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(tracksMessage());
    await flush();
    expect(ctx.requestTrack).toHaveBeenCalledTimes(1);
    expect(ctx.controller._getState().cues.map((cue) => cue.text)).toEqual(["Hello", "World"]);
  });
});

describe("video subtitle controller — site auto-enable overrides", () => {
  it("an explicit per-site override off keeps cues loaded but blocks the overlay and translation", async () => {
    const ctx = setupControllerOnHost("www.netflix.com", {
      html: NETFLIX_HTML,
      configOverrides: { videoSubtitleSiteOverrides: { "www.netflix.com": false } },
    });
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(
      capturedMessage("https://www.netflix.com/api/timedtext?v=1&lang=en", TTML_BODY)
    );
    await flush();
    expect(ctx.controller._getState().cues.length).toBe(2);
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    await flush();
    expect(ctx.translateGoogle).not.toHaveBeenCalled();
    expect(host().shadowRoot.querySelector(".dt-source").textContent).toBe("");

    ctx.config.set("videoSubtitleSiteOverrides", { "www.netflix.com": true });
    await flush();
    ctx.controller._renderTick();
    await flush();
    expect(host().shadowRoot.querySelector(".dt-source").textContent).toBe("Bonjour tout le monde");
    expect(host().shadowRoot.querySelector(".dt-translation").textContent).toBe("译:Bonjour tout le monde");
  });

  it("an explicit per-site override on overrides the global auto-enable switch", async () => {
    const ctx = setupControllerOnHost("www.netflix.com", {
      html: NETFLIX_HTML,
      configOverrides: {
        videoSubtitleAutoEnable: false,
        videoSubtitleSiteOverrides: { "www.netflix.com": true },
      },
    });
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(
      capturedMessage("https://www.netflix.com/api/timedtext?v=1&lang=en", TTML_BODY)
    );
    await flush();
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    await flush();
    expect(host().shadowRoot.querySelector(".dt-source").textContent).toBe("Bonjour tout le monde");
    expect(ctx.translateGoogle).toHaveBeenCalled();
  });

  it("re-evaluates the translation target for a captured track on targetLanguage change", async () => {
    const ctx = setupControllerOnHost("www.netflix.com", { html: NETFLIX_HTML });
    activeController = ctx.controller;
    ctx.controller.start();
    ctx.controller._handlePageMessageData(
      capturedMessage("https://www.netflix.com/api/timedtext?v=1&lang=fr", TTML_BODY)
    );
    await flush();
    expect(ctx.controller._getState().skipTranslation).toBe(false);

    ctx.config.set("targetLanguage", "fr");
    await flush();
    expect(ctx.controller._getState().skipTranslation).toBe(true);
    setTime(ctx.videoEl, 0.5);
    ctx.controller._renderTick();
    const root = host().shadowRoot;
    expect(root.querySelector(".dt-source").textContent).toBe("Bonjour tout le monde");
    expect(root.querySelector(".dt-translation").textContent).toBe("");
  });
});

describe("video subtitle controller — every remaining P2 adapter", () => {
  const VTT_BODY = "WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nVTT &amp; cue\n";
  const HOOK_CASES = [
    {
      id: "disneyplus",
      url: "https://www.disneyplus.com/subtitle/en.json?lang=en",
      body: JSON.stringify({ cues: [{ start: 0, end: 2, text: "Disney <b>cue</b>" }] }),
      expected: "Disney cue",
    },
    {
      id: "udemy",
      url: "https://www.udemy.com/captions/en?lang=en",
      body: JSON.stringify({ results: [{ text: "Udemy cue", start_time: 0, end_time: 2 }] }),
      expected: "Udemy cue",
    },
    {
      id: "coursera",
      url: "https://www.coursera.org/subtitles/en.vtt?lang=en",
      body: VTT_BODY,
      expected: "VTT & cue",
    },
    {
      id: "hulu",
      url: "https://www.hulu.com/subtitles/en.vtt?lang=en",
      body: VTT_BODY,
      expected: "VTT & cue",
    },
    {
      id: "ted",
      url: "https://hls.ted.com/project_masters/698/subtitles/en/full.vtt?intro_master_id=9294&lang=en",
      body: VTT_BODY,
      expected: "VTT & cue",
    },
  ];

  it("loads captured responses for Disney+, Udemy, Coursera and Hulu", async () => {
    for (const item of HOOK_CASES) {
      const html = `<div class="player-container" style="position: relative"><video></video></div>`;
      const ctx = setupControllerOnHost(
        item.id === "disneyplus" ? "www.disneyplus.com" : item.id === "udemy" ? "www.udemy.com" : item.id === "coursera" ? "www.coursera.org" : item.id === "hulu" ? "www.hulu.com" : "www.ted.com",
        { html }
      );
      activeController = ctx.controller;
      ctx.controller.start();
      const accepted = ctx.controller._handlePageMessageData(capturedMessage(item.url, item.body));
      expect(accepted, `${item.id} capture should be accepted`).toBe(true);
      await flush();
      expect(ctx.controller._getState().adapter).toBe(item.id);
      expect(ctx.controller._getState().cues.map((cue) => cue.text), `${item.id} cues`).toEqual([item.expected]);
      setTime(ctx.videoEl, 0.5);
      ctx.controller._renderTick();
      await flush();
      expect(host().shadowRoot.querySelector(".dt-source").textContent, `${item.id} source`).toBe(item.expected);
      expect(host().shadowRoot.querySelector(".dt-translation").textContent, `${item.id} translation`).toBe(
        `译:${item.expected}`
      );
      ctx.controller.stop();
    }
  });

  it("uses HTML5 textTracks directly on the specialized Khan Academy adapter", async () => {
    for (const [hostname, id] of [["www.khanacademy.org", "khanacademy"]]) {
      const track = createFakeTextTrack({
        kind: "subtitles",
        language: "en",
        cues: [{ startTime: 0, endTime: 2, text: `${id} track cue` }],
      });
      const ctx = setupControllerOnHost(hostname, { html: TRACK_HTML, tracks: [track] });
      activeController = ctx.controller;
      ctx.controller.start();
      ctx.controller._renderTick();
      await flush();
      expect(ctx.controller._getState().adapter).toBe(id);
      expect(ctx.controller._getState().cues.map((cue) => cue.text)).toEqual([`${id} track cue`]);
      setTime(ctx.videoEl, 0.5);
      ctx.controller._renderTick();
      await flush();
      expect(host().shadowRoot.querySelector(".dt-source").textContent).toBe(`${id} track cue`);
      expect(host().shadowRoot.querySelector(".dt-translation").textContent).toBe(`译:${id} track cue`);
      ctx.controller.stop();
    }
  });
});
