import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Check, Copy, Plus, Trash2 } from 'lucide-react';
import { PillActionGroup, PillHeroButton, PillHeroLink } from './pill-actions';

describe('PillActionGroup and PillHeroButton', () => {
  it('renders semantic tones, hidden glyphs, and accessible labels cleanly', () => {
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

    expect(html).toContain('class="pill-action-group "');
    expect(html).toContain('data-tone="danger"');
    expect(html).toContain('data-tone="primary"');
    expect(html).toContain('data-has-icon="true"');
    expect(html).toContain('class="pill-hero-glyph" aria-hidden="true"');
    expect(html).toContain('>Discard</span>');
    expect(html).toContain('>Keep editing</span>');
  });

  it('morphs primary button into an accessible tick state when succeeded', () => {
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
    expect(resting).not.toContain('pill-hero-tick');
    expect(resting).toContain('Copy link');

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
    expect(active).toContain('pill-hero-tick');
    expect(active).toContain('class="pill-hero-body" aria-hidden="true"');
  });

  it('supports squeeze labels and PillHeroLink inside the same group', () => {
    const html = renderToStaticMarkup(
      createElement(
        PillActionGroup,
        null,
        createElement(
          PillHeroButton,
          {
            kind: 'secondary',
            squeeze: true,
            icon: createElement(Plus, { size: 15 }),
            'aria-label': 'Add songs',
          },
          'Add songs',
        ),
        createElement(PillHeroLink, { href: '/setlists/1/gig', kind: 'primary' }, 'Start set'),
      ),
    );

    expect(html).toContain('data-squeeze="true"');
    expect(html).toContain('pill-hero-words');
    expect(html).toContain('href="/setlists/1/gig"');
    expect(html).toContain('data-tone="primary"');
  });
});
