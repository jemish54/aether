import { useEffect, useRef, useState } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { Search, X } from 'lucide-react';

/** Header search: `/` focuses it, typing updates /search live (debounced), Esc clears. */
export function SearchBox() {
  const navigate = useNavigate();
  const { pathname, q } = useRouterState({
    select: (s) => ({ pathname: s.location.pathname, q: (s.location.search as { q?: string }).q ?? '' }),
  });
  const onSearch = pathname === '/search';
  const [value, setValue] = useState(onSearch ? q : '');
  const input = useRef<HTMLInputElement>(null);

  // Keep the box in sync with the URL (back/forward, links).
  useEffect(() => {
    setValue(onSearch ? q : '');
  }, [onSearch, q]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement;
      if (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return;
      e.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const term = value.trim();
    if (term === (onSearch ? q : '')) return;
    if (!term && !onSearch) return;
    const id = setTimeout(() => {
      void navigate({ to: '/search', search: { q: term }, replace: onSearch });
    }, 250);
    return () => clearTimeout(id);
  }, [value, onSearch, q, navigate]);

  return (
    <form
      role="search"
      className="flex h-10 min-w-0 flex-[1_1_240px] items-center gap-2.5 rounded-[10px] bg-surface px-3 hairline focus-within:border-accent/60 sm:max-w-[520px]"
      onSubmit={(e) => {
        e.preventDefault();
        const term = value.trim();
        if (term) void navigate({ to: '/search', search: { q: term }, replace: onSearch });
      }}
    >
      <Search size={16} className="shrink-0 text-muted" aria-hidden="true" />
      <input
        ref={input}
        type="search"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setValue('');
            input.current?.blur();
          }
        }}
        placeholder="Search movies and series"
        aria-label="Search movies and series"
        className="min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted sm:text-sm [&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <button type="button" aria-label="Clear search" onClick={() => setValue('')} className="text-muted hover:text-ink">
          <X size={15} />
        </button>
      ) : (
        <kbd className="hidden rounded-[5px] border border-white/12 px-1.5 py-px font-mono text-[11px] text-muted sm:block">/</kbd>
      )}
    </form>
  );
}
