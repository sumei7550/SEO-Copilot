'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { trackWebsite } from '@/lib/analytics';
import type { Locale } from '@/lib/site';

export function TrackedContentLink({ href, sourceSection, locale, className, children }: { href: string; sourceSection: string; locale: Locale; className?: string; children: ReactNode }) {
  return <Link href={href} className={className} onClick={() => trackWebsite('web_content_link_clicked', { source_section: sourceSection, destination_path: href, locale })}>{children}</Link>;
}

export function TrackedSupportLink({ location, locale, className, children }: { location: 'footer' | 'support_page'; locale: Locale; className?: string; children: ReactNode }) {
  return <a href="https://github.com/sumei7550/SEO-Copilot/issues" target="_blank" rel="noopener noreferrer" className={className} onClick={() => trackWebsite('web_support_clicked', { location, page_path: window.location.pathname, locale, destination: 'github_issues' })}>{children}</a>;
}
