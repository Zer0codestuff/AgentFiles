import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sha256 } from "../src/paths.js";
import {
  applyConflictResolutions,
  buildLineDiff,
  decompileExternalEdit,
  extractTemplateFromFiles,
  mergeThreeWay,
  parseOverrideDocument,
  renderTemplate,
  serializeOverrideDocument,
} from "../src/template.js";

describe("parseOverrideDocument and serializeOverrideDocument", () => {
  it("handles null and empty inputs", () => {
    assert.deepEqual(parseOverrideDocument(null), { slots: {}, append: "" });
    assert.deepEqual(parseOverrideDocument(""), { slots: {}, append: "" });
    assert.equal(serializeOverrideDocument({ slots: {}, append: "" }), "");
  });

  it("treats text before any slot header as append", () => {
    const raw = "Always prefer strict TypeScript.\nRun tests before finishing.\n";
    const parsed = parseOverrideDocument(raw);
    assert.deepEqual(parsed.slots, {});
    assert.equal(parsed.append, "Always prefer strict TypeScript.\nRun tests before finishing.");

    const roundTrip = parseOverrideDocument(serializeOverrideDocument(parsed));
    assert.deepEqual(roundTrip, parsed);
  });

  it("parses named slots, explicit empty slots, and trailing append cleanly", () => {
    const raw = [
      "<!-- @slot:raster-assets -->",
      "Use `generate_image` for raster assets.",
      "",
      "<!-- @slot:disabled-rule -->",
      "",
      "<!-- @slot:multiline -->",
      "First paragraph.",
      "",
      "Second paragraph.",
      "",
      "<!-- @append -->",
      "Extra footer rule.",
      "",
    ].join("\n");

    const parsed = parseOverrideDocument(raw);
    assert.deepEqual(parsed.slots, {
      "raster-assets": "Use `generate_image` for raster assets.",
      "disabled-rule": "",
      multiline: "First paragraph.\n\nSecond paragraph.",
    });
    assert.equal(parsed.append, "Extra footer rule.");

    const serialized = serializeOverrideDocument(parsed);
    assert.deepEqual(parseOverrideDocument(serialized), parsed);
  });

  it("never breaks when user Markdown contains <!-- end --> comments", () => {
    const doc = {
      slots: {
        notes: "Before marker\n<!-- end -->\nAfter marker",
        second: "Still parsed properly",
      },
      append: "Tail with <!-- end --> inside",
    };

    const serialized = serializeOverrideDocument(doc);
    const reparsed = parseOverrideDocument(serialized);
    assert.deepEqual(reparsed, doc);
  });

  it("combines pre-header preamble with named slots cleanly", () => {
    const raw = [
      "Pre-header note.",
      "",
      "<!-- @slot:tools -->",
      "Use built-in tools.",
      "",
    ].join("\n");

    const parsed = parseOverrideDocument(raw);
    assert.equal(parsed.append, "Pre-header note.");
    assert.equal(parsed.slots["tools"], "Use built-in tools.");
  });

  it("preserves trailing blank lines inside slots across serialization", () => {
    const doc = {
      slots: {
        first: "Line with trailing blank\n",
        second: "Next slot",
      },
      append: "",
    };
    const reparsed = parseOverrideDocument(serializeOverrideDocument(doc));
    assert.deepEqual(reparsed, doc);
  });
});

describe("renderTemplate", () => {
  it("renders slots, respects explicit empty overrides over default, and computes segments", () => {
    const base = [
      "# Global Instructions",
      "{{slot:tools}}",
      "## Shared Rules",
      "{{slot:optional}}",
      "End of base.",
      "",
    ].join("\n");

    const defaultOverride = [
      "<!-- @slot:tools -->",
      "Use standard CLI tools.",
      "",
      "<!-- @slot:optional -->",
      "Default optional rule.",
      "",
      "<!-- @append -->",
      "Default footer.",
      "",
    ].join("\n");

    const claudeOverride = [
      "<!-- @slot:tools -->",
      "Use Claude Edit and Bash.",
      "",
      "<!-- @slot:optional -->",
      "",
    ].join("\n");

    const claudeRendered = renderTemplate(base, claudeOverride, defaultOverride, "claude");
    const expectedClaude = [
      "# Global Instructions",
      "Use Claude Edit and Bash.",
      "## Shared Rules",
      "End of base.",
      "",
    ].join("\n");

    assert.equal(claudeRendered.content, expectedClaude);
    assert.equal(claudeRendered.digest, sha256(expectedClaude));
    assert.deepEqual(claudeRendered.segments, [
      { kind: "base", startLine: 0, endLine: 1, baseStartLine: 0, baseEndLine: 1 },
      { kind: "slot", slotName: "tools", startLine: 1, endLine: 2 },
      { kind: "base", startLine: 2, endLine: 3, baseStartLine: 2, baseEndLine: 3 },
      { kind: "slot", slotName: "optional", startLine: 3, endLine: 3 },
      { kind: "base", startLine: 3, endLine: 4, baseStartLine: 4, baseEndLine: 5 },
    ]);

    // When overrideText is null, fallback to defaultOverride slots AND defaultOverride append.
    const defaultRendered = renderTemplate(base, null, defaultOverride, "new-agent");
    const expectedDefault = [
      "# Global Instructions",
      "Use standard CLI tools.",
      "## Shared Rules",
      "Default optional rule.",
      "End of base.",
      "",
      "Default footer.",
      "",
    ].join("\n");

    assert.equal(defaultRendered.content, expectedDefault);
    assert.equal(defaultRendered.segments[defaultRendered.segments.length - 1]?.kind, "append");
    assert.equal(defaultRendered.segments[defaultRendered.segments.length - 1]?.startLine, 6);
    assert.equal(defaultRendered.segments[defaultRendered.segments.length - 1]?.endLine, 7);
  });

  it("normalizes CRLF line endings and omits undefined slots cleanly", () => {
    const base = "# Title\r\n{{slot:missing}}\r\nBody\r\n";
    const rendered = renderTemplate(base, null, null, "codex");
    assert.equal(rendered.content, "# Title\nBody\n");
  });
});

describe("decompileExternalEdit", () => {
  const base = [
    "# Global Rules",
    "Always write clean code.",
    "{{slot:tools}}",
    "## Testing",
    "Run unit tests.",
    "",
  ].join("\n");

  const override = [
    "<!-- @slot:tools -->",
    "Use Claude Edit tool.",
    "",
    "<!-- @append -->",
    "Claude-only appendix.",
    "",
  ].join("\n");

  it("returns unchanged when editedContent equals previous.content", () => {
    const previous = renderTemplate(base, override, null, "claude");
    const res = decompileExternalEdit({
      baseContent: base,
      overrideText: override,
      defaultOverrideText: null,
      previous,
      editedContent: previous.content,
    });
    assert.equal(res.baseChanged, false);
    assert.equal(res.overrideChanged, false);
    assert.equal(res.nextBase, base);
    assert.equal(res.nextOverrideText, override);
  });

  it("maps edits strictly inside a slot to override only, leaving base untouched", () => {
    const previous = renderTemplate(base, override, null, "claude");
    const edited = previous.content.replace(
      "Use Claude Edit tool.",
      "Use Claude Edit and MultiEdit tools.\nAvoid redundant shell calls.",
    );

    const res = decompileExternalEdit({
      baseContent: base,
      overrideText: override,
      defaultOverrideText: null,
      previous,
      editedContent: edited,
    });

    assert.equal(res.baseChanged, false);
    assert.equal(res.overrideChanged, true);
    assert.equal(res.nextBase, base);

    const parsed = parseOverrideDocument(res.nextOverrideText);
    assert.equal(
      parsed.slots["tools"],
      "Use Claude Edit and MultiEdit tools.\nAvoid redundant shell calls.",
    );
    assert.equal(parsed.append, "Claude-only appendix.");

    const rerendered = renderTemplate(res.nextBase, res.nextOverrideText, null, "claude");
    assert.equal(rerendered.content, edited);
  });

  it("maps edits strictly inside base segments to base only while keeping slot placeholders intact", () => {
    const previous = renderTemplate(base, override, null, "claude");
    const edited = previous.content
      .replace("Always write clean code.", "Always write clean, well-typed code.")
      .replace("Run unit tests.", "Run unit and integration tests.");

    const res = decompileExternalEdit({
      baseContent: base,
      overrideText: override,
      defaultOverrideText: null,
      previous,
      editedContent: edited,
    });

    assert.equal(res.baseChanged, true);
    assert.equal(res.overrideChanged, false);
    assert.equal(res.nextOverrideText, override);
    assert.ok(res.nextBase.includes("{{slot:tools}}"));

    const rerendered = renderTemplate(res.nextBase, res.nextOverrideText, null, "claude");
    assert.equal(rerendered.content, edited);
  });

  it("maps edits inside append to override.append only", () => {
    const previous = renderTemplate(base, override, null, "claude");
    const edited = previous.content.replace(
      "Claude-only appendix.",
      "Claude-only appendix.\nSecond appended line.",
    );

    const res = decompileExternalEdit({
      baseContent: base,
      overrideText: override,
      defaultOverrideText: null,
      previous,
      editedContent: edited,
    });

    assert.equal(res.baseChanged, false);
    assert.equal(res.overrideChanged, true);
    assert.equal(res.nextBase, base);
    const parsed = parseOverrideDocument(res.nextOverrideText);
    assert.equal(parsed.append, "Claude-only appendix.\nSecond appended line.");

    const rerendered = renderTemplate(res.nextBase, res.nextOverrideText, null, "claude");
    assert.equal(rerendered.content, edited);
  });

  it("cleanly deletes an append block and its separator without modifying base", () => {
    const previous = renderTemplate(base, override, null, "claude");
    const edited = [
      "# Global Rules",
      "Always write clean code.",
      "Use Claude Edit tool.",
      "## Testing",
      "Run unit tests.",
      "",
    ].join("\n");

    const res = decompileExternalEdit({
      baseContent: base,
      overrideText: override,
      defaultOverrideText: null,
      previous,
      editedContent: edited,
    });

    assert.equal(res.baseChanged, false);
    assert.equal(res.overrideChanged, true);
    const parsed = parseOverrideDocument(res.nextOverrideText);
    assert.equal(parsed.append, "");
    assert.equal(parsed.slots["tools"], "Use Claude Edit tool.");

    const rerendered = renderTemplate(res.nextBase, res.nextOverrideText, null, "claude");
    assert.equal(rerendered.content, edited);
  });

  it("handles edits spanning across both base and a slot without corrupting {{slot:...}}", () => {
    const previous = renderTemplate(base, override, null, "claude");
    const edited = previous.content
      .replace("Always write clean code.", "Always write concise code.")
      .replace("Use Claude Edit tool.", "Use Claude Patch tool.");

    const res = decompileExternalEdit({
      baseContent: base,
      overrideText: override,
      defaultOverrideText: null,
      previous,
      editedContent: edited,
    });

    assert.equal(res.baseChanged, true);
    assert.equal(res.overrideChanged, true);
    assert.ok(res.nextBase.includes("{{slot:tools}}"));
    assert.ok(res.nextBase.includes("Always write concise code."));

    const parsed = parseOverrideDocument(res.nextOverrideText);
    assert.equal(parsed.slots["tools"], "Use Claude Patch tool.");

    const rerendered = renderTemplate(res.nextBase, res.nextOverrideText, null, "claude");
    assert.equal(rerendered.content, edited);
  });

  it("preserves defaultOverride.append when overrideText was null and only a slot is edited", () => {
    const defaultOverride = [
      "<!-- @slot:tools -->",
      "Default tools.",
      "",
      "<!-- @append -->",
      "Default shared appendix.",
      "",
    ].join("\n");

    const previous = renderTemplate(base, null, defaultOverride, "codex");
    const edited = previous.content.replace("Default tools.", "Codex custom tools.");

    const res = decompileExternalEdit({
      baseContent: base,
      overrideText: null,
      defaultOverrideText: defaultOverride,
      previous,
      editedContent: edited,
    });

    assert.equal(res.baseChanged, false);
    assert.equal(res.overrideChanged, true);

    const rerendered = renderTemplate(res.nextBase, res.nextOverrideText, defaultOverride, "codex");
    assert.equal(rerendered.content, edited);
  });

  it("suppresses default slot and default append when deleted from a null-override target", () => {
    const defaultOverride = [
      "<!-- @slot:tools -->",
      "Default tools.",
      "",
      "<!-- @append -->",
      "Default shared appendix.",
      "",
    ].join("\n");

    const previous = renderTemplate(base, null, defaultOverride, "codex");
    const edited = [
      "# Global Rules",
      "Always write clean code.",
      "## Testing",
      "Run unit tests.",
      "",
    ].join("\n");

    const res = decompileExternalEdit({
      baseContent: base,
      overrideText: null,
      defaultOverrideText: defaultOverride,
      previous,
      editedContent: edited,
    });

    assert.equal(res.baseChanged, false);
    assert.equal(res.overrideChanged, true);
    assert.notEqual(res.nextOverrideText, null);

    const rerendered = renderTemplate(res.nextBase, res.nextOverrideText, defaultOverride, "codex");
    assert.equal(rerendered.content, edited);
  });

  it("round-trips accurately when removing blank separator before append or deleting entire file", () => {
    const previous = renderTemplate(base, override, null, "claude");

    // Remove separator blank line before append.
    const mergedAppend = previous.content.replace("Run unit tests.\n\nClaude-only appendix.", "Run unit tests.\nClaude-only appendix.");
    const resMerged = decompileExternalEdit({
      baseContent: base,
      overrideText: override,
      defaultOverrideText: null,
      previous,
      editedContent: mergedAppend,
    });
    assert.equal(
      renderTemplate(resMerged.nextBase, resMerged.nextOverrideText, null, "claude").content,
      mergedAppend,
    );

    // Delete entire file content.
    const resEmpty = decompileExternalEdit({
      baseContent: base,
      overrideText: override,
      defaultOverrideText: null,
      previous,
      editedContent: "",
    });
    assert.equal(
      renderTemplate(resEmpty.nextBase, resEmpty.nextOverrideText, null, "claude").content,
      "",
    );
  });
});

describe("extractTemplateFromFiles", () => {
  it("extracts shared base, sensible slot names, per-agent overrides, and safe defaultOverride", () => {
    const claude = [
      "# Workspace Guide",
      "Keep commits focused.",
      "",
      "## Media Assets",
      "Use external scripts for raster image generation.",
      "",
      "## Shell Usage",
      "Prefer Claude Bash tool with explicit paths.",
      "Always check exit codes.",
      "",
    ].join("\n");

    const codex = [
      "# Workspace Guide",
      "Keep commits focused.",
      "",
      "## Media Assets",
      "Ask the user before generating raster images.",
      "",
      "## Shell Usage",
      "Prefer Codex sandboxed shell with explicit paths.",
      "Always check exit codes.",
      "",
    ].join("\n");

    const antigravity = [
      "# Workspace Guide",
      "Keep commits focused.",
      "",
      "## Media Assets",
      "Use `generate_image` for raster assets.",
      "",
      "## Shell Usage",
      "Prefer run_command with explicit paths.",
      "Always check exit codes.",
      "",
    ].join("\n");

    const extracted = extractTemplateFromFiles({ claude, codex, antigravity });

    // Slot naming picks domain hint and heading slug.
    assert.ok(extracted.baseContent.includes("{{slot:raster-assets}}"));
    assert.ok(extracted.baseContent.includes("{{slot:shell-usage}}"));
    assert.ok(extracted.baseContent.includes("# Workspace Guide"));
    assert.ok(extracted.baseContent.includes("Always check exit codes."));

    // Byte-for-byte round-trip invariant for every input agent.
    assert.equal(
      renderTemplate(extracted.baseContent, extracted.overrides["claude"]!, extracted.defaultOverride, "claude")
        .content,
      claude,
    );
    assert.equal(
      renderTemplate(extracted.baseContent, extracted.overrides["codex"]!, extracted.defaultOverride, "codex")
        .content,
      codex,
    );
    assert.equal(
      renderTemplate(
        extracted.baseContent,
        extracted.overrides["antigravity"]!,
        extracted.defaultOverride,
        "antigravity",
      ).content,
      antigravity,
    );

    // Newly added agent never inherits another agent's private lines.
    const freshAgent = renderTemplate(
      extracted.baseContent,
      null,
      extracted.defaultOverride,
      "opencode",
    ).content;
    assert.ok(!freshAgent.includes("generate_image"));
    assert.ok(!freshAgent.includes("Claude Bash"));
    assert.ok(!freshAgent.includes("Codex sandboxed"));
    assert.ok(freshAgent.includes("# Workspace Guide"));
    assert.ok(freshAgent.includes("Always check exit codes."));
  });

  it("handles identical files, single file, and blank-line differences with exact round-trip", () => {
    const identical = extractTemplateFromFiles({
      claude: "# Same\nLine 1\n",
      codex: "# Same\nLine 1\n",
    });
    assert.equal(identical.baseContent, "# Same\nLine 1\n");
    assert.equal(identical.overrides["claude"], "");
    assert.equal(identical.overrides["codex"], "");

    const single = extractTemplateFromFiles({ claude: "# Only\n" });
    assert.equal(single.baseContent, "# Only\n");

    const blankDiff = extractTemplateFromFiles({
      claude: "# Header\n\nBody\n",
      codex: "# Header\nBody\n",
    });
    assert.equal(
      renderTemplate(blankDiff.baseContent, blankDiff.overrides["claude"]!, blankDiff.defaultOverride, "claude")
        .content,
      "# Header\n\nBody\n",
    );
    assert.equal(
      renderTemplate(blankDiff.baseContent, blankDiff.overrides["codex"]!, blankDiff.defaultOverride, "codex")
        .content,
      "# Header\nBody\n",
    );
  });

  it("handles completely disjoint files with exact round-trip", () => {
    const files = {
      claude: "Alpha 1\nAlpha 2\n",
      codex: "Beta 1\nBeta 2\n",
    };
    const extracted = extractTemplateFromFiles(files);
    for (const [key, expected] of Object.entries(files)) {
      const rendered = renderTemplate(
        extracted.baseContent,
        extracted.overrides[key]!,
        extracted.defaultOverride,
        key,
      );
      assert.equal(rendered.content, expected);
    }
  });

  it("coalesces multi-paragraph agent-only blocks and deduplicates slot names under one heading", () => {
    const claude = [
      "# Rules",
      "Line 1",
      "Claude block A1",
      "",
      "Claude block A2",
      "Shared middle",
      "Claude block B",
      "Footer",
      "",
    ].join("\n");

    const codex = [
      "# Rules",
      "Line 1",
      "Shared middle",
      "Codex block B",
      "Footer",
      "",
    ].join("\n");

    const extracted = extractTemplateFromFiles({ claude, codex });
    assert.ok(extracted.baseContent.includes("{{slot:rules}}"));
    assert.ok(extracted.baseContent.includes("{{slot:rules-2}}"));

    assert.equal(
      renderTemplate(extracted.baseContent, extracted.overrides["claude"]!, extracted.defaultOverride, "claude")
        .content,
      claude,
    );
    assert.equal(
      renderTemplate(extracted.baseContent, extracted.overrides["codex"]!, extracted.defaultOverride, "codex")
        .content,
      codex,
    );

    const fresh = renderTemplate(extracted.baseContent, null, extracted.defaultOverride, "warp").content;
    assert.ok(!fresh.includes("Claude block"));
    assert.ok(!fresh.includes("Codex block"));
  });
});

describe("buildLineDiff", () => {
  it("reports identical texts with zero hunks", () => {
    const diff = buildLineDiff("line 1\nline 2\n", "line 1\r\nline 2\r\n");
    assert.equal(diff.identical, true);
    assert.equal(diff.additions, 0);
    assert.equal(diff.deletions, 0);
    assert.deepEqual(diff.hunks, []);
  });

  it("computes hunks, counts, line numbers, and word highlights for similar lines", () => {
    const oldText = [
      "line 1",
      "line 2",
      "const value = computeAlpha(10);",
      "line 4",
      "line 5",
      "completely old unrelated content here",
      "line 7",
    ].join("\n");

    const newText = [
      "line 1",
      "line 2",
      "const value = computeBeta(10);",
      "line 4",
      "line 5",
      "xyz 987 !@#",
      "line 7",
      "line 8",
    ].join("\n");

    const diff = buildLineDiff(oldText, newText, 1);
    assert.equal(diff.identical, false);
    assert.equal(diff.additions, 3);
    assert.equal(diff.deletions, 2);
    assert.ok(diff.hunks.length >= 1);

    const allLines = diff.hunks.flatMap((h) => h.lines);
    const removedAlpha = allLines.find(
      (l) => l.kind === "removed" && l.text.includes("computeAlpha"),
    );
    const addedBeta = allLines.find((l) => l.kind === "added" && l.text.includes("computeBeta"));
    assert.ok(removedAlpha?.words, "expected word highlights on similar removed line");
    assert.ok(addedBeta?.words, "expected word highlights on similar added line");
    assert.ok(removedAlpha.words.some((w) => w.kind === "removed" && w.text.includes("computeAlpha")));
    assert.ok(addedBeta.words.some((w) => w.kind === "added" && w.text.includes("computeBeta")));

    const removedUnrelated = allLines.find(
      (l) => l.kind === "removed" && l.text.includes("unrelated"),
    );
    assert.equal(removedUnrelated?.words, undefined);
  });
});

describe("mergeThreeWay and applyConflictResolutions", () => {
  it("merges non-overlapping edits automatically without conflicts", () => {
    const base = "line 1\nline 2\nline 3\nline 4\nline 5\n";
    const local = "line 1 local\nline 2\nline 3\nline 4\nline 5\n";
    const remote = "line 1\nline 2\nline 3\nline 4\nline 5 remote\n";

    const res = mergeThreeWay(base, local, remote);
    assert.equal(res.hasConflict, false);
    assert.deepEqual(res.hunks, []);
    assert.equal(res.merged, "line 1 local\nline 2\nline 3\nline 4\nline 5 remote\n");
  });

  it("merges adjacent non-overlapping edits cleanly without conflict", () => {
    const base = "a\nb\nc\n";
    const local = "a-local\nb\nc\n";
    const remote = "a\nb-remote\nc\n";

    const res = mergeThreeWay(base, local, remote);
    assert.equal(res.hasConflict, false);
    assert.equal(res.merged, "a-local\nb-remote\nc\n");
  });

  it("merges identical edits on both sides without conflict", () => {
    const base = "a\nb\nc\n";
    const local = "a\nB-updated\nc\n";
    const remote = "a\nB-updated\nc\n";

    const res = mergeThreeWay(base, local, remote);
    assert.equal(res.hasConflict, false);
    assert.equal(res.merged, "a\nB-updated\nc\n");
  });

  it("detects overlapping conflicting edits and resolves via applyConflictResolutions", () => {
    const base = "header\nrule 1\nmiddle\nrule 2\nfooter\n";
    const local = "header\nrule 1 local\nmiddle\nrule 2 local\nfooter\n";
    const remote = "header\nrule 1 remote\nmiddle\nrule 2 remote\nfooter\n";

    const res = mergeThreeWay(base, local, remote);
    assert.equal(res.hasConflict, true);
    assert.equal(res.hunks.length, 2);
    assert.ok(res.merged.includes("<<<<<<< LOCAL"));
    assert.ok(res.merged.includes("======="));
    assert.ok(res.merged.includes(">>>>>>> REMOTE"));

    const h1 = res.hunks[0]!;
    const h2 = res.hunks[1]!;
    assert.deepEqual(h1.baseLines, ["rule 1"]);
    assert.deepEqual(h1.localLines, ["rule 1 local"]);
    assert.deepEqual(h1.remoteLines, ["rule 1 remote"]);

    const resolvedLocalRemote = applyConflictResolutions(base, local, remote, res.hunks, {
      [h1.id]: "local",
      [h2.id]: "remote",
    });
    assert.equal(resolvedLocalRemote, "header\nrule 1 local\nmiddle\nrule 2 remote\nfooter\n");

    const resolvedBothCustom = applyConflictResolutions(base, local, remote, res.hunks, {
      [h1.id]: "both",
      [h2.id]: "rule 2 combined",
    });
    assert.equal(
      resolvedBothCustom,
      "header\nrule 1 local\nrule 1 remote\nmiddle\nrule 2 combined\nfooter\n",
    );
  });

  it("handles simultaneous insertions at the same position and mutual deletions", () => {
    const base = "top\nbottom\n";

    // Identical insertion at same spot merges cleanly.
    const sameIns = mergeThreeWay(base, "top\nshared\nbottom\n", "top\nshared\nbottom\n");
    assert.equal(sameIns.hasConflict, false);
    assert.equal(sameIns.merged, "top\nshared\nbottom\n");

    // Different insertions at exact same spot conflict.
    const diffIns = mergeThreeWay(base, "top\nlocal-ins\nbottom\n", "top\nremote-ins\nbottom\n");
    assert.equal(diffIns.hasConflict, true);
    assert.equal(diffIns.hunks.length, 1);
    assert.deepEqual(diffIns.hunks[0]?.baseLines, []);
    assert.deepEqual(diffIns.hunks[0]?.localLines, ["local-ins"]);
    assert.deepEqual(diffIns.hunks[0]?.remoteLines, ["remote-ins"]);

    // Identical deletion on both sides merges cleanly.
    const sameDel = mergeThreeWay("a\nb\nc\n", "a\nc\n", "a\nc\n");
    assert.equal(sameDel.hasConflict, false);
    assert.equal(sameDel.merged, "a\nc\n");
  });
});
