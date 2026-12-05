"""Build and deploy pronos_tournament on Solana Playground through an open Chrome.

Attaches to Chrome at http://localhost:9222 (start Chrome with
--remote-debugging-port=9222), uses the signed-in Playground tab, loads the
program from the PR branch, builds, funds the Playground wallet from the
Devnet airdrop if needed, deploys, and prints only status lines.

Usage: python deploy_solpg.py [--branch claude/project-thread-gxq8qb] [--no-deploy]
"""
import argparse
import re
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

HOSTS = ("playground.solana.com", "beta.solpg.io")
PROJECT = "pronos_tournament"
RAW = "https://raw.githubusercontent.com/mezcalpapieth-jpg/pronos/{branch}/solana/programs/pronos_tournament/src/{file}"
PLACEHOLDER_ID = "PRoNoSTourney111111111111111111111111111111"
TABS = {"write": "Write", "build": "Build", "deploy": "Deploy"}


def out(*parts):
    print(*parts, flush=True)


def fetch(branch, name):
    with urllib.request.urlopen(RAW.format(branch=branch, file=name), timeout=30) as response:
        return response.read().decode()


def playground_source(branch, program_id):
    """Single-file source for Playground (Anchor 1.x): math inlined, CPI program ids, declare_id."""
    lib, math = fetch(branch, "lib.rs"), fetch(branch, "math.rs")
    math = re.sub(r"#\[cfg\(test\)\][\s\S]*$", "", math)
    code = lib.replace("pub mod math;", "pub mod math {\n" + math + "}\n")
    code = code.replace("ctx.accounts.token_program.to_account_info(),", "ctx.accounts.token_program.key(),")
    return code.replace(PLACEHOLDER_ID, program_id)


def find_page(browser):
    for context in browser.contexts:
        for page in context.pages:
            if any(host in page.url for host in HOSTS):
                return page
    page = browser.contexts[0].new_page()
    page.goto("https://" + HOSTS[0] + "/")
    return page


def panel_text(page):
    return page.evaluate("[...document.querySelectorAll('[role=tabpanel]')].map(e => e.innerText).join('\\n')")


def terminal_text(page):
    return page.evaluate("""[...document.querySelectorAll('.xterm-rows, [class*=terminal], [class*=Terminal]')]
        .map(e => e.innerText).sort((a, b) => b.length - a.length)[0] || ''""")


def open_tab(page, name):
    page.get_by_role("tab", name=re.compile(TABS[name], re.I)).first.click()
    page.wait_for_timeout(500)


def open_project(page):
    page.wait_for_selector("text=" + PROJECT, timeout=60_000)
    page.get_by_text(PROJECT, exact=True).first.click()
    page.wait_for_selector(".monaco-editor", timeout=60_000)
    page.get_by_role("button", name="lib.rs").first.click()


def set_code(page, code):
    has_monaco = page.evaluate("typeof window.monaco !== 'undefined'")
    if has_monaco:
        page.evaluate("code => monaco.editor.getModels()[0].setValue(code)", code)
        return
    # playground.solana.com bundles Monaco without a global: replace via one paste event.
    page.locator(".monaco-editor").first.click()
    page.keyboard.press("Meta+A")
    page.keyboard.press("Delete")
    page.evaluate("""code => {
        const ta = document.querySelector('.monaco-editor textarea');
        ta.focus();
        const dt = new DataTransfer();
        dt.setData('text/plain', code);
        ta.dispatchEvent(new ClipboardEvent('paste', {clipboardData: dt, bubbles: true, cancelable: true}));
    }""", code)
    page.wait_for_timeout(800)


def program_id(page):
    open_tab(page, "deploy")
    match = re.search(r"Program id\s*\n?\s*([1-9A-HJ-NP-Za-km-z]{32,44})", panel_text(page))
    if not match:
        raise SystemExit("ERROR: could not read the Playground program id")
    return match.group(1)


def build(page, timeout_s=240):
    open_tab(page, "build")
    page.get_by_role("button", name=re.compile(r"^(Build|Build again|Try again)", re.I)).first.click()
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        page.wait_for_timeout(2_000)
        text = panel_text(page)
        if "Build succeeded" in text:
            warnings = [line for line in terminal_text(page).splitlines() if "overwrites values in the frame" in line.replace(" ", "")]
            return "succeeded", warnings
        if "Build failed" in text:
            errors = re.findall(r"Rustc says: ([^\n]+)", text)
            return "failed", errors or [text[-800:]]
    return "timeout", []


def deploy(page, timeout_s=300):
    open_tab(page, "deploy")
    for attempt in range(3):
        page.get_by_role("button", name=re.compile("Deploy to devnet", re.I)).first.click()
        page.wait_for_timeout(3_000)
        text = panel_text(page)
        if "Not enough devnet SOL" in text:
            if attempt == 2:
                return "error", "Not enough devnet SOL after 2 airdrop requests: use the web faucet for the Playground wallet"
            page.get_by_role("button", name=re.compile("Request airdrop", re.I)).first.click()
            page.wait_for_timeout(15_000)
            continue
        break
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        page.wait_for_timeout(3_000)
        terminal = terminal_text(page).replace(" ", "")
        tail = terminal[-1500:]
        if re.search(r"Deploymentsuccessful|Deployed|Programdeployed", tail, re.I):
            return "deployed", None
        if re.search(r"(Processerror|Error):[^\n]*", tail):
            return "error", re.findall(r"(?:Processerror|Error):[^\n]*", tail)[-1]
    return "timeout", None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--branch", default="claude/project-thread-gxq8qb")
    parser.add_argument("--no-deploy", action="store_true")
    args = parser.parse_args()
    with sync_playwright() as p:
        browser = p.chromium.connect_over_cdp("http://localhost:9222")
        page = find_page(browser)
        page.wait_for_load_state("domcontentloaded")
        open_project(page)
        pid = program_id(page)
        open_tab(page, "write")
        set_code(page, playground_source(args.branch, pid))
        status, details = build(page)
        out("BUILD:", status)
        for line in details:
            out("  ", line[:300])
        if status != "succeeded" or args.no_deploy:
            sys.exit(0 if status == "succeeded" else 1)
        result, error = deploy(page)
        out("DEPLOY:", result)
        out("PROGRAM_ID:", pid)
        if error:
            out("ERROR:", error[:300])
        sys.exit(0 if result == "deployed" else 1)


if __name__ == "__main__":
    main()
