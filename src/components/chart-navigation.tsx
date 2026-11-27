'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import styles from './chart-navigation.module.css';

export function ChartBackLink({ iconOnly = false }: { iconOnly?: boolean }) {
  const label = 'Back to home';
  return (
    <Link
      className={`back-link ${iconOnly ? styles.backIcon : ''}`}
      href="/"
      aria-label={label}
      title={label}
    >
      <ArrowLeft size={16} aria-hidden="true" />
      {!iconOnly && 'Home'}
    </Link>
  );
}
