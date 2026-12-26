import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { createPlatformDownload, platformSource } from "./platform";
it("uses only configured origins and public pinned destinations, including mixed answers", () => {
  const host = "synthetic.invalid";
  const pins = new Map([
    [host, ["8.8.8.8", "127.0.0.1", "169.254.169.254", "192.168.2.1", "::1"]],
  ]);
  const url = "https://" + host + "/file";
  expect(platformSource(url, pins, ["8.8.8.8"]).address).toBe("8.8.8.8");
  for (const raw of [
    "http://" + host,
    "https://x@" + host,
    "https://" + host + ":8000",
    "https://other.invalid",
    "file:///tmp/x",
  ])
    expect(() => platformSource(raw, pins, ["8.8.8.8"])).toThrow();
  for (const ip of ["127.0.0.1", "169.254.169.254", "192.168.2.1", "::1", "8.8.4.4"])
    expect(() => platformSource(url, pins, ["8.8.8.8", ip])).toThrow();
});

const network = vi.hoisted(() => ({ lookup: vi.fn(), get: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: network.lookup }));
vi.mock("node:https", () => ({ get: network.get }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});
it("makes no HTTPS request when authorization expires or is revoked after deferred DNS", async () => {
  const download = createPlatformDownload(new Map([["synthetic.invalid", ["8.8.8.8"]]]));
  for (const revoked of [true, false]) {
    const expires = Date.now() + 60000;
    let resolved = false;
    network.lookup.mockImplementationOnce(async () => {
      resolved = true;
      if (!revoked) vi.spyOn(Date, "now").mockReturnValue(expires + 1);
      return [{ address: "8.8.8.8" }];
    });
    const check = vi.fn(async () => {
      expect(resolved).toBe(true);
      if (revoked) throw Error("REVOKED");
    });
    const stream = download(
      "https://synthetic.invalid/file",
      new AbortController().signal,
      600,
      check,
      expires,
    );
    expect(resolved).toBe(false);
    await expect(stream.next()).rejects.toThrow("PLATFORM_FILE_UNAVAILABLE");
    expect(check).toHaveBeenCalledTimes(revoked ? 1 : 0);
    expect(network.get).not.toHaveBeenCalled();
  }
});

const origin = "synthetic.invalid";
const pinned = "8.8.8.8";
const source = "https://synthetic.invalid/hotel?signature=synthetic-secret";
const download = createPlatformDownload(new Map([[origin, [pinned]]]));
const unavailable = "PLATFORM_FILE_UNAVAILABLE";

async function receive(
  raw = source,
  signal = new AbortController().signal,
  check = async (_signal: AbortSignal) => {},
) {
  const chunks = [];
  for await (const chunk of download(raw, signal, 6, check, Date.now() + 60000))
    chunks.push(chunk);
  return Buffer.concat(chunks);
}

it("rejects unapproved URLs and expired grants before DNS", async () => {
  for (const raw of [
    "http://synthetic.invalid/a",
    "https://user:pass@synthetic.invalid",
    "https://other.invalid",
    "https://synthetic.invalid:4430/a",
    "https://synthetic.invalid/a#fragment",
    "not a URL",
  ])
    await expect(receive(raw)).rejects.toThrow(unavailable);
  const expired = download(
    source,
    new AbortController().signal,
    6,
    vi.fn(),
    Date.now() - 1,
  );
  await expect(expired.next()).rejects.toThrow(unavailable);
  expect(network.lookup).not.toHaveBeenCalled();
  expect(network.get).not.toHaveBeenCalled();
});

it.each(["dns", "grant", "headers"] as const)(
  "ends stalled %s work at the same deadline and ignores late completion",
  async (phase) => {
    vi.useFakeTimers();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    network.lookup.mockImplementationOnce(async () => {
      if (phase === "dns") await held;
      return [{ address: pinned }];
    });
    network.get.mockImplementationOnce((_url, options) => {
      const req = new EventEmitter();
      options.signal.addEventListener("abort", () => req.emit("error", Error(source)), {
        once: true,
      });
      return req;
    });
    const pending = receive(source, undefined, async () => {
      if (phase === "grant") await held;
    });
    const verdict = vi.fn();
    const result = pending.catch((e) => verdict(e.message));
    await vi.advanceTimersByTimeAsync(59999);
    expect(verdict).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    release();
    expect(verdict).toHaveBeenCalledWith(unavailable);
    await result;
    expect(network.get).toHaveBeenCalledTimes(phase === "headers" ? 1 : 0);
    expect(vi.getTimerCount()).toBe(0);
  },
);

it("pins the connection and sends only PDF negotiation headers on one bounded GET", async () => {
  network.lookup.mockResolvedValueOnce([{ address: pinned }]);
  const destroy = vi.fn();
  network.get.mockImplementationOnce((_url, _options, accept) => {
    accept({
      socket: { remoteAddress: pinned },
      statusCode: 200,
      headers: { "content-length": "6" },
      complete: true,
      destroy,
      async *[Symbol.asyncIterator]() {
        yield Buffer.from("abc");
        yield Buffer.from("def");
      },
    });
    return new EventEmitter();
  });
  await expect(receive()).resolves.toEqual(Buffer.from("abcdef"));
  expect(network.get).toHaveBeenCalledOnce();
  const [url, options] = network.get.mock.calls[0];
  expect(url.href).toBe(source);
  expect(options.agent).toBe(false);
  expect(options.headers).toEqual({
    Accept: "application/pdf",
    "Accept-Encoding": "identity",
  });
  const done = vi.fn();
  options.lookup(origin, {}, done);
  expect(done).toHaveBeenCalledWith(null, pinned, 4);
  expect(destroy).toHaveBeenCalledOnce();
});

it.each([
  "redirect",
  "expired",
  "changed address",
  "encoding",
  "declared oversize",
  "stream oversize",
  "truncated",
  "empty",
  "abort body",
])("closes %s without redirect, secret propagation or usable bytes", async (reason) => {
  network.lookup.mockResolvedValueOnce([{ address: pinned }]);
  const destroy = vi.fn();
  const logged = (["debug", "info", "log", "warn", "error"] as const).map((key) =>
    vi.spyOn(console, key).mockImplementation(() => {}),
  );
  const parent = new AbortController();
  network.get.mockImplementationOnce((_url, _options, accept) => {
    accept({
      socket: { remoteAddress: reason === "changed address" ? "8.8.4.4" : pinned },
      statusCode: reason === "redirect" ? 302 : reason === "expired" ? 403 : 200,
      headers: {
        location: "https://other.invalid/" + source,
        "content-length": reason === "declared oversize" ? "7" : undefined,
        "content-encoding": reason === "encoding" ? "gzip" : undefined,
      },
      complete: reason !== "truncated",
      destroy,
      async *[Symbol.asyncIterator]() {
        if (reason === "empty") return;
        yield Buffer.from("abc");
        if (reason === "abort body") parent.abort(Error(source));
        yield Buffer.from(reason === "stream oversize" ? "defg" : "def");
      },
    });
    return new EventEmitter();
  });
  await expect(receive(source, parent.signal)).rejects.toMatchObject({
    message: unavailable,
  });
  expect(network.get).toHaveBeenCalledOnce();
  for (const write of logged) expect(write).not.toHaveBeenCalled();
  expect(destroy).toHaveBeenCalledOnce();
});
