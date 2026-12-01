import { spawn } from "node:child_process";
let active = 0;
export async function extractReceipt(
  bytes: Buffer,
  mime: string,
): Promise<string> {
  if (
    !Buffer.isBuffer(bytes) ||
    !bytes.length ||
    bytes.length > 8 * 1024 * 1024
  )
    throw new Error(
      "Välj en PNG-, JPEG-, WebP-bild eller textbaserad PDF på högst 8 MB.",
    );
  const pdf = mime === "application/pdf";
  if (pdf && bytes.subarray(0, 5).toString() !== "%PDF-")
    throw new Error("PDF-filen kunde inte läsas.");
  if (active >= 2)
    throw new Error("Bildläsningen är upptagen. Försök igen om en stund.");
  active++;
  try {
    return await new Promise<string>((resolve, reject) => {
      const tool = pdf ? "pdftotext" : "tesseract";
      const args = pdf
        ? ["-f", "1", "-l", "5", "-layout", "-", "-"]
        : [
            "stdin",
            "stdout",
            "-l",
            process.env.RECEIPT_OCR_LANG || "eng",
            "--psm",
            "6",
          ];
      const child = spawn(tool, args, {
        timeout: 20000,
        stdio: ["pipe", "pipe", "ignore"],
        env: { ...process.env, OMP_THREAD_LIMIT: "1" },
      });
      let text = "";
      child.stdin.on("error", () => {});
      child.once("error", () =>
        reject(
          new Error(
            "Läsverktyget saknas. Klistra in kvittotexten eller välj en annan fil.",
          ),
        ),
      );
      child.stdout.on("data", (d: Buffer) => {
        text += d.toString();
        if (text.length > 150000) child.kill("SIGKILL");
      });
      child.once("close", (code) => {
        if (code !== 0 || !text.trim() || text.length > 150000)
          reject(
            new Error(
              pdf
                ? "Ingen läsbar text. Ta en bild av kvittot eller klistra in texten."
                : "Bilden kunde inte tydas. Ta en tydligare bild eller klistra in texten.",
            ),
          );
        else resolve(text);
      });
      child.stdin.end(bytes);
    });
  } finally {
    active--;
  }
}
