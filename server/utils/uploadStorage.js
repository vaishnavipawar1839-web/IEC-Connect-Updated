import { open, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const serverDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const legacyUploadDirectory = path.join(serverDirectory, "uploads");
export const proposalUploadDirectory = path.join(serverDirectory, "private_uploads", "proposals");

const mimeByExtension = new Map([
  [".pdf", "application/pdf"],
  [".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  [".doc", "application/msword"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".png", "image/png"],
  [".webp", "image/webp"],
]);

export class UnsupportedUploadContentError extends Error {}

const hasSignature = (buffer, signature, offset = 0) =>
  buffer.length >= offset + signature.length &&
  buffer.subarray(offset, offset + signature.length).equals(signature);

const readFileRange = async (handle, position, length) => {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, position);
  return buffer.subarray(0, bytesRead);
};

const parseZipCentralDirectory = (directory, entryCount) => {
  const entries = new Map();
  let offset = 0;

  for (let index = 0; index < entryCount; index += 1) {
    if (
      offset + 46 > directory.length ||
      directory.readUInt32LE(offset) !== 0x02014b50
    ) {
      return null;
    }

    const nameLength = directory.readUInt16LE(offset + 28);
    const extraLength = directory.readUInt16LE(offset + 30);
    const commentLength = directory.readUInt16LE(offset + 32);
    const entryLength = 46 + nameLength + extraLength + commentLength;
    if (!nameLength || offset + entryLength > directory.length) return null;

    const name = directory
      .subarray(offset + 46, offset + 46 + nameLength)
      .toString("utf8");
    if (name.includes("\0") || entries.has(name)) return null;
    entries.set(name, {
      name,
      flags: directory.readUInt16LE(offset + 8),
      compressionMethod: directory.readUInt16LE(offset + 10),
      compressedSize: directory.readUInt32LE(offset + 20),
      uncompressedSize: directory.readUInt32LE(offset + 24),
      localHeaderOffset: directory.readUInt32LE(offset + 42),
    });
    offset += entryLength;
  }
  return entries;
};

const getZipDirectoryDetails = (tail, tailOffset, fileSize) => {
  if (tail.length < 22) return null;
  const minimumOffset = Math.max(0, tail.length - 65_557);
  for (let offset = tail.length - 22; offset >= minimumOffset; offset -= 1) {
    if (tail.readUInt32LE(offset) !== 0x06054b50) continue;

    const commentLength = tail.readUInt16LE(offset + 20);
    if (offset + 22 + commentLength !== tail.length) continue;
    const diskNumber = tail.readUInt16LE(offset + 4);
    const centralDisk = tail.readUInt16LE(offset + 6);
    const diskEntries = tail.readUInt16LE(offset + 8);
    const entryCount = tail.readUInt16LE(offset + 10);
    const directorySize = tail.readUInt32LE(offset + 12);
    const directoryOffset = tail.readUInt32LE(offset + 16);
    const absoluteEndOffset = tailOffset + offset;

    if (
      diskNumber !== 0 ||
      centralDisk !== 0 ||
      diskEntries !== entryCount ||
      entryCount === 0xffff ||
      directorySize > 4 * 1024 * 1024 ||
      entryCount > 4096 ||
      directoryOffset + directorySize > absoluteEndOffset ||
      directoryOffset + directorySize > fileSize
    ) {
      return null;
    }
    return { directoryOffset, directorySize, entryCount };
  }
  return null;
};

const getZipEntriesFromBuffer = (buffer) => {
  const details = getZipDirectoryDetails(buffer, 0, buffer.length);
  if (!details) return null;
  const entries = parseZipCentralDirectory(
    buffer.subarray(details.directoryOffset, details.directoryOffset + details.directorySize),
    details.entryCount
  );
  return entries && { entries, directoryOffset: details.directoryOffset };
};

const getZipEntriesFromFile = async (filePath) => {
  const handle = await open(filePath, "r");
  try {
    const fileSize = (await handle.stat()).size;
    const tailOffset = Math.max(0, fileSize - 65_557);
    const tail = await readFileRange(handle, tailOffset, fileSize - tailOffset);
    const details = getZipDirectoryDetails(tail, tailOffset, fileSize);
    if (!details) return null;
    const directory = await readFileRange(
      handle,
      details.directoryOffset,
      details.directorySize
    );
    if (directory.length !== details.directorySize) return null;
    const entries = parseZipCentralDirectory(directory, details.entryCount);
    return entries && { entries, directoryOffset: details.directoryOffset };
  } finally {
    await handle.close();
  }
};

const isValidZipLocalEntry = async ({ entry, directoryOffset, buffer, filePath }) => {
  if (
    !entry ||
    ![0, 8].includes(entry.compressionMethod) ||
    entry.compressedSize === 0xffffffff ||
    entry.uncompressedSize === 0xffffffff ||
    entry.uncompressedSize > 50 * 1024 * 1024
  ) {
    return false;
  }

  const header = buffer
    ? buffer.subarray(entry.localHeaderOffset, entry.localHeaderOffset + 30)
    : await (async () => {
      const handle = await open(filePath, "r");
      try {
        return await readFileRange(handle, entry.localHeaderOffset, 30);
      } finally {
        await handle.close();
      }
    })();
  if (header.length !== 30 || header.readUInt32LE(0) !== 0x04034b50) return false;

  const localFlags = header.readUInt16LE(6);
  const localMethod = header.readUInt16LE(8);
  const nameLength = header.readUInt16LE(26);
  const extraLength = header.readUInt16LE(28);
  const dataOffset = entry.localHeaderOffset + 30 + nameLength + extraLength;
  if (
    localFlags !== entry.flags ||
    localMethod !== entry.compressionMethod ||
    dataOffset + entry.compressedSize > directoryOffset
  ) {
    return false;
  }

  const localName = buffer
    ? buffer.subarray(entry.localHeaderOffset + 30, entry.localHeaderOffset + 30 + nameLength)
    : await (async () => {
      const handle = await open(filePath, "r");
      try {
        return await readFileRange(handle, entry.localHeaderOffset + 30, nameLength);
      } finally {
        await handle.close();
      }
    })();
  return localName.toString("utf8") === entry.name;
};

const isDocx = async ({ buffer, filePath, header }) => {
  const zipSignature = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  if (!hasSignature(header, zipSignature)) return false;

  const archive = buffer
    ? getZipEntriesFromBuffer(buffer)
    : await getZipEntriesFromFile(filePath);
  if (!archive) return false;

  const normalizedEntries = new Map(
    [...archive.entries].map(([name, entry]) => [name.toLowerCase(), entry])
  );
  if (
    !normalizedEntries.has("[content_types].xml") ||
    !normalizedEntries.has("word/document.xml") ||
    normalizedEntries.has("word/vbaproject.bin") ||
    [...normalizedEntries.keys()].some((entry) => entry.startsWith("word/activex/"))
  ) {
    return false;
  }

  return Promise.all(["[content_types].xml", "word/document.xml"].map((name) =>
    isValidZipLocalEntry({
      entry: normalizedEntries.get(name),
      directoryOffset: archive.directoryOffset,
      buffer,
      filePath,
    })
  )).then((validEntries) => validEntries.every(Boolean));
};

export const normalizeUploadKey = (value) => {
  if (typeof value !== "string" || !value || value.includes("\0")) return null;
  const normalized = value.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) return null;

  const segments = normalized.split("/");
  if (
    segments.some((segment) =>
      !segment ||
      segment === "." ||
      segment === ".." ||
      /[:\x00-\x1f\x7f]/.test(segment)
    )
  ) {
    return null;
  }
  return segments.join(path.sep);
};

export const getLegacyUploadKey = (reference) => {
  if (typeof reference !== "string" || reference.startsWith("data:")) return null;
  try {
    const pathname = new URL(reference, "http://localhost").pathname;
    const prefix = "/uploads/";
    if (!pathname.startsWith(prefix)) return null;
    return normalizeUploadKey(decodeURIComponent(pathname.slice(prefix.length)));
  } catch {
    return null;
  }
};

const isPathInside = (parent, candidate) =>
  candidate.startsWith(`${parent}${path.sep}`);

export const resolveStoredUpload = async (uploadKey, roots = [
  proposalUploadDirectory,
  legacyUploadDirectory,
]) => {
  const safeKey = normalizeUploadKey(uploadKey);
  if (!safeKey) return null;

  for (const root of roots) {
    try {
      const realRoot = await realpath(root);
      const candidate = path.resolve(realRoot, safeKey);
      if (!isPathInside(realRoot, candidate)) continue;

      const resolvedCandidate = await realpath(candidate);
      if (!isPathInside(realRoot, resolvedCandidate)) continue;
      if (!(await stat(resolvedCandidate)).isFile()) continue;
      return resolvedCandidate;
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
    }
  }
  return null;
};

export const detectUploadType = async ({ buffer, filePath, fileName }) => {
  const extension = path.extname(String(fileName || "")).toLowerCase();
  let header = buffer?.subarray(0, 12);
  if (!header && filePath) {
    const handle = await open(filePath, "r");
    try {
      header = await readFileRange(handle, 0, 12);
    } finally {
      await handle.close();
    }
  }
  if (!header) return null;

  if (
    extension === ".pdf" &&
    hasSignature(header, Buffer.from("%PDF-"))
  ) {
    return { ext: "pdf", mime: "application/pdf" };
  }
  if (
    extension === ".doc" &&
    hasSignature(header, Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))
  ) {
    return { ext: "doc", mime: "application/msword" };
  }
  if (extension === ".docx" && await isDocx({ buffer, filePath, header })) {
    return {
      ext: "docx",
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    };
  }
  if (
    [".jpg", ".jpeg"].includes(extension) &&
    hasSignature(header, Buffer.from([0xff, 0xd8, 0xff]))
  ) {
    return { ext: "jpg", mime: "image/jpeg" };
  }
  if (
    extension === ".png" &&
    hasSignature(header, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return { ext: "png", mime: "image/png" };
  }
  if (
    extension === ".webp" &&
    hasSignature(header, Buffer.from("RIFF")) &&
    hasSignature(header, Buffer.from("WEBP"), 8)
  ) {
    return { ext: "webp", mime: "image/webp" };
  }
  return null;
};

export const validateUploadContent = async (file) => {
  const detected = await detectUploadType({
    buffer: file.buffer,
    filePath: file.path,
    fileName: file.originalname,
  });
  const extension = path.extname(String(file.originalname || "")).toLowerCase();
  const expectedMime = mimeByExtension.get(extension);

  if (
    !detected ||
    !expectedMime ||
    detected.mime !== expectedMime ||
    file.mimetype !== expectedMime
  ) {
    throw new UnsupportedUploadContentError("Uploaded file content is unsupported or mismatched");
  }

  file.mimetype = detected.mime;
  return detected;
};

export const safeDownloadName = (fileName, fallback = "document") => {
  const normalized = Array.from(String(fileName || fallback), (character) => {
    const code = character.charCodeAt(0);
    return character === "/" || character === "\\" || code < 32 || code === 127
      ? "_"
      : character;
  }).join("").trim().slice(0, 180);
  return normalized || fallback;
};

export const serializeAppDocument = (document) => {
  const data = typeof document.toObject === "function" ? document.toObject() : { ...document };
  const legacyKey = getLegacyUploadKey(data.fileUrl);
  if (data.fileUrl?.startsWith("data:") || legacyKey) {
    data.fileUrl = `/api/public/documents/${encodeURIComponent(data._id)}/file`;
  } else if (!/^https?:\/\//i.test(data.fileUrl || "")) {
    data.fileUrl = null;
  }
  return data;
};
