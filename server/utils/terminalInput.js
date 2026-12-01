import { StringDecoder } from "node:string_decoder";

const readTerminalInput = (label, hidden, {
  input = process.stdin,
  output = process.stdout,
  processObject = process,
} = {}) =>
  new Promise((resolve, reject) => {
    if (!input.isTTY || !output.isTTY) {
      reject(new Error("Interactive profile input requires a terminal"));
      return;
    }
    if (hidden && typeof input.setRawMode !== "function") {
      reject(new Error("Hidden password input requires a terminal or secret-manager environment injection"));
      return;
    }

    const wasPaused = input.isPaused();
    const wasRaw = input.isRaw;
    const decoder = new StringDecoder("utf8");
    let value = "";
    let finished = false;

    const restoreInput = () => {
      let restoreError;
      try {
        if (hidden && input.isRaw !== wasRaw) input.setRawMode(wasRaw);
      } catch (error) {
        restoreError = error;
      }

      try {
        if (wasPaused) input.pause();
        else input.resume();
      } catch (error) {
        restoreError = restoreError || error;
      }
      return restoreError;
    };

    const finish = (error, result) => {
      if (finished) return;
      finished = true;
      input.removeListener("data", onData);
      input.removeListener("error", onError);
      processObject.removeListener("SIGINT", onInterrupt);

      const restoreError = restoreInput();
      if (restoreError) {
        reject(new Error("Unable to restore terminal input state"));
        return;
      }

      try {
        output.write("\n");
      } catch (outputError) {
        if (!error) error = outputError;
      }

      if (error) reject(error);
      else resolve(result);
    };

    const onData = (chunk) => {
      for (const character of decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))) {
        if (character === "\u0003" || character === "\u0004") {
          finish(new Error("Input cancelled"));
          return;
        }
        if (character === "\r" || character === "\n") {
          finish(null, value);
          return;
        }
        if (character === "\u007f" || character === "\b") {
          value = value.slice(0, -1);
        } else if (character.charCodeAt(0) >= 32) {
          value += character;
        }
      }
    };
    const onError = (error) => finish(error);
    const onInterrupt = () => finish(new Error("Input cancelled"));

    try {
      output.write(label);
      input.on("data", onData);
      input.on("error", onError);
      processObject.on("SIGINT", onInterrupt);
      if (hidden) input.setRawMode(true);
      input.resume();
    } catch (error) {
      finish(error);
    }
  });

export const readLine = (label, options) => readTerminalInput(label, false, options);
export const readHidden = (label, options) => readTerminalInput(label, true, options);
