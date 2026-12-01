import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import AppDocument from "../models/AppDocument.js";
import Proposal from "../models/Proposal.js";
import { downloadPublicDocument } from "../controllers/publicDocumentController.js";
import {
  downloadDocuments,
  downloadProposalFile,
} from "../controllers/proposalController.js";
import {
  getLegacyUploadKey,
  legacyUploadDirectory,
  normalizeUploadKey,
  resolveStoredUpload,
  serializeAppDocument,
} from "../utils/uploadStorage.js";

const responseStub = () => ({
  statusCode: 200,
  headers: {},
  body: null,
  headersSent: false,
  status(code) {
    this.statusCode = code;
    return this;
  },
  set(headers) {
    Object.assign(this.headers, headers);
    return this;
  },
  type(value) {
    this.headers["Content-Type"] = value;
    return this;
  },
  attachment(value) {
    this.headers["Content-Disposition"] = `attachment; filename="${value}"`;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
  send(body) {
    this.body = body;
    this.headersSent = true;
    return this;
  },
  sendFile(filePath, callback) {
    this.filePath = filePath;
    this.headersSent = true;
    callback?.(null);
    return this;
  },
});

test("legacy upload references are normalized and reject traversal", () => {
  assert.equal(getLegacyUploadKey("https://api.example.test/uploads/forms/template.pdf"), path.join("forms", "template.pdf"));
  assert.equal(getLegacyUploadKey("/uploads/%2e%2e/private.pdf"), null);
  assert.equal(normalizeUploadKey("../private.pdf"), null);
  assert.equal(normalizeUploadKey("folder/file:stream.pdf"), null);
});

test("stored upload resolution stays beneath its configured root", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "iec-upload-access-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(path.join(directory, "document.pdf"), "%PDF-1.4");

  assert.equal(await resolveStoredUpload("document.pdf", [directory]), path.join(directory, "document.pdf"));
  assert.equal(await resolveStoredUpload("../outside.pdf", [directory]), null);
  assert.equal(await resolveStoredUpload("missing.pdf", [directory]), null);
});

test("public document responses expose a record-bound endpoint instead of stored contents or paths", () => {
  const dataDocument = serializeAppDocument({
    _id: "template-1",
    fileName: "template.pdf",
    fileUrl: "data:application/pdf;base64,JVBERi0xLjQ=",
  });
  const legacyDocument = serializeAppDocument({
    _id: "template-2",
    fileName: "legacy.pdf",
    fileUrl: "/uploads/forms/legacy.pdf",
  });

  assert.equal(dataDocument.fileUrl, "/api/public/documents/template-1/file");
  assert.equal(legacyDocument.fileUrl, "/api/public/documents/template-2/file");
});

test("public template endpoint serves only the document record as an attachment", async (t) => {
  const originalFindById = AppDocument.findById;
  AppDocument.findById = async () => ({
    fileName: "template.pdf",
    fileUrl: `data:application/pdf;base64,${Buffer.from("%PDF-1.4 template").toString("base64")}`,
  });
  t.after(() => { AppDocument.findById = originalFindById; });

  const response = responseStub();
  await downloadPublicDocument({
    params: { id: "aaaaaaaaaaaaaaaaaaaaaaaa" },
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["Content-Type"], "application/pdf");
  assert.equal(response.headers["X-Content-Type-Options"], "nosniff");
  assert.match(response.headers["Content-Disposition"], /^attachment;/);
  assert.equal(response.body.toString(), "%PDF-1.4 template");
});

test("legacy public document paths remain available only through their document record", async (t) => {
  await mkdir(legacyUploadDirectory, { recursive: true });
  const fileName = `legacy-${randomUUID()}.pdf`;
  const filePath = path.join(legacyUploadDirectory, fileName);
  await writeFile(filePath, "%PDF-1.4 legacy template");
  t.after(() => unlink(filePath).catch(() => {}));

  const originalFindById = AppDocument.findById;
  AppDocument.findById = async () => ({
    fileName: "legacy-template.pdf",
    fileUrl: `/uploads/${fileName}`,
  });
  t.after(() => { AppDocument.findById = originalFindById; });

  const response = responseStub();
  await downloadPublicDocument({
    params: { id: "bbbbbbbbbbbbbbbbbbbbbbbb" },
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.filePath, filePath);
  assert.equal(response.headers["Content-Type"], "application/pdf");
  assert.match(response.headers["Content-Disposition"], /^attachment;/);
});

test("unauthorized proposal users cannot retrieve a document by its file reference", async (t) => {
  const originalFindById = Proposal.findById;
  let sendFileCalled = false;
  const document = { fileName: "private.pdf", storageKey: "../private.pdf" };
  Proposal.findById = async () => ({
    researcher: "owner-id",
    documents: { id: () => document },
    reviewers: [],
    assignedTo: [],
  });
  t.after(() => { Proposal.findById = originalFindById; });

  const response = responseStub();
  const originalSendFile = response.sendFile;
  response.sendFile = (...args) => {
    sendFileCalled = true;
    return originalSendFile.apply(response, args);
  };
  await downloadProposalFile({
    params: { id: "proposal-id", fileId: "document-id" },
    user: { id: "other-id", role: "researcher" },
  }, response);

  assert.equal(response.statusCode, 403);
  assert.equal(sendFileCalled, false);
});

test("reviewers cannot download proposal files after review is complete", async (t) => {
  const originalFindById = Proposal.findById;
  const document = { fileName: "private.pdf", storageKey: "private.pdf" };
  Proposal.findById = async () => ({
    status: "admin_decision_pending",
    researcher: "owner-id",
    reviewers: ["reviewer-id"],
    documents: { id: () => document },
  });
  t.after(() => { Proposal.findById = originalFindById; });

  const response = responseStub();
  await downloadProposalFile({
    params: { id: "proposal-id", fileId: "document-id" },
    user: { id: "reviewer-id", role: "reviewer" },
  }, response);

  assert.equal(response.statusCode, 403);
  assert.equal(response.filePath, undefined);
});

test("proposal owner can retrieve a referenced file from private storage", async (t) => {
  const privateDirectory = fileURLToPath(new URL("../private_uploads/proposals/", import.meta.url));
  await mkdir(privateDirectory, { recursive: true });
  const storageKey = `test-${randomUUID()}`;
  const filePath = path.join(privateDirectory, storageKey);
  await writeFile(filePath, "%PDF-1.4 private proposal");
  t.after(() => unlink(filePath).catch(() => {}));

  const originalFindById = Proposal.findById;
  Proposal.findById = async () => ({
    researcher: "owner-id",
    documents: { id: () => ({
      fileName: "protocol.pdf",
      storageKey,
      contentType: "application/pdf",
    }) },
    reviewers: [],
    assignedTo: [],
  });
  t.after(() => { Proposal.findById = originalFindById; });

  const response = responseStub();
  await downloadProposalFile({
    params: { id: "proposal-id", fileId: "document-id" },
    user: { id: "owner-id", role: "researcher" },
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.filePath, filePath);
  assert.equal(response.headers["Content-Type"], "application/pdf");
  assert.match(response.headers["Content-Disposition"], /^inline;/);
  assert.equal(response.headers["Cache-Control"], "private, no-store");
});

test("proposal owner can use the authenticated legacy document download endpoint", async (t) => {
  const privateDirectory = fileURLToPath(new URL("../private_uploads/proposals/", import.meta.url));
  await mkdir(privateDirectory, { recursive: true });
  const storageKey = `test-${randomUUID()}`;
  const filePath = path.join(privateDirectory, storageKey);
  await writeFile(filePath, "%PDF-1.4 private proposal");
  t.after(() => unlink(filePath).catch(() => {}));

  const originalFindById = Proposal.findById;
  Proposal.findById = async () => ({
    researcher: "owner-id",
    documents: [{
      fileName: "protocol.pdf",
      storageKey,
      contentType: "application/pdf",
    }],
  });
  t.after(() => { Proposal.findById = originalFindById; });

  const response = responseStub();
  await downloadDocuments({
    params: { id: "proposal-id" },
    user: { id: "owner-id", role: "researcher" },
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.filePath, filePath);
  assert.equal(response.headers["Content-Type"], "application/pdf");
});

test("legacy document download denies users who cannot access the proposal", async (t) => {
  const originalFindById = Proposal.findById;
  Proposal.findById = async () => ({
    researcher: "owner-id",
    documents: [{ fileName: "private.pdf", storageKey: "private.pdf" }],
  });
  t.after(() => { Proposal.findById = originalFindById; });

  const response = responseStub();
  let sendFileCalled = false;
  response.sendFile = () => {
    sendFileCalled = true;
    return response;
  };
  await downloadDocuments({
    params: { id: "proposal-id" },
    user: { id: "other-id", role: "researcher" },
  }, response);

  assert.equal(response.statusCode, 403);
  assert.equal(sendFileCalled, false);
});

const protectedDownloadFailureCases = [
  {
    name: "document download",
    handler: downloadDocuments,
    params: { id: "proposal-id" },
    expectedMessage: "Download failed",
  },
  {
    name: "proposal file download",
    handler: downloadProposalFile,
    params: { id: "proposal-id", fileId: "file-id" },
    expectedMessage: "Failed to load document",
  },
];

for (const failureCase of protectedDownloadFailureCases) {
  test(`${failureCase.name} does not expose database errors`, async (t) => {
    const originalFindById = Proposal.findById;
    const originalNodeEnvironment = process.env.NODE_ENV;
    const originalConsoleError = console.error;
    const logs = [];
    Proposal.findById = async () => {
      throw new Error("mongodb://user:secret@example.test/private");
    };
    process.env.NODE_ENV = "production";
    console.error = (...values) => logs.push(values.join(" "));
    t.after(() => {
      Proposal.findById = originalFindById;
      if (originalNodeEnvironment === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnvironment;
      console.error = originalConsoleError;
    });

    const response = responseStub();
    await failureCase.handler({
      params: failureCase.params,
      user: { id: "owner-id", role: "researcher" },
    }, response);

    assert.equal(response.statusCode, 500);
    assert.deepEqual(response.body, {
      message: failureCase.expectedMessage,
      error: "Request could not be completed",
    });
    assert.doesNotMatch(JSON.stringify(response.body), /secret|mongodb:\/\//i);
    assert.doesNotMatch(logs.join(" "), /secret|mongodb:\/\//i);
  });
}
