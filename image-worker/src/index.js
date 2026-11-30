/**
 * Locket Gold — AI Photo Filter (Cloudflare Workers AI)
 * ------------------------------------------------------------------
 * Nhận ảnh từ web, chạy img2img theo "khung mẫu" (preset), trả PNG.
 *
 * Endpoint:
 *   GET  /frames   -> danh sách preset
 *   POST /edit     -> multipart/form-data: image, frame, prompt?, strength?
 *   GET  /health
 */

const FRAMES = {
  golden: {
    id: "golden",
    name: "Golden Hour",
    desc: "Nắng vàng điện ảnh, grain nhẹ",
    prompt:
      "warm golden hour sunlight, cinematic film grain, soft glow, rich amber and honey tones, professional portrait photography",
    negative: "flat lighting, dull colors, blurry, low quality, distorted face",
    strength: 0.45,
    accent: "#f5b942",
  },
  neon: {
    id: "neon",
    name: "Neon Night",
    desc: "Đèn neon tím–xanh, tương phản mạnh",
    prompt:
      "cyberpunk neon lighting, magenta and cyan rim light, vivid contrast, night city atmosphere, sharp details",
    negative: "daylight, washed out, flat, blurry, low quality",
    strength: 0.55,
    accent: "#b445f0",
  },
  retro: {
    id: "retro",
    name: "Retro 90s",
    desc: "Film cũ, màu bạc, hạt phim",
    prompt:
      "vintage 1990s 35mm film photograph, slightly faded colors, visible grain, warm highlights, analog camera look",
    negative: "digital sharp, oversaturated, modern look, low quality",
    strength: 0.5,
    accent: "#e07a5f",
  },
  anime: {
    id: "anime",
    name: "Anime",
    desc: "Phong cách minh hoạ anime",
    prompt:
      "anime illustration style, clean line art, vibrant colors, soft cel shading, detailed background, high quality",
    negative: "photorealistic, blurry, messy lines, distorted anatomy",
    strength: 0.65,
    accent: "#5fa8f0",
  },
  film: {
    id: "film",
    name: "Kodak Film",
    desc: "Tông phim Kodak, da mịn",
    prompt:
      "kodak portra 400 film photograph, natural skin tones, soft shadows, gentle grain, professional portrait",
    negative: "harsh contrast, digital noise, overexposed, low quality",
    strength: 0.4,
    accent: "#d9a06b",
  },
  dreamy: {
    id: "dreamy",
    name: "Dreamy Bokeh",
    desc: "Xoá phông mơ, ánh sáng tản",
    prompt:
      "shallow depth of field, creamy bokeh, dreamy soft focus, pastel light leaks, ethereal atmosphere",
    negative: "sharp background, harsh light, noisy, low quality",
    strength: 0.45,
    accent: "#e8b8d0",
  },
};

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type",
  "access-control-allow-methods": "GET,POST,OPTIONS",
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...CORS, "cache-control": "no-store" },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });

    if (url.pathname === "/health") return json({ ok: true, frames: Object.keys(FRAMES).length });

    if (url.pathname === "/frames") {
      return json({
        ok: true,
        frames: Object.values(FRAMES).map(({ prompt, negative, ...rest }) => rest),
      });
    }

    if (url.pathname === "/edit" && request.method === "POST") {
      let form;
      try {
        form = await request.formData();
      } catch {
        return json({ ok: false, error: "body phải là multipart/form-data" }, 400);
      }

      const file = form.get("image");
      if (!file || typeof file === "string") return json({ ok: false, error: "thiếu field image" }, 400);

      const buf = new Uint8Array(await file.arrayBuffer());
      if (buf.length > 4 * 1024 * 1024) return json({ ok: false, error: "ảnh tối đa 4MB" }, 413);

      const frameId = String(form.get("frame") || "golden");
      const frame = FRAMES[frameId] || FRAMES.golden;

      const extra = String(form.get("prompt") || "").slice(0, 300);
      const prompt = extra ? `${frame.prompt}, ${extra}` : frame.prompt;

      const strength = Math.min(
        0.85,
        Math.max(0.2, Number(form.get("strength")) || frame.strength)
      );

      try {
        const out = await env.AI.run("@cf/runwayml/stable-diffusion-v1-5-img2img", {
          prompt,
          negative_prompt: frame.negative,
          image: Array.from(buf),
          strength,
          guidance: 7.5,
          num_steps: 20,
        });

        return new Response(out, {
          headers: {
            "content-type": "image/png",
            "x-frame": frame.id,
            ...CORS,
            "cache-control": "no-store",
          },
        });
      } catch (e) {
        return json({ ok: false, error: "AI engine lỗi", detail: String(e).slice(0, 200) }, 500);
      }
    }

    return json({ ok: true, service: "locket-gold-image", endpoints: ["/frames", "/edit"] });
  },
};
