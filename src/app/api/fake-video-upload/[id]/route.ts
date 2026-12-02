import { NextResponse } from "next/server";
import { isFakeVideoAllowed } from "@/lib/video/provider";

/**
 * Pretend upload address for automatic tests only (VIDEO_PROVIDER=fake).
 * Accepts the video pieces and throws them away, but checks they arrive in
 * order with no gaps (like the real service). Switched off on Vercel.
 */
const nextStart = new Map<string, number>();

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isFakeVideoAllowed()) return new NextResponse(null, { status: 404 });
  const { id } = await params;
  const body = await request.arrayBuffer();
  const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(request.headers.get("content-range") ?? "");
  if (!range) return new NextResponse("missing Content-Range", { status: 400 });
  const [start, end, total] = range.slice(1).map(Number);
  const expected = nextStart.get(id) ?? 0;
  if (start !== expected || end - start + 1 !== body.byteLength) {
    return new NextResponse(`expected piece starting at ${expected}`, { status: 400 });
  }
  if (end + 1 >= total) {
    nextStart.delete(id);
    return new NextResponse(null, { status: 200 });
  }
  nextStart.set(id, end + 1);
  return new NextResponse(null, { status: 308 }); // "keep going", like the real service
}
