import { ChevronDown, ChevronUp } from 'lucide-react';
import styles from './expand-toggle.module.css';

/** At the end of a row of choices' heading: shows every choice, then goes back to the few. */
export function ExpandToggle({
  label,
  open,
  onToggle,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
}) {
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <button type="button" className={styles.toggle} aria-expanded={open} onClick={onToggle}>
      {open ? 'Compact' : label}
      <Chevron size={13} aria-hidden="true" />
    </button>
  );
}
