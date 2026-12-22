#!/usr/bin/env python3
"""Adaptateur de test de l'export Chromium, avec les paramètres PDF de Rivqo."""
import os
import sys
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import url2pathname

from playwright.sync_api import sync_playwright


output = next(arg.split("=", 1)[1] for arg in sys.argv if arg.startswith("--print-to-pdf="))
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.environ.get("RIVQO_CHROMIUM"))
    try:
        page = browser.new_page()
        local = urlparse(sys.argv[-1])
        assert local.scheme == "file" and not local.netloc
        generated = Path(url2pathname(local.path))
        assert generated.parent == Path(output).parent and generated.name == "document.html"
        page.set_content(generated.read_text(encoding="utf-8"), wait_until="load")
        page.evaluate("document.fonts.ready.then(() => true)")
        page.pdf(path=output, prefer_css_page_size=True, print_background=True)
    finally:
        browser.close()
