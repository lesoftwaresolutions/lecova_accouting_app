// Edge Function side of the parity check: the same cases over HTTP as the
// dummy users. See run.sh.
import { readFileSync, writeFileSync } from "node:fs";
const API = "http://127.0.0.1:54321";
const ANON = process.env.ANON;
const cases = JSON.parse(readFileSync(new URL("cases.json", import.meta.url), "utf8"));
async function token(email) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: "Dummy-Passw0rd!" }) });
  const j = await r.json();
  if (!j.access_token) throw new Error("sign-in failed " + r.status);
  return j.access_token;
}
const users = { "aaaaaaaa-0000-4000-8000-000000000001": "alice.rider@lecova.test", "bbbbbbbb-0000-4000-8000-000000000002": "bob.trader@lecova.test" };
const out = {}; let ms = [];
for (const [id, email] of Object.entries(users)) {
  const t = await token(email);
  for (const [method, path, q] of cases) {
    const s = Date.now();
    const r = await fetch(`${API}/functions/v1/reports${path}`, { method, headers: { Authorization: `Bearer ${t}`, apikey: ANON, "X-Business-Id": id, "Content-Type": "application/json" }, body: q ? JSON.stringify({ question: q }) : undefined });
    ms.push(Date.now() - s);
    const body = await r.json();
    out[id + " " + path + (q ? " " + q : "")] = r.status === 200 ? body : { STATUS: r.status, body };
  }
}
writeFileSync(process.env.OUT_DIR + "/function.json", JSON.stringify(out, null, 1));
ms.sort((a, b) => a - b);
console.log("function cases", Object.keys(out).length, "median ms", ms[ms.length >> 1], "max ms", ms[ms.length - 1]);
