// Optional step-video URLs for the kit page. Paste a link to set a video; empty = "Short videos are coming".
// Accepted: YouTube (watch, youtu.be, shorts, embed), Vimeo (vimeo.com/ID, player.vimeo.com/video/ID),
// or a same-site .mp4 path starting with "/first-offer-kit/". Anything else is ignored.
export const KIT_VIDEOS = {
  start: "",
  1: "",
  2: "",
  3: "",
  4: "",
  5: "",
  6: "",
  7: "",
};

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID = /^\d{6,12}$/;

export function parseVideoUrl(raw) {
  const value = String(raw || "").trim();
  if (!value) return null;
  if (/^\/first-offer-kit\/[A-Za-z0-9_\-./]+\.mp4$/.test(value) && !value.includes("..")) return { kind: "mp4", src: value };
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase().replace(/^(www|m)\./, "");
  if (host === "youtu.be") {
    const id = url.pathname.slice(1).split("/")[0];
    return YT_ID.test(id) ? { kind: "youtube", src: `https://www.youtube-nocookie.com/embed/${id}` } : null;
  }
  if (host === "youtube.com" || host === "youtube-nocookie.com") {
    let id = url.searchParams.get("v") || "";
    const parts = url.pathname.split("/").filter(Boolean);
    if (!id && (parts[0] === "shorts" || parts[0] === "embed")) id = parts[1] || "";
    return YT_ID.test(id) ? { kind: "youtube", src: `https://www.youtube-nocookie.com/embed/${id}` } : null;
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const parts = url.pathname.split("/").filter(Boolean);
    const id = parts[0] === "video" ? parts[1] : parts[0];
    return VIMEO_ID.test(id || "") ? { kind: "vimeo", src: `https://player.vimeo.com/video/${id}` } : null;
  }
  return null;
}

export function kitVideos(config = KIT_VIDEOS) {
  const out = {};
  for (const key of ["start", "1", "2", "3", "4", "5", "6", "7"]) out[key] = parseVideoUrl(config[key]);
  return out;
}
