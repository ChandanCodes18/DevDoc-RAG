import path from "path";
import { fileURLToPath } from "url";
import Parser from "web-tree-sitter";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const WASM_DIR = path.resolve(__dirname, "node_modules/tree-sitter-wasms/out");

const EXT_TO_WASM_LANG = {
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  tsx: "tsx",
  py: "python",
  pyw: "python",
  java: "java",
  go: "go",
  rs: "rust",
  c: "c",
  cpp: "cpp",
  hpp: "cpp",
  h: "cpp",
  cc: "cpp",
  cxx: "cpp",
  rb: "ruby",
  php: "php",
  scala: "scala",
  swift: "swift",
  sol: "solidity",
  html: "html",
  htm: "html",
};

const DEFAULT_MAX_CHUNK_CHARS = 1200;
const DEFAULT_CHUNK_OVERLAP = 150;

let parserReadyPromise = null;
const languageCache = new Map();

async function ensureParserReady() {
  if (!parserReadyPromise) {
    parserReadyPromise = Parser.init();
  }
  await parserReadyPromise;
}

async function getLanguage(wasmLang) {
  if (languageCache.has(wasmLang)) {
    return languageCache.get(wasmLang);
  }
  await ensureParserReady();
  const wasmPath = path.join(WASM_DIR, `tree-sitter-${wasmLang}.wasm`);
  const lang = await Parser.Language.load(wasmPath);
  languageCache.set(wasmLang, lang);
  return lang;
}

const CONTAINER_NODE_TYPES = new Set([
  "class_declaration",
  "class_definition",
  "abstract_class_declaration",
  "interface_declaration",
  "impl_item",
  "trait_item",
  "module",
  "namespace_definition",
  "object_definition",
  "program",
  "source_file",
  "compilation_unit",
  "translation_unit",
]);

const BODY_WRAPPER_TYPES = new Set([
  "class_body",
  "interface_body",
  "declaration_list",
  "block",
  "suite",
  "field_declaration_list",
  "statement_block",
]);

const SEMANTIC_NODE_TYPE_MAP = {
  function_declaration: "function",
  function_definition: "function",
  function_item: "function",
  generator_function_declaration: "function",
  method_definition: "method",
  method_declaration: "method",
  constructor_declaration: "method",
  class_declaration: "class",
  class_definition: "class",
  abstract_class_declaration: "class",
  interface_declaration: "interface",
  type_alias_declaration: "type",
  type_declaration: "type",
  enum_declaration: "enum",
  enum_item: "enum",
  struct_item: "struct",
  struct_specifier: "struct",
  impl_item: "impl",
  trait_item: "trait",
  object_definition: "class",
  namespace_definition: "namespace",
  contract_declaration: "class",
};

/**
 * Unwrap decorators or export wrappers so we inspect the inner declaration
 * while preserving the outer node's full source range and text.
 */
function unwrapDeclaration(node) {
  if (node.type === "export_statement") {
    const inner = node.childForFieldName("declaration") || node.namedChildren.find((c) => c.type !== "decorator");
    if (inner) return inner;
  }
  if (node.type === "decorated_definition") {
    const inner = node.childForFieldName("definition") || node.namedChildren.find((c) => c.type !== "decorator");
    if (inner) return inner;
  }
  return node;
}

/**
 * Extract a human-readable symbol name and normalized symbolType from an AST node.
 */
function extractSymbolInfo(rawNode) {
  const node = unwrapDeclaration(rawNode);
  const type = node.type;

  // Direct mapped semantic declarations (functions, classes, structs, etc.)
  if (SEMANTIC_NODE_TYPE_MAP[type]) {
    let nameNode = node.childForFieldName("name") || node.childForFieldName("type");

    // C/C++ function_definition stores name inside declarator
    if (!nameNode && type === "function_definition") {
      const declarator = node.childForFieldName("declarator");
      if (declarator) {
        nameNode = declarator.childForFieldName("declarator") || declarator;
      }
    }

    // Rust impl_item: impl Foo or impl Trait for Foo
    if (type === "impl_item") {
      const typeNode = node.childForFieldName("type");
      const traitNode = node.childForFieldName("trait");
      const name = traitNode && typeNode
        ? `${traitNode.text} for ${typeNode.text}`
        : typeNode?.text || null;
      return { symbolName: name, symbolType: "impl", innerNode: node };
    }

    return {
      symbolName: nameNode ? nameNode.text : null,
      symbolType: SEMANTIC_NODE_TYPE_MAP[type],
      innerNode: node,
    };
  }

  // JS/TS variable / lexical declarations (e.g., const handler = () => {})
  if (type === "lexical_declaration" || type === "variable_declaration") {
    const declarator = node.namedChildren.find((c) => c.type === "variable_declarator");
    if (declarator) {
      const nameNode = declarator.childForFieldName("name");
      const valueNode = declarator.childForFieldName("value");
      const isFn =
        valueNode &&
        (valueNode.type === "arrow_function" ||
          valueNode.type === "function_expression" ||
          valueNode.type === "function");
      return {
        symbolName: nameNode ? nameNode.text : null,
        symbolType: isFn ? "function" : "variable",
        innerNode: node,
      };
    }
  }

  // Python assignment (e.g., MY_CONST = ...)
  if (type === "expression_statement") {
    const child = node.firstNamedChild;
    if (child?.type === "assignment") {
      const left = child.childForFieldName("left");
      return { symbolName: left ? left.text : null, symbolType: "variable", innerNode: node };
    }
    // Express-style route or hook call: app.post("/api/query", ...)
    if (child?.type === "call_expression") {
      const fnNode = child.childForFieldName("function");
      const argsNode = child.childForFieldName("arguments");
      const firstArg = argsNode?.firstNamedChild;
      const fnName = fnNode ? fnNode.text : null;
      const label = firstArg?.type === "string" ? `${fnName}(${firstArg.text})` : fnName;
      return { symbolName: label, symbolType: "block", innerNode: node };
    }
  }

  return { symbolName: null, symbolType: "block", innerNode: node };
}

function isStandaloneSemanticNode(symbolType, nodeText, maxChunkChars) {
  if (
    symbolType === "function" ||
    symbolType === "method" ||
    symbolType === "class" ||
    symbolType === "interface" ||
    symbolType === "struct" ||
    symbolType === "impl" ||
    symbolType === "trait" ||
    symbolType === "enum" ||
    symbolType === "namespace"
  ) {
    return true;
  }
  return nodeText.length > maxChunkChars * 0.5;
}

function findContainerBody(node) {
  const bodyField = node.childForFieldName("body");
  if (bodyField) return bodyField;
  return node.namedChildren.find((c) => BODY_WRAPPER_TYPES.has(c.type)) || null;
}

async function splitOversizedText(text, baseStartLine, metadata, fallbackLanguage, maxChunkChars, chunkOverlap) {
  const lang = fallbackLanguage && fallbackLanguage !== "Unsupported" ? fallbackLanguage : "js";
  const safeOverlap = Math.min(chunkOverlap, Math.floor(maxChunkChars / 4));
  let rawChunks;
  try {
    const splitter = RecursiveCharacterTextSplitter.fromLanguage(lang, {
      chunkSize: maxChunkChars,
      chunkOverlap: safeOverlap,
    });
    rawChunks = await splitter.createDocuments([text]);
  } catch {
    const splitter = new RecursiveCharacterTextSplitter({
      chunkSize: maxChunkChars,
      chunkOverlap: safeOverlap,
    });
    rawChunks = await splitter.createDocuments([text]);
  }

  return rawChunks
    .filter((c) => c.pageContent && c.pageContent.trim().length > 0)
    .map((c) => {
      const relFrom = c.metadata?.loc?.lines?.from || 1;
      const relTo = c.metadata?.loc?.lines?.to || relFrom;
      return {
        content: c.pageContent,
        startLine: baseStartLine + (relFrom - 1),
        endLine: baseStartLine + (relTo - 1),
        symbolName: metadata.symbolName,
        symbolType: metadata.symbolType,
        parentScope: metadata.parentScope,
      };
    });
}

async function collectNodeChunks(
  nodes,
  parentScope,
  fallbackLanguage,
  maxChunkChars,
  chunkOverlap,
  outChunks,
) {
  let pendingGroup = null;

  const flushPending = () => {
    if (pendingGroup && pendingGroup.content.trim().length > 0) {
      outChunks.push(pendingGroup);
    }
    pendingGroup = null;
  };

  for (const rawNode of nodes) {
    const nodeText = rawNode.text;
    if (!nodeText || !nodeText.trim()) continue;

    // Skip standalone comment noise unless attached inside a larger block
    if (rawNode.type === "comment" || rawNode.type === "line_comment" || rawNode.type === "block_comment") {
      continue;
    }

    const startLine = rawNode.startPosition.row + 1;
    const endLine = rawNode.endPosition.row + 1;
    const { symbolName, symbolType, innerNode } = extractSymbolInfo(rawNode);

    const isContainer = CONTAINER_NODE_TYPES.has(innerNode.type);
    const isSemantic = isStandaloneSemanticNode(symbolType, nodeText, maxChunkChars);

    // Oversized container (e.g., large class/impl/interface): recurse into its body members
    if (isContainer && nodeText.length > maxChunkChars) {
      flushPending();
      const body = findContainerBody(innerNode);
      if (body && body.namedChildren.length > 0) {
        // Emit container header (signature/fields before body or short summary) if helpful
        const nextScope = symbolName || parentScope;
        await collectNodeChunks(
          body.namedChildren,
          nextScope,
          fallbackLanguage,
          maxChunkChars,
          chunkOverlap,
          outChunks,
        );
        continue;
      }
    }

    // Semantic declaration or large standalone block
    if (isSemantic) {
      flushPending();
      if (nodeText.length <= maxChunkChars) {
        outChunks.push({
          content: nodeText,
          startLine,
          endLine,
          symbolName,
          symbolType,
          parentScope,
        });
      } else {
        const subChunks = await splitOversizedText(
          nodeText,
          startLine,
          { symbolName, symbolType, parentScope },
          fallbackLanguage,
          maxChunkChars,
          chunkOverlap,
        );
        outChunks.push(...subChunks);
      }
      continue;
    }

    // Small non-semantic top-level statements (imports, small constants, config lines):
    // coalesce consecutive items up to maxChunkChars to avoid tiny 1-line chunk spam.
    if (
      pendingGroup &&
      pendingGroup.content.length + 1 + nodeText.length <= maxChunkChars
    ) {
      pendingGroup.content += `\n${nodeText}`;
      pendingGroup.endLine = endLine;
    } else {
      flushPending();
      if (nodeText.length <= maxChunkChars) {
        pendingGroup = {
          content: nodeText,
          startLine,
          endLine,
          symbolName: parentScope ? `${parentScope}` : null,
          symbolType: parentScope ? "block" : "module",
          parentScope,
        };
      } else {
        const subChunks = await splitOversizedText(
          nodeText,
          startLine,
          { symbolName, symbolType, parentScope },
          fallbackLanguage,
          maxChunkChars,
          chunkOverlap,
        );
        outChunks.push(...subChunks);
      }
    }
  }

  flushPending();
}

/**
 * Chunk source code along AST semantic boundaries using Tree-sitter.
 * Falls back to LangChain RecursiveCharacterTextSplitter for unsupported formats
 * or parse failures.
 */
export async function astChunkFile(
  fileContent,
  filePath,
  fallbackLanguage,
  options = {},
) {
  const maxChunkChars = options.chunkSize || DEFAULT_MAX_CHUNK_CHARS;
  const chunkOverlap = options.chunkOverlap || DEFAULT_CHUNK_OVERLAP;

  if (!fileContent || !fileContent.trim()) {
    return [];
  }

  const ext = path.extname(filePath || "").toLowerCase().replace(".", "");
  const wasmLang = EXT_TO_WASM_LANG[ext];

  if (!wasmLang) {
    return splitOversizedText(
      fileContent,
      1,
      { symbolName: null, symbolType: "text", parentScope: null },
      fallbackLanguage,
      maxChunkChars,
      chunkOverlap,
    );
  }

  let tree = null;
  let parser = null;
  try {
    const language = await getLanguage(wasmLang);
    parser = new Parser();
    parser.setLanguage(language);
    tree = parser.parse(fileContent);

    if (!tree || !tree.rootNode) {
      throw new Error("Empty parse tree");
    }

    const chunks = [];
    await collectNodeChunks(
      tree.rootNode.namedChildren,
      null,
      fallbackLanguage,
      maxChunkChars,
      chunkOverlap,
      chunks,
    );

    if (chunks.length === 0) {
      return splitOversizedText(
        fileContent,
        1,
        { symbolName: null, symbolType: "text", parentScope: null },
        fallbackLanguage,
        maxChunkChars,
        chunkOverlap,
      );
    }

    return chunks;
  } catch (err) {
    console.warn(`AST chunking fallback for ${filePath}: ${err.message}`);
    return splitOversizedText(
      fileContent,
      1,
      { symbolName: null, symbolType: "text", parentScope: null },
      fallbackLanguage,
      maxChunkChars,
      chunkOverlap,
    );
  } finally {
    if (tree) tree.delete();
    if (parser) parser.delete();
  }
}
