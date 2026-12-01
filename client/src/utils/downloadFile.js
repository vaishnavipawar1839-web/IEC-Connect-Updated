import api from "../api/axios";

const sanitizeFileName = (fileName) => {
  const sanitized = Array.from(String(fileName || "download"), (character) => {
    const code = character.charCodeAt(0);
    return character === "/" || character === "\\" || code < 32 || code === 127
      ? "_"
      : character;
  }).join("").trim();
  return sanitized || "download";
};

export const getDownloadFileName = (contentDisposition, fallback = "download") => {
  const encodedName = /filename\*=UTF-8''([^;]+)/i.exec(contentDisposition || "");
  if (encodedName) {
    try {
      return sanitizeFileName(decodeURIComponent(encodedName[1]));
    } catch {
      return sanitizeFileName(fallback);
    }
  }
  const plainName = /filename="?([^";]+)"?/i.exec(contentDisposition || "");
  return sanitizeFileName(plainName?.[1] || fallback);
};

export const saveBlob = (blob, fileName) => {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = sanitizeFileName(fileName);
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
};

export const downloadFile = async (fileUrl, fileName) => {
  if (typeof fileUrl !== "string" || !fileUrl) {
    throw new Error("Document download URL is unavailable");
  }

  if (/^data:(application\/pdf|application\/msword|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|image\/(jpeg|png|webp));base64,/i.test(fileUrl)) {
    const response = await fetch(fileUrl);
    if (!response.ok) throw new Error("Document download failed");
    saveBlob(await response.blob(), fileName);
    return;
  }

  if (/^https?:\/\//i.test(fileUrl)) {
    const anchor = document.createElement("a");
    anchor.href = fileUrl;
    anchor.download = sanitizeFileName(fileName);
    anchor.rel = "noopener noreferrer";
    anchor.click();
    return;
  }

  if (!fileUrl.startsWith("/api/")) {
    throw new Error("Document download URL is invalid");
  }

  const response = await api.get(fileUrl.slice(4), { responseType: "blob" });
  saveBlob(
    response.data,
    getDownloadFileName(response.headers["content-disposition"], fileName)
  );
};
