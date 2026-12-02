import { useEffect, useRef } from 'react';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';

export default function CodePanel({ content, onClose }) {
  const {
    language,
    code,
    filename,
    startingLineNumber = 1,
    highlightStart = null,
    highlightEnd = null,
    symbolName = null,
    symbolType = null,
    parentScope = null,
    verified = null,
  } = content;

  const bodyRef = useRef(null);

  useEffect(() => {
    if (!highlightStart || !bodyRef.current) return;
    const target = bodyRef.current.querySelector('[data-highlighted="true"]');
    if (target) {
      target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [code, highlightStart, highlightEnd]);

  const hasRange = highlightStart != null;
  const effectiveEnd = highlightEnd ?? highlightStart;
  const rangeLabel = hasRange
    ? highlightStart === effectiveEnd
      ? `Line ${highlightStart}`
      : `Lines ${highlightStart}-${effectiveEnd}`
    : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="code-panel-header">
        <div className="code-panel-tab" title={filename}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {filename || `snippet.${language}`}
          </span>
        </div>
        <span className="code-block-lang">{language}</span>
        <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'flex', padding: '4px' }} aria-label="Close code panel">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>

      {(rangeLabel || symbolName || verified !== null) && (
        <div className="code-panel-meta">
          {verified !== null && (
            <span className={`grounding-badge ${verified ? 'verified' : 'partial'}`}>
              <span className="citation-dot" aria-hidden="true" />
              {verified ? 'Verified' : 'Unverified'}
            </span>
          )}
          {rangeLabel && <span className="code-panel-meta-pill">{rangeLabel}</span>}
          {symbolName && (
            <span className="code-panel-meta-pill" title={parentScope ? `Inside ${parentScope}` : undefined}>
              {symbolName}
              {symbolType ? ` (${symbolType})` : ''}
            </span>
          )}
        </div>
      )}

      <div className="code-panel-body" ref={bodyRef}>
        <SyntaxHighlighter
          style={vscDarkPlus}
          language={language || 'text'}
          showLineNumbers
          startingLineNumber={startingLineNumber}
          wrapLines
          lineProps={(lineNumber) => {
            const isHighlighted =
              hasRange && lineNumber >= highlightStart && lineNumber <= effectiveEnd;
            return isHighlighted
              ? {
                  'data-highlighted': 'true',
                  style: {
                    display: 'block',
                    backgroundColor: 'rgba(194, 107, 226, 0.16)',
                    borderLeft: '3px solid #c26be2',
                    marginLeft: '-3px',
                    paddingLeft: '3px',
                  },
                }
              : { style: { display: 'block' } };
          }}
          lineNumberStyle={{ color: 'var(--text-muted)', fontSize: '12px', userSelect: 'none', minWidth: '42px' }}
          PreTag="div"
          customStyle={{
            margin: 0,
            borderRadius: 0,
            background: 'var(--bg-code)',
            fontSize: '13px',
            lineHeight: '1.7',
            minHeight: '100%',
          }}
        >
          {code || '// Source snippet unavailable for this citation.'}
        </SyntaxHighlighter>
      </div>
    </div>
  );
}
