import assert from "node:assert/strict";
import test from "node:test";
import {
  applyMarkdownSnippet,
  continueMarkdownListOnEnter,
  extractMarkdownHeadings,
  filterCodeLanguages,
  formatTaskNoteMultilinePreview,
  formatTaskNotePreview,
  getNoteContentStats,
  getNoteDisplayTitle,
  getNoteExcerpt,
  hasRichHtmlFormatting,
  indentMarkdownLines,
  isMermaidLanguage,
  looksLikeMarkdownPaste,
  matchCodeFenceTrigger,
  normalizeCodeLanguage,
  parseInlineMarkdown,
  parseMarkdownBlocks,
  shouldTreatPasteAsMarkdown,
  toggleMarkdownChecklistLine,
} from "./markdownNote.ts";

test("parseInlineMarkdown handles links, trailing punctuation, code, bold, and italic", () => {
  const tokens = parseInlineMarkdown(
    "查看 [文档](https://example.com/a) 和 https://dayweave.dev/path，以及 **重点** 与 `npm test`",
  );
  const links = tokens.filter((t) => t.type === "link");
  assert.equal(links.length, 2);
  assert.deepEqual(links[0], { type: "link", label: "文档", url: "https://example.com/a" });
  assert.deepEqual(links[1], { type: "link", label: "https://dayweave.dev/path", url: "https://dayweave.dev/path" });
  assert.ok(tokens.some((t) => t.type === "strong" && t.text === "重点"));
  assert.ok(tokens.some((t) => t.type === "code" && t.text === "npm test"));
});

test("parseMarkdownBlocks parses headings, checklists, lists, quotes, and fenced code", () => {
  const md = [
    "## 会议结论",
    "- [ ] 第一项",
    "- [x] 第二项",
    "> 重要提醒",
    "```ts",
    "const x = 1;",
    "```",
  ].join("\n");
  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks[0].type, "heading");
  assert.equal(blocks[1].type, "checklist");
  if (blocks[1].type === "checklist") {
    assert.equal(blocks[1].items.length, 2);
    assert.equal(blocks[1].items[0].done, false);
    assert.equal(blocks[1].items[0].lineIndex, 1);
    assert.equal(blocks[1].items[1].done, true);
    assert.equal(blocks[1].items[1].lineIndex, 2);
  }
  assert.equal(blocks[2].type, "blockquote");
  assert.equal(blocks[3].type, "code");
  if (blocks[3].type === "code") {
    assert.equal(blocks[3].lang, "ts");
    assert.equal(blocks[3].code, "const x = 1;");
  }
});

test("toggleMarkdownChecklistLine flips only the target checklist line", () => {
  const source = "- [ ] A\n- [x] B\n普通行";
  const flipped1 = toggleMarkdownChecklistLine(source, 0);
  assert.equal(flipped1, "- [x] A\n- [x] B\n普通行");
  const flipped2 = toggleMarkdownChecklistLine(flipped1, 1);
  assert.equal(flipped2, "- [x] A\n- [ ] B\n普通行");
});

test("applyMarkdownSnippet inserts snippets cleanly", () => {
  const res = applyMarkdownSnippet("第一行", 3, 3, "check");
  assert.equal(res.value, "第一行\n- [ ] 待办事项");
  const bold = applyMarkdownSnippet("hello world", 6, 11, "bold");
  assert.equal(bold.value, "hello **world**");
});

test("getNoteDisplayTitle and getNoteExcerpt handle untitled notes and markdown syntax", () => {
  assert.equal(getNoteDisplayTitle({ title: "", content: "## 今日复盘\n- [ ] 完成测试" }), "今日复盘");
  assert.equal(getNoteDisplayTitle({ title: "  自定义  ", content: "正文" }), "自定义");
  assert.equal(getNoteDisplayTitle({ title: "", content: "   " }), "未命名便签");
  assert.equal(getNoteExcerpt("## 标题\n- [ ] 核对 **发布**、~~旧项~~、==重点== 与 `git status`"), "标题 核对 发布、旧项、重点 与 git status");
  assert.equal(getNoteExcerpt(""), "暂无内容");
});

test("formatTaskNotePreview strips markdown source syntax while preserving readable text", () => {
  const docNote = [
    "[前端整理接口文档](https://doc.weixin.qq.com/doc/w3_AakAyg?scode=ANoAmwdSAA0EPJpvjIAakAygYCAEQ)",
    "",
    "[产品需求文档](https://doc.weixin.qq.com/doc/w3_def)",
    "",
    "修改事项：",
    "- [ ] 核对 **字典映射** 与 `API` 字段",
    "  - [x] 更新 ~~旧枚举~~ 为 ==新枚举==",
  ].join("\n");
  assert.equal(
    formatTaskNotePreview(docNote),
    "前端整理接口文档 产品需求文档 修改事项： 核对 字典映射 与 API 字段 更新 旧枚举 为 新枚举",
  );
  assert.equal(
    formatTaskNoteMultilinePreview(docNote),
    [
      "前端整理接口文档",
      "产品需求文档",
      "修改事项：",
      "核对 字典映射 与 API 字段",
      "更新 旧枚举 为 新枚举",
    ].join("\n"),
  );

  // Bare URLs, underscores in identifiers, generics, math, and non-link annotations stay intact
  assert.equal(
    formatTaskNotePreview("https://doc.weixin.qq.com/sheet/e3_AdIAyg_test?scode=a==b=="),
    "https://doc.weixin.qq.com/sheet/e3_AdIAyg_test?scode=a==b==",
  );
  assert.equal(
    formatTaskNotePreview("user_id 和 company_id 映射到 List<User>，2 * 3 = 6，a || b"),
    "user_id 和 company_id 映射到 List<User>，2 * 3 = 6，a || b",
  );
  assert.equal(
    formatTaskNotePreview("[前端](待联调) [日期](12/24) [进度](1/3)"),
    "[前端](待联调) [日期](12/24) [进度](1/3)",
  );

  // Ordered lists remain numbered in task note previews
  assert.equal(
    formatTaskNotePreview("1. 江苏原定16号提供接口，现已延期\n2. 与董老师确认"),
    "1. 江苏原定16号提供接口，现已延期 2. 与董老师确认",
  );

  // Complex links, images, autolinks, reference links, inline code, escapes
  assert.equal(
    formatTaskNotePreview(
      "[维基](https://en.wikipedia.org/wiki/Foo_(bar))、[文档](https://example.com \"说明\")、[联系](mailto:hi@example.com)、[**加粗链接**](https://example.com)、<https://a.com/x_y>、<mailto:dev@example.com>",
    ),
    "维基、文档、联系、加粗链接、https://a.com/x_y、dev@example.com",
  );
  assert.equal(
    formatTaskNotePreview("![架构图](https://example.com/a.png) ![](https://example.com/b.png) [![徽章](https://img.example.com/c.png)](https://example.com)"),
    "架构图 [图片] 徽章",
  );
  assert.equal(
    formatTaskNotePreview("[参考文档][ref]\n\n[ref]: https://example.com/spec"),
    "参考文档",
  );
  assert.equal(
    formatTaskNotePreview("命令 `[doc](https://example.com)` 与 ``a `b` c`` 及 1\\. 项 \\*星号\\*"),
    "命令 [doc](https://example.com) 与 a `b` c 及 1. 项 *星号*",
  );

  // Tables, quotes, code fences, Mermaid diagrams, and empty/divider-only inputs
  assert.equal(
    formatTaskNotePreview("| 字段 | 说明 |\n| --- | --- |\n| user_id | 用户ID |"),
    "字段 说明 user_id 用户ID",
  );
  assert.equal(
    formatTaskNotePreview("> ## 结论\n> ```mermaid\n> flowchart LR\n> A-->B\n> ```\n```ts\nconst n = 1;\n```"),
    "结论 [Mermaid 图表] [代码片段]",
  );
  assert.equal(formatTaskNotePreview("---\n   "), "");
  assert.equal(formatTaskNoteMultilinePreview(""), "");

  // Plain text with mixed CRLF/LF preserves line endings byte-for-byte in multiline preview
  const mixedPlain = "会议记录：\r\n待确认事项\n完成：这行仍属于备注\n附件索引";
  assert.equal(formatTaskNoteMultilinePreview(mixedPlain), mixedPlain);
  assert.equal(
    formatTaskNotePreview(mixedPlain),
    "会议记录： 待确认事项 完成：这行仍属于备注 附件索引",
  );
});

test("extractMarkdownHeadings extracts H1-H4 while ignoring fenced code blocks", () => {
  const md = [
    "# 一级章节",
    "```bash",
    "# 这只是注释",
    "```",
    "## **加粗** 小节",
    "### 子项 [链接](https://example.com)",
  ].join("\n");
  const headings = extractMarkdownHeadings(md);
  assert.deepEqual(headings, [
    { index: 0, level: 1, text: "一级章节", lineIndex: 0 },
    { index: 1, level: 2, text: "加粗 小节", lineIndex: 4 },
    { index: 2, level: 3, text: "子项 链接", lineIndex: 5 },
  ]);
});

test("getNoteContentStats counts chars, words, and checklist completion outside code blocks", () => {
  const md = [
    "# 周报",
    "- [x] 完成编辑器",
    "- [ ] 补充测试",
    "```md",
    "- [ ] 代码里的清单不计入",
    "```",
  ].join("\n");
  const stats = getNoteContentStats(md);
  assert.equal(stats.tasksTotal, 2);
  assert.equal(stats.tasksDone, 1);
  assert.ok(stats.chars > 0);
  assert.equal(getNoteContentStats("   ").chars, 0);
});

test("continueMarkdownListOnEnter continues and exits checklists, lists, ordered lists, and quotes", () => {
  const ul = continueMarkdownListOnEnter("- 第一条", 5, 5);
  assert.equal(ul?.value, "- 第一条\n- ");

  const ulEmpty = continueMarkdownListOnEnter("- ", 2, 2);
  assert.equal(ulEmpty?.value, "");

  const check = continueMarkdownListOnEnter("- [x] 已做完", 10, 10);
  assert.equal(check?.value, "- [x] 已做完\n- [ ] ");

  const ol = continueMarkdownListOnEnter("2. 第二步", 6, 6);
  assert.equal(ol?.value, "2. 第二步\n3. ");

  const quote = continueMarkdownListOnEnter("> 摘录", 4, 4);
  assert.equal(quote?.value, "> 摘录\n> ");
});

test("indentMarkdownLines indents and outdents selected lines cleanly", () => {
  const indented = indentMarkdownLines("- A\n- B", 0, 7, false);
  assert.equal(indented.value, "  - A\n  - B");

  const outdented = indentMarkdownLines("  - A\n  - B", 0, 11, true);
  assert.equal(outdented.value, "- A\n- B");
});

test("looksLikeMarkdownPaste detects markdown structures and ignores plain prose", () => {
  assert.equal(looksLikeMarkdownPaste("## 标题\n- [ ] 项"), true);
  assert.equal(looksLikeMarkdownPaste("含 **重点** 的句子"), true);
  assert.equal(
    looksLikeMarkdownPaste(
      "[产品需求文档](https://doc.weixin.qq.com/doc/w3_AakAygYCAEQCNZNdZkTU6RImLbEiy?scode=ANoAmwdSAA0EPJpvjIAakAygYCAEQ)",
    ),
    true,
  );
  assert.equal(looksLikeMarkdownPaste("[维基](https://en.wikipedia.org/wiki/Foo_(bar))"), true);
  assert.equal(looksLikeMarkdownPaste("[联系](mailto:hi@example.com)"), true);
  assert.equal(looksLikeMarkdownPaste("普通的一段文字，没有标记"), false);
});

test("shouldTreatPasteAsMarkdown distinguishes plain/auto-linked HTML wrappers from genuine rich HTML", () => {
  const url =
    "https://doc.weixin.qq.com/doc/w3_AakAygYCAEQCNZNdZkTU6RImLbEiy?scode=ANoAmwdSAA0EPJpvjIAakAygYCAEQ";
  const mdLink = `[产品需求文档](${url})`;

  // Pure plain text markdown
  assert.equal(shouldTreatPasteAsMarkdown(mdLink, ""), true);

  // Editor/IDE HTML wrapper without semantic formatting (e.g. VS Code)
  const vscodeHtml = `<meta charset='utf-8'><div style="color:#d4d4d4"><div><span>${mdLink}</span></div></div>`;
  assert.equal(hasRichHtmlFormatting(vscodeHtml), false);
  assert.equal(shouldTreatPasteAsMarkdown(mdLink, vscodeHtml), true);

  // Chat/browser HTML where the URL inside (...) was auto-linked (href === label)
  const autoLinkedHtml = `<html><body><!--StartFragment--><p>[产品需求文档](<a href="${url}">${url}</a>)</p><!--EndFragment--></body></html>`;
  assert.equal(hasRichHtmlFormatting(autoLinkedHtml), false);
  assert.equal(shouldTreatPasteAsMarkdown(mdLink, autoLinkedHtml), true);

  // Auto-linked anchor with HTML-escaped query ampersands
  const queryUrl = "https://example.com/doc?a=1&b=2";
  const queryHtml = `<span>[接口](<a href="https://example.com/doc?a=1&amp;b=2">https://example.com/doc?a=1&amp;b=2</a>)</span>`;
  assert.equal(shouldTreatPasteAsMarkdown(`[接口](${queryUrl})`, queryHtml), true);

  // Genuine rich HTML with a titled hyperlink must be preserved as HTML
  const titledLinkHtml = `<p><a href="https://a.example.com">前端整理接口文档</a><br>[产品需求文档](<a href="${url}">${url}</a>)</p>`;
  assert.equal(hasRichHtmlFormatting(titledLinkHtml), true);
  assert.equal(shouldTreatPasteAsMarkdown(`前端整理接口文档\n${mdLink}`, titledLinkHtml), false);

  // Genuine semantic formatting tags and ProseMirror slices must be preserved as HTML
  assert.equal(shouldTreatPasteAsMarkdown(`**重要** ${mdLink}`, `<p><strong>重要</strong> ${mdLink}</p>`), false);
  assert.equal(shouldTreatPasteAsMarkdown("- 列表项", "<ul><li>列表项</li></ul>"), false);
  assert.equal(shouldTreatPasteAsMarkdown("# bash comment", "<pre><code># bash comment</code></pre>"), false);
  assert.equal(
    shouldTreatPasteAsMarkdown(mdLink, `<p data-pm-slice="1 1 []">${mdLink}</p>`),
    false,
  );
});

test("matchCodeFenceTrigger only triggers after typing a language query following triple backticks", () => {
  assert.equal(matchCodeFenceTrigger("```"), null);
  assert.deepEqual(matchCodeFenceTrigger("```j"), { token: "```j", query: "j" });
  assert.deepEqual(matchCodeFenceTrigger("```mermaid"), { token: "```mermaid", query: "mermaid" });
  assert.deepEqual(matchCodeFenceTrigger("```c++"), { token: "```c++", query: "c++" });
  assert.deepEqual(matchCodeFenceTrigger("```流程图"), { token: "```流程图", query: "流程图" });
  assert.equal(matchCodeFenceTrigger("``"), null);
  assert.equal(matchCodeFenceTrigger("prefix ```js"), null);
  assert.equal(matchCodeFenceTrigger("```js code"), null);
  assert.equal(matchCodeFenceTrigger("````"), null);
});

test("filterCodeLanguages ranks prefix matches for ```j, ```js, and ```mer cleanly", () => {
  const jMatches = filterCodeLanguages("j").map((item) => item.value);
  assert.deepEqual(jMatches.slice(0, 3), ["js", "json", "java"]);

  const jsMatches = filterCodeLanguages("js").map((item) => item.value);
  assert.equal(jsMatches[0], "js");

  const merMatches = filterCodeLanguages("mer").map((item) => item.value);
  assert.equal(merMatches[0], "mermaid");

  const zhMatches = filterCodeLanguages("流程图").map((item) => item.value);
  assert.equal(zhMatches[0], "mermaid");

  assert.equal(normalizeCodeLanguage("JavaScript"), "js");
  assert.equal(normalizeCodeLanguage("mmd"), "mermaid");
  assert.equal(normalizeCodeLanguage("py"), "python");
  assert.equal(normalizeCodeLanguage("kotlin"), "kotlin");
  assert.equal(isMermaidLanguage("mermaid"), true);
  assert.equal(isMermaidLanguage("MMD"), true);
  assert.equal(isMermaidLanguage("js"), false);
});
