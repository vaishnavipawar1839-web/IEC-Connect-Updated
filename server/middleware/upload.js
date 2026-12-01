// middleware/upload.js
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { unlink } from "node:fs/promises";
import {
  UnsupportedUploadContentError,
  validateUploadContent,
} from "../utils/uploadStorage.js";

const storage = multer.memoryStorage(); // Keeps file in RAM as buffer (no disk)
const proposalUploadDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../private_uploads/proposals"
);
fs.mkdirSync(proposalUploadDirectory, { recursive: true });

const allowedMimeTypes = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
  "image/jpeg",
  "image/png",
  "image/webp",
];

const fileFilter = (_req, file, callback) => {
  if (allowedMimeTypes.includes(file.mimetype)) {
    callback(null, true);
  } else {
    callback(new Error("Only PDF, Word, JPEG, PNG, and WebP files are allowed"), false);
  }
};

export const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB limit
  fileFilter,
});

const removeUploadedFile = async (file) => {
  if (!file?.path) return;
  try {
    await unlink(file.path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
};

const uploadErrorHandler = (uploader, fieldName, maxSizeMb) => (req, res, next) => {
  uploader.single(fieldName)(req, res, async (error) => {
    if (error) {
      if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
        return res.status(413).json({ message: `File exceeds the ${maxSizeMb} MB upload limit` });
      }
      return res.status(400).json({ message: "Invalid or unsupported uploaded file" });
    }

    if (req.file) {
      try {
        await validateUploadContent(req.file);
      } catch (validationError) {
        try {
          await removeUploadedFile(req.file);
        } catch (cleanupError) {
          console.error("Rejected upload cleanup failed:", cleanupError.code || "unknown");
          return res.status(500).json({ message: "Unable to safely process uploaded file" });
        }
        if (!(validationError instanceof UnsupportedUploadContentError)) {
          console.error("Uploaded file validation failed:", validationError.code || "unknown");
          return res.status(500).json({ message: "Unable to safely process uploaded file" });
        }
        return res.status(400).json({
          message: "Uploaded file contents do not match a supported document type",
        });
      }
    }
    return next();
  });
};

const proposalStorage = multer.diskStorage({
  destination: (_req, _file, callback) => callback(null, proposalUploadDirectory),
  filename: (_req, _file, callback) => callback(null, randomUUID()),
});

const proposalUploader = multer({
  storage: proposalStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter,
});

export const uploadSingle = (fieldName = "file") => uploadErrorHandler(upload, fieldName, 50);
export const uploadProposalSingle = (fieldName = "file") =>
  uploadErrorHandler(proposalUploader, fieldName, 10);