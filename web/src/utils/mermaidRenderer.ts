type MermaidApi = typeof import("mermaid")["default"];

let mermaidLoader: Promise<MermaidApi> | null = null;
let renderQueue: Promise<void> = Promise.resolve();
let renderSeq = 0;

function loadMermaid(): Promise<MermaidApi> {
  if (!mermaidLoader) {
    mermaidLoader = import("mermaid").then((mod) => mod.default);
  }
  return mermaidLoader;
}

export function getDocumentThemeSignature(): string {
  if (typeof document === "undefined") return "light:skylight";
  const root = document.documentElement;
  const theme = root.getAttribute("data-theme") === "dark" ? "dark" : "light";
  const style = root.getAttribute("data-style") || "skylight";
  return `${theme}:${style}`;
}

export function subscribeDocumentThemeChange(onChange: (signature: string) => void): () => void {
  if (typeof document === "undefined" || typeof MutationObserver === "undefined") {
    return () => {};
  }
  let current = getDocumentThemeSignature();
  const observer = new MutationObserver(() => {
    const next = getDocumentThemeSignature();
    if (next !== current) {
      current = next;
      onChange(next);
    }
  });
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "data-style"],
  });
  return () => observer.disconnect();
}

let colorCanvas: HTMLCanvasElement | null = null;

function resolveCssColorToHex(cssExpr: string, backdropHex: string, fallbackHex: string): string {
  if (typeof document === "undefined") return fallbackHex;
  const trimmed = cssExpr.trim();
  if (!trimmed) return fallbackHex;
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed;

  try {
    if (!colorCanvas) {
      colorCanvas = document.createElement("canvas");
      colorCanvas.width = 1;
      colorCanvas.height = 1;
    }
    const ctx = colorCanvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return fallbackHex;

    // Resolve var(...) / oklch(...) / color-mix(...) via CSS engine when needed
    let resolved = trimmed;
    if (trimmed.includes("var(") || trimmed.includes("color-mix(")) {
      const probe = document.createElement("span");
      probe.style.position = "fixed";
      probe.style.visibility = "hidden";
      probe.style.pointerEvents = "none";
      probe.style.color = trimmed;
      document.documentElement.appendChild(probe);
      resolved = getComputedStyle(probe).color || trimmed;
      probe.remove();
    }

    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = backdropHex;
    ctx.fillRect(0, 0, 1, 1);
    ctx.fillStyle = resolved;
    ctx.fillRect(0, 0, 1, 1);
    const data = ctx.getImageData(0, 0, 1, 1).data;
    const toHex = (n: number) => n.toString(16).padStart(2, "0");
    return `#${toHex(data[0])}${toHex(data[1])}${toHex(data[2])}`;
  } catch {
    return fallbackHex;
  }
}

function readMermaidThemeConfig() {
  const isDark =
    typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "dark";

  const defaults = isDark
    ? {
        surface: "#1C1C1E",
        card: "#242426",
        subtle: "#2C2C2E",
        text: "#F2F2F7",
        text2: "#AEAEB2",
        border: "#3A3A3C",
        accent: "#286DF2",
        accentSoft: "#213252",
        accentBorder: "#64B5FF",
      }
    : {
        surface: "#FDFEFF",
        card: "#F8FAFD",
        subtle: "#EEF2F7",
        text: "#1F2937",
        text2: "#4B5563",
        border: "#CBD5E1",
        accent: "#2563EB",
        accentSoft: "#EAF2FF",
        accentBorder: "#60A5FA",
      };

  const readToken = (name: string, backdrop: string, fallback: string) => {
    if (typeof document === "undefined") return fallback;
    const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return resolveCssColorToHex(raw, backdrop, fallback);
  };

  const surface = readToken("--w-surface", defaults.surface, defaults.surface);
  const card = readToken("--w-card", surface, defaults.card);
  const subtle = readToken("--w-subtle", surface, defaults.subtle);
  const text = readToken("--w-text", surface, defaults.text);
  const text2 = readToken("--w-text-2", surface, defaults.text2);
  const border = readToken("--w-border-strong", surface, defaults.border);
  const accent = readToken("--w-accent", surface, defaults.accent);
  const accentSoft = readToken("--w-accent-soft", surface, defaults.accentSoft);
  const accentBorder = readToken("--w-accent-border", surface, defaults.accentBorder);
  const fontFamily =
    typeof document !== "undefined"
      ? getComputedStyle(document.documentElement).getPropertyValue("--w-font-sans").trim() ||
        '"Inter", "Segoe UI", "Microsoft YaHei UI", sans-serif'
      : '"Inter", "Segoe UI", "Microsoft YaHei UI", sans-serif';

  return {
    darkMode: isDark,
    theme: "base" as const,
    fontFamily,
    themeVariables: {
      darkMode: isDark,
      background: surface,
      fontFamily,
      fontSize: "13px",
      primaryColor: isDark ? card : accentSoft,
      primaryTextColor: text,
      primaryBorderColor: isDark ? accentBorder : accent,
      secondaryColor: subtle,
      secondaryTextColor: text,
      secondaryBorderColor: border,
      tertiaryColor: card,
      tertiaryTextColor: text,
      tertiaryBorderColor: border,
      mainBkg: isDark ? card : surface,
      nodeBkg: isDark ? card : accentSoft,
      nodeBorder: isDark ? accentBorder : accent,
      nodeTextColor: text,
      lineColor: text2,
      textColor: text,
      clusterBkg: subtle,
      clusterBorder: border,
      titleColor: text,
      edgeLabelBackground: surface,
      actorBkg: isDark ? card : accentSoft,
      actorBorder: isDark ? accentBorder : accent,
      actorTextColor: text,
      actorLineColor: border,
      signalColor: text,
      signalTextColor: text,
      labelBoxBkgColor: subtle,
      labelBoxBorderColor: border,
      labelTextColor: text,
      loopTextColor: text,
      noteBkgColor: accentSoft,
      noteTextColor: text,
      noteBorderColor: accentBorder,
      sectionBkgColor: subtle,
      altSectionBkgColor: card,
      gridColor: border,
    },
  };
}

function cleanupMermaidTempNodes(renderId: string) {
  if (typeof document === "undefined") return;
  const temp = document.getElementById(`d${renderId}`);
  if (temp) temp.remove();
  const stray = document.getElementById(renderId);
  if (stray && stray.parentElement === document.body) {
    stray.remove();
  }
}

export function formatMermaidError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "语法解析失败");
  const firstMeaningful = raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !line.startsWith("at "));
  const clean = (firstMeaningful || raw).trim();
  return clean.length > 220 ? `${clean.slice(0, 217)}…` : clean;
}

export interface MermaidRenderOutput {
  svg: string;
}

export interface CssStyleDeclarationItem {
  property: string;
  value: string;
  important: boolean;
}

/**
 * Parse an inline CSS style attribute into individual declarations without
 * splitting semicolons inside quoted strings or parenthesized expressions
 * (such as font-family lists or CSS relative color syntax `color(from ...)`).
 */
export function parseCssDeclarations(styleText: string): CssStyleDeclarationItem[] {
  const declarations: CssStyleDeclarationItem[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let parenDepth = 0;

  const flush = () => {
    const trimmed = current.trim();
    current = "";
    if (!trimmed) return;
    const colonIndex = trimmed.indexOf(":");
    if (colonIndex <= 0) return;
    const property = trimmed.slice(0, colonIndex).trim();
    let value = trimmed.slice(colonIndex + 1).trim();
    if (!property || !value) return;
    let important = false;
    if (/\s*!important$/i.test(value)) {
      important = true;
      value = value.replace(/\s*!important$/i, "").trim();
    }
    if (!value) return;
    declarations.push({ property, value, important });
  };

  for (let i = 0; i < styleText.length; i += 1) {
    const ch = styleText[i];
    if (quote) {
      current += ch;
      if (ch === "\\" && i + 1 < styleText.length) {
        current += styleText[i + 1];
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
      current += ch;
      continue;
    }
    if (ch === ")") {
      if (parenDepth > 0) parenDepth -= 1;
      current += ch;
      continue;
    }
    if (ch === ";" && parenDepth === 0) {
      flush();
      continue;
    }
    current += ch;
  }
  flush();
  return declarations;
}

function suffixSvgIds(svgRoot: Element, idSuffix: string) {
  const cleanSuffix = idSuffix.trim();
  if (!cleanSuffix) return;
  const idMap = new Map<string, string>();
  const elements = [svgRoot, ...Array.from(svgRoot.querySelectorAll("*"))];

  for (const el of elements) {
    const id = el.getAttribute("id");
    if (id) {
      const nextId = `${id}-${cleanSuffix}`;
      idMap.set(id, nextId);
      el.setAttribute("id", nextId);
    }
  }
  if (idMap.size === 0) return;

  const rewriteUrlRefs = (raw: string) =>
    raw.replace(/url\(\s*(['"]?)#([^)'"]+)\1\s*\)/g, (full, quoteChar: string, targetId: string) => {
      const mapped = idMap.get(targetId);
      return mapped ? `url(${quoteChar}#${mapped}${quoteChar})` : full;
    });

  for (const el of elements) {
    if (el.tagName.toLowerCase() === "style" && el.textContent) {
      let nextCss = el.textContent;
      for (const [oldId, nextId] of idMap) {
        const escaped = oldId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        nextCss = nextCss.replace(new RegExp(`#${escaped}(?![A-Za-z0-9_-])`, "g"), `#${nextId}`);
      }
      if (nextCss !== el.textContent) el.textContent = nextCss;
      continue;
    }
    for (const attr of Array.from(el.attributes)) {
      if (attr.name === "id") continue;
      if ((attr.name === "href" || attr.name === "xlink:href") && attr.value.startsWith("#")) {
        const mapped = idMap.get(attr.value.slice(1));
        if (mapped) el.setAttribute(attr.name, `#${mapped}`);
        continue;
      }
      if (attr.value.includes("url(")) {
        const nextVal = rewriteUrlRefs(attr.value);
        if (nextVal !== attr.value) el.setAttribute(attr.name, nextVal);
      }
    }
  }
}

/**
 * Mount a Mermaid-generated SVG into a container element while transferring
 * inline `style="..."` attributes through CSSOM (`style.setProperty`).
 * This avoids CSP `style-src` inline-attribute blocks when Tauri injects a
 * nonce into `style-src` for static `<style>` tags in `index.html`.
 */
export function mountMermaidSvg(container: HTMLElement, svgMarkup: string, idSuffix?: string): boolean {
  container.replaceChildren();
  const trimmed = svgMarkup.trim();
  if (!trimmed || typeof DOMParser === "undefined") return false;

  const parsed = new DOMParser().parseFromString(trimmed, "image/svg+xml");
  const root = parsed.documentElement;
  if (!root || root.tagName.toLowerCase() !== "svg" || parsed.querySelector("parsererror")) {
    return false;
  }

  if (idSuffix) {
    suffixSvgIds(root, idSuffix);
  }

  // Strip raw `style` attributes before adopting into the live document so CSP
  // never sees an inline style attribute during insertion, then hydrate via CSSOM.
  const styledTargets: Array<{ el: Element; declarations: CssStyleDeclarationItem[] }> = [];
  const allStyled = root.hasAttribute("style")
    ? [root, ...Array.from(root.querySelectorAll("[style]"))]
    : Array.from(root.querySelectorAll("[style]"));

  for (const el of allStyled) {
    const rawStyle = el.getAttribute("style") ?? "";
    el.removeAttribute("style");
    const declarations = parseCssDeclarations(rawStyle);
    if (declarations.length > 0) {
      styledTargets.push({ el, declarations });
    }
  }

  const adopted = container.ownerDocument.adoptNode(root);
  container.appendChild(adopted);

  for (const { el, declarations } of styledTargets) {
    const inlineStyle = (el as Element & Partial<ElementCSSInlineStyle>).style;
    if (!inlineStyle) continue;
    for (const { property, value, important } of declarations) {
      inlineStyle.setProperty(property, value, important ? "important" : "");
    }
  }

  return true;
}

export function renderMermaidDiagram(source: string): Promise<MermaidRenderOutput> {
  const code = source.trim();
  if (!code) {
    return Promise.resolve({ svg: "" });
  }

  const job = renderQueue.then(async () => {
    const mermaid = await loadMermaid();
    const themeConfig = readMermaidThemeConfig();
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      ...themeConfig,
    });

    const renderId = `dw-mermaid-${++renderSeq}`;
    try {
      const result = await mermaid.render(renderId, code);
      cleanupMermaidTempNodes(renderId);
      return { svg: result.svg };
    } catch (err) {
      cleanupMermaidTempNodes(renderId);
      throw err;
    }
  });

  renderQueue = job.then(
    () => undefined,
    () => undefined,
  );
  return job;
}
