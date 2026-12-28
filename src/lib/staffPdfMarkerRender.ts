import { degrees, rgb, StandardFonts, type PDFDocument, type PDFPage } from "pdf-lib";
import type { StaffPdfCompoundMarker } from "./staffPdfCompound.js";

/** Shared by the preview and the actual PDF, with the origin at the visible top-left. */
export async function drawStaffPdfMarker(pdf: PDFDocument, page: PDFPage, text: string, marker: StaffPdfCompoundMarker) {
  if (!text) return;
  const font = await pdf.embedFont(marker.font === "courier" ? StandardFonts.Courier : StandardFonts.Helvetica);
  const supported = new Set(font.getCharacterSet());
  text = Array.from(text.normalize("NFC"), char => supported.has(char.codePointAt(0)!) ? char : "?").join("");
  const crop = page.getCropBox();
  const { width, height } = crop;
  const vertical = marker.angle === 90 || marker.angle === 270;
  const available = (vertical ? height : width) - 4;
  const size = Math.min(marker.size, available / font.widthOfTextAtSize(text, 1));
  if (size <= 0) return;
  const halfWidth = font.widthOfTextAtSize(text, size) / 2;
  const halfHeight = font.heightAtSize(size, { descender: false }) / 2;
  const limit = (center: number, extent: number, boundary: number) =>
    Math.max(extent + 2, Math.min(boundary - extent - 2, center));
  const cx = limit(width * marker.x / 100, vertical ? halfHeight : halfWidth, width);
  const cy = limit(height * (1 - marker.y / 100), vertical ? halfWidth : halfHeight, height);
  const [cos, sin] = [[1, 0], [0, -1], [-1, 0], [0, 1]][marker.angle / 90];
  const [red, green, blue] = [1, 3, 5].map(offset => Number.parseInt(marker.color.slice(offset, offset + 2), 16) / 255);
  page.drawText(text, {
    x: crop.x + cx - cos * halfWidth + sin * halfHeight,
    y: crop.y + cy - sin * halfWidth - cos * halfHeight,
    size, font, color: rgb(red, green, blue), rotate: degrees(-marker.angle),
  });
}
