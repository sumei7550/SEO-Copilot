import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { QuickMetadataCard } from '../components/QuickMetadataCard';
import { headingsAsTsv } from '../report/ContentAnalysis';
import type { ImageStatusRecord, SchemaData, SchemaValue, SeoResult } from '../types/seo';
import type { MetadataState } from './perTabMetadataState';
import { getImageStatusState, getSnapshot, putImageCooldowns, putImageStatusState, startImageRefreshRun } from './sessionSnapshot';
import { checkImageUrls, type ImageUrlCheck } from './checkImageUrls';
import { imageCooldownUntil, imageStatusKind, imageStatusSource, normalizeImageStatusUrl, restoreFreshImageStatuses } from './imageStatusUtils';
import { inspectIndexability, type IndexabilitySignals } from './inspectIndexability';
import { trackExtension } from '../analytics';

export type PopupTool = 'content' | 'indexability' | 'structured' | 'images' | 'social' | 'links';
export type PageScanState = { status: 'idle' | 'scanning' | 'ready' | 'error'; result?: SeoResult; message?: string };
type CheckedImageStatus = ImageStatusRecord;
type IndexedSchema = { schema: SchemaData; index: number };
const SCHEMA_INSTANCE_PREVIEW_LIMIT = 5;
const SCHEMA_ARRAY_PREVIEW_LIMIT = 5;

function Notice({ title, children, tone = '' }: { title: string; children: React.ReactNode; tone?: string }) {
  return <div className={`inspector-notice ${tone}`}><strong>{title}</strong><p>{children}</p></div>;
}

function IndexSection({ title, children, initiallyOpen = true, className = '' }: { title: React.ReactNode; children: React.ReactNode; initiallyOpen?: boolean; className?: string }) {
  const [open, setOpen] = useState(initiallyOpen);
  return <details className={`inspector-index-section ${className}`} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}><summary>{title}</summary>{children}</details>;
}

function IndexSignal({ value, checking = false, link = false, criticalMissing = false }: { value?: string | null; checking?: boolean; link?: boolean; criticalMissing?: boolean }) {
  if (value === undefined) return <span className="inspector-index-unchecked">{checking ? 'Checking…' : 'Not checked'}</span>;
  if (value === null || value === '') return <span className={`inspector-index-missing${criticalMissing ? ' is-critical' : ''}`}>{criticalMissing ? <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1 15 14H1L8 1Z" fill="currentColor" /><path d="M7 5h2v5H7zM7 11h2v2H7z" fill="#fff" /></svg> : null}Missing</span>;
  return link && /^https?:\/\//i.test(value)
    ? <a className="inspector-index-url" href={value} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{value}</a>
    : <span className="inspector-index-value">{value}</span>;
}

function canonicalStatus(value: string | null | undefined, pageUrl: string): string {
  if (value === undefined) return 'Not checked';
  if (!value) return 'Missing';
  try {
    const canonical = new URL(value);
    const current = new URL(pageUrl);
    canonical.hash = '';
    current.hash = '';
    if (!canonical.search) current.search = '';
    return canonical.href === current.href ? 'Self-canonical' : 'Found';
  }
  catch { return 'Found'; }
}

function schemaTypeLabel(value: string): string {
  try {
    const url = new URL(value);
    if (url.hostname === 'schema.org' || url.hostname.endsWith('.schema.org')) {
      const segments = url.pathname.split('/').filter(Boolean);
      const type = segments[segments.length - 1];
      if (type) return decodeURIComponent(type);
    }
  } catch {
    // Plain type names such as "Organization" are already display-ready.
  }
  return value;
}

function compactSchemaTypes(name: string, value: SchemaValue): { text: string; raw: string } | null {
  if (name !== '@type') return null;
  if (typeof value === 'string') return { text: schemaTypeLabel(value), raw: value };
  if (Array.isArray(value) && value.length > 0 && value.every((item): item is string => typeof item === 'string')) {
    return { text: value.map(schemaTypeLabel).join(', '), raw: value.join(', ') };
  }
  return null;
}

function SchemaArrayValue({ value, depth }: { value: SchemaValue; depth: number }) {
  if (value === null) return <span className="inspector-schema-array-value">null</span>;
  if (typeof value !== 'object') {
    const text = String(value);
    return /^https?:\/\//i.test(text)
      ? <a className="inspector-schema-array-value" href={text} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{text}</a>
      : <span className="inspector-schema-array-value">{text}</span>;
  }
  if (Array.isArray(value)) {
    return <div className="inspector-schema-array-list is-nested">
      {value.length ? value.map((item, index) => <div className="inspector-schema-array-item" key={index}><SchemaArrayValue value={item} depth={depth + 1} /></div>) : <span className="inspector-schema-array-empty">Empty list</span>}
    </div>;
  }
  return <div className="inspector-schema-array-fields">
    {schemaEntries(value).map(([key, child]) => <SchemaProperty key={key} name={key} value={child} depth={depth + 1} />)}
  </div>;
}

function SchemaArrayProperty({ name, values, depth }: { name: string; values: SchemaValue[]; depth: number }) {
  const [showAll, setShowAll] = useState(false);
  const visibleValues = showAll ? values : values.slice(0, SCHEMA_ARRAY_PREVIEW_LIMIT);
  return <details className="inspector-schema-nested inspector-schema-array" style={{ marginLeft: depth ? 12 : 0 }}>
    <summary>{name}{values.length > 1 ? <span className="inspector-schema-array-count" aria-label={`${values.length} items`}>× {values.length}</span> : null}</summary>
    <div className="inspector-schema-array-list">
      {visibleValues.length
        ? visibleValues.map((item, index) => <div className="inspector-schema-array-item" key={index}><SchemaArrayValue value={item} depth={depth} /></div>)
        : <span className="inspector-schema-array-empty">Empty list</span>}
      {values.length > SCHEMA_ARRAY_PREVIEW_LIMIT ? <button
        type="button"
        className="inspector-schema-show-more"
        aria-expanded={showAll}
        onClick={() => setShowAll((current) => !current)}
      >{showAll ? 'Show fewer' : `Show all ${values.length} items`}</button> : null}
    </div>
  </details>;
}

function SchemaProperty({ name, value, depth = 0 }: { name: string; value: SchemaValue; depth?: number }) {
  const compactTypes = compactSchemaTypes(name, value);
  if (compactTypes) {
    return <div className="inspector-schema-property" style={{ marginLeft: depth ? 12 : 0, gridTemplateColumns: `calc(var(--schema-label-width) - ${depth * 12}px) minmax(0, 1fr)` }}><span>{name}</span><span title={compactTypes.raw}>{compactTypes.text}</span></div>;
  }
  if (Array.isArray(value)) return <SchemaArrayProperty name={name} values={value} depth={depth} />;
  if (value !== null && typeof value === 'object') {
    return <details className="inspector-schema-nested" style={{ marginLeft: depth ? 12 : 0 }}>
      <summary>{name}</summary>
      {schemaEntries(value).map(([key, child]) => <SchemaProperty key={key} name={key} value={child} depth={depth + 1} />)}
    </details>;
  }
  const text = value === null ? 'null' : String(value);
  return <div className="inspector-schema-property" style={{ marginLeft: depth ? 12 : 0, gridTemplateColumns: `calc(var(--schema-label-width) - ${depth * 12}px) minmax(0, 1fr)` }}><span>{name}</span>{/^https?:\/\//i.test(text) ? <a href={text} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{text}</a> : <span>{text}</span>}</div>;
}

function schemaEntries(properties: Record<string, SchemaValue>): Array<[string, SchemaValue]> {
  return Object.entries(properties).sort((a, b) => Number(a[1] !== null && typeof a[1] === 'object') - Number(b[1] !== null && typeof b[1] === 'object'));
}

function SchemaEntrySection({ entry, title }: { entry: IndexedSchema; title?: string }) {
  const { schema } = entry;
  return <IndexSection title={title ?? (schema.type || 'Untyped item')} className="inspector-schema-entry" initiallyOpen={false}>
    {schemaEntries(schema.properties ?? { '@type': schema.type }).map(([name, value]) => <SchemaProperty key={name} name={name} value={value} />)}
  </IndexSection>;
}

function RepeatedSchemaGroup({ type, entries }: { type: string; entries: IndexedSchema[] }) {
  const [showAll, setShowAll] = useState(false);
  const visibleEntries = showAll ? entries : entries.slice(0, SCHEMA_INSTANCE_PREVIEW_LIMIT);
  return <IndexSection
    title={<>{type}<span className="inspector-schema-count" aria-label={`${entries.length} instances`}>× {entries.length}</span></>}
    className="inspector-schema-type-group"
    initiallyOpen={false}
  >
    <div className="inspector-schema-instance-list">
      {visibleEntries.map((entry, instanceIndex) => <SchemaEntrySection key={`${entry.schema.format}-${entry.schema.id}-${entry.index}`} entry={entry} title={`Instance ${instanceIndex + 1}`} />)}
      {entries.length > SCHEMA_INSTANCE_PREVIEW_LIMIT ? <button
        type="button"
        className="inspector-schema-show-more"
        aria-expanded={showAll}
        onClick={() => setShowAll((current) => !current)}
      >{showAll ? 'Show fewer' : `Show all ${entries.length} instances`}</button> : null}
    </div>
  </IndexSection>;
}

function StructuredDataEmpty({ markupFound }: { markupFound: boolean }) {
  return <div className="inspector-schema-empty">
    <span className="inspector-schema-empty-icon" aria-hidden="true">i</span>
    <div>
      <strong>{markupFound ? 'No structured data item could be displayed' : 'No structured data detected'}</strong>
      <p>{markupFound ? 'Markup was found, but no readable item was collected.' : 'No JSON-LD, Microdata, or RDFa markup was found in the rendered page.'}</p>
    </div>
  </div>;
}

function ImageFilterMenu({ label, value, options, onChange }: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string; count: number }>;
  onChange: (value: string) => void;
}) {
  const selectedOption = options.find((option) => option.value === value);
  const active = value !== 'all';
  const detailsRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (event.target instanceof Node && !detailsRef.current?.contains(event.target)) detailsRef.current?.removeAttribute('open');
    };
    document.addEventListener('click', closeOnOutsideClick);
    return () => document.removeEventListener('click', closeOnOutsideClick);
  }, []);
  return <div className={`inspector-image-filter-control ${active ? 'is-active' : ''}`}><details className="inspector-image-filter" ref={detailsRef}>
    <summary aria-label={`${label}: ${selectedOption?.label ?? label}`}><span>{active ? `${label}: ${selectedOption?.label ?? value}` : label}</span>{!active ? <svg className="inspector-filter-chevron" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M2.5 4h7L6 8z" /></svg> : null}</summary>
    <div className="inspector-image-filter-menu" role="menu" aria-label={`${label} options`}>
      {options.filter((option) => option.value !== 'all').map((option) => <button type="button" role="menuitemradio" aria-checked={value === option.value} key={option.value} onClick={(event) => { onChange(option.value); event.currentTarget.closest('details')?.removeAttribute('open'); }}><span>{option.label}</span><small>{option.count}</small></button>)}
    </div>
  </details>{active ? <button type="button" className="inspector-filter-clear" aria-label={`Clear ${label} filter`} onClick={() => { onChange('all'); detailsRef.current?.removeAttribute('open'); detailsRef.current?.querySelector('summary')?.focus(); }}><svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m3 3 6 6m0-6-6 6" /></svg></button> : null}</div>;
}

function ImageThumbnail({ image }: { image: SeoResult['page']['images'][number] }) {
  const element = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
    if (!image.src || !image.auditable || !element.current) { setVisible(false); return; }
    if (typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      root: element.current.closest('.inspector-tool-panel'), rootMargin: '64px',
    });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [image.src, image.auditable]);
  return <div className="inspector-image-thumb" ref={element}>{visible && !failed
    ? <img src={image.src} alt="" width="36" height="36" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
    : <span>IMG</span>}</div>;
}

function imageUrlLabel(src: string): string {
  if (!src) return 'Not available';
  try {
    const url = new URL(src);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      return `${url.host}${url.pathname}${url.search ? '?…' : url.hash ? '#…' : ''}`;
    }
    if (url.protocol === 'data:') return 'Embedded data image';
  } catch {
    // Keep non-URL values readable; copying always uses the original source.
  }
  return src;
}

export function PopupToolViews({ tool, metadata, scan, tabId, scanGeneration, onRetry, onRequestAccess, onOpenImageAudit, onOpenContentAudit }: {
  tool: PopupTool;
  metadata: MetadataState;
  scan: PageScanState;
  tabId?: number;
  scanGeneration?: number;
  onRetry: () => void;
  onRequestAccess: () => Promise<void>;
  onOpenImageAudit?: (issueIds: string[]) => void;
  onOpenContentAudit?: (issueIds: string[]) => void;
}) {
  const [expandedHeadings, setExpandedHeadings] = useState(false);
  const [imageAltFilter, setImageAltFilter] = useState<'all' | 'not-empty' | 'empty'>('all');
  const [imageStatusFilter, setImageStatusFilter] = useState<'all' | 'ok' | 'broken' | 'unchecked'>('all');
  const [imageHelpOverlay, setImageHelpOverlay] = useState<{ key: string; text: string; top: number; left: number }>();
  const [imageStatuses, setImageStatuses] = useState<Record<string, CheckedImageStatus>>({});
  const [imageCooldowns, setImageCooldowns] = useState<Record<string, number>>({});
  const [imageRefreshingKeys, setImageRefreshingKeys] = useState<string[]>([]);
  const [imageStatusNow, setImageStatusNow] = useState(Date.now());
  const [imageStatusReady, setImageStatusReady] = useState(false);
  const [imageStatusProgress, setImageStatusProgress] = useState<{ done: number; total: number }>();
  const imageStatusRun = useRef(0);
  const imageRefreshBusy = useRef(false);
  const imageHelpHideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [feedback, setFeedback] = useState<{ target: string; text: string; failed: boolean; fallback?: string }>({ target: '', text: '', failed: false });
  const [indexProbe, setIndexProbe] = useState<{ key: string; signals: IndexabilitySignals }>();
  const [indexChecking, setIndexChecking] = useState(false);
  const indexRun = useRef(0);
  const indexCache = useRef(new Map<string, IndexabilitySignals>());
  useEffect(() => {
    const run = ++imageStatusRun.current;
    imageRefreshBusy.current = false;
    setExpandedHeadings(false); setImageAltFilter('all'); setImageStatusFilter('all');
    setImageHelpOverlay(undefined);
    const initialStatuses = restoreFreshImageStatuses(scan.result?.imageStatuses);
    setImageStatuses(initialStatuses);
    setImageStatusReady(Boolean(Object.keys(initialStatuses).length));
    setImageCooldowns({});
    setImageRefreshingKeys([]);
    setImageStatusProgress(undefined);
    setFeedback({ target: '', text: '', failed: false });
    if (tool === 'images' && tabId && scan.status === 'ready' && scan.result) {
      const result = scan.result;
      const pageOrigin = new URL(result.page.url).origin;
      const imageUrls = result.page.images.map((image) => image.src);
      void Promise.all([getSnapshot(tabId, result.page.url), getImageStatusState(pageOrigin, imageUrls)]).then(([snapshot, state]) => {
        if (run !== imageStatusRun.current) return;
        const restored = snapshot.ok && snapshot.result?.scannedAt === result.scannedAt
          ? restoreFreshImageStatuses(snapshot.result.imageStatuses) : initialStatuses;
        const merged = { ...restored };
        result.page.images.forEach((image, index) => {
          const normalized = normalizeImageStatusUrl(image.src);
          const cached = normalized ? state.cache?.[normalized] : undefined;
          const fresh = cached ? restoreFreshImageStatuses({ cached }, Date.now()).cached : undefined;
          const key = `${image.src}-${index}`;
          if (fresh && (!merged[key]?.checkedAt || fresh.checkedAt! > merged[key].checkedAt!)) merged[key] = { ...fresh, source: 'cache' };
        });
        const now = Date.now();
        setImageStatuses(merged);
        setImageStatusReady(Boolean(Object.keys(merged).length));
        setImageCooldowns(Object.fromEntries(Object.entries(state.cooldowns ?? {}).filter(([, until]) => until > now)));
        setImageStatusNow(now);
      });
    }
    return () => { imageStatusRun.current++; };
  }, [scan.result?.scannedAt, scan.result?.page.url, scan.status, tool, tabId]);

  useEffect(() => {
    const expiries = Object.values(imageStatuses).map((status) => status.expiresAt ?? (status.checkedAt ? status.checkedAt + 5 * 60_000 : 0)).filter((value) => value > imageStatusNow);
    const cooldownExpiries = Object.values(imageCooldowns).filter((value) => value > imageStatusNow);
    const next = Math.min(...expiries, ...cooldownExpiries);
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => {
      const now = Date.now();
      setImageStatusNow(now);
      setImageCooldowns((current) => Object.fromEntries(Object.entries(current).filter(([, until]) => until > now)));
    }, Math.max(1, next - Date.now() + 1));
    return () => window.clearTimeout(timer);
  }, [imageStatuses, imageCooldowns, imageStatusNow]);

  const result = scan.status === 'ready' ? scan.result : undefined;
  const page = result?.page;
  const issueNavigationAvailable = Boolean(result && Number.isInteger(scanGeneration) && result.page.url === metadata.url);
  const indexKey = page ? `${page.url}|${result?.scannedAt ?? 0}` : '';
  useEffect(() => {
    if (tool !== 'indexability' || !page || !tabId || !globalThis.chrome?.scripting) return;
    const run = ++indexRun.current;
    const cached = indexCache.current.get(indexKey);
    if (cached) { setIndexProbe({ key: indexKey, signals: cached }); setIndexChecking(false); return; }
    setIndexChecking(true);
    void chrome.scripting.executeScript({ target: { tabId }, args: [page.url], func: inspectIndexability })
      .then(([reply]) => {
        const signals = reply?.result;
        if (!signals || signals.pageUrl !== page.url || run !== indexRun.current) return;
        indexCache.current.set(indexKey, signals);
        setIndexProbe({ key: indexKey, signals });
      })
      .catch(() => { /* The current tab could not be inspected. */ })
      .finally(() => { if (run === indexRun.current) setIndexChecking(false); });
    return () => { indexRun.current++; };
  }, [tool, page?.url, result?.scannedAt, tabId, indexKey]);
  useEffect(() => {
    if (!imageHelpOverlay) return;
    const hide = () => setImageHelpOverlay(undefined);
    const panel = document.querySelector('.inspector-tool-panel');
    panel?.addEventListener('scroll', hide, { passive: true });
    window.addEventListener('resize', hide);
    return () => { panel?.removeEventListener('scroll', hide); window.removeEventListener('resize', hide); };
  }, [imageHelpOverlay]);
  useEffect(() => () => { if (imageHelpHideTimer.current) clearTimeout(imageHelpHideTimer.current); }, []);
  const cancelImageHelpHide = () => {
    if (imageHelpHideTimer.current) clearTimeout(imageHelpHideTimer.current);
    imageHelpHideTimer.current = undefined;
  };
  const hideImageHelpSoon = () => {
    cancelImageHelpHide();
    imageHelpHideTimer.current = setTimeout(() => setImageHelpOverlay(undefined), 150);
  };
  const showImageHelp = (key: string, text: string, button: HTMLButtonElement) => {
    cancelImageHelpHide();
    const bounds = button.getBoundingClientRect();
    const width = Math.min(240, window.innerWidth - 16);
    const left = Math.max(8, Math.min(bounds.left, window.innerWidth - width - 8));
    const tooltipHeight = 110;
    const top = bounds.bottom + tooltipHeight + 8 <= window.innerHeight
      ? bounds.bottom + 4 : Math.max(8, bounds.top - tooltipHeight - 4);
    setImageHelpOverlay({ key, text, top, left });
  };
  const copy = async (target: string, value: string, fallback = false) => {
    try {
      await navigator.clipboard.writeText(value);
      trackExtension('ext_popup_content_copied', { field: target });
      setFeedback({ target, text: target === 'headings' ? `All ${page?.headings.length ?? 0} headings copied as TSV` : 'Copied', failed: false });
    } catch {
      setFeedback({ target, text: fallback ? target === 'headings' ? 'Copy failed. Select the complete TSV below and copy manually.' : 'Copy failed. Select the full URL below and copy manually.' : 'Copy failed. Select the text and copy it manually.', failed: true, fallback: fallback ? value : undefined });
    }
  };
  const copyStatus = (target: string) => feedback.target === target ? <p className={`inspector-feedback ${feedback.failed ? 'is-error' : ''}`} role="status" aria-live="polite">{feedback.text}</p> : null;
  const refreshImageStatuses = async (entries: Array<{ image: SeoResult['page']['images'][number]; index: number; key: string }>) => {
    if (imageRefreshBusy.current) return;
    imageRefreshBusy.current = true;
    const run = ++imageStatusRun.current;
    setImageRefreshingKeys(entries.map(({ key }) => key));
    const grouped = new Map<string, { src: string; keys: string[] }>();
    entries.forEach(({ image, key }) => {
      const normalized = normalizeImageStatusUrl(image.src);
      if (!normalized) return;
      const group = grouped.get(normalized) ?? { src: normalized, keys: [] };
      group.keys.push(key);
      grouped.set(normalized, group);
    });
    const targets = [...grouped.values()];
    setImageStatusProgress({ done: 0, total: entries.length });
    const snapshot = tabId && page ? await getSnapshot(tabId, page.url) : undefined;
    if (run !== imageStatusRun.current) return;
    const results: Record<string, CheckedImageStatus> = { ...imageStatuses };
    const preservePrevious = (task: { keys: string[] }) => {
      for (const key of task.keys) {
        const previous = imageStatuses[key];
        if (previous?.code) results[key] = { ...previous, source: 'previous' };
        else delete results[key];
      }
    };
    const pageOrigin = page ? new URL(page.url).origin : '';
    const state = pageOrigin ? await getImageStatusState(pageOrigin, targets.map(({ src }) => src)) : undefined;
    if (run !== imageStatusRun.current) return;
    const now = Date.now();
    const cooldowns = Object.fromEntries(Object.entries(state?.cooldowns ?? {}).filter(([, until]) => until > now));
    setImageCooldowns(cooldowns);
    const coolingOrigins = new Set(Object.keys(cooldowns));
    const skippedAtStart = targets.filter((task) => coolingOrigins.has(new URL(task.src).origin));
    skippedAtStart.forEach(preservePrevious);
    let done = entries.length - targets.reduce((count, task) => count + task.keys.length, 0)
      + skippedAtStart.reduce((count, task) => count + task.keys.length, 0);
    setImageStatusProgress({ done, total: entries.length });
    const refreshRun = tabId && page && result && snapshot?.ok && snapshot.result?.scannedAt === result.scannedAt
      ? await startImageRefreshRun(tabId, page.url, snapshot.generation, result.scannedAt)
      : undefined;
    if (run !== imageStatusRun.current) return;
    if (refreshRun && !refreshRun.ok) {
      imageRefreshBusy.current = false;
      setImageStatusProgress(undefined);
      setImageRefreshingKeys([]);
      return;
    }
    const runId = refreshRun?.ok ? refreshRun.runId : undefined;
    const liveCacheEntries = new Map<string, { url: string; status: ImageStatusRecord }>();
    let scriptingUnavailable = false;
    let lastProgressAt = 0;
    let cooldownsChanged = false;
    // Bound both the injected work and cross-process script calls. A long
    // image list no longer injects one function for every URL on each refresh.
    const targetsToCheck = targets.filter((task) => !coolingOrigins.has(new URL(task.src).origin));
    for (let offset = 0; offset < targetsToCheck.length; offset += 6) {
      if (run !== imageStatusRun.current) return;
      const batch = targetsToCheck.slice(offset, offset + 6);
      const runnable = batch.filter((task) => !coolingOrigins.has(new URL(task.src).origin));
      let checked: ImageUrlCheck[] = [];
      if (runnable.length && tabId && globalThis.chrome?.scripting && !scriptingUnavailable) {
        try {
          const [reply] = await chrome.scripting.executeScript({ target: { tabId }, args: [runnable.map((task) => task.src)], func: checkImageUrls });
          if (Array.isArray(reply?.result)) checked = reply.result;
        } catch {
          // Navigation or permission loss invalidates the remaining checks.
          scriptingUnavailable = true;
        }
      }
      if (run !== imageStatusRun.current) return;
      const byUrl = new Map(runnable.map((task, index) => [task.src, checked[index]]));
      for (const task of batch) {
        if (!runnable.includes(task)) {
          preservePrevious(task);
          done += task.keys.length;
          continue;
        }
        const response = byUrl.get(task.src);
        const code = response?.code;
        if (code === 429) {
          const origin = new URL(task.src).origin;
          const receivedAt = response?.receivedAt ?? Date.now();
          const until = imageCooldownUntil(response?.retryAfter, receivedAt);
          coolingOrigins.add(origin);
          cooldowns[origin] = Math.max(cooldowns[origin] ?? 0, until);
          cooldownsChanged = true;
          preservePrevious(task);
        } else if (typeof code === 'number' && code >= 100 && code <= 599) {
          const checkedAt = response?.receivedAt ?? Date.now();
          const status: CheckedImageStatus = { kind: code >= 200 && code < 400 ? 'ok' : 'broken', code,
            ...(response?.fileSize ? { fileSize: response.fileSize } : {}), checkedAt,
            expiresAt: checkedAt + 5 * 60_000, source: 'live', ...(runId !== undefined ? { runId } : {}) };
          for (const key of task.keys) results[key] = status;
          liveCacheEntries.set(task.src, { url: task.src, status });
        } else {
          preservePrevious(task);
        }
        done += task.keys.length;
      }
      const now = Date.now();
      if (offset + batch.length === targetsToCheck.length || now - lastProgressAt >= 100) {
        lastProgressAt = now;
        setImageCooldowns({ ...cooldowns });
        setImageStatusNow(now);
        setImageStatusProgress({ done, total: entries.length });
      }
    }
    if (run !== imageStatusRun.current) return;
    if (cooldownsChanged) await putImageCooldowns(cooldowns);
    let committed = true;
    if (runId !== undefined && tabId && page && result && snapshot?.ok && liveCacheEntries.size > 0) {
      const stored = await putImageStatusState(tabId, page.url, snapshot.generation, result.scannedAt, runId, results, [...liveCacheEntries.values()]);
      committed = stored.ok;
    }
    if (run === imageStatusRun.current) {
      if (committed) setImageStatuses(results);
      const checkedCount = entries.filter(({ key }) => typeof results[key]?.code === 'number').length;
      trackExtension('ext_image_status_refreshed', { image_count: entries.length, checked_count: checkedCount, status: !committed ? 'failed' : checkedCount === entries.length ? 'success' : 'partial' });
      setImageStatusProgress(undefined);
      setImageRefreshingKeys([]);
      setImageStatusReady(true);
      setImageCooldowns({ ...cooldowns });
      setImageStatusNow(Date.now());
      imageRefreshBusy.current = false;
    }
  };
  const accessNeeded = metadata.status === 'error' && metadata.kind === 'access-needed';
  const restricted = metadata.status === 'error' && metadata.kind === 'restricted';
  const stateNotice = restricted
    ? <Notice title="This page cannot be inspected" tone="is-error">Open a regular website to view page data and run an SEO Audit.</Notice>
    : scan.status === 'scanning' || scan.status === 'idle'
    ? <Notice title="Scanning page…">Reading page data. The tools will appear when the scan finishes.</Notice>
    : <><Notice title={accessNeeded ? 'Page access needed' : 'Could not scan this page'} tone="is-error">{accessNeeded ? 'Allow access to this site before reading its page data.' : 'The page data could not be read. Previous results are hidden.'}</Notice><button type="button" className="inspector-outline inspector-state-action" onClick={accessNeeded ? () => void onRequestAccess() : onRetry}>{accessNeeded ? 'Allow access to this site' : 'Try again'}</button></>;

  if (tool === 'content') {
    const headings = page?.headings ?? [];
    const visible = expandedHeadings ? headings : headings.slice(0, 8);
    const h1Count = headings.filter((heading) => heading.level === 1).length;
    return <div className="inspector-content-sheet">
      <QuickMetadataCard state={metadata} onRequestAccess={onRequestAccess}
        onOpenContentAudit={issueNavigationAvailable && result?.issues.some((issue) => issue.id === 'META_001') ? () => onOpenContentAudit?.(['META_001']) : undefined} sectionTitle="Meta" />
      {!page ? stateNotice : <section className="inspector-content-group" aria-labelledby="inspector-content-heading">
        <div className="inspector-content-section-head"><h3 id="inspector-content-heading">Content</h3><button type="button" className="inspector-outline" disabled={!headings.length} onClick={() => void copy('headings', headingsAsTsv(headings), true)}><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" /><path d="M13 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" /></svg><span>Copy headings</span></button></div>
        <div className="inspector-content-stat-row"><span>Word count</span><span>{page.wordCount} words</span></div>
        <div className="inspector-content-heading-list"><span className="inspector-content-row-label">Headings</span><div className="inspector-content-heading-body">
          {headings.length > 0 && h1Count === 0 ? <div className="inspector-content-heading-warning"><span className="inspector-content-heading-info-icon" aria-hidden="true">i</span><span>No H1 heading found.</span>{issueNavigationAvailable && result?.issues.some((issue) => issue.id === 'HEADING_001') ? <button type="button" className="inspector-text-button" onClick={() => onOpenContentAudit?.(['HEADING_001'])}>View issue →</button> : null}</div> : null}
          {h1Count > 0 && headings[0]?.level !== 1 ? <div className="inspector-content-heading-warning"><span className="inspector-content-heading-info-icon" aria-hidden="true">i</span><span>The first heading is not H1</span>{issueNavigationAvailable && result?.issues.some((issue) => issue.id === 'HEADING_004') ? <button type="button" className="inspector-text-button" onClick={() => onOpenContentAudit?.(['HEADING_004'])}>View issue →</button> : null}</div> : null}
          {visible.length ? visible.map((heading, index) => <div className="inspector-heading-row" data-level={heading.level} key={index}><b>H{heading.level}</b><span className={!heading.text ? 'is-empty' : ''}>{heading.text || 'Empty heading'}</span></div>) : <><span className="inspector-content-heading-missing">Missing</span>{issueNavigationAvailable && result?.issues.some((issue) => issue.id === 'HEADING_001') ? <button type="button" className="inspector-text-button" onClick={() => onOpenContentAudit?.(['HEADING_001'])}>View issue →</button> : null}</>}
          {headings.length > 8 ? <button type="button" className="inspector-text-button" aria-expanded={expandedHeadings} onClick={() => setExpandedHeadings((value) => !value)}>{expandedHeadings ? 'Show fewer' : 'Show more'}</button> : null}
        </div></div>
        {h1Count > 1 ? <p className="inspector-check">{h1Count} H1 headings found. Review the primary heading.{issueNavigationAvailable && result?.issues.some((issue) => issue.id === 'HEADING_002') ? <> <button type="button" className="inspector-text-button" onClick={() => onOpenContentAudit?.(['HEADING_002'])}>View issue →</button></> : null}</p> : null}
        {copyStatus('headings')}{feedback.target === 'headings' && feedback.fallback ? <textarea className="inspector-fallback" readOnly aria-label="All headings in TSV" value={feedback.fallback} onFocus={(event) => event.currentTarget.select()} /> : null}
      </section>}
    </div>;
  }

  if (tool === 'social') return <div className="inspector-unified-sheet inspector-social-sheet">
    <div className="inspector-coming-soon-banner"><strong>Coming soon</strong><p>Social tags are not collected yet. The fields below have not been checked.</p></div>
    <IndexSection title="Open graph tags" initiallyOpen={false}>{['og:title', 'og:type', 'og:image', 'og:url', 'og:description'].map((label) => <div className="inspector-social-row" key={label}><span>{label}</span><span>Not checked</span></div>)}</IndexSection>
    <IndexSection title="X (Twitter) card">{['twitter:card', 'twitter:site', 'twitter:description', 'twitter:title', 'twitter:image'].map((label) => <div className="inspector-social-row" key={label}><span>{label}</span><span>Not checked</span></div>)}</IndexSection>
  </div>;
  if (tool === 'links') return <div className="inspector-unified-sheet inspector-links-sheet">
    <div className="inspector-coming-soon-banner"><strong>Coming soon</strong><p>Outgoing link targets, follow attributes and HTTP status are not collected yet.</p></div>
  </div>;
  if (!page || !result) return stateNotice;

  if (tool === 'indexability') {
    const canonical = page.canonical;
    const signals = indexProbe?.key === indexKey ? indexProbe.signals : undefined;
    const rawCanonical = signals?.rawCanonical;
    const robotsUrl = signals?.robotsUrl;
    const robotsMeta = signals?.robotsMeta;
    const xRobotsTag = signals?.xRobotsTag;
    const sitemaps = signals?.sitemapUrls;
    const hreflangs = signals?.hreflangs;
    const noindex = [robotsMeta, xRobotsTag].some((value) => value && /(?:^|[\s,])noindex(?=$|[\s,])/i.test(value));
    return <div className="inspector-unified-sheet inspector-indexability">
      <IndexSection title="Canonical URL">
        <div className="inspector-index-row">
          <span className="inspector-index-label">In Rendered HTML</span>
          <IndexSignal value={canonical || null} link criticalMissing />
          {canonical ? <span className="inspector-pill is-ok">{canonicalStatus(canonical, page.url)}</span> : null}
        </div>
        <div className="inspector-index-row"><span className="inspector-index-label">In Raw HTML</span><IndexSignal value={rawCanonical} checking={indexChecking} link criticalMissing />{rawCanonical ? <span className="inspector-pill is-ok">{canonicalStatus(rawCanonical, page.url)}</span> : null}</div>
      </IndexSection>
      <IndexSection title={<>Robots{noindex ? <span className="inspector-index-warning"><span className="inspector-index-warning-icon" aria-hidden="true">i</span>Noindex page</span> : null}</>}>
        <div className="inspector-index-row"><span className="inspector-index-label">Robots.txt</span><IndexSignal value={robotsUrl} checking={indexChecking} link /></div>
        <div className="inspector-index-row"><span className="inspector-index-label">Robots Meta Tag</span><IndexSignal value={robotsMeta} checking={indexChecking} /></div>
        <div className="inspector-index-row"><span className="inspector-index-label">X-Robots-Tag HTTP</span><IndexSignal value={xRobotsTag} checking={indexChecking} /></div>
      </IndexSection>
      <IndexSection title="Sitemaps">
        {sitemaps?.length ? sitemaps.map((url) => <div className="inspector-index-row" key={url}><span className="inspector-index-label" /><IndexSignal value={url} link /></div>) : <div className="inspector-index-row"><span className="inspector-index-label" />{sitemaps === null ? <span className="inspector-index-missing">Not found</span> : <IndexSignal value={undefined} checking={indexChecking} />}</div>}
      </IndexSection>
      <IndexSection title="Hreflangs">
        {hreflangs?.length ? hreflangs.map((item, index) => <div className="inspector-index-row" key={`${item.language}-${item.url}-${index}`}><span className="inspector-index-label">{item.language}</span><IndexSignal value={item.url} link /></div>) : <div className="inspector-index-row"><span className="inspector-index-label" /><IndexSignal value={hreflangs === null ? null : undefined} checking={indexChecking} /></div>}
      </IndexSection>
    </div>;
  }

  if (tool === 'structured') {
    const blocks = page.jsonLdBlockCount;
    const schemas: SchemaData[] = page.schemas.length ? page.schemas : Array.from(new Set(result.metrics.schemaTypes)).map((type) => ({ type }));
    const detected = (blocks ?? 0) > 0 || schemas.length > 0;
    const formats = Array.from(new Set(schemas.map((schema) => schema.format ?? 'JSON-LD')));
    const entries: IndexedSchema[] = schemas.map((schema, index) => ({ schema, index }));
    const renderEntry = (entry: IndexedSchema) => <SchemaEntrySection key={`${entry.schema.format}-${entry.schema.id}-${entry.index}`} entry={entry} />;
    const renderFormatEntries = (formatEntries: typeof entries, format: string) => {
      if (format !== 'RDFa') return formatEntries.map((entry) => renderEntry(entry));
      const groups = new Map<string, typeof entries>();
      formatEntries.forEach((entry) => {
        const type = entry.schema.type || 'Untyped item';
        groups.set(type, [...(groups.get(type) ?? []), entry]);
      });
      return Array.from(groups.entries()).map(([type, groupedEntries]) => groupedEntries.length === 1
        ? renderEntry(groupedEntries[0])
        : <RepeatedSchemaGroup type={type} entries={groupedEntries} key={`RDFa-${type}`} />);
    };
    return <div className="inspector-unified-sheet inspector-structured-sheet">
      {page.invalidSchemaCount > 0 ? <p className="inspector-schema-warning" role="status">{page.invalidSchemaCount} JSON-LD block{page.invalidSchemaCount === 1 ? '' : 's'} couldn’t be parsed.</p> : null}
      {schemas.length ? formats.length > 1 ? formats.map((format) => <div className="inspector-schema-group" key={format}><h3>{format}</h3>{renderFormatEntries(entries.filter(({ schema }) => (schema.format ?? 'JSON-LD') === format), format)}</div>) : renderFormatEntries(entries, formats[0]) : <StructuredDataEmpty markupFound={detected} />}
      {schemas.length ? <p className="inspector-index-footnote">Detection only — Google rich result eligibility is not validated.</p> : null}
    </div>;
  }

  const images = page.images;
  const altNotEmpty = images.filter((image) => Boolean(image.alt?.trim())).length;
  const altEmpty = images.length - altNotEmpty;
  const statusCounts = images.reduce((counts, image, index) => {
    const key = `${image.src}-${index}`;
    const kind = imageStatusKind(imageStatuses[key], imageStatusNow);
    counts[kind]++;
    return counts;
  }, { ok: 0, broken: 0, unchecked: 0 });
  const filteredImages = images.map((image, index) => ({ image, index, key: `${image.src}-${index}` })).filter(({ image, key }) => {
    const altMatches = imageAltFilter === 'all' || (imageAltFilter === 'not-empty' ? Boolean(image.alt?.trim()) : !image.alt?.trim());
    const status = imageStatusKind(imageStatuses[key], imageStatusNow);
    const statusMatches = imageStatusFilter === 'all' || status === imageStatusFilter;
    return altMatches && statusMatches;
  });
  const exportImages = () => {
    const quote = (value: unknown) => {
      const raw = String(value ?? '');
      const safe = /^[\s]*[=+@\-]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.split('"').join('""')}"`;
    };
    const rows = [['#', 'URL', 'Alt', 'Width', 'Height', 'Size (KB)', 'Status'], ...images.map((image, index) => {
      const status = imageStatuses[`${image.src}-${index}`];
      const fileSize = image.fileSize ?? status?.fileSize;
      return [index + 1, image.src, image.alt ?? '', image.naturalWidth || '', image.naturalHeight || '', fileSize ? (fileSize / 1024).toFixed(2) : '', status?.code ?? ''];
    })];
    const csv = `\uFEFF${rows.map((row) => row.map(quote).join(',')).join('\r\n')}`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    let host = 'page';
    try { host = new URL(page.url).host.replace(/[^a-z0-9.-]+/gi, '_'); } catch { /* keep fallback */ }
    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, '0');
    const timestamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}-${pad(now.getMinutes())}`;
    anchor.download = `Images-${host}-${timestamp}.csv`;
    anchor.click();
    trackExtension('ext_images_exported', { image_count: images.length });
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const imageToolbar = <div className="inspector-image-toolbar">
    <ImageFilterMenu label="Alt text" value={imageAltFilter} onChange={(value) => { if (value !== imageAltFilter) trackExtension('ext_image_filter_changed', { filter: 'alt_text', value }); setImageAltFilter(value as typeof imageAltFilter); }} options={[{ value: 'all', label: 'All', count: images.length }, { value: 'not-empty', label: 'Not empty', count: altNotEmpty }, { value: 'empty', label: 'Empty', count: altEmpty }]} />
    {imageStatusReady ? <ImageFilterMenu label="Status" value={imageStatusFilter} onChange={(value) => { if (value !== imageStatusFilter) trackExtension('ext_image_filter_changed', { filter: 'status', value }); setImageStatusFilter(value as typeof imageStatusFilter); }} options={[{ value: 'all', label: 'All', count: images.length }, { value: 'ok', label: 'Ok', count: statusCounts.ok }, { value: 'broken', label: 'Broken', count: statusCounts.broken }, { value: 'unchecked', label: 'Not checked', count: statusCounts.unchecked }]} /> : null}
    <button type="button" className={`inspector-refresh-button ${imageStatusReady ? '' : 'is-initial'} ${imageStatusProgress ? 'is-loading' : ''}`} aria-label="Refresh image statuses" disabled={!filteredImages.length || Boolean(imageStatusProgress)} onClick={() => void refreshImageStatuses(filteredImages)}>{imageStatusProgress ? <span className="inspector-spinner" aria-hidden="true" /> : <svg className="inspector-refresh-icon" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14.8 7.2A6 6 0 1 0 15 10" /><path d="M14.8 3.5v3.7h-3.7" /></svg>}{imageStatusReady ? null : 'Status'}</button>
    {imageStatusProgress ? <span className="inspector-image-progress-count" role="status" aria-label={`Checking image statuses: ${imageStatusProgress.done} of ${imageStatusProgress.total}`}>{imageStatusProgress.done} of {imageStatusProgress.total}</span> : null}
    <button type="button" className="inspector-outline inspector-image-export" aria-label="Export images as CSV" onClick={exportImages} disabled={!images.length}><svg className="inspector-image-export-icon" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M3 1h7l4 4v9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1Z" /><path fill="#fff" d="M7 5.5h2v4h1.5L8 12 5.5 9.5H7z" /></svg>Export</button>
  </div>;
  return <><section className="inspector-card inspector-images-card">
      {imageToolbar}
      {Object.entries(imageCooldowns).map(([origin, until]) => <p className="inspector-image-cooldown" role="status" key={origin}>Image server {new URL(origin).host} is rate limited. You can refresh its images after {new Date(until).toLocaleTimeString()}.</p>)}
      {imageStatusReady && !imageStatusProgress && statusCounts.unchecked > 0 ? <p className="inspector-image-status-note" role="status">Not checked means no HTTP status was verified for {statusCounts.unchecked} image{statusCounts.unchecked === 1 ? '' : 's'}. A thumbnail may still appear when the separate status request is blocked or times out.</p> : null}
      <div className="inspector-image-table-head"><strong>Image details</strong><strong>Status</strong></div>
      {filteredImages.length ? filteredImages.map(({ image, index, key }) => {
        const status = imageStatuses[key];
        const statusKind = imageStatusKind(status, imageStatusNow);
        const source = imageStatusSource(status, imageStatusNow, imageRefreshingKeys.includes(key));
        const checkedAtLabel = Number.isFinite(status?.checkedAt) ? new Date(status!.checkedAt!).toLocaleString() : '';
        const expiresAt = status?.expiresAt ?? (status?.checkedAt ? status.checkedAt + 5 * 60_000 : undefined);
        const statusTooltip = source === 'cache' ? `Checked at ${checkedAtLabel} · Valid until ${expiresAt ? new Date(expiresAt).toLocaleString() : ''}`
          : source === 'live' ? `Checked at ${checkedAtLabel}` : source === 'previous' ? `Last checked at ${checkedAtLabel}` : undefined;
        const fileSize = image.fileSize ?? status?.fileSize;
        const safeLink = /^https?:\/\//i.test(image.src);
        const emptyAlt = image.alt === null || image.alt.trim() === '';
        const helpText = 'Review this image issue and get the recommended action for its alt text.';
        const directIssueId = image.alt === null ? 'IMAGE_001' : 'IMAGE_004';
        const hasMappedIssue = issueNavigationAvailable && result.issues.some((issue) => issue.id === directIssueId);
        return <div className="inspector-image-entry" key={key}>
          <ImageThumbnail image={image} />
          <div className="inspector-image-content">
            <p className={`inspector-image-alt ${emptyAlt ? 'is-empty-alt' : ''}`}>{emptyAlt ? <span className="inspector-image-warning" aria-hidden="true"><svg viewBox="0 0 14 14" aria-hidden="true"><rect x="6" y="3" width="2" height="2" fill="currentColor" /><rect x="6" y="6" width="2" height="5" fill="currentColor" /></svg></span> : null}<span>{image.alt === null ? 'Missing alt text' : image.alt.trim() === '' ? 'Empty alt text' : image.alt}</span>{emptyAlt && hasMappedIssue ? <button type="button" className="inspector-image-help-trigger" aria-label={`View issue for ${image.alt === null ? 'missing' : 'empty'} alt text`} aria-describedby={imageHelpOverlay?.key === key ? 'inspector-image-help-description' : undefined} onMouseEnter={(event) => showImageHelp(key, helpText, event.currentTarget)} onMouseLeave={hideImageHelpSoon} onFocus={(event) => showImageHelp(key, helpText, event.currentTarget)} onBlur={(event) => { if (!document.getElementById('inspector-image-help-tooltip')?.contains(event.relatedTarget as Node)) hideImageHelpSoon(); }} onClick={() => onOpenImageAudit?.([directIssueId])}>View issue →</button> : null}</p>
            <p className="inspector-image-url">{safeLink ? <a href={image.src} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" aria-label={image.src}>{imageUrlLabel(image.src)}<svg className="inspector-image-external-icon" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 1.5h3.5V5M10.5 1.5 5.5 6.5M9.5 7v3.5h-8v-8H5" /></svg></a> : <span>{imageUrlLabel(image.src)}</span>}</p>
            <p className="inspector-image-size">{image.naturalWidth > 0 && image.naturalHeight > 0 ? `${image.naturalWidth} × ${image.naturalHeight}px` : 'Natural size unavailable'}{fileSize && fileSize > 0 ? ` ${fileSize < 1024 ? `${fileSize.toFixed(2)} B` : `${(fileSize / 1024).toFixed(2)} KB`}` : ''}</p>
          </div>
          <div className="inspector-image-status-column">
            <span className={`inspector-image-status ${statusKind}`}>{status?.code ?? '—'}</span>
            {source ? <small translate="no" className={`inspector-image-status-source is-${source}`} title={statusTooltip}>{imageRefreshingKeys.includes(key) ? 'Previous result · Refreshing' : source === 'live' ? 'Just checked' : source === 'cache' ? 'Cached' : 'Previous result'}</small> : null}
          </div>
        </div>;
      }) : <Notice title={images.length ? 'No matching images' : 'No reportable images'}>{images.length ? 'Change the filters to see more images.' : 'Images without a usable HTTP(S) source and known tracking-sized images are excluded from this list.'}</Notice>}
    </section>
    {imageHelpOverlay ? createPortal(<div id="inspector-image-help-tooltip" className="inspector-image-help-tooltip" role="group" aria-label="SEO Audit" style={{ top: imageHelpOverlay.top, left: imageHelpOverlay.left }} onMouseEnter={cancelImageHelpHide} onMouseLeave={() => setImageHelpOverlay(undefined)}><strong>SEO Audit</strong><p id="inspector-image-help-description">{imageHelpOverlay.text}</p><button type="button" className="inspector-image-help-audit" onClick={() => { const image = filteredImages.find((entry) => entry.key === imageHelpOverlay.key)?.image; if (image) onOpenImageAudit?.([image.alt === null ? 'IMAGE_001' : 'IMAGE_004']); }}>View issue →</button></div>, document.body) : null}
  </>;
}
