'use client';

import { Code2 } from 'lucide-react';
import { Fragment } from 'react';
import type { Script, TimingScopeBadge } from '@/lib/quick-input';
import { sheetDisplayRole } from '@/lib/sheet';
import styles from './quick-input.module.css';

/** The script itself, with what was understood marked behind the text. */
export function SetScript({
  formId,
  text,
  script,
  summary,
  scopes = [],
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
  /** Clarifies whether tempo/metre applies to the whole song or specific sections. */
  scopes?: readonly TimingScopeBadge[];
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
        <div className={styles.scriptScroll} data-script-scroll="">
          <div className={styles.scriptContent}>
            <div className={styles.scriptMirror} data-script-mirror="" aria-hidden="true">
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
              placeholder={'120 bpm\nIntro 4\nVerse 8\nChorus 8'}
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
      {scopes.length > 0 && (
        <div className={styles.scriptScopes} role="group" aria-label="Timing scope">
          {scopes.map((scope, index) => (
            <span key={`${scope.label}-${scope.value}-${index}`} className={styles.scopeBadge}>
              {scope.label} <strong>{scope.value}</strong>
            </span>
          ))}
        </div>
      )}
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
          Put a song tempo or metre on its own first line, then one section per line:{' '}
          <code>120 bpm</code>, <code>Intro 4</code>, <code>Verse 8</code>, <code>Chorus 8</code>.
          V, Ch, PC, Br and Inst all work.
        </p>
        <p>A tempo or time signature beside a section applies to that section only.</p>
      </div>
    </form>
  );
}
