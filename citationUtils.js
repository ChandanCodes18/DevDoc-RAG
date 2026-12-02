import path from "path";

const EXT_TO_HIGHLIGHT_LANG = {
  js: "javascript",
  jsx: "jsx",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  tsx: "tsx",
  py: "python",
  pyw: "python",
  java: "java",
  cpp: "cpp",
  hpp: "cpp",
  h: "cpp",
  cc: "cpp",
  cxx: "cpp",
  c: "c",
  go: "go",
  php: "php",
  rb: "ruby",
  rs: "rust",
  scala: "scala",
  swift: "swift",
  md: "markdown",
  markdown: "markdown",
  html: "html",
  htm: "html",
  sol: "solidity",
  json: "json",
  css: "css",
};

export function inferHighlightLanguage(filePath, dbExtension) {
  const ext = path.extname(filePath || "").toLowerCase().replace(".", "");
  if (EXT_TO_HIGHLIGHT_LANG[ext]) {
    return EXT_TO_HIGHLIGHT_LANG[ext];
  }
  if (dbExtension && EXT_TO_HIGHLIGHT_LANG[dbExtension]) {
    return EXT_TO_HIGHLIGHT_LANG[dbExtension];
  }
  return dbExtension || "text";
}

function normalizePath(p) {
  return String(p || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "")
    .toLowerCase();
}

function pathsMatch(candidate, target) {
  const a = normalizePath(candidate);
  const b = normalizePath(target);
  if (!a || !b) return false;
  return a === b || b.endsWith(`/${a}`) || a.endsWith(`/${b}`);
}

/**
 * Parse structured JSON `{ answer, citations }` returned by Gemini,
 * stripping markdown code fences if present and falling back safely to plain text.
 */
export function parseStructuredAnswer(rawContent) {
  if (rawContent && typeof rawContent === "object") {
    return {
      answer: typeof rawContent.answer === "string" ? rawContent.answer : JSON.stringify(rawContent),
      citations: Array.isArray(rawContent.citations) ? rawContent.citations : [],
    };
  }

  const text = String(rawContent || "").trim();
  if (!text) {
    return { answer: "", citations: [] };
  }

  const unfenced = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    const parsed = JSON.parse(unfenced);
    if (parsed && typeof parsed === "object" && typeof parsed.answer === "string") {
      return {
        answer: parsed.answer,
        citations: Array.isArray(parsed.citations) ? parsed.citations : [],
      };
    }
  } catch {
    // Fall back to treating raw model output as markdown answer
  }

  return { answer: text, citations: [] };
}

/**
 * Extract inline citations such as `[src/auth.ts Lines 9-11]` or `[server.js Line 42]`
 * from markdown text as a supplement/fallback to structured citations.
 */
export function extractInlineCitations(answerText) {
  if (!answerText || typeof answerText !== "string") return [];
  const results = [];
  const regex = /\[([^\]\n]+?)\s+Lines?\s+(\d+)(?:\s*[-–]\s*(\d+))?\]/gi;
  let match;
  while ((match = regex.exec(answerText)) !== null) {
    const filePath = match[1].trim();
    const startLine = parseInt(match[2], 10);
    const endLine = match[3] ? parseInt(match[3], 10) : startLine;
    if (filePath && !Number.isNaN(startLine)) {
      results.push({
        claim: "",
        file_path: filePath,
        start_line: Math.min(startLine, endLine),
        end_line: Math.max(startLine, endLine),
      });
    }
  }
  return results;
}

/**
 * Verify LLM citations against retrieved PostgreSQL chunks (`rows`) and repository file list.
 * Attaches verification status and the matched source snippet for instant frontend inspection.
 */
export function verifyCitations(rawCitations, answerText, retrievedRows = [], projectFiles = []) {
  const merged = [...(Array.isArray(rawCitations) ? rawCitations : [])];
  const inline = extractInlineCitations(answerText);

  const seenKeys = new Set(
    merged.map((c) => {
      const s = Number(c?.start_line) || 0;
      const e = Number(c?.end_line) || s;
      return `${normalizePath(c?.file_path)}:${s}-${e}`;
    }),
  );

  for (const item of inline) {
    const key = `${normalizePath(item.file_path)}:${item.start_line}-${item.end_line}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      merged.push(item);
    }
  }

  const verifiedCitations = [];
  const dedupOut = new Set();

  for (const raw of merged) {
    if (!raw || !raw.file_path) continue;

    const rawStart = parseInt(raw.start_line, 10);
    const rawEnd = parseInt(raw.end_line, 10);
    const startLine = Number.isNaN(rawStart) ? null : rawStart;
    const endLine = Number.isNaN(rawEnd) ? startLine : Math.max(startLine || 1, rawEnd);

    // Find matching rows in retrieved context
    const fileMatchingRows = retrievedRows.filter((r) => pathsMatch(raw.file_path, r.file_path));

    let bestRow = null;
    let linesOverlap = false;

    if (fileMatchingRows.length > 0) {
      if (startLine !== null) {
        let bestOverlapCount = -1;
        for (const r of fileMatchingRows) {
          const rStart = Number(r.start_line) || 1;
          const rEnd = Number(r.end_line) || rStart;
          const overlapStart = Math.max(startLine, rStart);
          const overlapEnd = Math.min(endLine, rEnd);
          const overlap = overlapEnd - overlapStart + 1;
          if (overlap > 0 && overlap > bestOverlapCount) {
            bestOverlapCount = overlap;
            bestRow = r;
            linesOverlap = true;
          }
        }
      }
      if (!bestRow) {
        bestRow = fileMatchingRows[0];
      }
    }

    const repoFileMatch = projectFiles.find((fp) => pathsMatch(raw.file_path, fp)) || null;
    const canonicalPath = bestRow?.file_path || repoFileMatch || raw.file_path;
    const resolvedStart = startLine ?? bestRow?.start_line ?? 1;
    const resolvedEnd = endLine ?? bestRow?.end_line ?? resolvedStart;

    const dedupKey = `${normalizePath(canonicalPath)}:${resolvedStart}-${resolvedEnd}`;
    if (dedupOut.has(dedupKey)) continue;
    dedupOut.add(dedupKey);

    verifiedCitations.push({
      id: verifiedCitations.length + 1,
      claim: typeof raw.claim === "string" ? raw.claim.trim() : "",
      filePath: canonicalPath,
      startLine: resolvedStart,
      endLine: resolvedEnd,
      verified: Boolean(bestRow && linesOverlap),
      inRetrievedContext: Boolean(bestRow),
      existsInRepo: Boolean(bestRow || repoFileMatch),
      language: inferHighlightLanguage(canonicalPath, bestRow?.file_extension),
      symbolName: bestRow?.symbol_name || null,
      symbolType: bestRow?.symbol_type || null,
      parentScope: bestRow?.parent_scope || null,
      chunkStartLine: bestRow?.start_line || null,
      chunkEndLine: bestRow?.end_line || null,
      code: bestRow?.chunk_content || null,
    });
  }

  const sources = retrievedRows.map((row, idx) => ({
    id: idx + 1,
    filePath: row.file_path,
    startLine: row.start_line || 1,
    endLine: row.end_line || row.start_line || 1,
    language: inferHighlightLanguage(row.file_path, row.file_extension),
    symbolName: row.symbol_name || null,
    symbolType: row.symbol_type || null,
    parentScope: row.parent_scope || null,
    similarity: Number((1 - Number(row.distance || 0)).toFixed(3)),
    code: row.chunk_content,
  }));

  return {
    citations: verifiedCitations,
    sources,
    grounding: {
      totalCitations: verifiedCitations.length,
      verifiedCount: verifiedCitations.filter((c) => c.verified).length,
      retrievedChunkCount: retrievedRows.length,
    },
  };
}
