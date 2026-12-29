'use client';

import { lazyView } from '@/lib/lazy-view';

export const CutPageLazy = lazyView(() => import('./cut-page').then((m) => m.CutPage));
export const QuickInputLazy = lazyView(() => import('./quick-input').then((m) => m.QuickInput));
export const NewQuickInputLazy = lazyView(() =>
  import('./quick-input').then((m) => m.NewQuickInput),
);
export const GigDockLazy = lazyView(() => import('./gig-dock').then((m) => m.GigDock));
export const SectionEditSheetLazy = lazyView(() =>
  import('./section-edit-sheet').then((m) => m.SectionEditSheet),
);
