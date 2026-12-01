import test from "node:test";
import assert from "node:assert/strict";
import { publicErrorMessage } from "../utils/errorHandling.js";

test("API errors use generic client messages in production", () => {
  const previousEnvironment = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    assert.equal(
      publicErrorMessage(new Error("Mongo connection string leaked"), "Request failed"),
      "Request failed"
    );
  } finally {
    if (previousEnvironment === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnvironment;
  }
});

test("development API errors do not expose diagnostics", () => {
  const previousEnvironment = process.env.NODE_ENV;
  process.env.NODE_ENV = "development";
  try {
    assert.equal(
      publicErrorMessage(new Error("Local diagnostic"), "Request failed"),
      "Request failed"
    );
  } finally {
    if (previousEnvironment === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnvironment;
  }
});

test("unset and deployment environments hide internal diagnostics", () => {
  const previousEnvironment = process.env.NODE_ENV;
  delete process.env.NODE_ENV;
  try {
    assert.equal(
      publicErrorMessage(new Error("Filesystem path leaked"), "Request failed"),
      "Request failed"
    );
  } finally {
    if (previousEnvironment !== undefined) process.env.NODE_ENV = previousEnvironment;
  }
});
