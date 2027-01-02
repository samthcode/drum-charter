import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Check, Copy, Trash2 } from 'lucide-react';
import { PillActionGroup, PillHeroButton } from './pill-actions';

describe('PillActionGroup and PillHeroButton accessibility', () => {
  it('marks semantic tones, group semantics, and hides decorative glyphs from assistive tech', () => {
    const html = renderToStaticMarkup(
      createElement(
        PillActionGroup,
        { ariaLabel: 'Discard actions' },
        createElement(
          PillHeroButton,
          { kind: 'danger', icon: createElement(Trash2, { size: 14 }) },
          'Discard',
        ),
        createElement(
          PillHeroButton,
          { kind: 'primary', icon: createElement(Check, { size: 15 }) },
          'Keep editing',
        ),
      ),
    );

    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Discard actions"');
    expect(html).toContain('data-tone="danger"');
    expect(html).toContain('data-tone="primary"');
    expect(html).toMatch(
      /pill-hero-glyph[^>]*aria-hidden="true"|aria-hidden="true"[^>]*pill-hero-glyph/,
    );
  });

  it('switches aria-label to successLabel and hides resting label text while succeeded', () => {
    const resting = renderToStaticMarkup(
      createElement(
        PillHeroButton,
        {
          icon: createElement(Copy, { size: 14 }),
          succeeded: false,
          successLabel: 'Copied',
        },
        'Copy link',
      ),
    );
    expect(resting).not.toContain('data-succeeded="true"');
    expect(resting).not.toContain('aria-label="Copied"');

    const active = renderToStaticMarkup(
      createElement(
        PillHeroButton,
        {
          icon: createElement(Copy, { size: 14 }),
          succeeded: true,
          successLabel: 'Copied',
        },
        'Copy link',
      ),
    );
    expect(active).toContain('data-succeeded="true"');
    expect(active).toContain('aria-label="Copied"');
    expect(active).toMatch(
      /pill-hero-body[^>]*aria-hidden="true"|aria-hidden="true"[^>]*pill-hero-body/,
    );
  });
});
