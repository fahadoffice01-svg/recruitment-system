// نظام تجريبي يستقبل الإشعارات الفورية في الاختبارات فقط. يرد بالرمز المكتوب في المسار، ويعرض ما وصله.
import { createServer } from "node:http";

const received = [];

createServer(async (req, res) => {
  if (req.method === "GET") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(received));
  let body = "";
  for await (const chunk of req) body += chunk;
  received.push({ url: req.url, headers: req.headers, body });
  const status = Number(/^\/(\d{3})\//.exec(req.url)?.[1] ?? 200);
  res.writeHead(status, { 101: { connection: "Upgrade", upgrade: "other" }, 302: { location: "/200/redirected" } }[status] ?? {}).end("a long answer that must not be stored");
}).listen(9500);
