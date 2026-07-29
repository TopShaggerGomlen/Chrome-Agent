import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const VISUAL_MAX_TILES = 32;
export const VISUAL_MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const VISUAL_MAX_IMAGE_DIMENSION = 8192;
const VISUAL_MAX_IMAGE_PIXELS = 64 * 1024 * 1024;

function visualError(message, code = "INVALID_VISUAL_CONTEXT") {
  const error = new Error(message);
  error.code = code;
  error.statusCode = code === "VISUAL_CAPTURE_TOO_LARGE" ? 413 : 400;
  return error;
}

function pngDimensions(buffer) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(signature)) return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), extension: ".png" };
}

function jpegDimensions(buffer) {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1];
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      return {
        width: buffer.readUInt16BE(offset + 7),
        height: buffer.readUInt16BE(offset + 5),
        extension: ".jpg"
      };
    }
    const length = buffer.readUInt16BE(offset + 2);
    if (!Number.isFinite(length) || length < 2) return null;
    offset += 2 + length;
  }
  return null;
}

function decodeImage(tile) {
  const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(tile?.dataUrl || ""));
  if (!match) throw visualError("Visual tiles must be strict base64 PNG or JPEG data URLs.");
  const buffer = Buffer.from(match[2], "base64");
  const dimensions = match[1] === "image/png" ? pngDimensions(buffer) : jpegDimensions(buffer);
  if (!dimensions || dimensions.width < 1 || dimensions.height < 1) {
    throw visualError("Visual tile bytes do not match the declared image type.");
  }
  if (
    dimensions.width > VISUAL_MAX_IMAGE_DIMENSION ||
    dimensions.height > VISUAL_MAX_IMAGE_DIMENSION ||
    dimensions.width * dimensions.height > VISUAL_MAX_IMAGE_PIXELS
  ) {
    throw visualError("Visual tile pixel dimensions exceed the image safety limit.", "VISUAL_CAPTURE_TOO_LARGE");
  }
  if (tile.mediaType && tile.mediaType !== match[1]) {
    throw visualError("Visual tile media type does not match its data URL.");
  }
  return { buffer, mediaType: match[1], ...dimensions };
}

function finiteNonnegative(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw visualError(`${label} must be a finite nonnegative number.`);
  return number;
}

function validateCoverage(tiles, contentWidth, contentHeight) {
  const rows = new Map();
  for (const tile of tiles) {
    const row = Number(tile.row);
    const column = Number(tile.column);
    if (!Number.isInteger(row) || row < 0 || !Number.isInteger(column) || column < 0) {
      throw visualError("Visual tile row and column must be nonnegative integers.");
    }
    if (!rows.has(row)) rows.set(row, []);
    rows.get(row).push(tile);
  }
  const orderedRows = [...rows].sort(([left], [right]) => left - right);
  if (!orderedRows.length || orderedRows.some(([row], index) => row !== index)) {
    throw visualError("Visual tile rows must be contiguous and zero-based.");
  }

  let coveredY = 0;
  for (const [row, rowTiles] of orderedRows) {
    rowTiles.sort((left, right) => left.column - right.column);
    if (rowTiles.some((tile, index) => tile.column !== index)) {
      throw visualError(`Visual tile columns in row ${row} must be contiguous and zero-based.`);
    }
    let coveredX = 0;
    const rowY = rowTiles[0].y;
    const rowHeight = rowTiles[0].height;
    if (rowY > coveredY || rowY + rowHeight <= coveredY) throw visualError("Visual tiles leave a vertical coverage gap.");
    for (const tile of rowTiles) {
      if (tile.y !== rowY || tile.height !== rowHeight) throw visualError("Tiles in one visual row must share vertical bounds.");
      if (tile.x > coveredX || tile.x + tile.width <= coveredX) throw visualError("Visual tiles leave a horizontal coverage gap.");
      coveredX = Math.max(coveredX, tile.x + tile.width);
    }
    if (coveredX < contentWidth) throw visualError("Visual tiles do not cover the full page width.");
    coveredY = Math.max(coveredY, rowY + rowHeight);
  }
  if (coveredY < contentHeight) throw visualError("Visual tiles do not cover the full page height.");
}

export function validateVisualContext(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw visualError("Visual context must be an object.");
  const captureId = String(value.captureId || "");
  if (!/^visual-[A-Za-z0-9-]{8,100}$/.test(captureId)) throw visualError("Visual context has an invalid capture ID.");
  if (value.coordinateSpace !== "document-css-px") throw visualError("Visual context must use document CSS coordinates.");
  const contentWidth = finiteNonnegative(value.contentWidth, "Visual content width");
  const contentHeight = finiteNonnegative(value.contentHeight, "Visual content height");
  if (contentWidth < 1 || contentHeight < 1) throw visualError("Visual content dimensions must be positive.");
  const inputTiles = Array.isArray(value.tiles) ? value.tiles : [];
  if (!inputTiles.length) throw visualError("Visual context must contain at least one tile.");
  if (inputTiles.length > VISUAL_MAX_TILES) throw visualError("Visual context has too many tiles.", "VISUAL_CAPTURE_TOO_LARGE");

  let totalBytes = 0;
  const tiles = inputTiles.map((tile, index) => {
    if (Number(tile?.index) !== index) throw visualError("Visual tile indexes must be ordered and contiguous.");
    const x = finiteNonnegative(tile.x, "Visual tile x");
    const y = finiteNonnegative(tile.y, "Visual tile y");
    const width = finiteNonnegative(tile.width, "Visual tile width");
    const height = finiteNonnegative(tile.height, "Visual tile height");
    if (width < 1 || height < 1 || x + width > contentWidth || y + height > contentHeight) {
      throw visualError("Visual tile bounds must stay inside the full page.");
    }
    const image = decodeImage(tile);
    totalBytes += image.buffer.length;
    if (totalBytes > VISUAL_MAX_TOTAL_BYTES) {
      throw visualError("Visual context exceeds the total image byte limit.", "VISUAL_CAPTURE_TOO_LARGE");
    }
    return {
      index,
      row: Number(tile.row),
      column: Number(tile.column),
      x,
      y,
      width,
      height,
      mediaType: image.mediaType,
      pixelWidth: image.width,
      pixelHeight: image.height,
      extension: image.extension,
      buffer: image.buffer
    };
  });

  validateCoverage(tiles, contentWidth, contentHeight);
  return {
    captureId,
    url: String(value.url || "").slice(0, 2000),
    documentId: String(value.documentId || "").slice(0, 240),
    capturedAt: String(value.capturedAt || "").slice(0, 80),
    coordinateSpace: "document-css-px",
    contentWidth,
    contentHeight,
    deviceScaleFactor: Number(value.deviceScaleFactor) || 1,
    totalBytes,
    tiles
  };
}

export function validateProviderImages(images) {
  const input = Array.isArray(images) ? images : [];
  if (input.length > VISUAL_MAX_TILES) throw visualError("Provider request has too many images.", "VISUAL_CAPTURE_TOO_LARGE");
  let totalBytes = 0;
  return input.map((image, index) => {
    const decoded = decodeImage(image);
    totalBytes += decoded.buffer.length;
    if (totalBytes > VISUAL_MAX_TOTAL_BYTES) {
      throw visualError("Provider images exceed the total image byte limit.", "VISUAL_CAPTURE_TOO_LARGE");
    }
    return { index, ...decoded };
  });
}

export function materializeVisualImages(visualContext) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "chrome-ai-agent-visual-"));
  try {
    const imagePaths = visualContext.tiles.map(tile => {
      const filePath = path.join(directory, `tile-${String(tile.index).padStart(3, "0")}${tile.extension}`);
      fs.writeFileSync(filePath, tile.buffer, { mode: 0o600 });
      return filePath;
    });
    return {
      directory,
      imagePaths,
      cleanup() {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    };
  } catch (error) {
    fs.rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}

export function materializeProviderImages(images) {
  return materializeVisualImages({ tiles: images });
}
