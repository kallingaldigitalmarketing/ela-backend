/** What a file really is, from its first bytes: an image type, a PDF, "audio", or null for anything else. */
export function sniff(b: Uint8Array): string | null {
  const text = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (text(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (text(0, 6) === "GIF87a" || text(0, 6) === "GIF89a") return "image/gif";
  if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
  if (text(0, 5) === "%PDF-") return "application/pdf";
  const audio =
    (text(0, 4) === "RIFF" && text(8, 12) === "WAVE") || // WAV
    text(0, 3) === "ID3" || // MP3 with tags
    (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) || // MP3 / AAC frame
    text(0, 4) === "OggS" ||
    text(4, 8) === "ftyp" || // M4A
    (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3); // WebM
  return audio ? "audio" : null;
}
