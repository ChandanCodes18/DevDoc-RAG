# Design & Architecture Decisions Log

This document tracks the technical decisions, architecture choices, and trade-offs wrestled with during the development of DevDoc-RAG.

## 1. Stack Selection
**Decision:** Use React (Vite) + Node.js (Express) + Supabase (PostgreSQL) + Google Gemini.
**Why:**
* **Vite/React:** Provides blazing-fast HMR and a lightweight bundle, making it trivial to deploy as a Single Page Application (SPA) on Vercel.
* **Node.js/Express:** JavaScript end-to-end simplifies development context switching. Express makes handling multipart form data (Multer for zip/file uploads) straightforward.
* **Supabase (pgvector):** Instead of using a dedicated vector database (like Pinecone or Milvus), Supabase allows us to store standard relational data (repositories) alongside high-dimensional vector embeddings (`code_chunks`) in the same database. This dramatically simplifies foreign-key relationships and querying.
* **Google Gemini:** Offers high context windows and excellent coding proficiency. We used `gemini-embedding-001` for vectorization and `gemini-3.5-flash-lite` for fast, cost-effective conversational generation.

## 2. Ingestion Pipeline: GitHub API vs. Git Clone
**Decision:** Fetch repository structures via GitHub Tree API and code via Raw CDN, rather than running `git clone`.
**Why:**
* **Storage Limitations:** PaaS platforms like Render (free tier) have ephemeral file systems and limited disk space. Cloning large repositories to disk could crash the server.
* **Security & Cleanup:** Managing local `.git` folders and cleaning up temporary cloned directories is error-prone.
* **Rate Limits:** The GitHub REST API limits unauthenticated requests to 60/hour. By only using the API for the file tree, and downloading actual file contents via the raw CDN (`raw.githubusercontent.com`), we bypass API rate limits for file content, ensuring we can ingest massive repositories without failing.

## 3. Code Chunking Strategy
**Decision:** Use Tree-sitter AST-aware semantic chunking (`astChunker.js` with `web-tree-sitter@0.20.8` + `tree-sitter-wasms@0.1.13`) targeting a 1200-character budget, with LangChain `RecursiveCharacterTextSplitter.fromLanguage` (1200 / 150) as a fallback for unsupported file types or oversized single nodes.
**Trade-off & Evolution:** 
* *Initial Approach (200 / 50):* Smaller chunks were originally selected under the theory that high-granularity embeddings would target exact lines of code. In practice, 200 characters (~2–3 lines) fragmented functions and classes, destroying contextual semantics. Furthermore, it generated an explosion of chunks (thousands per project), which overwhelmed Google Gemini's 15 RPM rate limit and created thousands of sequential database round-trips that stalled uploads.
* *Second Iteration (1200 / 150 Regex Text Splitting):* Increasing chunk size to 1200 characters reduced total chunk volume by 6–8x and improved grounding, but regex splitting still cut across function/class boundaries whenever a block exceeded 1200 characters and captured no symbol or scope metadata.
* *Current Approach (Tree-sitter AST Semantic Chunking):* `astChunkFile()` parses supported source files into concrete syntax trees, grouping boilerplate top-level statements (`module` chunks), extracting functions/classes/interfaces/structs/routes as complete semantic units, and recursing into oversized containers (e.g., classes) to emit per-method chunks tagged with `parent_scope`. Each chunk persists `symbol_name`, `symbol_type`, and `parent_scope` in `code_chunks` (indexed via `idx_code_chunks_symbol` and `idx_code_chunks_scope`), and `/api/query` injects this metadata into the LLM context. Note: `web-tree-sitter` was aligned to `0.20.8` because `tree-sitter-wasms@0.1.13` grammars use the `0.20.x` WASM `dylink` ABI (`0.27.x` rejected them with a `dylink.0` mismatch).

## 4. Preventing `pgvector` 0-Dimension Crashes
**Decision:** Implement aggressive whitespace filtering prior to embedding generation.
**Why:** 
During testing, LangChain would occasionally yield chunks consisting entirely of whitespace or newlines. When passed to Google's embedding model, it returned an empty array `[]` rather than a 768-dimension vector. When attempting to insert `"[]"` into Supabase's `vector(768)` column, PostgreSQL fatally crashed with `vector must have at least 1 dimension`. We implemented strict `.trim().length > 0` validation and vector length guards before database insertion to ensure pipeline resilience.

## 5. Conversational Memory (History Condensation)
**Decision:** Use an LLM to rewrite follow-up questions into standalone search queries before vector embedding.
**Why:**
Standard RAG pipelines fail on follow-up questions. If a user asks "Explain the auth flow", the vector search finds auth code. If the user then asks "How can I test it?", embedding the word "it" yields useless vector results.
By passing the chat history and the follow-up question to a lightweight LLM first, we rewrite "How can I test it?" into "How to test the authentication flow". This standalone query is then embedded, ensuring accurate cosine similarity search in Supabase.

## 6. Monorepo CI/CD Deployment Architecture
**Decision:** Store the frontend in `client/` and the backend in `/`, deploying frontend to Vercel and backend to Render.
**Trade-off:**
* *Pros:* Single Git repository makes version control and project sharing easy.
* *Cons:* Cloud deployment providers can struggle with nested directories. Vercel sets `NODE_ENV=production` by default, which caused `npm install` to skip `vite` (listed in `devDependencies`), breaking the build.
* *Resolution:* Moved Vite to `dependencies` in `client/package.json` to guarantee installation. Configured the root `package.json` with `"build": "npm --prefix client install && npm --prefix client run build"`, eliminating brittle `cd` shell commands. Removed UI overrides in Vercel to rely purely on source-controlled configuration (`vercel.json`). Added `.npmrc` with `legacy-peer-deps=true` to globally bypass React 19 vs Framer Motion/Orb version conflicts.

## 7. High-Performance Ingestion: Batched Embeddings & Multi-Row SQL Inserts
**Decision:** Ingest chunks in batches of 50 using unified `ingestCodeFiles()`, combining bulk Gemini embedding requests with multi-row SQL inserts.
**Why:**
* *API Rate Limits:* Google Gemini's free tier imposes a strict 15 Requests Per Minute (RPM) quota. Calling `embedDocuments()` sequentially file-by-file exceeded 15 RPM on medium projects, triggering LangChain exponential backoff sleeps (pausing 5s, 10s, 20s) and making uploads take several minutes. Batching 50 chunks per request reduces API calls from 50+ to ~4–6 calls total.
* *Database Latency:* Sequential single-row inserts (`await pool.query(...)` in a loop) incurred 50ms network round-trip latency per chunk over remote connections to Supabase. Multi-row parameterized queries (`INSERT INTO code_chunks VALUES ($1..$7), ($8..$14)...`) reduced 2,000 queries to ~5 queries, dropping database write time from 100+ seconds to under 1 second (a 50x–100x performance leap).

## 8. GitHub API Rate Limit Mitigation & Resilient Authentication
**Decision:** Add conditional `GITHUB_TOKEN` authorization headers, parallel raw file downloading (concurrency of 10), and informative HTTP error messaging.
**Why:**
* *Shared IP Exhaustion:* When hosted on platforms like Render or Vercel, unauthenticated requests to GitHub share outbound IPs with thousands of containers, immediately hitting GitHub's 60 req/hour limit (`403 rate limit exceeded`).
* *Authorization Header Safety:* Sending `Authorization: Bearer undefined` when no token was configured caused GitHub to reject requests with `401 Bad credentials`. We implemented token trimming and presence validation (`getGithubHeaders()`), coupled with user-friendly error messages that explicitly direct developers to set their `GITHUB_TOKEN`.
* *Parallel Raw CDN Fetching:* Instead of sequentially downloading files via `raw.githubusercontent.com`, we download in parallel slices of 10 files using `Promise.all()`, reducing download time from ~30s to ~2s.

## 9. Noise, Lockfile, and Bundle Filtering (`isIgnoredPath`)
**Decision:** Systematically exclude build artifacts, dependencies, lockfiles, minified files, source maps, and files $> 150\text{ KB}$.
**Why:**
A single bundled or minified file (e.g., `dist/assets/index.js`) or lockfile (`package-lock.json`) can exceed 1 MB with tens of thousands of lines. If ingested, it creates thousands of useless vector chunks, bloats the database, degrades retrieval accuracy, and freezes the server. Implementing `isIgnoredPath()` ensures only meaningful, non-generated source code is indexed.

---

## 10. Frontend Architecture & UI/UX Decisions

### 10.1 Multi-Session State Management (`messagesByChat`)
**Problem:** Chat history was previously stored in a single global `messages` array, causing all projects and chats to display the exact same content when switching tabs.
**Decision:** Implemented a dictionary state (`messagesByChat`) mapping each unique `chatId` to its own array of messages, properly isolating session histories across projects and threads.

### 10.2 Removal of Mock Initial Data
**Problem:** The application initially loaded hardcoded, fake repository and chat data by default.
**Decision:** Removed all mock data and initialized state arrays to `[]`. Because `server.js` does not yet expose `GET` endpoints for persisting and fetching historical chat sessions from the database, chat state is maintained cleanly in memory for the active session.

### 10.3 Custom Framer Motion Dialogs (`CustomDialog`)
**Problem:** Native browser `prompt()` and `confirm()` windows broke visual immersion and looked jarring against the dark SaaS theme.
**Decision:** Built a custom React `CustomDialog` component powered by Framer Motion (`AnimatePresence`) to handle rename and delete confirmations seamlessly inside the DOM.

### 10.4 Bot Avatar Iconography (`>_` Dev Terminal)
**Problem:** The original `"AI"` text bubble was uninspired and lacked developer-tool identity.
**Decision:** Designed and implemented a minimal, transparent line-art Dev Terminal (`>_`) SVG icon (selected after reviewing 6 generated mockup options) with a blinking cursor (`.terminal-cursor`) restricted to active loading states and the latest message.

### 10.5 Global Scope for `UploadPanel`
**Problem:** The "Attach" button on the Welcome screen had no effect because `UploadPanel` was nested inside a conditional block that only mounted when `inChat` was `true`.
**Decision:** Hoisted `UploadPanel` to the root of `main-area` and relied on its internal `AnimatePresence` so users can attach/import repositories globally regardless of whether a chat is active.

---

## 11. Platform Evolution: Codebase Intelligence Roadmap & Prioritization

### Strategic Positioning
Rather than positioning the project merely as a "RAG chatbot for code," the platform is positioned as:
> **An AI-powered Codebase Intelligence Platform that can ingest, understand, retrieve, analyze, explain, and reason over an entire software repository.**

This shifts the architecture from naive text retrieval to a structured representation of software systems.

---

### Current State Audit

| Capability | Status | Current Implementation in Repository |
| :--- | :---: | :--- |
| **GitHub Ingestion** | 🟢 Fully Developed | Recursive tree fetch via GitHub Tree API (`?recursive=1`), parallel raw CDN downloading, token auth protection (`server.js`). |
| **ZIP Ingestion** | 🟢 Fully Developed | In-memory buffer extraction via `adm-zip` with path and noise filtering. |
| **Language Detection** | 🟢 Fully Developed | Static map covering 20+ languages (`EXTENSION_TO_LANGUAGE`). |
| **Batching & Rate Limit Handling** | 🟢 Fully Developed | Batched Gemini embeddings (50 chunks/batch) and parameterized 10-column multi-row SQL inserts (`ingestCodeFiles` shared across ZIP, GitHub, and `/api/upload` in `server.js`). |
| **Conversational Memory** | 🟢 Fully Developed | Chat history condensation into standalone queries using Gemini (`server.js`). |
| **Vector Similarity Search** | 🟢 Fully Developed | Supabase `pgvector` cosine similarity (`<=>`), retrieving top candidate chunks. |
| **Embedding Caching** | 🟢 Fully Developed | In-memory LRU cache (`lru-cache`) for search query embeddings. |
| **Chat UI & Code Highlighting** | 🟢 Fully Developed | React + Vite frontend with `react-syntax-highlighter` (VS Code Dark theme), project switcher sidebar, and Orb status indicator. |
| **Code Chunking** | 🟢 Fully Developed | Tree-sitter AST semantic chunking (`astChunker.js` via `web-tree-sitter@0.20.8` + `tree-sitter-wasms@0.1.13`), with class-method recursion, boilerplate coalescing, and `1200 / 150` LangChain fallback for unsupported formats/oversized blocks. |
| **AST Parsing & Symbol Extraction** | 🟢 Fully Developed | Extracts `symbol_name`, `symbol_type`, and `parent_scope` per chunk, persists them to `code_chunks` (with `(repo_id, symbol_name)` and `(repo_id, parent_scope)` B-tree indexes), and injects symbol/scope headers into `/api/query` LLM context. |
| **Citations & Grounding** | 🟢 Fully Developed | Line-numbered `Code Context` + Gemini JSON mode (`{ answer, citations }`), programmatic claim-to-chunk verification (`citationUtils.js`), `GET /api/repos/:repoId/file` fallback, clickable inline & footer citation badges (`MessageBubble.jsx`), and line-highlighted `CodePanel` viewer. |
| **Repo Structure Awareness** | 🟡 Partially Developed | Injects flat `SELECT DISTINCT file_path` list into the prompt. Lacks directory hierarchies and dependency relations. |
| **Code Review & Analysis** | 🟡 Partially Developed | Prompt-based review directives. Lacks dedicated static analysis / OWASP rule engines and structured JSON findings output. |
| **Hybrid Search (BM25 + Vector)** | 🔴 Not Developed | Purely vector cosine search; lacks full-text / keyword search (`tsvector`) and Reciprocal Rank Fusion (RRF). |
| **Reranking** | 🔴 Not Developed | Raw vector distance matches are passed straight to the LLM without reranking. |
| **Code Knowledge Graph** | 🔴 Not Developed | No relational graph representation (`CALLS`, `IMPORTS`, `IMPLEMENTS`). |
| **Flow & Architecture Visualizer** | 🔴 Not Developed | No visual execution flow diagrams (Mermaid / React Flow) or interactive node navigation. |
| **Git Intelligence** | 🔴 Not Developed | No git commit history, commit messages, authors, or `git blame` ingested. |
| **Security & OWASP Scanning** | 🔴 Not Developed | No automated vulnerability or secret detection engine. |
| **Test Intelligence** | 🔴 Not Developed | No mapping between test files and source implementation units. |
| **Human-in-the-Loop Patching** | 🔴 Not Developed | No unified diff viewer or patch approval workflow. |
| **RAG Evaluation Harness** | 🔴 Not Developed | No benchmark dataset or automated calculation of Recall@K, MRR, or Faithfulness. |
| **Observability Telemetry** | 🔴 Not Developed | No query latency breakdown (retrieval vs. rerank vs. LLM) or token tracking exposed in UI. |
| **Incremental Indexing** | 🔴 Not Developed | Re-ingesting a repository embeds everything from scratch; lacks content-hash change detection. |

---

### Features to be Implemented (Priority-Wise Roadmap)

```text
       Phase 1 (Foundations)           Phase 2 (The "Wow" Factor)          Phase 3 (Production Proof)
   ┌───────────────────────────┐     ┌────────────────────────────┐     ┌───────────────────────────┐
   │ ✓ AST / Tree-sitter       │     │ • Code Knowledge Graph     │     │ • RAG Evaluation Suite    │
   │ • Hybrid Search (Vector   │ ──> │ • Interactive Flow Viz     │ ──> │ • Observability Telemetry │
   │   + BM25/tsvector)        │     │ ✓ Interactive Citations UI │     │ • Incremental Indexing    │
   │ • Reranking Layer         │     │ • Structured Code Review   │     │ • Patch / Diff Approvals  │
   └───────────────────────────┘     └────────────────────────────┘     └───────────────────────────┘
```

#### Priority 1: High-Leverage Search & Retrieval Foundations
*Objective: Eliminate chunk boundary fragmentation and keyword misses before building graph layers.*

1. **AST-Aware Semantic Chunking (Tree-sitter) — ✅ Implemented**
   * **Problem:** Text splitters cut across functions or split logic arbitrarily based on character counts.
   * **Solution Implemented:** Added `astChunker.js` using `web-tree-sitter@0.20.8` + `tree-sitter-wasms@0.1.13` to chunk code along semantic boundaries (functions, methods, classes, interfaces, structs, `impl` blocks, and route handlers) with LangChain fallback for unsupported formats.
   * **Metadata & Schema:** Added `symbol_name`, `symbol_type`, and `parent_scope` columns plus `idx_code_chunks_symbol` and `idx_code_chunks_scope` indexes to `code_chunks` in Supabase, wired into `ingestCodeFiles()` and `/api/query` in `server.js`.
2. **Hybrid Search with Reciprocal Rank Fusion (RRF)**
   * **Problem:** Vector search frequently misses exact symbol queries (e.g., `generateAccessToken`, `PORT`).
   * **Solution:** Add PostgreSQL full-text search (`tsvector` + GIN index on code chunks). Execute parallel semantic vector search (`<=>`) and keyword search (`ts_rank`), combining top results using RRF:
     $$\text{RRF Score}(d) = \sum_{m \in M} \frac{1}{k + r_m(d)}$$
3. **Cross-Encoder / Lightweight Reranking Layer**
   * **Problem:** Top vector distances do not always correlate with actual question relevance.
   * **Solution:** Retrieve top 20 candidate chunks from Hybrid Search, run them through a lightweight cross-encoder or Gemini Flash reranker, and select the top 5–7 highest-relevance chunks for the prompt context.
4. **First-Class Interactive Citations & Source Viewer — ✅ Implemented**
   * **Problem:** Citations were plain text strings with no verification or interactive code inspection.
   * **Solution Implemented:** `/api/query` passes line-numbered `Code Context` and enforces Gemini JSON mode (`{ answer, citations }`), then `citationUtils.js` validates each citation's file path and line overlap against retrieved PostgreSQL chunks (`verified`, `inRetrievedContext`, `existsInRepo`, `sources`, `grounding`). Added `GET /api/repos/:repoId/file` for on-demand chunk lookup. In the frontend, `MessageBubble.jsx` renders clickable inline pills and a verification/sources footer, opening `CodePanel.jsx` with accurate `startingLineNumber`, auto-scroll, and highlighted cited lines.

---

#### Priority 2: Code Knowledge Graph & Visual Intelligence
*Objective: Differentiate the platform from standard chatbots by modeling structural call hierarchies and visual flows.*

1. **Static Call & Dependency Graph**
   * **Problem:** RAG answers struggle with questions like *"What functions call `processPayment()`?"* or *"Trace the path from API route to database."*
   * **Solution:** Extract `import` statements, exported symbols, and function invocations during AST parsing. Store graph nodes (`File`, `Class`, `Function`, `Endpoint`) and edges (`IMPORTS`, `CONTAINS`, `CALLS`) in PostgreSQL.
2. **Interactive Code Flow Visualization**
   * **Problem:** Complex architectural execution flows are difficult to digest through text alone.
   * **Solution:** Generate dynamic Mermaid or React Flow diagrams for execution flows (e.g., API $\to$ Controller $\to$ Service $\to$ DB). Enable clicking any node in the diagram to inspect its underlying source code.
3. **Multi-Level Repository Reasoning**
   * **Solution:** Support hierarchical queries at four distinct scopes:
     * *File/Function Level:* Local logic explanation and unit test generation.
     * *Module Level:* Component boundaries and internal data flow.
     * *Cross-Module Level:* Service-to-service communication and database transaction paths.
     * *System Level:* Architecture patterns (MVC, Hexagonal, Event-Driven) backed by code evidence.

---

#### Priority 3: Deep Developer Tooling (Review, Security, Git)
*Objective: Provide actionable, engineering-grade diagnosis rather than generic conversation.*

1. **Structured Automated Code Review & Security Scanner**
   * **Solution:** Implement dedicated audit routines outputting typed findings:
     `{ id, severity: "CRITICAL" | "WARNING" | "INFO", category: "OWASP-SQLi" | "Performance" | "Maintainability", file, start_line, end_line, explanation, suggestedFix }`.
   * Render color-coded findings cards in the frontend with direct code anchors.
2. **Git History & Blame Intelligence**
   * **Solution:** Ingest recent commit history and author metadata via GitHub Commits API.
   * Enable contextual queries: *"Why was this authentication logic changed?"*, *"Who introduced this bug?"*, or *"Which files experience the highest churn?"*.
3. **Human-in-the-Loop Patch Generation**
   * **Solution:** Allow users to request fixes or optimizations, generating standard unified diffs (`git diff`).
   * Provide a side-by-side diff viewer in the UI with a "Copy Patch" or "Download `.patch`" action requiring explicit developer approval.

---

#### Priority 4: Production Engineering, Evaluation & Observability
*Objective: Demonstrate rigorous ML/AI engineering practices and production scalability.*

1. **Automated RAG Evaluation Harness**
   * **Solution:** Create a benchmark suite with 20 ground-truth query-to-source pairs for a reference codebase.
   * Measure and record:
     * **Recall@K & MRR:** Retrieval hit rate and ranking accuracy.
     * **Citation Precision & Faithfulness:** Accuracy of claims attributed to code chunks.
2. **Observability & Telemetry Drawer**
   * **Solution:** Expose live operational performance metrics for each query in the UI:
     `Total Latency: 1.4s | Retrieval: 180ms | Rerank: 90ms | LLM: 1.1s | Chunks Evaluated: 20 | Tokens: 1,650`.
3. **Incremental Indexing & Change-Set Invalidation**
   * **Solution:** Compute SHA-256 hashes for all indexed files.
   * On re-upload or GitHub branch update, diff the file hashes against the database and only chunk, embed, and graph the modified files, reducing re-indexing time by up to 95%.
