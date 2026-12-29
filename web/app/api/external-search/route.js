import { forwardToInvestigationCallable } from "@/lib/server/callable-proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request) {
  return forwardToInvestigationCallable(request, "searchExternalBusinesses");
}
