'use client';

import { Code2 } from 'lucide-react';
import { Fragment } from 'react';
import { pluralize } from '@/lib/format';
import { parseScriptLine, type ScriptLine } from '@/lib/quick-input';
import { sheetDisplayRole } from '@/lib/sheet';
import styles from './quick-input.module.css';

export function SetScript({
  formId,
  lines,
  count,
  canReview,
  limit,
  oversizedLine,
  onChange,
  onReview,
}: {
  formId: string;
  lines: ScriptLine[];
  count: number;
  canReview: boolean;
  limit: number;
  oversizedLine: number;
  onChange: (text: string) => void;
  onReview: () => void;
}) {
  const text = lines.map((line) => line.text).join('\n');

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
        <span>{pluralize(count, 'section')}</span>
      </div>
      <div className={styles.scriptEditor}>
        <div className={styles.scriptScroll}>
          <div className={styles.scriptContent}>
            <div className={styles.scriptMirror} aria-hidden="true">
              {lines.map(({ text }, index) => {
                const { role, tokens } = parseScriptLine(text);
                let end = 0;
                return (
                  <Fragment key={index}>
                    {index > 0 && '\n'}
                    {tokens.map((token) => {
                      const gap = text.slice(end, token.start);
                      end = token.end;
                      return (
                        <Fragment key={token.kind}>
                          {gap}
                          <span
                            data-part={token.kind}
                            data-role={
                              token.kind === 'role' && role ? sheetDisplayRole(role) : undefined
                            }
                          >
                            {text.slice(token.start, token.end)}
                          </span>
                        </Fragment>
                      );
                    })}
                    {text.slice(end)}
                  </Fragment>
                );
              })}
              {text.endsWith('\n') && '\u200b'}
            </div>
            <textarea
              id="arrangement-script"
              value={text}
              aria-describedby="script-help"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              rows={8}
              placeholder={
                'intro | 8 | sparse guitar\nverse, 16, cross-stick\nchorus; 8; open hats'
              }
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
      <div className={styles.scriptGuide} id="script-help">
        <span data-part="role">Section</span>
        <span data-part="bars">Bars</span>
        <span data-part="notes">Notes</span>
        <p>
          One section per line. Use spaces, <code>|</code>, <code>,</code>, <code>;</code> or{' '}
          <code>-</code>.
        </p>
      </div>
      {oversizedLine ? (
        <p className={styles.scriptNotice} role="alert">
          Shorten line {oversizedLine}.
        </p>
      ) : (
        count > limit && (
          <p className={styles.scriptNotice} role="alert">
            Room for {limit} sections.
          </p>
        )
      )}
    </form>
  );
}
