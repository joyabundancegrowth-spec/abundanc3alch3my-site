// A small renderer for this pack's headings, paragraphs, lists, code and pipe tables.
// Escape every content value: buyer-copyable HTML never executes supplied markup.
export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

export function renderKitMarkdown(markdown) {
  const lines = markdown.split(/\r?\n/);
  const out = [];
  const cells = (line) => line.trim().slice(1, -1).split("|").map((cell) => cell.trim());
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }
    if (line.startsWith("```")) {
      const code = [];
      i += 1;
      while (i < lines.length && !lines[i].startsWith("```")) code.push(lines[i++]);
      i += 1;
      out.push(`<pre>${escapeHtml(code.join("\n"))}</pre>`);
    } else if (line.startsWith("|") && /^\|(?:\s*:?-+:?\s*\|)+\s*$/.test(lines[i + 1] || "")) {
      const headers = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].startsWith("|")) rows.push(cells(lines[i++]));
      out.push(`<div class="table-wrap"><table><thead><tr>${headers.map((cell) => `<th scope="col">${escapeHtml(cell)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${headers.map((_, index) => `<td>${escapeHtml(row[index] || "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
    } else if (/^#{1,6} /.test(line)) {
      const level = line.indexOf(" ");
      out.push(`<h${level}>${escapeHtml(line.slice(level + 1))}</h${level}>`);
      i += 1;
    } else if (line.startsWith("- ")) {
      const items = [];
      while (i < lines.length && lines[i].startsWith("- ")) {
        const item = lines[i++].slice(2);
        items.push(item.startsWith("[ ] ") ? `<li><label><input type="checkbox"> ${escapeHtml(item.slice(4))}</label></li>` : `<li>${escapeHtml(item)}</li>`);
      }
      out.push(`<ul>${items.join("")}</ul>`);
    } else {
      const paragraph = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,6} |```|\||- )/.test(lines[i])) paragraph.push(lines[i++]);
      // A standalone pipe line is plain text, rather than a table.
      if (!paragraph.length) paragraph.push(lines[i++]);
      out.push(`<p>${paragraph.map(escapeHtml).join("<br>\n")}</p>`);
    }
  }
  return out.join("\n");
}

export function kitHtmlDocument(bundle) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>The First Offer Kit</title>
<style>body{font:16px/1.6 system-ui,sans-serif;max-width:960px;margin:2rem auto;padding:0 1rem;color:#202027}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.5 monospace;padding:1rem;background:#f6f5f1}.table-wrap{overflow-x:auto}table{width:100%;border-collapse:collapse;margin:1rem 0;font-size:13px}th,td{border:1px solid #aaa;padding:.5rem;text-align:left;vertical-align:top;min-width:5rem}h1,h2,h3{line-height:1.2;break-after:avoid}@media print{body{max-width:none;margin:0;font-size:10pt}pre{font-size:8pt;background:none;padding:0}.table-wrap{overflow:visible}table{font-size:7pt;table-layout:fixed}th,td{min-width:0;overflow-wrap:anywhere;padding:3pt}thead{display:table-header-group}tr{break-inside:avoid}}</style></head><body>
${renderKitMarkdown(bundle)}
</body></html>\n`;
}
