import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readHidden, readLine } from "../utils/terminalInput.js";

const makeTerminal = ({ raw = false, paused = true } = {}) => {
  const input = new EventEmitter();
  input.isTTY = true;
  input.isRaw = raw;
  input.paused = paused;
  input.isPaused = () => input.paused;
  input.setRawMode = (value) => {
    input.isRaw = value;
  };
  input.resume = () => {
    input.paused = false;
  };
  input.pause = () => {
    input.paused = true;
  };

  const output = {
    isTTY: true,
    text: "",
    write(value) {
      this.text += value;
    },
  };

  return { input, output, processObject: new EventEmitter() };
};

test("readLine consumes multiple data events through Enter and restores input state", async () => {
  const terminal = makeTerminal();
  const prompt = readLine("Email: ", terminal);

  terminal.input.emit("data", Buffer.from("researcher"));
  terminal.input.emit("data", Buffer.from("@example.org\r"));

  assert.equal(await prompt, "researcher@example.org");
  assert.equal(terminal.input.listenerCount("data"), 0);
  assert.equal(terminal.input.listenerCount("error"), 0);
  assert.equal(terminal.processObject.listenerCount("SIGINT"), 0);
  assert.equal(terminal.input.paused, true);
  assert.equal(terminal.input.isRaw, false);
  assert.equal(terminal.output.text, "Email: \n");
});

test("readLine restores input state after cancellation or an input error", async (t) => {
  for (const failure of [
    { name: "cancellation", emit: (terminal) => terminal.processObject.emit("SIGINT"), message: "Input cancelled" },
    { name: "input error", emit: (terminal) => terminal.input.emit("error", new Error("terminal failure")), message: "terminal failure" },
  ]) {
    await t.test(failure.name, async () => {
      const terminal = makeTerminal();
      const prompt = readLine("Name: ", terminal);
      failure.emit(terminal);

      await assert.rejects(prompt, { message: failure.message });
      assert.equal(terminal.input.paused, true);
      assert.equal(terminal.input.isRaw, false);
      assert.equal(terminal.input.listenerCount("data"), 0);
      assert.equal(terminal.input.listenerCount("error"), 0);
      assert.equal(terminal.processObject.listenerCount("SIGINT"), 0);
    });
  }
});

test("readHidden consumes individual key events without echoing and restores raw mode", async () => {
  const terminal = makeTerminal();
  const prompt = readHidden("Password (hidden): ", terminal);

  assert.equal(terminal.input.isRaw, true);
  terminal.input.emit("data", Buffer.from("s"));
  terminal.input.emit("data", Buffer.from("e"));
  terminal.input.emit("data", Buffer.from("c"));
  terminal.input.emit("data", Buffer.from("r"));
  terminal.input.emit("data", Buffer.from("e"));
  terminal.input.emit("data", Buffer.from("t\r"));

  assert.equal(await prompt, "secret");
  assert.equal(terminal.input.isRaw, false);
  assert.equal(terminal.input.paused, true);
  assert.equal(terminal.output.text, "Password (hidden): \n");
});

test("readHidden restores raw mode and input state after cancellation or input errors", async (t) => {
  for (const failure of [
    { name: "cancellation", emit: (input) => input.emit("data", Buffer.from("\u0003")), message: "Input cancelled" },
    { name: "input error", emit: (input) => input.emit("error", new Error("terminal failure")), message: "terminal failure" },
  ]) {
    await t.test(failure.name, async () => {
      const terminal = makeTerminal();
      const prompt = readHidden("Password (hidden): ", terminal);
      failure.emit(terminal.input);

      await assert.rejects(prompt, { message: failure.message });
      assert.equal(terminal.input.isRaw, false);
      assert.equal(terminal.input.paused, true);
      assert.equal(terminal.input.listenerCount("data"), 0);
      assert.equal(terminal.input.listenerCount("error"), 0);
      assert.equal(terminal.processObject.listenerCount("SIGINT"), 0);
      assert.equal(terminal.output.text, "Password (hidden): \n");
    });
  }
});

test("readHidden reports a terminal restoration failure instead of returning input", async () => {
  const terminal = makeTerminal();
  const setRawMode = terminal.input.setRawMode;
  terminal.input.setRawMode = (value) => {
    if (!value) throw new Error("raw mode restoration failed");
    setRawMode(value);
  };
  const prompt = readHidden("Password (hidden): ", terminal);
  terminal.input.emit("data", Buffer.from("secret\r"));

  await assert.rejects(prompt, { message: "Unable to restore terminal input state" });
  assert.equal(terminal.input.paused, true);
});
