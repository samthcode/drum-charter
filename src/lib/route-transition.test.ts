import { describe, expect, it } from 'vitest';
import {
  fallbackBackHref,
  resolvePageTransitionDirection,
  routeDepth,
  routeSectionOrder,
  routeTransitionKey,
} from './route-transition';

describe('routeTransitionKey', () => {
  it('keeps gig song-to-song and view switches on the same key so GigView owns them', () => {
    expect(routeTransitionKey('/setlists/s1/play/e1')).toBe('gig-setlist:s1');
    expect(routeTransitionKey('/setlists/s1/play/e2/lyrics')).toBe('gig-setlist:s1');
    expect(routeTransitionKey('/charts/c1/play/chart')).toBe('gig-chart:c1');
    expect(routeTransitionKey('/charts/c1/play/lyrics')).toBe('gig-chart:c1');
  });

  it('distinguishes main app routes', () => {
    expect(routeTransitionKey('/')).toBe('home');
    expect(routeTransitionKey('/songs')).toBe('songs');
    expect(routeTransitionKey('/library')).toBe('songs');
    expect(routeTransitionKey('/setlists')).toBe('setlists');
    expect(routeTransitionKey('/sheet-music')).toBe('sheet-music');
    expect(routeTransitionKey('/settings')).toBe('settings');
    expect(routeTransitionKey('/songs/song-1')).toBe('song:song-1');
    expect(routeTransitionKey('/charts/c1/edit')).toBe('chart:c1:edit');
    expect(routeTransitionKey('/charts/c1/cut')).toBe('chart:c1:cut');
  });
});

describe('resolvePageTransitionDirection', () => {
  it('returns none for replace and in-gig switches', () => {
    expect(resolvePageTransitionDirection('/songs', '/songs/s1', 'replace')).toBe('none');
    expect(
      resolvePageTransitionDirection('/setlists/s1/play/e1', '/setlists/s1/play/e2', 'push'),
    ).toBe('none');
    expect(
      resolvePageTransitionDirection('/charts/c1/play/chart', '/charts/c1/play/lyrics', 'push'),
    ).toBe('none');
  });

  it('follows PillSheet spatial order between top-level pages (Home → Songs → Setlists → Sheet Music → Settings)', () => {
    expect(routeSectionOrder('/')).toBe(0);
    expect(routeSectionOrder('/songs')).toBe(1);
    expect(routeSectionOrder('/setlists')).toBe(2);
    expect(routeSectionOrder('/sheet-music')).toBe(3);
    expect(routeSectionOrder('/settings')).toBe(4);
    expect(routeDepth('/sheet-music')).toBe(0);
    expect(fallbackBackHref('/sheet-music')).toBeNull();

    expect(resolvePageTransitionDirection('/', '/songs', 'push')).toBe('forward');
    expect(resolvePageTransitionDirection('/songs', '/setlists', 'push')).toBe('forward');
    expect(resolvePageTransitionDirection('/setlists', '/settings', 'push')).toBe('forward');
    expect(resolvePageTransitionDirection('/setlists', '/sheet-music', 'push')).toBe('forward');
    expect(resolvePageTransitionDirection('/sheet-music', '/settings', 'push')).toBe('forward');

    // Going backwards up the PillSheet order slides left-to-right ('back').
    expect(resolvePageTransitionDirection('/songs', '/', 'push')).toBe('back');
    expect(resolvePageTransitionDirection('/setlists', '/songs', 'push')).toBe('back');
    expect(resolvePageTransitionDirection('/settings', '/', 'push')).toBe('back');
    expect(resolvePageTransitionDirection('/settings', '/setlists', 'push')).toBe('back');
    expect(resolvePageTransitionDirection('/sheet-music', '/songs', 'push')).toBe('back');
    expect(resolvePageTransitionDirection('/settings', '/sheet-music', 'push')).toBe('back');
  });

  it('infers forward for drill-downs, back for backing out, and respects pop direction on siblings', () => {
    expect(resolvePageTransitionDirection('/songs', '/songs/s1', 'push')).toBe('forward');
    expect(resolvePageTransitionDirection('/charts/c1/edit', '/charts/c1/cut', 'push')).toBe(
      'forward',
    );
    expect(resolvePageTransitionDirection('/charts/c1/cut', '/charts/c1/edit', 'push')).toBe(
      'back',
    );
    expect(resolvePageTransitionDirection('/songs/s1', '/songs', 'push')).toBe('back');
    expect(resolvePageTransitionDirection('/songs/s1', '/songs', 'pop-back')).toBe('back');

    // Same depth & same section (sibling charts) follows history direction.
    expect(resolvePageTransitionDirection('/charts/c1/edit', '/charts/c2/edit', 'push')).toBe(
      'forward',
    );
    expect(resolvePageTransitionDirection('/charts/c2/edit', '/charts/c1/edit', 'pop-back')).toBe(
      'back',
    );
    expect(
      resolvePageTransitionDirection('/charts/c1/edit', '/charts/c2/edit', 'pop-forward'),
    ).toBe('forward');
  });
});

describe('routeDepth and fallbackBackHref', () => {
  it('computes hierarchy depth and parent fallback routes', () => {
    expect(routeDepth('/')).toBe(0);
    expect(routeDepth('/songs')).toBe(0);
    expect(routeDepth('/songs/s1')).toBe(1);
    expect(routeDepth('/charts/c1/edit')).toBe(2);
    expect(routeDepth('/charts/c1/cut')).toBe(3);

    expect(fallbackBackHref('/')).toBeNull();
    expect(fallbackBackHref('/charts/c1/cut')).toBe('/charts/c1/edit');
    expect(fallbackBackHref('/charts/c1/play/lyrics')).toBe('/charts/c1/edit');
    expect(fallbackBackHref('/setlists/s1/play/e1')).toBe('/setlists/s1');
    expect(fallbackBackHref('/songs/s1')).toBe('/songs');
  });
});

describe('export routes', () => {
  it('give each export page its own key, depth and fallback', () => {
    expect(routeTransitionKey('/charts/c1/export')).toBe('export:charts:c1');
    expect(routeTransitionKey('/setlists/s1/export')).toBe('export:setlists:s1');
    expect(routeDepth('/charts/c1/export')).toBeGreaterThan(routeDepth('/charts/c1/edit'));
    expect(routeDepth('/setlists/s1/export')).toBeGreaterThan(routeDepth('/setlists/s1'));
    expect(fallbackBackHref('/charts/c1/export')).toBe('/charts/c1/edit');
    expect(fallbackBackHref('/setlists/s1/export')).toBe('/setlists/s1');
  });
});

describe('settings pages', () => {
  it('drill down from Settings and back out to it', () => {
    expect(routeTransitionKey('/settings/click')).toBe('settings:click');
    expect(routeSectionOrder('/settings/click')).toBe(4);
    expect(routeDepth('/settings/click')).toBe(1);
    expect(fallbackBackHref('/settings/click')).toBe('/settings');
    expect(resolvePageTransitionDirection('/settings', '/settings/gig', 'push')).toBe('forward');
    expect(resolvePageTransitionDirection('/settings/gig', '/settings', 'push')).toBe('back');
  });
});
