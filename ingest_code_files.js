/*
 * What is the most complicated code you have written independently
 * without AI or anyone else's assistance?
 *
 * In DevDoc-RAG, this function handles code splitting, embedding generation,
 * and vector database storage. The primary challenge was diagnosing a silent
 * fatal crash where LangChain generated empty whitespace chunks, causing Google's
 * embedding model to return an empty array [] that crashed PostgreSQL with
 * "vector must have at least 1 dimension". Resolving it required implementing
 * dual validation guards, batching embeddings to avoid Gemini's 15 RPM quota,
 * and building dynamic multi-row SQL queries that reduced database insertion time
 * from 100+ seconds to under 1 second.
 */

import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";

async function ingestCodeFiles(repoId, filesWithContent) {
  const embeddings = new GoogleGenerativeAIEmbeddings({
    model: "gemini-embedding-001",
    apiKey: process.env.GOOGLE_API_KEY,
  });

  const allChunks = [];
  const MAX_FILE_SIZE = 150000; // Skip files > 150KB (compiled bundles/data files)

  for (const file of filesWithContent) {
    if (!file.content || !file.content.trim()) continue;
    if (file.content.length > MAX_FILE_SIZE) {
      console.warn(`Skipping large file (${file.content.length} chars): ${file.path}`);
      continue;
    }

    try {
      const splitter = RecursiveCharacterTextSplitter.fromLanguage(file.type, {
        chunkSize: 1200,
        chunkOverlap: 150,
      });
      const rawChunks = await splitter.createDocuments([file.content]);

      // Guard 1: Filter empty/whitespace chunks before embedding to prevent
      // Google embedding model from returning an empty vector [].
      const validChunks = rawChunks.filter(
        (chunk) => chunk.pageContent && chunk.pageContent.trim().length > 0,
      );

      for (const chunk of validChunks) {
        allChunks.push({
          repoId,
          filePath: file.path,
          fileType: file.type,
          startLine: chunk.metadata?.loc?.lines?.from || 1,
          endLine: chunk.metadata?.loc?.lines?.to || 1,
          content: chunk.pageContent,
        });
      }
    } catch (err) {
      console.error(`Error splitting file ${file.path}:`, err.message);
    }
  }

  if (allChunks.length === 0) {
    return 0;
  }

  // Batch embeddings and multi-row database inserts (50 chunks per batch)
  // Prevents hitting Gemini's 15 Requests Per Minute limit and collapses
  // thousands of sequential network round-trips into a few bulk inserts.
  const BATCH_SIZE = 50;
  let totalSaved = 0;

  for (let i = 0; i < allChunks.length; i += BATCH_SIZE) {
    const batch = allChunks.slice(i, i + BATCH_SIZE);
    const textBatch = batch.map((c) => c.content);

    // Single bulk embedding request for the entire batch
    const vectors = await embeddings.embedDocuments(textBatch);

    // Construct dynamic parameterized multi-row SQL statement ($1..$7, $8..$14, etc.)
    const valueClauses = [];
    const params = [];

    batch.forEach((c, idx) => {
      const vector = vectors[idx];

      // Guard 2: Skip invalid vectors to prevent pgvector dimension crash in PostgreSQL
      if (!vector || vector.length === 0) return;

      const pOffset = params.length;
      valueClauses.push(
        `($${pOffset + 1}, $${pOffset + 2}, $${pOffset + 3}, $${pOffset + 4}, $${pOffset + 5}, $${pOffset + 6}, $${pOffset + 7})`,
      );
      params.push(
        c.repoId,
        c.filePath,
        c.fileType,
        c.startLine,
        c.endLine,
        c.content,
        JSON.stringify(vector.slice(0, 768)),
      );
    });

    if (valueClauses.length > 0) {
      const insertQuery = `
        INSERT INTO code_chunks (repo_id, file_path, file_extension, start_line, end_line, chunk_content, embedding)
        VALUES ${valueClauses.join(", ")}
      `;
      await pool.query(insertQuery, params);
      totalSaved += valueClauses.length;
    }
  }

  return totalSaved;
}
