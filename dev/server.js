// Local stand-in for Supabase, for testing only: serves the site and answers
// POST /rest/v1/rpc/<fn> the way Supabase does (JSON named args in, JSON out,
// errors as {message} with HTTP 400). Runs each call as role anon, or
// service_role when the bearer token is "service".
const http = require("http"), fs = require("fs"), path = require("path"), { Pool } = require("pg");
const ROOT = path.join(__dirname, ".."), PORT = +process.env.PORT || 8790;
const db = new Pool({ host: "/tmp", port: 5433, user: "postgres", database: "postgres" });
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".css": "text/css" };
http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const m = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
  if (m && req.method === "POST"){
    let body = ""; for await (const c of req) body += c;
    const args = body ? JSON.parse(body) : {};
    const role = req.headers.apikey === "service" ? "service_role" : "anon";
    const names = Object.keys(args), c = await db.connect();
    try {
      await c.query("begin"); await c.query(`set local role ${role}`); await c.query("set local search_path = quad");
      const r = await c.query(`select to_json(${m[1]}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")})) as v`, names.map(n => Array.isArray(args[n]) && args[n].some(x => x && typeof x === "object") ? JSON.stringify(args[n]) : args[n]));   // arrays of objects are jsonb
      await c.query("commit");
      res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(r.rows[0].v));
    } catch (e){
      await c.query("rollback").catch(() => {});
      res.writeHead(400, { "content-type": "application/json" }); res.end(JSON.stringify({ message: e.message }));
    } finally { c.release(); }
    return;
  }
  if (url.pathname === "/config.js"){ res.writeHead(200, { "content-type": "text/javascript" }); res.end(`window.QL_CONFIG = { url: "http://localhost:${PORT}", anonKey: "dev" };`); return; }
  let f = path.join(ROOT, decodeURIComponent(url.pathname)); if (f.endsWith("/")) f += "index.html";
  if (!f.startsWith(ROOT) || !fs.existsSync(f)){ res.writeHead(404); res.end("not found"); return; }
  res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(res);
}).listen(PORT, () => console.log("dev server on " + PORT));
