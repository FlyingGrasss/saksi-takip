import { z } from "zod";
import { jsonError } from "@/lib/http";
import { resolveViewMode } from "@/lib/view-mode";

const FILE_TYPES = {
  PDF: { contentType: "application/pdf", extension: "pdf" },
  JPEG: { contentType: "image/jpeg", extension: "jpg" },
  PNG: { contentType: "image/png", extension: "png" },
  WEBP: { contentType: "image/webp", extension: "webp" },
} as const;

const notFound = () => jsonError("not_found", "Asset not found.", 404);

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success || (await resolveViewMode()) === "demo") return notFound();

  try {
    const { prisma } = await import("@/lib/db");
    const asset = await prisma.experimentAsset.findUnique({
      where: { id: id.data },
      select: { id: true, mime: true, bytes: true },
    });
    if (!asset) return notFound();

    const { contentType, extension } = FILE_TYPES[asset.mime];
    const isPdf = asset.mime === "PDF";
    const name = `${isPdf ? "laboratuvar-raporu" : "saksi"}-${asset.id.slice(0, 8)}.${extension}`;

    return new Response(asset.bytes, {
      status: 200,
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": contentType,
        "Content-Length": String(asset.bytes.byteLength),
        "Content-Disposition": `${isPdf ? "attachment" : "inline"}; filename="${name}"`,
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  } catch (error) {
    console.error("[api/experiment-assets] asset read failed", {
      error: error instanceof Error ? error.name : typeof error,
    });
    return jsonError("server_error", "Asset could not be loaded.", 500);
  }
}
