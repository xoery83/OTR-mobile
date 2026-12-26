import { expect, it, vi } from "vitest";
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
it("makes no HTTPS request when authorization expires or is revoked after deferred DNS", async () => {
  const download = createPlatformDownload(new Map([["synthetic.invalid", ["8.8.8.8"]]]));
  for (const revoked of [true, false]) {
    let resolved = false;
    network.lookup.mockImplementationOnce(async () => {
      resolved = true;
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
      Date.now() + (revoked ? 60000 : -1),
    );
    expect(resolved).toBe(false);
    await expect(stream.next()).rejects.toThrow("PLATFORM_FILE_UNAVAILABLE");
    expect(check).toHaveBeenCalledOnce();
    expect(network.get).not.toHaveBeenCalled();
  }
});
