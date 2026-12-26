import { expect, it } from "vitest";
import { platformSource } from "./platform";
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
