import os
from fpdf import FPDF

class PDF(FPDF):
    def header(self):
        self.set_font('Helvetica', 'I', 8)
        self.set_text_color(130, 140, 150)
        self.cell(0, 5, 'DevDoc-RAG - Vector Ingestion & Batch Storage Engine', 0, 1, 'R')
        self.ln(1)

    def footer(self):
        self.set_y(-10)
        self.set_font('Helvetica', 'I', 8)
        self.set_text_color(130, 140, 150)
        self.cell(0, 6, f'Page {self.page_no()}', 0, 0, 'C')

def sanitize(text):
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
    pdf.set_auto_page_break(auto=True, margin=12)
    pdf.set_margins(12, 10, 12)
    pdf.add_page()

    # Question Header
    pdf.set_font('Helvetica', 'B', 10.5)
    pdf.set_text_color(15, 23, 42)
    question = sanitize("What is the most complicated code you have written independently without AI or anyone else's assistance?")
    pdf.multi_cell(0, 5.5, question, 0, 'L')
    pdf.ln(1.5)

    # 2-3 sentence explanation
    pdf.set_font('Helvetica', '', 9)
    pdf.set_text_color(51, 65, 85)
    explanation = sanitize(
        "DevDoc-RAG - Vector Ingestion & Batch Storage Engine: In DevDoc-RAG, this function coordinates "
        "code chunking, vector embedding generation, and database persistence. The primary challenge was diagnosing a silent "
        "fatal crash where LangChain generated empty whitespace chunks, causing Google's embedding model to return [] that crashed "
        "PostgreSQL with \"vector must have at least 1 dimension\". Resolving it required implementing dual validation guards, "
        "batching embeddings to avoid Gemini's 15 RPM quota, and building dynamic multi-row SQL queries that reduced database "
        "write time from 100+ seconds to under 1 second."
    )
    pdf.multi_cell(0, 4.6, explanation, 0, 'L')
    pdf.ln(2.5)

    # Blue divider line
    pdf.set_draw_color(37, 99, 235)
    pdf.set_line_width(0.7)
    pdf.line(12, pdf.get_y(), 198, pdf.get_y())
    pdf.ln(3)

    # Code Content
    with open(r'c:\Web Dev\Projects\DevDoc-RAG\ingest_code_files.js', 'r', encoding='utf-8') as f:
        code_lines = f.readlines()

    pdf.set_font('Courier', '', 8)

    for line in code_lines:
        clean_line = sanitize(line.rstrip('\r\n'))
        s = clean_line.strip()
        if s.startswith('//') or s.startswith('/*') or s.startswith('*'):
            pdf.set_text_color(100, 116, 139)
        else:
            pdf.set_text_color(15, 23, 42)
        pdf.cell(0, 3.8, clean_line, 0, 1, 'L')

    output_path = r'c:\Web Dev\Projects\DevDoc-RAG\devdoc_ingestion_engine.pdf'
    pdf.output(output_path, 'F')
    print('Done')

if __name__ == '__main__':
    create_pdf()
