import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC_ROOT = path.resolve(process.cwd(), 'src');

function walk(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

function rel(file: string): string {
  return path.relative(process.cwd(), file).replace(/\\/g, '/');
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

const ALL_SRC = walk(SRC_ROOT);
const CODE_FILES = ALL_SRC.filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f));
const CSS_FILES = ALL_SRC.filter((f) => f.endsWith('.css'));
const COMPONENT_MODULE_CSS = CSS_FILES.filter(
  (f) => rel(f).startsWith('src/components/') && f.endsWith('.module.css'),
);

/**
 * Intentional full-screen top-layer <dialog> primitives outside PillSheet:
 * - ui.tsx: PillSheet itself
 * - cover-preview.tsx: full-screen 3D cover-art viewer (no text inputs)
 * - play-view.tsx: full-screen score play canvas (PillSheet stacks inside it via screenOf)
 */
const RAW_DIALOG_ALLOWLIST = new Set([
  'src/components/ui.tsx',
  'src/components/cover-preview.tsx',
  'src/components/play-view.tsx',
]);

/**
 * Page-level sticky chrome outside PillSheet bodies (never inside `.pill-sheet-body`).
 * Controls pinned inside a PillSheet must use PillSheet's `footer` prop instead.
 */
const PAGE_STICKY_ALLOWLIST = new Set([
  'src/app/chrome.css', // .sheet-head (page-level song header)
  'src/app/settings.css', // .settings-showcase (desktop page column)
  'src/components/cut-page.module.css', // .sectionHead (page-level Cut section header with data-sticky-lock)
  'src/components/reference-media.module.css', // .stage & carried .sheet-head (page-level media stage with data-sticky-lock)
]);

describe('mobile-feel primitive boundaries', () => {
  it('only renders raw <dialog> in PillSheet and explicitly allowlisted full-screen canvases', () => {
    const violations: string[] = [];
    for (const file of CODE_FILES) {
      const relative = rel(file);
      if (RAW_DIALOG_ALLOWLIST.has(relative)) continue;
      const source = readFileSync(file, 'utf8');
      if (/<dialog[\s>]/.test(source)) violations.push(relative);
    }
    expect(violations).toEqual([]);
  });

  it('never uses 100vh (which breaks under iOS Safari toolbars and soft keyboards)', () => {
    const violations: string[] = [];
    for (const file of [...CSS_FILES, ...CODE_FILES]) {
      const source = file.endsWith('.css')
        ? stripCssComments(readFileSync(file, 'utf8'))
        : readFileSync(file, 'utf8');
      if (/\b100vh\b/.test(source)) violations.push(rel(file));
    }
    expect(violations).toEqual([]);
  });

  it('never uses position: sticky inside .pill-sheet-body or unallowlisted component stylesheets', () => {
    const violations: string[] = [];
    for (const file of CSS_FILES) {
      const relative = rel(file);
      const css = stripCssComments(readFileSync(file, 'utf8'));
      if (/\.pill-sheet-body[^{]*\{[^}]*position\s*:\s*sticky/i.test(css)) {
        violations.push(`${relative} (.pill-sheet-body rule)`);
      }
      if (/position\s*:\s*sticky/i.test(css) && !PAGE_STICKY_ALLOWLIST.has(relative)) {
        violations.push(relative);
      }
    }
    expect(violations).toEqual([]);
  });

  it('keeps PillSheet geometry, body, and bar owned by PillSheet without external :global overrides', () => {
    const violations: string[] = [];
    for (const file of COMPONENT_MODULE_CSS) {
      const relative = rel(file);
      const css = stripCssComments(readFileSync(file, 'utf8'));
      if (/:global\([^)]*\.modal\.pill-sheet/.test(css)) {
        violations.push(`${relative}: :global(.modal.pill-sheet)`);
      }
      if (/:global\([^)]*\.pill-sheet-body/.test(css)) {
        violations.push(`${relative}: :global(.pill-sheet-body)`);
      }
      if (/:global\([^)]*\.pill-sheet-bar/.test(css)) {
        violations.push(`${relative}: :global(.pill-sheet-bar)`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('keeps --pill-sheet-* default tokens at zero specificity so single-class modifiers always win', () => {
    const chrome = stripCssComments(readFileSync(path.join(SRC_ROOT, 'app/chrome.css'), 'utf8'));
    expect(chrome).toMatch(/:where\(\.modal\.pill-sheet\)\s*\{[^}]*--pill-sheet-pad-top\s*:/);
    // Check every rule in chrome.css declaring any --pill-sheet-* custom property:
    // only :where(.modal.pill-sheet) or explicit named sheet modifiers may declare them.
    const ALLOWED_MODIFIERS =
      /^(:where\(\.modal\.pill-sheet\)|\.(navigation-pill-sheet|modal\.pill-sheet\.(search-pill-sheet|pill-sheet-swap-out)))$/;
    const violations: string[] = [];
    for (const match of chrome.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
      const selector = match[1].trim().replace(/\s+/g, ' ');
      const body = match[2];
      if (!/--pill-sheet-[a-z-]+\s*:/.test(body)) continue;
      if (!ALLOWED_MODIFIERS.test(selector)) violations.push(selector);
    }
    expect(violations).toEqual([]);
  });

  it('keeps global button/a touch-action at zero specificity so gesture controls always win', () => {
    const globals = stripCssComments(readFileSync(path.join(SRC_ROOT, 'app/globals.css'), 'utf8'));
    expect(globals).toMatch(
      /:where\(\s*button\s*,\s*a\s*\)\s*\{[^}]*touch-action\s*:\s*manipulation/,
    );
    expect(globals).not.toMatch(
      /(^|[}\n])\s*button\s*,\s*a\s*\{[^}]*touch-action\s*:\s*manipulation/,
    );

    const chrome = stripCssComments(readFileSync(path.join(SRC_ROOT, 'app/chrome.css'), 'utf8'));
    expect(chrome).not.toMatch(/\.pill-dock\s+button[^{]*\{[^}]*touch-action\s*:\s*manipulation/);
    expect(chrome).not.toMatch(
      /\.pill-sheet-bar\s+button[^{]*\{[^}]*touch-action\s*:\s*manipulation/,
    );
  });
});
