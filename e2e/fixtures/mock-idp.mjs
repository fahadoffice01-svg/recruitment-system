// جهة هوية تجريبية (OpenID Connect) لاختبارات الدخول الموحد فقط. لا تعمل خارج الاختبارات.
// صفحة الدخول تطلب الهوية المراد تمثيلها، والخادم يتحقق من PKCE وسر التطبيق كما تفعل الجهات الحقيقية.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { createServer } from "node:http";

const ISSUER = process.env.ISSUER || "http://idp:9400";
const CLIENT = { id: "ats-e2e", secret: "e2e-only-secret" };
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const codes = new Map();
const tokens = new Map();

const b64 = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
function jwt(claims) {
  const body = `${b64({ alg: "RS256", kid: "e2e", typ: "JWT" })}.${b64(claims)}`;
  return `${body}.${sign("sha256", Buffer.from(body), privateKey).toString("base64url")}`;
}
const attr = (value) => String(value).replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);

createServer(async (req, res) => {
  const url = new URL(req.url, ISSUER);
  const json = (status, value) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));

  if (url.pathname === "/.well-known/openid-configuration") {
    return json(200, {
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/authorize`,
      token_endpoint: `${ISSUER}/token`,
      userinfo_endpoint: `${ISSUER}/userinfo`,
      jwks_uri: `${ISSUER}/jwks`,
      response_types_supported: ["code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      code_challenge_methods_supported: ["S256"],
    });
  }
  if (url.pathname === "/jwks") return json(200, { keys: [{ ...publicKey.export({ format: "jwk" }), kid: "e2e", alg: "RS256", use: "sig" }] });

  if (url.pathname === "/authorize") {
    const hidden = [...url.searchParams].map(([k, v]) => `<input type="hidden" name="${attr(k)}" value="${attr(v)}">`).join("");
    return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(
      `<!doctype html><title>Mock IdP</title><form action="/approve">${hidden}<input name="as_sub" placeholder="sub"><input name="as_email" placeholder="email"><label><input type="checkbox" name="as_verified" checked>verified</label><button name="ok" value="1">Sign in</button><button name="deny" value="1">Cancel</button></form>`,
    );
  }
  if (url.pathname === "/approve") {
    const q = url.searchParams;
    const back = new URL(q.get("redirect_uri"));
    if (q.get("state")) back.searchParams.set("state", q.get("state"));
    if (q.get("deny")) back.searchParams.set("error", "access_denied");
    else {
      const code = randomBytes(16).toString("hex");
      codes.set(code, Object.fromEntries(q));
      back.searchParams.set("code", code);
    }
    return res.writeHead(302, { location: back.toString() }).end();
  }
  if (url.pathname === "/token" && req.method === "POST") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const form = new URLSearchParams(raw);
    const grant = codes.get(form.get("code"));
    codes.delete(form.get("code"));
    if (req.headers.authorization !== `Basic ${Buffer.from(`${CLIENT.id}:${CLIENT.secret}`).toString("base64")}`) return json(401, { error: "invalid_client" });
    const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
    if (!grant || grant.code_challenge_method !== "S256" || grant.code_challenge !== challenge || grant.redirect_uri !== form.get("redirect_uri")) {
      return json(400, { error: "invalid_grant" });
    }
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: ISSUER, aud: CLIENT.id, sub: grant.as_sub, email: grant.as_email, nonce: grant.nonce, iat: now, exp: now + 300 };
    // مثل Entra ID: البريد غير المؤكد يصل بلا email_verified
    if (grant.as_verified) claims.email_verified = true;
    const accessToken = randomBytes(16).toString("hex");
    tokens.set(accessToken, { sub: claims.sub, email: claims.email, email_verified: claims.email_verified });
    // جهات تلتزم بالمعيار حرفيًا ترسل البريد في userinfo فقط
    if (grant.as_sub.startsWith("userinfo-")) {
      delete claims.email;
      delete claims.email_verified;
    }
    return json(200, { access_token: accessToken, token_type: "Bearer", expires_in: 300, id_token: jwt(claims) });
  }
  if (url.pathname === "/userinfo") {
    const info = tokens.get((req.headers.authorization ?? "").replace("Bearer ", ""));
    return info ? json(200, info) : json(401, { error: "invalid_token" });
  }
  return json(404, { error: "not_found" });
}).listen(9400, () => console.log(`mock idp on ${ISSUER}`));
