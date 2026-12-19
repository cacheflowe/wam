import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { hasIcon, icon, iconLabel, iconNames, setIcon, setLabel } from "../src/web-audio/ui/icons.js";

const SRC_ROOT = path.resolve("src");

function walkJsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "data") continue;
      out.push(...walkJsFiles(full));
    } else if (entry.name.endsWith(".js") || entry.name.endsWith(".html")) {
      out.push(full);
    }
  }
  return out;
}

describe("SVG icon system (src/web-audio/ui/icons.js)", () => {
  it("renders valid SVG markup for every registered icon", () => {
    const names = iconNames();
    expect(names.length).toBeGreaterThan(50);
    for (const name of names) {
      expect(hasIcon(name)).toBe(true);
      const svg = icon(name);
      expect(svg).toMatch(/^<svg class="wam-icon"/);
      expect(svg).toContain('viewBox="0 0 24 24"');
      expect(svg).toContain('aria-hidden="true"');
      expect(svg.endsWith("</svg>")).toBe(true);
    }
  });

  it("escapes text in iconLabel and supports setIcon / setLabel", () => {
    const html = iconLabel("play", "<script>alert(1)</script>");
    expect(html).toContain('class="wam-icon"');
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");

    const btn = document.createElement("button");
    setIcon(btn, "save", "Save");
    expect(btn.querySelector("svg.wam-icon")).toBeTruthy();
    expect(btn.textContent.trim()).toBe("Save");

    setLabel(btn, "icon:play Start");
    expect(btn.querySelector("svg.wam-icon")).toBeTruthy();
    expect(btn.textContent.trim()).toBe("Start");

    setLabel(btn, "Plain");
    expect(btn.querySelector("svg.wam-icon")).toBeNull();
    expect(btn.textContent).toBe("Plain");
  });

  it("mounts an inline SVG inside <wam-icon>", () => {
    const el = document.createElement("wam-icon");
    el.setAttribute("name", "play");
    el.setAttribute("size", "18px");
    document.body.appendChild(el);
    const svg = el.querySelector("svg.wam-icon");
    expect(svg).toBeTruthy();
    expect(svg.getAttribute("width")).toBe("18px");
    el.remove();
  });

  it("has no pictographic emoji left on non-comment lines in src/", () => {
    // Matches Unicode emoji/dingbat/misc-symbol blocks; excludes plain text arrows and comments.
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    const offenders = [];
    for (const file of walkJsFiles(SRC_ROOT)) {
      const rel = path.relative(SRC_ROOT, file).replace(/\\/g, "/");
      const raw = fs.readFileSync(file, "utf8");
      // Strip block comments (preserving line numbers) before checking lines.
      const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ""));
      const lines = stripped.split(/\r?\n/);
      lines.forEach((line, idx) => {
        const trimmed = line.trimStart();
        if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;
        const codeOnly = line.replace(/\/\/.*$/, "");
        if (emojiRe.test(codeOnly)) offenders.push(`${rel}:${idx + 1}: ${trimmed}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it("references only registered icon names across src/", () => {
    const patterns = [
      /\bicon\(\s*["']([a-z0-9-]+)["']/g,
      /\biconLabel\(\s*["']([a-z0-9-]+)["']/g,
      /\bsetIcon\(\s*[^,]+,\s*["']([a-z0-9-]+)["']/g,
      /["']icon:([a-z0-9-]+)/g,
    ];
    const missing = [];
    for (const file of walkJsFiles(SRC_ROOT)) {
      const rel = path.relative(SRC_ROOT, file).replace(/\\/g, "/");
      const content = fs.readFileSync(file, "utf8");
      for (const re of patterns) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(content)) !== null) {
          const name = m[1];
          if (!hasIcon(name)) missing.push(`${rel}: "${name}"`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
