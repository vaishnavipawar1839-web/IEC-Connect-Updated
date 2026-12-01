import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readdir, unlink } from "node:fs/promises";
import { uploadProposalSingle, uploadSingle } from "../middleware/upload.js";

const privateUploadDirectory = new URL("../private_uploads/proposals/", import.meta.url);

const crc32 = (buffer) => {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
};

const createZip = (entries) => {
  const localRecords = [];
  const centralRecords = [];
  let localOffset = 0;

  for (const [fileName, fileContent] of Object.entries(entries)) {
    const name = Buffer.from(fileName);
    const content = Buffer.from(fileContent);
    const checksum = crc32(content);
    const localRecord = Buffer.alloc(30 + name.length + content.length);
    localRecord.writeUInt32LE(0x04034b50, 0);
    localRecord.writeUInt16LE(20, 4);
    localRecord.writeUInt32LE(checksum, 14);
    localRecord.writeUInt32LE(content.length, 18);
    localRecord.writeUInt32LE(content.length, 22);
    localRecord.writeUInt16LE(name.length, 26);
    name.copy(localRecord, 30);
    content.copy(localRecord, 30 + name.length);
    localRecords.push(localRecord);

    const centralRecord = Buffer.alloc(46 + name.length);
    centralRecord.writeUInt32LE(0x02014b50, 0);
    centralRecord.writeUInt16LE(20, 4);
    centralRecord.writeUInt16LE(20, 6);
    centralRecord.writeUInt32LE(checksum, 16);
    centralRecord.writeUInt32LE(content.length, 20);
    centralRecord.writeUInt32LE(content.length, 24);
    centralRecord.writeUInt16LE(name.length, 28);
    centralRecord.writeUInt32LE(localOffset, 42);
    name.copy(centralRecord, 46);
    centralRecords.push(centralRecord);
    localOffset += localRecord.length;
  }

  const centralDirectory = Buffer.concat(centralRecords);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(Object.keys(entries).length, 8);
  endRecord.writeUInt16LE(Object.keys(entries).length, 10);
  endRecord.writeUInt32LE(centralDirectory.length, 12);
  endRecord.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...localRecords, centralDirectory, endRecord]);
};

const startUploadServer = async (t) => {
  const app = express();
  const respond = (req, res) => {
    res.json({ filename: req.file.filename, mimetype: req.file.mimetype, size: req.file.size });
  };
  app.post("/proposal", uploadProposalSingle(), respond);
  app.post("/memory", uploadSingle(), respond);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));

  return async (route, { content, mimeType, fileName }) => {
    const form = new FormData();
    form.append("file", new Blob([content], { type: mimeType }), fileName);
    return fetch(`http://127.0.0.1:${server.address().port}/${route}`, {
      method: "POST",
      body: form,
    });
  };
};

test("proposal upload accepts a signed PDF and assigns a server-side filename", async (t) => {
  const upload = await startUploadServer(t);
  const response = await upload("proposal", {
    content: Buffer.from("%PDF-1.4\nvalid pdf"),
    mimeType: "application/pdf",
    fileName: "protocol.pdf",
  });
  const body = await response.text();
  const result = JSON.parse(body);

  assert.equal(response.status, 200, body);
  assert.equal(result.mimetype, "application/pdf");
  assert.ok(result.size > 0);
  assert.match(result.filename, /^[0-9a-f-]{36}$/i);
  await unlink(new URL(result.filename, privateUploadDirectory));
});

test("memory upload accepts a structurally valid DOCX signature", async (t) => {
  const upload = await startUploadServer(t);
  const content = createZip({
    "[Content_Types].xml": '<Types><Override ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    "word/document.xml": "<w:document/>",
  });
  const response = await upload("memory", {
    content,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    fileName: "protocol.docx",
  });

  const body = await response.text();
  assert.equal(response.status, 200, body);
  assert.equal(
    JSON.parse(body).mimetype,
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  );
});

test("proposal upload rejects spoofed MIME and cleans its temporary file", async (t) => {
  const upload = await startUploadServer(t);
  const filesBefore = (await readdir(privateUploadDirectory)).sort();
  const response = await upload("proposal", {
    content: Buffer.from("<html>not a PDF</html>"),
    mimeType: "application/pdf",
    fileName: "spoofed.pdf",
  });

  assert.equal(response.status, 400);
  assert.deepEqual((await readdir(privateUploadDirectory)).sort(), filesBefore);
});

test("uploads reject mismatched signatures and unsupported MIME types", async (t) => {
  const upload = await startUploadServer(t);
  const mismatched = await upload("memory", {
    content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    mimeType: "application/pdf",
    fileName: "image.pdf",
  });
  const unsupported = await upload("memory", {
    content: Buffer.from("executable"),
    mimeType: "application/octet-stream",
    fileName: "program.exe",
  });

  assert.equal(mismatched.status, 400);
  assert.equal(unsupported.status, 400);
});

test("uploads reject ZIP files without required Word document entries", async (t) => {
  const upload = await startUploadServer(t);
  const malformedDocx = await upload("memory", {
    content: createZip({ "[Content_Types].xml": "<Types/>" }),
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    fileName: "malformed.docx",
  });
  const invalidLocalHeader = createZip({
    "[Content_Types].xml": "<Types/>",
    "word/document.xml": "<w:document/>",
  });
  invalidLocalHeader.fill(0, 0, 4);
  const malformedArchive = await upload("memory", {
    content: invalidLocalHeader,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    fileName: "broken.docx",
  });
  const truncatedArchive = await upload("memory", {
    content: Buffer.from([0x50, 0x4b, 0x03, 0x04]),
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    fileName: "truncated.docx",
  });

  assert.equal(malformedDocx.status, 400);
  assert.equal(malformedArchive.status, 400);
  assert.equal(truncatedArchive.status, 400);
});
