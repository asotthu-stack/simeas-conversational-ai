import { afterEach, describe, expect, it, vi } from "vitest";
import { subscribeToSessionEvents } from "../../../src/demo/session/events";

class FakeEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: FakeEventSource[] = [];

  readyState = FakeEventSource.CONNECTING;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private readonly listeners = new Map<string, Array<(event: { data: string }) => void>>();

  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, callback: (event: { data: string }) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(callback);
    this.listeners.set(type, list);
  }

  close(): void {
    this.readyState = FakeEventSource.CLOSED;
  }

  emitOpen(): void {
    this.readyState = FakeEventSource.OPEN;
    this.onopen?.();
  }

  emit(type: string, data?: unknown): void {
    this.emitRaw(type, JSON.stringify(data ?? {}));
  }

  emitRaw(type: string, rawData: string): void {
    for (const callback of this.listeners.get(type) ?? []) {
      callback({ data: rawData });
    }
  }

  emitError(closed: boolean): void {
    this.readyState = closed ? FakeEventSource.CLOSED : FakeEventSource.CONNECTING;
    this.onerror?.();
  }
}

function sampleEvent(sequence: number, status = "requested") {
  return {
    eventId: `evt-${sequence}`,
    sessionId: "sess-1",
    toolCallId: "tool-1",
    executionId: "exec-1",
    workflowVersion: "1",
    stepId: "request_check",
    attempt: 1,
    sequence,
    timestamp: new Date().toISOString(),
    status,
    display: {},
  };
}

describe("subscribeToSessionEvents", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    FakeEventSource.instances = [];
  });

  it("builds the URL with token and forwards workflow events in arrival order", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const received: number[] = [];

    subscribeToSessionEvents("sess-1", "tok-abc", {
      onEvent: (event) => received.push(event.sequence),
      onTimeUp: vi.fn(),
    });

    const source = FakeEventSource.instances[0];
    expect(source.url).toBe("/api/session/sess-1/events?token=tok-abc");

    source.emit("workflow", sampleEvent(1, "requested"));
    source.emit("workflow", sampleEvent(1, "requested"));
    source.emit("workflow", sampleEvent(2, "running"));

    expect(received).toEqual([1, 1, 2]);
  });

  it("adds lastEventId to the URL when explicitly given (reload restore / diagnostics)", () => {
    vi.stubGlobal("EventSource", FakeEventSource);

    subscribeToSessionEvents(
      "sess-2",
      "tok-xyz",
      { onEvent: vi.fn(), onTimeUp: vi.fn() },
      { lastEventId: 0 },
    );

    expect(FakeEventSource.instances[0].url).toBe("/api/session/sess-2/events?token=tok-xyz&lastEventId=0");
  });

  it("calls onTimeUp for session.time_up", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const onTimeUp = vi.fn();

    subscribeToSessionEvents("sess-1", "tok-abc", { onEvent: vi.fn(), onTimeUp });
    FakeEventSource.instances[0].emit("session.time_up");

    expect(onTimeUp).toHaveBeenCalledOnce();
  });

  it("calls onTerminated with the reason for session.terminated (Auftrag E7-01 §3)", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const onTerminated = vi.fn();

    subscribeToSessionEvents("sess-1", "tok-abc", { onEvent: vi.fn(), onTimeUp: vi.fn(), onTerminated });
    FakeEventSource.instances[0].emit("session.terminated", { reason: "emergency_stop" });

    expect(onTerminated).toHaveBeenCalledOnce();
    expect(onTerminated).toHaveBeenCalledWith("emergency_stop");
  });

  it("ignores a malformed session.terminated frame without throwing", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const onTerminated = vi.fn();

    subscribeToSessionEvents("sess-1", "tok-abc", { onEvent: vi.fn(), onTimeUp: vi.fn(), onTerminated });
    const source = FakeEventSource.instances[0];
    expect(() => source.emitRaw("session.terminated", "{not valid json")).not.toThrow();
    expect(onTerminated).not.toHaveBeenCalled();
  });

  it("reports a transient drop as reconnecting, not fatal", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const onReconnecting = vi.fn();
    const onFatalError = vi.fn();

    subscribeToSessionEvents("sess-1", "tok-abc", {
      onEvent: vi.fn(),
      onTimeUp: vi.fn(),
      onReconnecting,
      onFatalError,
    });
    FakeEventSource.instances[0].emitError(false);

    expect(onReconnecting).toHaveBeenCalledOnce();
    expect(onFatalError).not.toHaveBeenCalled();
  });

  it("reports a closed connection (e.g. rejected token) as fatal", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const onReconnecting = vi.fn();
    const onFatalError = vi.fn();

    subscribeToSessionEvents("sess-1", "tok-abc", {
      onEvent: vi.fn(),
      onTimeUp: vi.fn(),
      onReconnecting,
      onFatalError,
    });
    FakeEventSource.instances[0].emitError(true);

    expect(onFatalError).toHaveBeenCalledOnce();
    expect(onReconnecting).not.toHaveBeenCalled();
  });

  it("close() closes the underlying EventSource", () => {
    vi.stubGlobal("EventSource", FakeEventSource);

    const subscription = subscribeToSessionEvents("sess-1", "tok-abc", { onEvent: vi.fn(), onTimeUp: vi.fn() });
    subscription.close();

    expect(FakeEventSource.instances[0].readyState).toBe(FakeEventSource.CLOSED);
  });

  it("ignores a malformed workflow frame without throwing", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const onEvent = vi.fn();

    subscribeToSessionEvents("sess-1", "tok-abc", { onEvent, onTimeUp: vi.fn() });
    const source = FakeEventSource.instances[0];
    expect(() => source.emitRaw("workflow", "{not valid json")).not.toThrow();
    expect(onEvent).not.toHaveBeenCalled();
  });
});
