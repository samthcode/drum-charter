'use client';

import Link from 'next/link';
import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Copy, Download, Printer } from 'lucide-react';
import type { ExportProfile } from '@/lib/model';
import { buildRenderDocument, serializeDocument, type RenderDocument } from '@/lib/render';
import { createBackup, downloadFile, fileSlug } from '@/lib/storage';
import { useWorkspace } from './workspace';
import { ChartDocument } from './document';
import { DocumentColorControl } from './document-color-control';
import { Button, EmptyState, Field } from './ui';
import workspacePage from './workspace-page.module.css';
import checkboxStyles from './checkbox.module.css';
import { SelectField as ChoiceField } from './select';
import { ChartNavigation } from './chart-navigation';
import { chartDisplayNames } from '@/lib/chart-names';

export function ExportView({ id }: { id: string }) {
  const { library, editChart } = useWorkspace();
  const chart = library.charts.find((c) => c.id === id),
    song = library.songs.find((s) => s.id === chart?.songId);
  const [versionId, setVersionId] = useState('draft'),
    [message, setMessage] = useState(''),
    [fallback, setFallback] = useState(''),
    [monochrome, setMonochrome] = useState(false);
  if (!chart || !song)
    return (
      <div className="page">
        <EmptyState title="Chart not found on this device">
          Import a project backup to open it here.
        </EmptyState>
      </div>
    );
  const versions = library.versions
    .filter((v) => v.chartId === id)
    .sort((a, b) => b.number - a.number);
  const version = versions.find((v) => v.id === versionId);
  const content = version?.content ?? {
    ...chart.content,
    name: chartDisplayNames(library.charts).get(id)!,
  };
  const document = buildRenderDocument(
    version?.song ?? song,
    content,
    version?.lyricsPermitted ?? chart.source.permitted,
    version?.attribution ?? chart.source.attribution,
    version?.sourceWarnings ?? chart.source.warnings,
  );
  const stem = `${fileSlug(song.title)}-${fileSlug(content.name)}${version ? `-v${version.number}` : ''}`;
  const updateProfile = (patch: Partial<ExportProfile>) =>
    editChart(id, (c) => {
      c.content.profile = { ...c.content.profile, ...patch };
    });
  async function copy(markdown: boolean) {
    const text = serializeDocument(document, markdown);
    try {
      if (!navigator.clipboard) throw new Error();
      await navigator.clipboard.writeText(text);
      setMessage(`${markdown ? 'Markdown' : 'Plain text'} copied.`);
      setFallback('');
    } catch {
      setFallback(text);
      setMessage('Clipboard access was unavailable. Select and copy the text below.');
    }
  }
  return (
    <div className={`export-page ${workspacePage.studio}`} data-select-scope>
      <div className="export-heading no-print">
        <ChartNavigation chart={chart} view="export" />
        <Link className="back-link" href={`/charts/${id}/edit`}>
          <ArrowLeft size={15} />
          Back to editor
        </Link>
        <div className="page-heading">
          <div>
            <h1>Preview & export</h1>
            <p className="muted">
              Export what you need. Keep the editable project for everything else.
            </p>
          </div>
          <Button kind="primary" onClick={() => window.print()}>
            <Printer size={16} />
            Print / Save as PDF
          </Button>
        </div>
      </div>
      <div className="export-grid">
        <aside className="export-controls no-print">
          <div className="panel">
            <h2>Document settings</h2>
            <DocumentColorControl monochrome={monochrome} onChange={setMonochrome} />
            <ChoiceField
              label="Content version"
              value={versionId}
              onChange={setVersionId}
              options={[
                { value: 'draft', label: 'Working draft' },
                ...versions.map((v) => ({
                  value: v.id,
                  label: `Saved version ${v.number} · ${new Date(v.createdAt).toLocaleDateString()}`,
                })),
              ]}
            />
            {version && (
              <p className="callout small">
                Saved content and settings are fixed. Select Working draft to change your document
                without altering this version.
              </p>
            )}
            <fieldset disabled={!!version} className="profile-fields">
              <legend className="sr-only">Export appearance and content</legend>
              <ProfileControls
                profile={content.profile}
                onChange={updateProfile}
                disabled={!!version}
              />
            </fieldset>
          </div>
          <div className="panel">
            <h2>Copy or download</h2>
            <div className="export-actions">
              <Button onClick={() => void copy(true)}>
                <Copy size={15} />
                Copy Markdown
              </Button>
              <Button
                onClick={() =>
                  downloadFile(
                    `${stem}.md`,
                    serializeDocument(document, true),
                    'text/markdown;charset=utf-8',
                  )
                }
              >
                <Download size={15} />
                .md
              </Button>
              <Button onClick={() => void copy(false)}>
                <Copy size={15} />
                Copy plain text
              </Button>
              <Button
                onClick={() => downloadFile(`${stem}.txt`, serializeDocument(document, false))}
              >
                <Download size={15} />
                .txt
              </Button>
            </div>
            <Button
              className="full-width"
              onClick={() =>
                downloadFile(
                  `${stem}-project.json`,
                  JSON.stringify(createBackup(library, id), null, 2),
                  'application/json',
                )
              }
            >
              <Download size={15} />
              Download editable project
            </Button>
            <p className="small muted">
              Generated files are not stored by DrumCharter. Project JSON restores your source,
              settings, and versions.
            </p>
          </div>
          {message && (
            <p role="status" className="notice">
              {message}
            </p>
          )}
          {fallback && (
            <Field label="Copy text manually">
              <textarea readOnly rows={10} value={fallback} onFocus={(e) => e.target.select()} />
            </Field>
          )}
          {document.warnings.length > 0 && (
            <div className="panel review-warnings">
              <h2>Before you play</h2>
              <ul>
                {document.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
              <p className="small muted">
                Incomplete charts can still be exported as clearly marked drafts.
              </p>
            </div>
          )}
        </aside>
        <div className="export-preview">
          <p className="preview-caption no-print">
            {content.profile.paper} · 14 mm document gutter · Use no additional browser margins for
            matching spacing
          </p>
          <ScaledDocumentPreview document={document} monochrome={monochrome} />
        </div>
      </div>
      <style media="print">{`@page { size: ${content.profile.paper}; margin: 0; }`}</style>
    </div>
  );
}
function ScaledDocumentPreview({
  document,
  monochrome,
}: {
  document: RenderDocument;
  monochrome: boolean;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ scale: 1, height: 0 });
  useLayoutEffect(() => {
    const outer = frame.current;
    const inner = sheet.current;
    if (!outer || !inner) return;
    // Measure the untransformed paper so reflow/content changes resize the frame without
    // changing print geometry. The one-pixel allowance avoids rounding overflow.
    const measure = () => {
      const width = inner.offsetWidth;
      if (!width || !outer.clientWidth) return;
      const scale = Math.min(1, Math.max(0, (outer.clientWidth - 1) / width));
      const height = Math.ceil(inner.offsetHeight * scale) + 1;
      setSize((old) => (old.scale === scale && old.height === height ? old : { scale, height }));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    observer.observe(inner);
    measure();
    return () => observer.disconnect();
  }, [document.profile.paper]);
  return (
    <div ref={frame} className="preview-scale-frame" style={{ height: size.height || undefined }}>
      <div
        ref={sheet}
        id="print-document"
        style={{
          width: document.profile.paper === 'Letter' ? '215.9mm' : '210mm',
          transform: `scale(${size.scale})`,
        }}
      >
        <ChartDocument document={document} monochrome={monochrome} />
      </div>
    </div>
  );
}
export function ProfileControls({
  profile,
  onChange,
  disabled = false,
}: {
  profile: ExportProfile;
  onChange: (patch: Partial<ExportProfile>) => void;
  disabled?: boolean;
}) {
  return (
    <>
      <ChoiceField
        label="Lyrics"
        value={profile.lyricMode}
        disabled={disabled}
        onChange={(value) => onChange({ lyricMode: value as ExportProfile['lyricMode'] })}
        options={[
          { value: 'all', label: 'All lyrics' },
          { value: 'opening', label: 'Opening cue per section' },
          { value: 'selected', label: 'Selected cues only' },
          { value: 'none', label: 'No lyrics' },
        ]}
      />
      {profile.lyricMode === 'opening' && (
        <Field label="Opening cue lines">
          <input
            type="number"
            min={1}
            max={8}
            value={profile.openingLines}
            onChange={(e) =>
              onChange({
                openingLines: Math.min(8, Math.max(1, Math.round(Number(e.target.value) || 1))),
              })
            }
          />
        </Field>
      )}
      <ChoiceField
        label="Song title highlighting"
        value={profile.titleStyle}
        disabled={disabled}
        onChange={(value) => onChange({ titleStyle: value as ExportProfile['titleStyle'] })}
        options={[
          { value: 'plain', label: 'Plain title' },
          { value: 'rule', label: 'Title rule' },
          { value: 'solid', label: 'Solid title highlight' },
        ]}
      />
      <ChoiceField
        label="Section highlighting"
        value={profile.sectionStyle}
        disabled={disabled}
        onChange={(value) => onChange({ sectionStyle: value as ExportProfile['sectionStyle'] })}
        options={[
          { value: 'rule', label: 'Bold title + rule' },
          { value: 'solid', label: 'Solid highlight' },
          { value: 'plain', label: 'Plain headings' },
        ]}
      />
      <div className="profile-checks">
        {(
          [
            ['showTitle', 'Include song title / artist'],
            ['showNotes', 'Include notes'],
            ['showMetadata', 'Include BPM, meter, and totals'],
          ] as const
        ).map(([key, label]) => (
          <label className="check-field" key={key}>
            <input
              type="checkbox"
              className={checkboxStyles.checkbox}
              checked={profile[key]}
              onChange={(e) => onChange({ [key]: e.target.checked })}
            />
            {label}
          </label>
        ))}
      </div>
      <div className="field-grid">
        <ChoiceField
          label="Paper size"
          value={profile.paper}
          disabled={disabled}
          onChange={(value) => onChange({ paper: value as ExportProfile['paper'] })}
          options={[
            { value: 'A4', label: 'A4' },
            { value: 'Letter', label: 'Letter' },
          ]}
        />
        <Field label="Font size (pt)">
          <input
            type="number"
            min={10}
            max={20}
            value={profile.fontSize}
            onChange={(e) =>
              onChange({
                fontSize: Math.min(20, Math.max(10, Math.round(Number(e.target.value) || 12))),
              })
            }
          />
        </Field>
      </div>
      <ChoiceField
        label="Spacing"
        value={profile.density}
        disabled={disabled}
        onChange={(value) => onChange({ density: value as ExportProfile['density'] })}
        options={[
          { value: 'comfortable', label: 'Comfortable' },
          { value: 'compact', label: 'Compact' },
        ]}
      />
      <p className="small muted">
        Section-level lyric choices override the document default. Choose individual cues in the
        editor.
      </p>
    </>
  );
}
