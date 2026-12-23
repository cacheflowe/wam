import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function readSource(relPath) {
  return readFileSync(resolve(process.cwd(), relPath), "utf8");
}

describe("stable scrollbar gutters prevent layout shift on rapid toggle clicks", () => {
  it("reserves scrollbar-gutter: stable on playground <main>, side column, and dock sheet", () => {
    const src = readSource("src/app/playground.js");
    expect(src).toMatch(
      /playground-app main,\s*playground-app \.wam-side-column\s*\{[^}]*overflow-y:\s*auto;[^}]*scrollbar-gutter:\s*stable;/,
    );
    expect(src).toMatch(
      /\.wam-dock-sheet\s*\{[^}]*overflow-y:\s*auto;[^}]*scrollbar-gutter:\s*stable;/,
    );
  });

  it("reserves scrollbar-gutter: stable on <wam-drawer> body", () => {
    const src = readSource("src/web-audio/ui/drawer.js");
    expect(src).toMatch(
      /wam-drawer \.wam-drawer-body\s*\{[^}]*overflow:\s*auto;[^}]*scrollbar-gutter:\s*stable;/,
    );
  });

  it("reserves scrollbar-gutter: stable on Preset Lab preset grid", () => {
    const src = readSource("src/app/preset-lab.js");
    expect(src).toMatch(
      /\.plab-preset-grid\s*\{[^}]*overflow-y:\s*auto;[^}]*scrollbar-gutter:\s*stable;/,
    );
  });
});
