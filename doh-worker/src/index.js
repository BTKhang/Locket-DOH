/**
 * Locket Gold — DoH Server (Cloudflare Worker)
 * ------------------------------------------------------------------
 * Nhiệm vụ:
 *   1. Nhận truy vấn DNS-over-HTTPS từ iPhone (dạng wire-format RFC 8484)
 *   2. Nếu tên miền nằm trong SINKHOLE_HOSTS  -> trả về IP của proxy MITM
 *   3. Còn lại                              -> forward lên Cloudflare 1.1.1.1
 *   4. Ghi nhớ IP của client theo token để proxy biết user nào đang online
 *
 * Endpoint:
 *   GET|POST /<token>/dns-query    -> DoH (token dùng để định danh user)
 *   POST     /api/register         -> tạo token cho user
 *   GET      /api/ua?ip=           -> proxy hỏi "IP này thuộc user nào" (cần secret)
 *   GET      /api/ca               -> trả về Root CA (base64 DER) để nhúng vào profile
 */

const DNS_UPSTREAM = "https://cloudflare-dns.com/dns-query";
const TTL = 60;
const dec = new TextDecoder();

/* ----------------------------- tiện ích DNS ----------------------------- */

function b64urlDecode(str) {
  let s = str.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(chunks) {
  let len = 0;
  for (const c of chunks) len += c.length;
  const out = new Uint8Array(len);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

function parseQuestion(buf) {
  if (buf.length < 12) return null;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const id = dv.getUint16(0);
  let off = 12;
  const labels = [];
  while (off < buf.length) {
    const len = buf[off];
    if (len === 0) { off += 1; break; }
    if ((len & 0xc0) === 0xc0) { off += 2; break; }
    labels.push(dec.decode(buf.subarray(off + 1, off + 1 + len)));
    off += 1 + len;
  }
  if (off + 4 > buf.length) return null;
  const qtype = dv.getUint16(off);
  const qclass = dv.getUint16(off + 2);
  return { id, name: labels.join(".").toLowerCase(), qtype, qclass, end: off + 4 };
}

function buildResponse(query, q, answers) {
  const header = new Uint8Array(12);
  const dv = new DataView(header.buffer);
  dv.setUint16(0, q.id);
  dv.setUint16(2, 0x8180);          // QR=1 RD=1 RA=1 RCODE=NOERROR
  dv.setUint16(4, 1);               // QDCOUNT
  dv.setUint16(6, answers.length);  // ANCOUNT
  dv.setUint16(8, 0);
  dv.setUint16(10, 0);

  const parts = [header, query.subarray(12, q.end)];
  for (const a of answers) {
    const b = new Uint8Array(12 + a.rdata.length);
    const v = new DataView(b.buffer);
    v.setUint16(0, 0xc00c);         // pointer tới QNAME
    v.setUint16(2, a.type);
    v.setUint16(4, 1);              // class IN
    v.setUint32(6, TTL);
    v.setUint16(10, a.rdata.length);
    b.set(a.rdata, 12);
    parts.push(b);
  }
  return concat(parts);
}

function ipv4ToBytes(ip) {
  const p = String(ip).trim().split(".").map(Number);
  if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) {
    throw new Error("PROXY_IP không hợp lệ: " + ip);
  }
  return new Uint8Array(p);
}

function matchHost(name, patterns) {
  for (const pat of patterns) {
    if (!pat) continue;
    if (pat.startsWith("*.")) {
      const base = pat.slice(2);
      if (name === base || name.endsWith("." + base)) return true;
    } else if (name === pat || name.endsWith("." + pat)) {
      return true;
    }
  }
  return false;
}

function dnsHeaders() {
  return {
    "content-type": "application/dns-message",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
  };
}

/* ------------------------------ DoH handler ----------------------------- */

async function handleDoh(request, env, token, ctx, clientIp) {
  let raw;
  if (request.method === "GET") {
    const d = new URL(request.url).searchParams.get("dns");
    if (!d) return new Response("missing dns param", { status: 400 });
    raw = b64urlDecode(d);
  } else if (request.method === "POST") {
    raw = new Uint8Array(await request.arrayBuffer());
  } else {
    return new Response("method not allowed", { status: 405 });
  }

  const q = parseQuestion(raw);
  if (!q) return new Response("bad dns query", { status: 400 });

  if (token && env.LG_KV) {
    ctx.waitUntil(
      env.LG_KV.put("ip:" + clientIp, token, { expirationTtl: 1800 }).catch(() => {})
    );
  }

  const patterns = String(env.SINKHOLE_HOSTS || "")
    .split(",").map(s => s.trim().toLowerCase()).filter(Boolean);

  if (matchHost(q.name, patterns)) {
    let answers = [];
    if (q.qtype === 1) {                    // A
      answers = [{ type: 1, rdata: ipv4ToBytes(env.PROXY_IP) }];
    }
    // AAAA / HTTPS / SVCB -> NODATA để iOS không vòng qua IPv6
    return new Response(buildResponse(raw, q, answers), { headers: dnsHeaders() });
  }

  try {
    const upstream = await fetch(DNS_UPSTREAM, {
      method: "POST",
      headers: {
        "content-type": "application/dns-message",
        accept: "application/dns-message",
      },
      body: raw,
    });
    const out = new Uint8Array(await upstream.arrayBuffer());
    return new Response(out, { headers: dnsHeaders() });
  } catch (e) {
    return new Response(buildResponse(raw, q, []), { headers: dnsHeaders() });
  }
}

/* -------------------------------- router -------------------------------- */

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type,x-auth",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "cache-control": "no-store",
    },
  });
}

function randomToken(bytes = 12) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map(b => b.toString(16).padStart(2, "0")).join("");
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);
    const clientIp = request.headers.get("CF-Connecting-IP") || "0.0.0.0";

    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "content-type,x-auth",
          "access-control-allow-methods": "GET,POST,OPTIONS",
        },
      });
    }

    /* ---------- API ---------- */
    if (parts[0] === "api") {
      // POST /api/register  { username, date, version }
      if (parts[1] === "register" && request.method === "POST") {
        let body;
        try { body = await request.json(); } catch { return json({ ok: false, error: "bad json" }, 400); }
        const username = String(body.username || "").trim().slice(0, 64);
        if (!username) return json({ ok: false, error: "username rỗng" }, 400);

        const date = body.date && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
          ? body.date : "2022-03-01";
        const version = String(body.version || env.DEFAULT_APP_VERSION || "9692").slice(0, 16);
        const token = randomToken();

        await env.LG_KV.put("token:" + token, JSON.stringify({
          username, date, version, created: Date.now(),
        }), { expirationTtl: 60 * 60 * 24 * 365 });

        return json({
          ok: true,
          token,
          username,
          date,
          version,
          dohUrl: `${url.origin}/${token}/dns-query`,
        });
      }

      // GET /api/ua?ip=1.2.3.4   (proxy gọi, cần secret)
      if (parts[1] === "ua" && request.method === "GET") {
        const auth = request.headers.get("x-auth") || "";
        if (!env.PROXY_SECRET || auth !== env.PROXY_SECRET) {
          return json({ ok: false, error: "forbidden" }, 403);
        }
        const ip = url.searchParams.get("ip") || "";
        const token = ip ? await env.LG_KV.get("ip:" + ip) : null;
        if (!token) return json({ ok: false, error: "no mapping" }, 404);
        const rawUser = await env.LG_KV.get("token:" + token);
        if (!rawUser) return json({ ok: false, error: "no user" }, 404);
        let user;
        try { user = JSON.parse(rawUser); } catch { return json({ ok: false, error: "bad user" }, 500); }
        return json({ ok: true, token, ...user });
      }

      // GET /api/ca
      if (parts[1] === "ca" && request.method === "GET") {
        return json({
          ok: true,
          base64: (env.CA_BASE64 || "").replace(/\s+/g, ""),
          filename: "rootCA.cer",
        });
      }

      return json({ ok: false, error: "not found" }, 404);
    }

    /* ---------- DoH ---------- */
    const isDoh = parts.length >= 1 && parts[parts.length - 1] === "dns-query";
    if (isDoh) {
      const token = parts.length >= 2 ? parts[0] : "";
      return handleDoh(request, env, token, ctx, clientIp);
    }

    return json({
      ok: true,
      service: "locket-gold-doh",
      hint: "GET /api/ca · POST /api/register · /<token>/dns-query",
    });
  },
};
