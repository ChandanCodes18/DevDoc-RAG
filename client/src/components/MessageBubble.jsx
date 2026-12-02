import { useState } from 'react';
import { motion } from 'framer-motion';
import ReactMarkdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';

const MSG_VARIANTS = {
  hidden: { opacity: 0, y: 6 },
  visible: { opacity: 1, y: 0 },
};

const MSG_TRANSITION = { duration: 0.28, ease: [0.22, 1, 0.36, 1] };

function BotGlyph({ isBlinking }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="4 7 11 12 4 17" />
      <line className={isBlinking ? "terminal-cursor" : ""} x1="13" y1="19" x2="20" y2="19" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor">
      <path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z" />
      <path d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor">
      <path d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z" />
    </svg>
  );
}

function ExternalLinkIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" />
    </svg>
  );
}

function FileCodeIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
    </svg>
  );
}

function DiagramIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--accent)' }}>
      <circle cx="18" cy="18" r="3"/>
      <circle cx="6" cy="6" r="3"/>
      <path d="M13 6h3a2 2 0 0 1 2 2v7"/>
      <line x1="6" y1="9" x2="6" y2="21"/>
    </svg>
  );
}

function normalizePath(p) {
  return String(p || '').trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').toLowerCase();
}

function pathsMatch(a, b) {
  const na = normalizePath(a);
  const nb = normalizePath(b);
  return Boolean(na && nb && (na === nb || na.endsWith(`/${nb}`) || nb.endsWith(`/${na}`)));
}

/**
 * Convert `[filepath Lines X-Y]` prose citations into clickable `#cite:` markdown links
 * without touching fenced code blocks or inline code spans.
 */
function linkifyInlineCitations(markdown) {
  if (!markdown || typeof markdown !== 'string') return '';
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return segments
    .map((seg) => {
      if (seg.startsWith('```') || seg.startsWith('`')) return seg;
      return seg.replace(
        /\[([^\]\n]+?)\s+Lines?\s+(\d+)(?:\s*[-–]\s*(\d+))?\](?!\()/gi,
        (_, rawPath, sStr, eStr) => {
          const filePath = rawPath.trim();
          const start = parseInt(sStr, 10);
          const end = eStr ? parseInt(eStr, 10) : start;
          const shortName = filePath.split('/').pop();
          const label = start === end ? `${shortName}:${start}` : `${shortName}:${start}-${end}`;
          const payload = encodeURIComponent(JSON.stringify({ filePath, startLine: start, endLine: end }));
          return `[${label}](#cite:${payload})`;
        },
      );
    })
    .join('');
}

/* ── Code block component with copy + view-in-panel ── */
function CodeBlock({ language, code, onShowInPanel }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  const handleViewInPanel = () => {
    if (onShowInPanel) {
      onShowInPanel(language || 'text', code, `${language || 'snippet'} snippet`);
    }
  };

  return (
    <div className="code-block-wrap">
      <div className="code-block-header">
        <div className="code-block-header-left">
          {language === 'mermaid' ? (
            <>
              <DiagramIcon />
              <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Diagram</span>
            </>
          ) : (
            <span className="code-block-lang">{language || 'text'}</span>
          )}
        </div>

        <div className="code-block-header-actions">
          {language !== 'mermaid' && onShowInPanel && (
            <button className="code-view-panel-btn" onClick={handleViewInPanel} title="View in code panel">
              <ExternalLinkIcon />
              Panel
            </button>
          )}
          <button className={`code-copy-btn${copied ? ' copied' : ''}`} onClick={handleCopy} title="Copy code">
            {copied ? <CheckIcon /> : <CopyIcon />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>

      <div className="code-block-body">
        {language === 'mermaid' ? (
          <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px', background: 'var(--bg-code)' }}>
            <div style={{ background: 'var(--accent)', color: '#fff', padding: '5px 16px', borderRadius: '4px', fontSize: '12px', fontWeight: '500' }}>Incoming Request</div>
            <div style={{ width: '2px', height: '18px', background: 'var(--border-mid)' }} />
            <div style={{ background: 'var(--bg-elevated)', color: 'var(--text-primary)', padding: '5px 16px', borderRadius: '4px', fontSize: '12px', fontWeight: '500', border: '1px solid var(--border-mid)' }}>Next.js Middleware</div>
            <div style={{ width: '2px', height: '18px', background: 'var(--border-mid)' }} />
            <div style={{ background: 'rgba(34,197,94,0.1)', color: '#10b981', padding: '5px 16px', borderRadius: '4px', fontSize: '12px', fontWeight: '500', border: '1px solid rgba(34,197,94,0.2)' }}>Has Valid JWT?</div>
            <div style={{ display: 'flex', gap: '60px', marginTop: '8px' }}>
              <div style={{ background: 'var(--bg-elevated)', color: 'var(--text-secondary)', padding: '5px 14px', borderRadius: '4px', fontSize: '12px', fontWeight: '500', border: '1px solid var(--border-dim)' }}>Redirect /login</div>
              <div style={{ background: 'var(--bg-elevated)', color: 'var(--text-secondary)', padding: '5px 14px', borderRadius: '4px', fontSize: '12px', fontWeight: '500', border: '1px solid var(--border-dim)' }}>Verify &amp; Refresh</div>
            </div>
          </div>
        ) : (
          <SyntaxHighlighter
            style={vscDarkPlus}
            language={language || 'text'}
            PreTag="div"
            customStyle={{ margin: 0, borderRadius: 0, background: 'var(--bg-code)', fontSize: '13px', lineHeight: '1.65' }}
          >
            {code}
          </SyntaxHighlighter>
        )}
      </div>
    </div>
  );
}

function findMatchingCitation(target, citations = [], sources = []) {
  const fromCitations = citations.find(
    (c) => pathsMatch(c.filePath, target.filePath) && c.startLine <= target.endLine && c.endLine >= target.startLine,
  );
  if (fromCitations) return fromCitations;

  const fromSources = sources.find(
    (s) => pathsMatch(s.filePath, target.filePath) && s.startLine <= target.endLine && s.endLine >= target.startLine,
  );
  if (fromSources) {
    return {
      ...fromSources,
      startLine: target.startLine,
      endLine: target.endLine,
      chunkStartLine: fromSources.startLine,
      chunkEndLine: fromSources.endLine,
      verified: true,
    };
  }
  return {
    filePath: target.filePath,
    startLine: target.startLine,
    endLine: target.endLine,
    verified: false,
    code: null,
  };
}

function makeMarkdownComponents(onShowInPanel, citations, sources, onOpenCitation) {
  return {
    code({ inline, className, children, ...props }) {
      const match = /language-(\w+)/.exec(className || '');
      const language = match ? match[1] : 'text';
      const code = String(children).replace(/\n$/, '');

      if (!inline && match) {
        return <CodeBlock language={language} code={code} onShowInPanel={onShowInPanel} />;
      }
      return <code className={className} {...props}>{children}</code>;
    },
    a({ href, children, ...props }) {
      if (href && href.startsWith('#cite:')) {
        try {
          const parsed = JSON.parse(decodeURIComponent(href.slice('#cite:'.length)));
          const resolved = findMatchingCitation(parsed, citations, sources);
          const statusClass = resolved.verified ? 'verified' : 'unverified';
          return (
            <button
              type="button"
              className={`citation-pill ${statusClass}`}
              onClick={() => onOpenCitation && onOpenCitation(resolved)}
              title={
                resolved.verified
                  ? `Verified source: ${resolved.filePath} (Lines ${resolved.startLine}-${resolved.endLine})`
                  : `Inspect ${resolved.filePath} (Lines ${resolved.startLine}-${resolved.endLine})`
              }
            >
              <span className="citation-dot" aria-hidden="true" />
              <span>{children}</span>
            </button>
          );
        } catch {
          // Fall through to standard anchor
        }
      }
      return (
        <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
          {children}
        </a>
      );
    },
  };
}

export default function MessageBubble({ message, onShowInPanel, onOpenCitation, isLatest }) {
  const { sender, text, citations = [], sources = [], grounding = null } = message;
  const [showSources, setShowSources] = useState(false);

  if (sender === 'user') {
    return (
      <motion.div className="message-row user" variants={MSG_VARIANTS} initial="hidden" animate="visible" transition={MSG_TRANSITION}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
          <div className="bubble-user">
            {text}
          </div>
        </div>
      </motion.div>
    );
  }

  const mdComponents = makeMarkdownComponents(onShowInPanel, citations, sources, onOpenCitation);
  const textWithDiagram = text.includes("Here's how it flows:") && !text.includes('```mermaid')
      ? text + '\n\n```mermaid\nflowchart TD\nIncoming Request\n```\n' : text;
  const preparedMarkdown = linkifyInlineCitations(textWithDiagram);

  const hasGroundingUI = citations.length > 0 || sources.length > 0;
  const verifiedCount = grounding?.verifiedCount ?? citations.filter((c) => c.verified).length;
  const totalCitations = grounding?.totalCitations ?? citations.length;
  const allVerified = totalCitations > 0 && verifiedCount === totalCitations;

  return (
    <motion.div className="message-row bot" variants={MSG_VARIANTS} initial="hidden" animate="visible" transition={MSG_TRANSITION}>
      <div className="bot-avatar" aria-hidden="true">
        <BotGlyph isBlinking={isLatest} />
      </div>
      <div className="bubble-bot">
        <ReactMarkdown components={mdComponents}>
          {preparedMarkdown}
        </ReactMarkdown>

        {hasGroundingUI && (
          <div className="citations-strip">
            <div className="citations-strip-header">
              <div className="citations-strip-title">
                {totalCitations > 0 && (
                  <span className={`grounding-badge ${allVerified ? 'verified' : 'partial'}`}>
                    <span className="citation-dot" aria-hidden="true" />
                    {verifiedCount}/{totalCitations} citations verified
                  </span>
                )}
                {sources.length > 0 && (
                  <button
                    type="button"
                    className="sources-toggle-btn"
                    onClick={() => setShowSources((v) => !v)}
                  >
                    {showSources ? 'Hide retrieved context' : `Retrieved context (${sources.length})`}
                  </button>
                )}
              </div>
            </div>

            {citations.length > 0 && (
              <div className="citations-chip-list">
                {citations.map((cit) => {
                  const shortFile = cit.filePath?.split('/').pop() || cit.filePath;
                  const range = cit.startLine === cit.endLine ? `L${cit.startLine}` : `L${cit.startLine}-${cit.endLine}`;
                  return (
                    <button
                      key={`${cit.id}-${cit.filePath}-${cit.startLine}`}
                      type="button"
                      className={`citation-card ${cit.verified ? 'verified' : 'unverified'}`}
                      onClick={() => onOpenCitation && onOpenCitation(cit)}
                      title={cit.claim || `${cit.filePath} (${range})`}
                    >
                      <FileCodeIcon />
                      <span className="citation-card-file">{shortFile}</span>
                      <span className="citation-card-lines">{range}</span>
                      {cit.symbolName && <span className="citation-card-symbol">{cit.symbolName}</span>}
                    </button>
                  );
                })}
              </div>
            )}

            {showSources && sources.length > 0 && (
              <div className="sources-drawer">
                {sources.map((src) => (
                  <button
                    key={`${src.id}-${src.filePath}-${src.startLine}`}
                    type="button"
                    className="source-row"
                    onClick={() =>
                      onOpenCitation &&
                      onOpenCitation({
                        ...src,
                        chunkStartLine: src.startLine,
                        chunkEndLine: src.endLine,
                        verified: true,
                      })
                    }
                  >
                    <span className="source-row-path">{src.filePath}</span>
                    <span className="source-row-meta">
                      {src.symbolName ? `${src.symbolName} · ` : ''}L{src.startLine}-{src.endLine} · {(src.similarity * 100).toFixed(0)}%
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </motion.div>
  );
}
