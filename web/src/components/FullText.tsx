import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

/**
 * One line of text that never hides anything for good. When the line is cut to fit, a "more"
 * control (or a click on the text) unfolds it in place, wrapped, with a Copy button; "less"
 * folds it back. Desktop also shows the whole text on hover.
 *
 * `cut="middle"` keeps the end visible (a file name's extension, a path's last folder) and
 * shortens the middle: `Game.of.Thrones.S01E…DDP5.1.x265.mkv`. Screen readers always get the
 * whole text: the cut is visual only.
 *
 * Pass `open`/`onOpenChange` to control it from outside (a keyboard shortcut, say).
 */
export function FullText({
  text,
  cut = 'end',
  className = '',
  open: openProp,
  onOpenChange,
  label = 'text',
}: {
  text: string;
  cut?: 'end' | 'middle';
  /** Typography for the text. The component sizes itself to its container (min-w-0). */
  className?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** What the text is, for button labels: "Show the full release name". */
  label?: string;
}) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = (next: boolean) => {
    if (openProp === undefined) setOpenState(next);
    onOpenChange?.(next);
  };
  const clip = useRef<HTMLSpanElement>(null);
  const full = useRef<HTMLSpanElement>(null);
  const truncated = useTruncated(clip, text, open);

  // New text starts folded.
  useEffect(() => {
    if (openProp === undefined) setOpenState(false);
  }, [text, openProp]);

  // Folded, it is one line: line breaks in the text (a provider's "name\nsize") read as spaces.
  const line = text.replace(/\s+/g, ' ').trim();
  const { head, tail } = cut === 'middle' ? splitTail(line) : { head: line, tail: '' };
  const toggleable = truncated || open;

  return (
    <span className={`flex min-w-0 items-baseline gap-1.5 ${className}`}>
      {open ? (
        <span ref={full} className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
          {text}
        </span>
      ) : (
        <span
          className={`flex min-w-0 ${truncated ? 'cursor-pointer' : ''}`}
          title={truncated ? text : undefined}
          onClick={(e) => {
            if (!truncated) return;
            e.stopPropagation();
            setOpen(true);
          }}
        >
          <span ref={clip} className="truncate">
            {head}
          </span>
          {tail && <span className="shrink-0 whitespace-pre">{tail}</span>}
        </span>
      )}
      {toggleable && (
        <span className="flex shrink-0 items-center gap-0.5 font-sans">
          <button
            type="button"
            aria-expanded={open}
            aria-label={open ? `Show less of the ${label}` : `Show the full ${label}`}
            onClick={(e) => {
              e.stopPropagation();
              setOpen(!open);
            }}
            className="rounded px-1 text-[11px] leading-[inherit] font-medium text-accent-soft hover:bg-white/6 hover:text-white focus-visible:outline-1 focus-visible:outline-accent"
          >
            {open ? 'less' : 'more'}
          </button>
          {open && <CopyButton text={text} label={label} target={full} />}
        </span>
      )}
    </span>
  );
}

/** Copies the text. Where the browser refuses, it selects the text instead and says which keys copy it. */
function CopyButton({ text, label, target }: { text: string; label: string; target: React.RefObject<HTMLElement | null> }) {
  const [state, setState] = useState<'idle' | 'copied' | 'manual'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const id = setTimeout(() => setState('idle'), state === 'copied' ? 1_500 : 4_000);
    return () => clearTimeout(id);
  }, [state]);

  async function copy() {
    if (await copyText(text)) return setState('copied');
    const el = target.current;
    const selection = window.getSelection();
    if (el && selection) {
      const range = document.createRange();
      range.selectNodeContents(el);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    setState('manual');
  }

  const keys = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘C' : 'Ctrl+C';
  const said = state === 'copied' ? 'Copied' : state === 'manual' ? `Selected: press ${keys} to copy` : '';
  return (
    <>
      <button
        type="button"
        aria-label={`Copy the ${label}`}
        title={said || 'Copy'}
        onClick={(e) => {
          e.stopPropagation();
          void copy();
        }}
        className={`grid size-5 place-items-center rounded hover:bg-white/6 ${state === 'copied' ? 'text-mint' : 'text-muted hover:text-ink'}`}
      >
        {state === 'copied' ? <Check size={12} strokeWidth={3} /> : <Copy size={12} />}
      </button>
      {state === 'manual' && <span className="text-[11px] whitespace-nowrap text-dim">Press {keys}</span>}
      <span className="sr-only" aria-live="polite">
        {said}
      </span>
    </>
  );
}

/** True while the element's text is cut off. Re-measures when its size or text changes. */
function useTruncated(ref: React.RefObject<HTMLElement | null>, text: string, open: boolean): boolean {
  const [truncated, setTruncated] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (open || !el) return;
    const measure = () => setTruncated(el.scrollWidth > el.clientWidth + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // The tail sits beside the clipped part: a wider container can uncut it.
    if (el.parentElement) ro.observe(el.parentElement);
    return () => ro.disconnect();
  }, [ref, text, open]);
  return truncated;
}

/**
 * Splits off the part a middle cut keeps: the extension plus a few characters before it for a
 * file name, the last path segment for a path, otherwise the last stretch of the text.
 */
export function splitTail(text: string): { head: string; tail: string } {
  if (text.length < 28) return { head: text, tail: '' };
  const ext = /\.[a-z0-9]{2,5}$/i.exec(text)?.[0] ?? '';
  const slash = text.lastIndexOf('/');
  let keep = ext ? ext.length + 10 : 14;
  if (slash >= 0 && text.length - slash <= 32) keep = text.length - slash;
  keep = Math.min(keep, Math.floor(text.length / 2));
  return { head: text.slice(0, -keep), tail: text.slice(-keep) };
}

/** Clipboard API where the page is a secure context, a hidden textarea where it is not (plain-HTTP LAN). */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the textarea.
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.fontSize = '16px';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}
