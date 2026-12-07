/**
 * Global Google request gate (extension host).
 *
 * The content script already dispatches at most two batches at a time, but
 * multiple tabs share the same exit IP. This gate enforces one process-wide
 * concurrency/interval budget and a rate-limit cooldown across tabs. The
 * cooldown is persisted so an MV3 service-worker restart does not resume
 * hammering immediately.
 *
 * The clock, timers, and storage are injectable so the behavior is unit-tested
 * without real waits or chrome.*.
 */

import { RateLimitError } from "../core/engines/translationErrors.js";

const DEFAULTS = {
  maxConcurrent: 2,
  minStartGapMs: 150,
  baseCooldownMs: 60_000,
  maxCooldownMs: 15 * 60_000,
  storageKey: "dualtran:googleRateLimit",
};

export class GoogleRequestScheduler {
  /**
   * @param {Object} [options]
   * @param {number} [options.maxConcurrent]
   * @param {number} [options.minStartGapMs]
   * @param {number} [options.baseCooldownMs]
   * @param {number} [options.maxCooldownMs]
   * @param {string} [options.storageKey]
   * @param {() => number} [options.now]
   * @param {(fn: Function, ms: number) => any} [options.setTimeout]
   * @param {(id: any) => void} [options.clearTimeout]
   * @param {{get: Function, set: Function, remove?: Function}|null} [options.storage]
   */
  constructor(options = {}) {
    const config = { ...DEFAULTS, ...options };
    this.maxConcurrent = config.maxConcurrent;
    this.minStartGapMs = config.minStartGapMs;
    this.baseCooldownMs = config.baseCooldownMs;
    this.maxCooldownMs = config.maxCooldownMs;
    this.storageKey = config.storageKey;
    this.now = config.now || (() => Date.now());
    this.setTimeout = config.setTimeout || ((fn, ms) => setTimeout(fn, ms));
    this.clearTimeout = config.clearTimeout || ((id) => clearTimeout(id));
    this.storage = config.storage || null;

    this.active = 0;
    this.queue = [];
    this.blockedUntil = 0;
    this.consecutive = 0;
    this.nextStartAt = 0;
    this.startTimer = null;
    this.ready = this.#loadState();
  }

  async #loadState() {
    if (!this.storage) return;
    try {
      const stored = await this.storage.get(this.storageKey);
      const state = stored?.[this.storageKey] || stored;
      if (state && Number.isFinite(state.until) && state.until > this.now()) {
        this.blockedUntil = state.until;
        this.consecutive = Number.isFinite(state.consecutive)
          ? state.consecutive
          : 1;
      } else if (state) {
        this.consecutive = 0;
        this.blockedUntil = 0;
      }
    } catch (_) {
      // A storage failure must not disable translation.
    }
  }

  /**
   * Queue a Google request. Rejects immediately while the gate is cooling down.
   * @param {() => Promise<any>} task
   * @returns {Promise<any>}
   */
  async run(task) {
    await this.ready;
    const now = this.now();
    if (now < this.blockedUntil) {
      throw this.#rateLimitError(this.blockedUntil - now);
    }

    return new Promise((resolve, reject) => {
      this.queue.push({ task, resolve, reject });
      this.#pump();
    });
  }

  #pump() {
    if (this.active >= this.maxConcurrent) return;

    const now = this.now();
    if (now < this.blockedUntil) {
      this.#rejectQueue(this.blockedUntil - now);
      return;
    }

    if (now < this.nextStartAt) {
      this.#schedulePump(this.nextStartAt - now);
      return;
    }

    const item = this.queue.shift();
    if (!item) return;

    this.active++;
    this.nextStartAt = now + this.minStartGapMs;

    Promise.resolve()
      .then(item.task)
      .then(
        (value) => {
          this.active--;
          this.#noteSuccess();
          item.resolve(value);
          this.#pump();
        },
        (error) => {
          this.active--;
          this.#noteFailure(error);
          item.reject(error);
          this.#pump();
        }
      );

    if (this.queue.length > 0 && this.active < this.maxConcurrent) {
      this.#schedulePump(Math.max(0, this.nextStartAt - this.now()));
    }
  }

  #schedulePump(delayMs) {
    if (this.startTimer !== null) return;
    this.startTimer = this.setTimeout(() => {
      this.startTimer = null;
      this.#pump();
    }, Math.max(0, delayMs));
  }

  #noteSuccess() {
    if (this.now() >= this.blockedUntil) {
      this.consecutive = 0;
      this.blockedUntil = 0;
      this.#persist();
    }
  }

  #noteFailure(error) {
    if (error?.code !== "rate_limited") return;
    const retryAfterMs = Number.isFinite(error.retryAfterMs)
      ? error.retryAfterMs
      : this.baseCooldownMs * 2 ** this.consecutive;
    this.consecutive++;
    const cooldownMs = Math.min(
      Math.max(0, retryAfterMs),
      this.maxCooldownMs
    );
    this.blockedUntil = this.now() + cooldownMs;
    this.#rejectQueue(cooldownMs);
    this.#persist();
  }

  #rejectQueue(retryAfterMs) {
    if (this.queue.length === 0) return;
    const queued = this.queue;
    this.queue = [];
    for (const item of queued) {
      item.reject(this.#rateLimitError(retryAfterMs));
    }
  }

  #rateLimitError(retryAfterMs) {
    return new RateLimitError("Google request gate is cooling down", {
      reason: "http_429",
      retryAfterMs: Math.max(0, Math.round(retryAfterMs)),
    });
  }

  #persist() {
    if (!this.storage) return;
    const state = {
      until: this.blockedUntil,
      consecutive: this.consecutive,
      updatedAt: this.now(),
    };
    try {
      Promise.resolve(
        this.storage.set({ [this.storageKey]: state })
      ).catch(() => {});
    } catch (_) {
      // Persistence is best-effort; the in-memory gate still applies.
    }
  }

  /** @returns {{active:number, queued:number, blockedUntil:number, consecutive:number}} */
  getStats() {
    return {
      active: this.active,
      queued: this.queue.length,
      blockedUntil: this.blockedUntil,
      consecutive: this.consecutive,
    };
  }

  /**
   * Clear the in-memory cooldown and timer. Intended for test/operator reset;
   * in-flight tasks are not cancelled.
   */
  reset() {
    this.blockedUntil = 0;
    this.consecutive = 0;
    this.nextStartAt = 0;
    this.queue = [];
    if (this.startTimer !== null) {
      this.clearTimeout(this.startTimer);
      this.startTimer = null;
    }
    if (this.storage?.remove) {
      try {
        Promise.resolve(this.storage.remove(this.storageKey)).catch(() => {});
      } catch (_) {}
    } else if (this.storage?.set) {
      try {
        Promise.resolve(
          this.storage.set({
            [this.storageKey]: { until: 0, consecutive: 0, updatedAt: this.now() },
          })
        ).catch(() => {});
      } catch (_) {}
    }
  }
}
