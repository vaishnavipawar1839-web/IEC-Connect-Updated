import AppDocument from "../models/AppDocument.js";
import mongoose from "mongoose";
import {
  detectUploadType,
  getLegacyUploadKey,
  legacyUploadDirectory,
  resolveStoredUpload,
  safeDownloadName,
  UnsupportedUploadContentError,
  validateUploadContent,
} from "../utils/uploadStorage.js";

const parseDataUrl = (value) => {
  if (typeof value !== "string") return null;
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/]*={0,2})$/.exec(value);
  if (!match || match[2].length % 4 !== 0) return null;
  return { mimeType: match[1], buffer: Buffer.from(match[2], "base64") };
};

const sendDocument = (res, fileName, mimeType, buffer) => {
  res.set({
    "Cache-Control": "private, no-store",
    "Content-Type": mimeType,
    "X-Content-Type-Options": "nosniff",
  });
  res.attachment(safeDownloadName(fileName));
  res.type(mimeType);
  return res.send(buffer);
};

export const downloadPublicDocument = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ message: "Document not found" });
    }
    const document = await AppDocument.findById(req.params.id);
    if (!document) return res.status(404).json({ message: "Document not found" });

    const dataUrl = parseDataUrl(document.fileUrl);
    if (dataUrl) {
      try {
        const file = {
          buffer: dataUrl.buffer,
          originalname: document.fileName,
          mimetype: dataUrl.mimeType,
        };
        const detected = await validateUploadContent(file);
        return sendDocument(res, document.fileName, detected.mime, dataUrl.buffer);
      } catch (error) {
        if (!(error instanceof UnsupportedUploadContentError)) throw error;
        return res.status(415).json({ message: "Document content is unsupported" });
      }
    }

    const legacyKey = getLegacyUploadKey(document.fileUrl);
    if (!legacyKey) return res.status(404).json({ message: "Document file not found" });
    const filePath = await resolveStoredUpload(legacyKey, [legacyUploadDirectory]);
    if (!filePath) return res.status(404).json({ message: "Document file not found" });

    const detected = await detectUploadType({
      filePath,
      fileName: document.fileName,
    });
    if (!detected) {
      return res.status(415).json({ message: "Document content is unsupported" });
    }
    try {
      await validateUploadContent({
        path: filePath,
        originalname: document.fileName,
        mimetype: detected.mime,
      });
    } catch (error) {
      if (error instanceof UnsupportedUploadContentError) {
        return res.status(415).json({ message: "Document content is unsupported" });
      }
      throw error;
    }

    res.set({
      "Cache-Control": "private, no-store",
      "Content-Type": detected.mime,
      "X-Content-Type-Options": "nosniff",
    });
    res.attachment(safeDownloadName(document.fileName));
    res.type(detected.mime);
    return res.sendFile(filePath, (error) => {
      if (error && !res.headersSent) {
        res.status(404).json({ message: "Document file not found" });
      }
    });
  } catch (error) {
    console.error("Public document download failed:", error.name || "unknown");
    return res.status(500).json({ message: "Unable to download document" });
  }
};
