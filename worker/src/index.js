const jsonHeaders = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store"
};

function response(body, status, origin) {
  const headers = new Headers(jsonHeaders);
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    headers.set("Vary", "Origin");
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    if (!origin || origin !== env.ALLOWED_ORIGIN) {
      return response({ ok: false, error: "Origin is not allowed." }, 403);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Authorization, Content-Type",
          "Access-Control-Max-Age": "600",
          "Vary": "Origin"
        }
      });
    }
    if (request.method !== "POST") {
      return response({ ok: false, error: "Method not allowed." }, 405, origin);
    }
    if (!env.APPS_SCRIPT_URL || !env.API_SHARED_SECRET) {
      return response({ ok: false, error: "The API is not configured." }, 503, origin);
    }

    const authorization = request.headers.get("Authorization") || "";
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return response({ ok: false, error: "Sign in is required." }, 401, origin);
    }

    let requestData;
    try {
      requestData = await request.json();
    } catch {
      return response({ ok: false, error: "Request body must be valid JSON." }, 400, origin);
    }
    if (!requestData || typeof requestData.action !== "string") {
      return response({ ok: false, error: "A valid action is required." }, 400, origin);
    }

    try {
      const upstream = await fetch(env.APPS_SCRIPT_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          secret: env.API_SHARED_SECRET,
          idToken: match[1],
          action: requestData.action,
          payload: requestData.payload || {}
        })
      });
      const result = await upstream.json();
      return response(result, result.ok ? 200 : 403, origin);
    } catch {
      return response({ ok: false, error: "Could not reach the student records service." }, 502, origin);
    }
  }
};
