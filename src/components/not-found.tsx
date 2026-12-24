'use client';

import { AppLink as Link } from './app-link';
import { settingsHref } from '@/lib/settings-catalogue';
import type { ReactNode } from 'react';
import styles from './not-found.module.css';

export function NotFoundPage({
  title = 'That page isn’t in the set.',
  kicker = 'Nothing on this beat',
  code = <b>404</b>,
  children = 'The address may have changed, or the page may never have existed.',
  action,
}: {
  title?: string;
  kicker?: string;
  code?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="page">
      <section className={styles.notFound} aria-labelledby="not-found-title">
        <div className={styles.measure} aria-hidden="true">
          {code}
        </div>
        <div className={styles.message}>
          <p className={styles.kicker}>{kicker}</p>
          <h1 id="not-found-title">{title}</h1>
          <p className={styles.detail}>{children}</p>
          <div className="button-row">
            <Link className="button button-primary" href="/">
              Return to your library
            </Link>
            {action}
          </div>
        </div>
      </section>
    </div>
  );
}

export function ChartNotFound() {
  return (
    <NotFoundPage
      title="Chart not found on this device"
      kicker="Chart unavailable"
      action={
        <Link className="button button-secondary" href={settingsHref('backup', 'restore')}>
          Import project
        </Link>
      }
    >
      Charts live in the browser where you created them. Check the address, return to your library,
      or import a project/library backup to open this chart here.
    </NotFoundPage>
  );
}
