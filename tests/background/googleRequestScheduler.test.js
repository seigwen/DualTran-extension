import { describe, expect, it } from "vitest";
import { GoogleRequestScheduler } from "../../src/background/googleRequestScheduler.js";
import { RateLimitError } from "../../src/core/engines/translationErrors.js";

function createClock() {
  let current = 0;
  let nextId = 1;
  let timers = [];

  return {
    now: () => current,
    setTimeout(fn, ms) {
      const id = nextId++;
      timers.push({ id, at: current + ms, fn });
      return id;
    },
    clearTimeout(id) {
      timers = timers.filter((timer) => timer.id !== id);
    },
    async advance(ms) {
      current += ms;
      let due = timers
        .filter((timer) => timer.at <= current)
        .sort((a, b) => a.at - b.at);
      while (due.length > 0) {
        const timer = due.shift();
        timers = timers.filter((entry) => entry.id !== timer.id);
        timer.fn();
        await flushMicrotasks();
        due = timers
          .filter((entry) => entry.at <= current)
          .sort((a, b) => a.at - b.at);
      }
      await flushMicrotasks();
    },
  };
}

async function flushMicrotasks() {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createScheduler(clock, extra = {}) {
  return new GoogleRequestScheduler({
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    ...extra,
  });
}

describe("googleRequestScheduler", () => {
  it("limits concurrency and spaces request starts", async () => {
    const clock = createClock();
    const gate = createScheduler(clock);
    const starts = [];
    const tasks = [deferred(), deferred(), deferred()];

    const runs = tasks.map((task, index) =>
      gate.run(() => {
        starts.push(clock.now());
        return task.promise;
      })
    );

    await flushMicrotasks();
    expect(starts).toEqual([0]);
    expect(gate.getStats().active).toBe(1);
    expect(gate.getStats().queued).toBe(2);

    await clock.advance(149);
    expect(starts).toEqual([0]);

    await clock.advance(1);
    expect(starts).toEqual([0, 150]);
    expect(gate.getStats().active).toBe(2);

    tasks[0].resolve("one");
    await flushMicrotasks();
    expect(gate.getStats().active).toBe(1);

    await clock.advance(150);
    expect(starts).toEqual([0, 150, 300]);

    tasks[1].resolve("two");
    tasks[2].resolve("three");
    await expect(Promise.all(runs)).resolves.toEqual(["one", "two", "three"]);
  });

  it("enters cooldown on a rate limit and rejects the queue immediately", async () => {
    const clock = createClock();
    const gate = createScheduler(clock);
    const first = deferred();
    const second = deferred();

    const firstRun = gate.run(() => first.promise);
    const secondRun = gate.run(() => second.promise);
    await flushMicrotasks();

    first.reject(
      new RateLimitError("HTTP 429", { reason: "http_429", retryAfterMs: 5000 })
    );
    await expect(firstRun).rejects.toMatchObject({ code: "rate_limited" });
    await expect(secondRun).rejects.toMatchObject({
      code: "rate_limited",
      retryAfterMs: 5000,
    });

    expect(gate.getStats().blockedUntil).toBe(5000);
    await expect(gate.run(async () => "blocked")).rejects.toMatchObject({
      code: "rate_limited",
    });

    await clock.advance(5000);
    await expect(gate.run(async () => "after-cooldown")).resolves.toBe(
      "after-cooldown"
    );
  });

  it("uses exponential cooldown when Retry-After is absent and resets on success", async () => {
    const clock = createClock();
    const gate = createScheduler(clock, { baseCooldownMs: 1000, maxCooldownMs: 3000 });

    const first = gate.run(async () => {
      throw new RateLimitError("HTTP 429", { reason: "http_429" });
    });
    await expect(first).rejects.toMatchObject({ code: "rate_limited" });
    expect(gate.getStats().blockedUntil).toBe(1000);
    expect(gate.getStats().consecutive).toBe(1);

    await clock.advance(1000);
    await expect(gate.run(async () => "ok")).resolves.toBe("ok");
    expect(gate.getStats().consecutive).toBe(0);
    expect(gate.getStats().blockedUntil).toBe(0);
  });

  it("persists and restores a cooldown across scheduler instances", async () => {
    const clock = createClock();
    const storageState = {};
    const storage = {
      get: async (key) => ({ [key]: storageState[key] }),
      set: async (value) => {
        Object.assign(storageState, value);
      },
    };

    const first = createScheduler(clock, { storage });
    await first.run(async () => {
      throw new RateLimitError("HTTP 429", {
        reason: "automated_queries",
        retryAfterMs: 2000,
      });
    }).catch(() => {});
    expect(storageState["dualtran:googleRateLimit"]).toMatchObject({
      until: 2000,
      consecutive: 1,
    });

    const second = createScheduler(clock, { storage });
    await expect(second.run(async () => "blocked")).rejects.toMatchObject({
      code: "rate_limited",
    });

    await clock.advance(2000);
    await expect(second.run(async () => "restored")).resolves.toBe("restored");
  });
});
