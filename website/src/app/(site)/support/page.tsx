import type { Metadata } from 'next';
import { localizedPath, pageMetadata } from '@/lib/site';
import { StoreCta } from '@/components/StoreCta';
import { TrackedSupportLink } from '@/components/TrackedLinks';
import { getLocalizedSupport } from '@/lib/localized-pages';

export const metadata: Metadata = pageMetadata('Support', 'Get help with SEO Copilot or report an issue.', 'support');

export default function Support() {
  const s = getLocalizedSupport('en');
  return <main className="page"><div className="wrap prose"><p className="eyebrow">{s.eyebrow}</p><h1>{s.title}</h1><p>{s.intro}</p><div className="faq">{s.faq.map(([q, a]) => <article className="card" key={q}><h3>{q}</h3><p>{a}</p></article>)}</div><div className="actions"><StoreCta label={s.install} showIcon={false} location="support" /><a className="button" href={localizedPath('en', 'privacy')}>{s.privacy}</a><TrackedSupportLink className="button" location="support_page" locale="en">{s.github}</TrackedSupportLink></div></div></main>;
}
