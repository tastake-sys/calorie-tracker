"""公式PDFからテキストを取り出す。使い方: python pdf-text.py 入力.pdf 出力.txt"""
import sys
from pypdf import PdfReader

reader = PdfReader(sys.argv[1])
with open(sys.argv[2], 'w', encoding='utf-8') as out:
    for i, page in enumerate(reader.pages, 1):
        out.write(f'\n===== page {i} =====\n')
        out.write(page.extract_text() or '')
print(f'{len(reader.pages)}ページ → {sys.argv[2]}')
