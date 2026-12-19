/**
 * MAIN-world page hook for video-subtitle adapters (plan 148 P1/P2).
 *
 * Loaded only on adapted hosts (manifest content_scripts, world: "MAIN",
 * document_start). Responsibilities:
 *   - YouTube: hook XHR/fetch `/api/timedtext`, poll
 *     `#movie_player.getPlayerResponse()` for the caption track list, answer
 *     `requestTracks` / `fetchTrack` messages from the isolated content script
 *   - hook sites (Netflix/Disney+/Udemy/Coursera/Bilibili/Hulu): hook
 *     XHR/fetch responses matching the adapter capture rule from
 *     `src/core/videoSubtitle/sites.js` (URL regex + content-type/magic) and
 *     forward the body via `subtitleResponse` messages
 *   - answer `fetchTrack` in the page world so requests are same-origin and
 *     carry the user's cookies
 *
 * The script never reads or sends anything: messages stay inside the page's
 * own window via postMessage and the isolated content script owns all logic.
 */
import { captureBodyMatches, captureUrlMatches, getSiteAdapter } from "../core/videoSubtitle/sites.js";

(function installDualTranVideoSubtitlePageHook() {
  "use strict";

  var MARK = "__dualtranVideoSubtitle";
  var INSTALLED_FLAG = "__dualtranVideoSubtitlePageHookInstalled";
  var MAX_BODY_LENGTH = 2 * 1024 * 1024;

  try {
    if (window[INSTALLED_FLAG]) return;
    window[INSTALLED_FLAG] = true;
  } catch (_) {
    return;
  }

  var adapter = null;
  try {
    adapter = getSiteAdapter(window.location.hostname);
  } catch (_) {
    adapter = null;
  }
  var isYouTube = Boolean(adapter && adapter.id === "youtube");
  var isHookSite = Boolean(adapter && adapter.strategy === "hook" && adapter.capture);

  function post(type, payload) {
    try {
      window.postMessage({ __dualtranVideoSubtitle: 1, type: type, payload: payload }, "*");
    } catch (_) {
      /* posting must never break the host page */
    }
  }

  function isTimedTextUrl(url) {
    return typeof url === "string" && url.indexOf("/api/timedtext") !== -1;
  }

  function isCaptureUrl(url) {
    if (isYouTube) return isTimedTextUrl(url);
    if (!isHookSite) return false;
    return captureUrlMatches(adapter, url);
  }

  function captureBodyOk(body, contentType) {
    if (isYouTube) return true;
    if (!isHookSite) return false;
    return captureBodyMatches(adapter, body, contentType || "");
  }

  function readUrl(input) {
    if (typeof input === "string") return input;
    if (input && typeof input.url === "string") return input.url;
    return "";
  }

  function readContentType(xhr) {
    try {
      if (xhr && typeof xhr.getResponseHeader === "function") {
        return xhr.getResponseHeader("content-type") || "";
      }
    } catch (_) {
      /* ignore */
    }
    return "";
  }

  // ── XHR hook: record the URL at open(), read the body after load ──────
  try {
    var xhrProto = XMLHttpRequest.prototype;
    var originalOpen = xhrProto.open;
    var originalSend = xhrProto.send;
    xhrProto.open = function dualtranOpen(method, url) {
      try {
        this.__dtVideoSubtitleUrl = readUrl(url);
      } catch (_) {
        /* ignore */
      }
      return originalOpen.apply(this, arguments);
    };
    xhrProto.send = function dualtranSend() {
      try {
        var url = this.__dtVideoSubtitleUrl || "";
        if (isCaptureUrl(url)) {
          this.addEventListener("load", function onSubtitleLoad() {
            try {
              var responseType = this.responseType;
              if (responseType && responseType !== "text") return;
              var body = typeof this.responseText === "string" ? this.responseText : "";
              if (!body || body.length > MAX_BODY_LENGTH) return;
              var contentType = readContentType(this);
              if (!captureBodyOk(body, contentType)) return;
              post("subtitleResponse", { url: url, body: body, ok: true, contentType: contentType });
            } catch (_) {
              /* ignore */
            }
          });
        }
      } catch (_) {
        /* ignore */
      }
      return originalSend.apply(this, arguments);
    };
  } catch (_) {
    /* ignore */
  }

  // ── fetch hook: clone and read captured subtitle responses ────────────
  var originalFetch = typeof window.fetch === "function" ? window.fetch.bind(window) : null;
  if (originalFetch) {
    try {
      window.fetch = function dualtranFetch(input, init) {
        var url = readUrl(input);
        var promise = originalFetch(input, init);
        try {
          if (isCaptureUrl(url)) {
            promise
              .then(function (response) {
                try {
                  if (!response || !response.ok) return;
                  var contentType = "";
                  try {
                    contentType = response.headers && typeof response.headers.get === "function"
                      ? response.headers.get("content-type") || ""
                      : "";
                  } catch (_) {
                    contentType = "";
                  }
                  response
                    .clone()
                    .text()
                    .then(function (body) {
                      if (!body || body.length > MAX_BODY_LENGTH) return;
                      if (!captureBodyOk(body, contentType)) return;
                      post("subtitleResponse", { url: url, body: body, ok: true, contentType: contentType });
                    })
                    .catch(function () {});
                } catch (_) {
                  /* ignore */
                }
              })
              .catch(function () {});
          }
        } catch (_) {
          /* ignore */
        }
        return promise;
      };
    } catch (_) {
      /* ignore */
    }
  }

  // ── YouTube track discovery from the player response ──────────────────
  function trackName(track) {
    try {
      if (track && track.name && typeof track.name.simpleText === "string") return track.name.simpleText;
      if (track && track.name && Array.isArray(track.name.runs)) {
        return track.name.runs.map(function (run) { return run && run.text ? run.text : ""; }).join("");
      }
    } catch (_) {
      /* ignore */
    }
    return "";
  }

  function readTracksPayload() {
    try {
      var player = document.querySelector("#movie_player");
      if (!player || typeof player.getPlayerResponse !== "function") return null;
      var response = player.getPlayerResponse();
      if (!response) return null;
      var details = response.videoDetails || {};
      var renderer = (response.captions && response.captions.playerCaptionsTracklistRenderer) || {};
      var rawTracks = Array.isArray(renderer.captionTracks) ? renderer.captionTracks : [];
      var tracks = [];
      for (var i = 0; i < rawTracks.length; i++) {
        var track = rawTracks[i];
        if (!track || !track.baseUrl) continue;
        tracks.push({
          languageCode: typeof track.languageCode === "string" ? track.languageCode : "",
          kind: typeof track.kind === "string" ? track.kind : "",
          name: trackName(track),
          baseUrl: track.baseUrl,
        });
      }
      return {
        videoId: typeof details.videoId === "string" ? details.videoId : "",
        isLive: Boolean(details.isLive) || response.isLiveContent === true,
        tracks: tracks,
      };
    } catch (_) {
      return null;
    }
  }

  var lastSignature = "";
  function pollTracks(force) {
    if (!isYouTube) return;
    var payload = readTracksPayload();
    if (!payload) return;
    var signature = payload.videoId + "|" + (payload.isLive ? "1" : "0") + "|" + payload.tracks
      .map(function (track) { return track.languageCode + ":" + track.kind + ":" + track.baseUrl; })
      .join(",");
    if (!force && signature === lastSignature) return;
    lastSignature = signature;
    post("tracks", payload);
  }

  if (isYouTube) {
    try {
      setInterval(function () { pollTracks(false); }, 700);
    } catch (_) {
      /* ignore */
    }
  }

  // ── messages from the isolated content script ─────────────────────────
  try {
    window.addEventListener("message", function onPageMessage(event) {
      try {
        if (event.source !== window) return;
        var data = event.data;
        if (!data || data.__dualtranVideoSubtitle !== 1) return;
        if (data.type === "requestTracks") {
          if (isYouTube) pollTracks(true);
          return;
        }
        if (data.type === "fetchTrack" && originalFetch) {
          var requestId = data.requestId;
          var url = data.url;
          originalFetch(url, { credentials: "include" })
            .then(function (response) { return response.text().then(function (body) { return { response: response, body: body }; }); })
            .then(function (result) {
              var body = result.body || "";
              post("subtitleResponse", {
                requestId: requestId,
                url: url,
                ok: Boolean(result.response && result.response.ok),
                body: body.length <= MAX_BODY_LENGTH ? body : "",
              });
            })
            .catch(function (error) {
              post("subtitleResponse", {
                requestId: requestId,
                url: url,
                ok: false,
                body: "",
                error: String((error && error.message) || error || "fetch failed"),
              });
            });
        }
      } catch (_) {
        /* ignore */
      }
    });
  } catch (_) {
    /* ignore */
  }

  if (isYouTube) {
    try {
      window.addEventListener("yt-navigate-finish", function onNavigate() {
        lastSignature = "";
        pollTracks(true);
      });
    } catch (_) {
      /* ignore */
    }

    pollTracks(true);
  }

  // Marker for diagnostics/tests only (never read by the content script).
  try {
    window[MARK + "Installed"] = true;
  } catch (_) {
    /* ignore */
  }
})();
