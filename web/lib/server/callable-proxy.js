const statusCodes = {
  unauthenticated: 401,
  "permission-denied": 403,
  "not-found": 404,
  "invalid-argument": 400,
  "failed-precondition": 400,
  "resource-exhausted": 429,
  unavailable: 503,
};

export async function forwardToInvestigationCallable(request, functionName) {
  const authorization = request.headers.get("authorization") || "";
  if (!authorization.startsWith("Bearer ")) return Response.json({ error: "Authentication is required." }, { status: 401 });

  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (!projectId) return Response.json({ error: "Firebase project configuration is missing." }, { status: 503 });
  let payload;
  try { payload = await request.json(); } catch { return Response.json({ error: "A JSON request body is required." }, { status: 400 }); }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return Response.json({ error: "Invalid request body." }, { status: 400 });

  try {
    const upstream = await fetch(`https://us-central1-${projectId}.cloudfunctions.net/${functionName}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: authorization },
      body: JSON.stringify({ data: payload }),
      cache: "no-store",
    });
    const responseBody = await upstream.json().catch(() => ({}));
    if (!upstream.ok || responseBody.error) {
      const error = responseBody.error || {};
      const status = statusCodes[error.status] || upstream.status || 502;
      return Response.json({ error: error.message || "The investigation service is unavailable." }, { status });
    }
    return Response.json(responseBody.result ?? responseBody.data ?? responseBody);
  } catch (error) {
    console.error("Investigation callable proxy failed", error);
    return Response.json({ error: "The investigation service is unavailable." }, { status: 503 });
  }
}
