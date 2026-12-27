import type { Page } from '@playwright/test';

export type KeyboardWindow = Window & {
  testKeyboard: (height: number | null, top?: number) => void;
};

/** Safari shrinks/pans visualViewport without shrinking the layout viewport. */
export async function keyboardFixture(page: Page) {
  await page.addInitScript(() => {
    const viewport = window.visualViewport!;
    const nativeHeight = Object.getOwnPropertyDescriptor(VisualViewport.prototype, 'height')!.get!;
    const nativeTop = Object.getOwnPropertyDescriptor(VisualViewport.prototype, 'offsetTop')!.get!;
    let height: number | null = null,
      top = 0;
    Object.defineProperties(viewport, {
      height: { get: () => height ?? nativeHeight.call(viewport) },
      offsetTop: { get: () => (height === null ? nativeTop.call(viewport) : top) },
    });
    (window as unknown as KeyboardWindow).testKeyboard = (next, offset = 0) => {
      height = next;
      top = offset;
      document.getElementById('test-keyboard')?.remove();
      document.getElementById('test-keyboard-top')?.remove();
      if (height !== null) {
        // A top-layer cover makes clicks fail if the search stayed behind the keyboard.
        const cover = document.createElement('div');
        cover.id = 'test-keyboard';
        cover.popover = 'manual';
        cover.setAttribute('aria-hidden', 'true');
        cover.style.cssText = `position:fixed;inset:${height + top}px 0 0;margin:0;width:100%;height:auto;border:0;padding:0;background:#222;`;
        document.body.append(cover);
        cover.showPopover();
        if (top > 0) {
          const clippedTop = cover.cloneNode() as HTMLDivElement;
          clippedTop.id = 'test-keyboard-top';
          clippedTop.style.inset = `0 0 ${innerHeight - top}px`;
          document.body.append(clippedTop);
          clippedTop.showPopover();
        }
      }
      viewport.dispatchEvent(new Event('resize'));
      viewport.dispatchEvent(new Event('scroll'));
    };
  });
}

export async function showKeyboard(page: Page, height: number | null, top = 0) {
  await page.evaluate(
    ({ height, top }) => {
      (window as unknown as KeyboardWindow).testKeyboard(height, top);
    },
    { height, top },
  );
}
