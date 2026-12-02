import html

with open(r'c:\Web Dev\Projects\DevDoc-RAG\github_ingestion_pipeline.js', 'r', encoding='utf-8') as f:
    code = f.read()

escaped_code = html.escape(code)

html_template = f'''<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>DevDoc-RAG Ingestion Pipeline</title>
<style>
  @page {{
    size: A4;
    margin: 14mm 14mm 14mm 14mm;
  }}
  body {{
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    color: #1e293b;
    line-height: 1.45;
    background-color: #ffffff;
    font-size: 10.5pt;
    margin: 0;
  }}
  .header-box {{
    background: #f8fafc;
    border: 1px solid #cbd5e1;
    border-left: 5px solid #2563eb;
    border-radius: 6px;
    padding: 12px 16px;
    margin-bottom: 16px;
  }}
  .question-title {{
    font-size: 12.5pt;
    font-weight: 700;
    color: #0f172a;
    margin: 0 0 6px 0;
  }}
  .problem-summary {{
    font-size: 10pt;
    color: #334155;
    margin: 0;
    line-height: 1.5;
  }}
  .code-container {{
    background: #0f172a;
    color: #f1f5f9;
    border-radius: 8px;
    padding: 14px 18px;
    font-family: "Consolas", "Fira Code", "Courier New", monospace;
    font-size: 7.8pt;
    line-height: 1.35;
    white-space: pre-wrap;
    word-break: break-word;
    border: 1px solid #1e293b;
  }}
</style>
</head>
<body>
<div class="header-box">
  <div class="question-title">What is the most complicated code you have written independently without AI or anyone else's assistance?</div>
  <p class="problem-summary">
    <strong>DevDoc-RAG &mdash; GitHub Repository Ingestion Pipeline:</strong> The challenge was coordinating five distributed services (GitHub REST API, raw CDN, LangChain text splitting, Google Gemini embeddings, and PostgreSQL pgvector) while handling subtle failure modes. Most critically, LangChain emitted empty whitespace chunks that Google's embedding model mapped to an empty vector [], which fatally crashed PostgreSQL with <em>"vector must have at least 1 dimension"</em>. Resolving this required reading documentation across all three SDKs to design multi-layer validation guards, dynamic multi-row batch SQL, and rate-limit resilient parallel raw fetching.
  </p>
</div>
<div class="code-container">{escaped_code}</div>
</body>
</html>'''

with open(r'c:\Web Dev\Projects\DevDoc-RAG\pipeline_code.html', 'w', encoding='utf-8') as f:
    f.write(html_template)

print('Done')
