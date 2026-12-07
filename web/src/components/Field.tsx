import { useId } from 'react';
import { MASK_CHAR } from '@aether/shared';
import { Chip } from './Chip';

export const inputClass =
  'h-11 w-full min-w-0 rounded-[10px] bg-sunken px-3 font-mono text-base text-ink hairline outline-none placeholder:font-sans placeholder:text-muted/70 focus:border-accent/60 sm:text-[13px]';

/**
 * Labelled text input. `secret` fields arrive masked from the server: focusing selects the mask so
 * typing replaces it, and an untouched mask is never sent back.
 */
export function Field({
  label,
  value,
  onChange,
  placeholder,
  hint,
  secret,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  hint?: React.ReactNode;
  secret?: boolean;
  autoFocus?: boolean;
}) {
  const id = useId();
  const masked = !!secret && value.startsWith(MASK_CHAR);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="flex items-center gap-2 text-[13px] text-dim">
        {label}
        {masked && <Chip variant="muted">saved</Chip>}
      </label>
      <input
        id={id}
        className={inputClass}
        type={secret && !masked ? 'password' : 'text'}
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        autoFocus={autoFocus}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onFocus={(e) => masked && e.target.select()}
        onChange={(e) => onChange(e.target.value.trim())}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}
