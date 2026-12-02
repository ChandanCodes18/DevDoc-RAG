import os
from fpdf import FPDF

class PDF(FPDF):
    def header(self):
        self.set_font('Helvetica', 'I', 8)
        self.set_text_color(140, 140, 140)
        self.cell(0, 6, 'DevDoc-RAG - GitHub Repository Ingestion Pipeline', 0, 1, 'R')
        self.ln(2)

    def footer(self):
        self.set_y(-12)
        self.set_font('Helvetica', 'I', 8)
        self.set_text_color(140, 140, 140)
        self.cell(0, 8, f'Page {self.page_no()}', 0, 0, 'C')

def sanitize(text):
    # Map common unicode punctuation to clean ascii
    replacements = {
        '\u2014': ' - ',
        '\u2013': '-',
        '\u2018': "'",
        '\u2019': "'",
        '\u201c': '"',
        '\u201d': '"',
        '\u2026': '...',
        '\u00a0': ' ',
    }
    for orig, rep in replacements.items():
        text = text.replace(orig, rep)
    return text.encode('latin-1', 'replace').decode('latin-1')

def create_pdf():
    pdf = PDF(orientation='P', unit='mm', format='A4')
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.set_margins(14, 14, 14)
    pdf.add_page()

    # Question Header
    pdf.set_font('Helvetica', 'B', 11)
    pdf.set_text_color(15, 23, 42)
    question = sanitize('What is the most complicated code you have written independently without AI or anyone else\'s assistance?')
    pdf.multi_cell(0, 6, question, 0, 'L')
    pdf.ln(2)

    # 2-3 sentence explanation
    pdf.set_font('Helvetica', '', 9.5)
    pdf.set_text_color(51, 65, 85)
    explanation = sanitize(
        "DevDoc-RAG - GitHub Repository Ingestion Pipeline: The challenge was coordinating five distributed "
        "services (GitHub REST API, raw CDN, LangChain text splitting, Google Gemini embeddings, and PostgreSQL pgvector) "
        "while surviving silent failure modes. Most critically, LangChain emitted empty whitespace chunks that Google's "
        "embedding model mapped to an empty vector [], which fatally crashed PostgreSQL with \"vector must have at least 1 dimension\". "
        "Resolving this required reading documentation across all three SDKs to design multi-layer validation guards, dynamic "
        "multi-row batch SQL, and rate-limit resilient parallel raw fetching."
    )
    pdf.multi_cell(0, 5, explanation, 0, 'L')
    pdf.ln(4)

    # Blue separator line
    pdf.set_draw_color(37, 99, 235)
    pdf.set_line_width(0.8)
    pdf.line(14, pdf.get_y(), 196, pdf.get_y())
    pdf.ln(5)

    # Read Code
    with open(r'c:\Web Dev\Projects\DevDoc-RAG\github_ingestion_pipeline.js', 'r', encoding='utf-8') as f:
        code_lines = f.readlines()

    pdf.set_font('Courier', '', 7.5)

    # Print code line by line
    for line in code_lines:
        clean_line = sanitize(line.rstrip('\r\n'))
        
        # Style comments subtly
        s = clean_line.strip()
        if s.startswith('//') or s.startswith('/*') or s.startswith('*'):
            pdf.set_text_color(100, 116, 139)
        else:
            pdf.set_text_color(15, 23, 42)
            
        pdf.cell(0, 3.8, clean_line, 0, 1, 'L')

    output_path = r'c:\Web Dev\Projects\DevDoc-RAG\github_ingestion_pipeline.pdf'
    pdf.output(output_path, 'F')
    print(f'PDF successfully generated: {os.path.exists(output_path)}')

if __name__ == '__main__':
    create_pdf()
