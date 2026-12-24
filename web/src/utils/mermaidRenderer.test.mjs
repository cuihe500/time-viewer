import test from "node:test";
import assert from "node:assert/strict";
import { parseCssDeclarations } from "./mermaidRenderer.ts";

test("parseCssDeclarations preserves Mermaid 13 custom properties, quoted fonts, and nested color(from ...)", () => {
  const sample = [
    "max-width:541px",
    '--_ff:var(--mermaid-fontFamily,"Inter", "Segoe UI", "Microsoft YaHei UI", sans-serif)',
    "--_mb:var(--mermaid-mainBkg,#fdfbf7)",
    "--_fel:var(--mermaid-flowchartEdgeLabelColor,color(from color(from var(--_feb) srgb-linear clamp(0,((0.2126*r + 0.7152*g + 0.0722*b) - 0.175)*1e9,1) 0 0 / 1) srgb calc(1 + -1*r) 0 0))",
    "stroke-width: 2px !important",
  ].join(";");

  const parsed = parseCssDeclarations(sample);
  assert.equal(parsed.length, 5);
  assert.deepEqual(parsed[0], { property: "max-width", value: "541px", important: false });
  assert.deepEqual(parsed[1], {
    property: "--_ff",
    value: 'var(--mermaid-fontFamily,"Inter", "Segoe UI", "Microsoft YaHei UI", sans-serif)',
    important: false,
  });
  assert.deepEqual(parsed[2], {
    property: "--_mb",
    value: "var(--mermaid-mainBkg,#fdfbf7)",
    important: false,
  });
  assert.equal(parsed[3].property, "--_fel");
  assert.ok(parsed[3].value.includes("color(from color(from var(--_feb)"));
  assert.equal(parsed[3].important, false);
  assert.deepEqual(parsed[4], { property: "stroke-width", value: "2px", important: true });
});

test("parseCssDeclarations ignores semicolons inside quotes or parentheses and skips malformed entries", () => {
  const parsed = parseCssDeclarations(
    'content: "a;b:c"; --_url: url("data:image/svg+xml;utf8,<svg/>"); invalid; :empty; color: #123456;',
  );
  assert.deepEqual(parsed, [
    { property: "content", value: '"a;b:c"', important: false },
    { property: "--_url", value: 'url("data:image/svg+xml;utf8,<svg/>")', important: false },
    { property: "color", value: "#123456", important: false },
  ]);
});
