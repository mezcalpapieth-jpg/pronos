import { useEffect, useRef } from 'react';
import { useLang, useT } from '@app/lib/i18n.js';

const MAX_PAGES_PER_APPROACH = 2;

export default function WormCatalogPager({ catalogs, pending = false }) {
  const lang = useLang();
  const t = useT();
  const button = useRef(null);
  const automaticPages = useRef(0);
  const nextFeed = useRef(0);
  const loading = pending || catalogs.some(page => page.pending);
  const failed = catalogs.find(page => page.error);
  const more = catalogs.filter(page => page.nextCursor);

  function loadNext() {
    const page = failed || more[nextFeed.current % more.length];
    if (!page || loading) return;
    nextFeed.current += 1;
    if (page.nextCursor) page.loadMore();
    else page.retry();
  }

  useEffect(() => {
    const target = button.current;
    if (!target || loading || failed || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) {
        automaticPages.current = 0;
        return;
      }
      if (automaticPages.current >= MAX_PAGES_PER_APPROACH) return;
      automaticPages.current += 1;
      observer.unobserve(target);
      loadNext();
    }, { rootMargin: '0px 0px 360px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [loading, failed, loadNext]);

  if (!more.length && !failed) return null;

  const label = failed
    ? (lang === 'en' ? 'Retry' : 'Reintentar')
    : (lang === 'en' ? 'Load more' : 'Cargar más');

  return (
    <button ref={button} className="filter-btn" type="button" style={{ marginTop: 16 }}
      disabled={loading} onClick={loadNext}>
      {loading ? t('points.home.loading') : label}
    </button>
  );
}
