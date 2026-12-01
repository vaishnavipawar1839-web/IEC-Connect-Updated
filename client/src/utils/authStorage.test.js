import test from "node:test";
import assert from "node:assert/strict";
import { clearAuthStorage } from "./authStorage.js";

test("legacy authentication values are removed without persisting new tokens", (t) => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const removed = [];
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { removeItem: (key) => removed.push(key) },
  });
  t.after(() => {
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
    else delete globalThis.localStorage;
  });

  assert.equal(clearAuthStorage(), true);
  assert.deepEqual(removed, ["token", "user", "userRole"]);
});
