'use client';

import { Code2 } from 'lucide-react';
import { Fragment } from 'react';
import type { Script } from '@/lib/quick-input';
import { sheetDisplayRole } from '@/lib/sheet';
import styles from './quick-input.module.css';

/** The script itself, with what was understood marked behind the text. */
export function SetScript({
  formId,
  text,
  script,
  summary,
  notice,
  canReview,
  onChange,
  onReview,
}: {
  formId: string;
  text: string;
  script: Script;
  /** What the script comes to, beside its label. */
  summary: string;
  notice?: string;
  canReview: boolean;
  onChange: (text: string) => void;
  onReview: () => void;
}) {
  const { tokens } = script;
  return (
    <form
      id={formId}
      className={styles.script}
      onSubmit={(event) => {
        event.preventDefault();
        if (canReview) onReview();
      }}
    >
      <div className={styles.scriptHead}>
        <label id="script-heading" htmlFor="arrangement-script" tabIndex={-1}>
          <Code2 size={17} aria-hidden="true" /> Arrangement script
        </label>
        <span aria-live="polite">{summary}</span>
      </div>
      <div className={styles.scriptEditor}>
        <div className={styles.scriptScroll}>
          <div className={styles.scriptContent}>
            <div className={styles.scriptMirror} aria-hidden="true">
              {tokens.map((token, index) => (
                <Fragment key={token.start}>
                  {text.slice(tokens[index - 1]?.end ?? 0, token.start)}
                  <span
                    data-part={token.kind}
                    data-role={token.role && sheetDisplayRole(token.role)}
                  >
                    {text.slice(token.start, token.end)}
                  </span>
                </Fragment>
              ))}
              {text.slice(tokens.at(-1)?.end ?? 0)}
              {text.endsWith('\n') && '​'}
            </div>
            <textarea
              id="arrangement-script"
              value={text}
              aria-describedby="script-help"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              rows={5}
              placeholder={'124 bpm\nIntro 4\nV1 16, cross-stick\nCh 8, open hats'}
              onChange={(event) => onChange(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  (event.metaKey || event.ctrlKey) &&
                  !event.nativeEvent.isComposing &&
                  canReview
                ) {
                  event.preventDefault();
                  onReview();
                }
              }}
            />
          </div>
        </div>
      </div>
      {notice && (
        <p className={styles.scriptNotice} role="alert">
          {notice}
        </p>
      )}
      <div className={script.entries.length ? 'sr-only' : styles.scriptGuide} id="script-help">
        <span data-part="role">Section</span>
        <span data-part="bars">Bars</span>
        <span data-part="tempo">Tempo or metre</span>
        <span data-part="notes">Notes</span>
        <p>
          A section to a line, or several with commas: <code>V1 8, Ch 16, 7/4, 124bpm</code>. V, Ch,
          PC, Br and Inst all work.
        </p>
        <p>A tempo or time signature beside a section is for that section only.</p>
      </div>
    </form>
  );
}
