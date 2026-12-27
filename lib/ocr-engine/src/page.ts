/**
 * The engine page's message bridge. The page is loaded, hidden, by:
 *  - the web app, in an iframe from the same website (window.postMessage);
 *  - the Expo Go app, in a WebView (window.ReactNativeWebView.postMessage).
 *
 * Request:  {"lecova": "ocr", "id": "1", "op": "receipt" | "statement" | "warmup", "base64": "...", "filename": "x.jpg", "kind": "receipt"}
 * Reply:    {"lecova": "ocr", "id": "1", "ok": true, "result": {...}}  or  {"lecova": "ocr", "id": "1", "ok": false, "error": {"code", "message"}}
 * On load:  {"lecova": "ocr", "id": "ready", "ok": true, "result": {"version": 1}}
 *
 * The page's Content-Security-Policy only allows connections to its own
 * website, so a document cannot be sent anywhere from here.
 */
import { EngineError, analyseReceipt, analyseStatement, configure, warmUp } from "./engine";

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage(message: string): void };
  }
}

const MAX_BASE64 = Math.ceil((15 * 1024 * 1024 * 4) / 3) + 16;
configure({ assetBase: new URL("./", location.href).href });

function reply(message: object, target?: { source: MessageEventSource | null; origin: string }) {
  const data = JSON.stringify({ lecova: "ocr", ...message });
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(data);
  else if (target?.source && target.origin === location.origin) (target.source as Window).postMessage(data, target.origin);
  else if (window.parent !== window) window.parent.postMessage(data, location.origin);
}

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64.replace(/^data:[^,]*,/, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function handle(raw: unknown, target?: { source: MessageEventSource | null; origin: string }) {
  let msg: { lecova?: string; id?: string; op?: string; base64?: string; filename?: string; kind?: string };
  try {
    msg = typeof raw === "string" ? JSON.parse(raw) : (raw as typeof msg);
  } catch {
    return;
  }
  if (!msg || msg.lecova !== "ocr" || typeof msg.id !== "string" || msg.id === "ready") return;
  const id = msg.id;
  try {
    if (msg.op === "warmup") {
      await warmUp();
      return reply({ id, ok: true, result: { warm: true } }, target);
    }
    if (typeof msg.base64 !== "string" || msg.base64.length > MAX_BASE64) throw new EngineError("too_large", "The file is too large (15 MB at most).");
    const bytes = decodeBase64(msg.base64);
    const filename = typeof msg.filename === "string" ? msg.filename.slice(0, 200) : "upload";
    if (msg.op === "receipt") return reply({ id, ok: true, result: await analyseReceipt(bytes, filename, msg.kind ?? "receipt") }, target);
    if (msg.op === "statement") return reply({ id, ok: true, result: await analyseStatement(bytes, filename) }, target);
    throw new EngineError("bad_request", "Unknown operation.");
  } catch (err) {
    // Only the error's own message is logged, never the document's content.
    if (!(err instanceof EngineError)) console.error("LECOVA reader error:", err instanceof Error ? err.message : String(err));
    const e = err instanceof EngineError ? err : new EngineError("unreadable", "The document could not be read automatically.");
    reply({ id, ok: false, error: { code: e.code, message: e.message } }, target);
  }
}

// Web app (iframe): only messages from this same website are accepted.
window.addEventListener("message", (event) => {
  if (window.ReactNativeWebView) return handle(event.data);
  if (event.origin !== location.origin) return;
  return handle(event.data, { source: event.source, origin: event.origin });
});
// React Native WebView on Android delivers messages on document.
document.addEventListener("message", ((event: MessageEvent) => handle(event.data)) as EventListener);

reply({ id: "ready", ok: true, result: { version: 1 } });
