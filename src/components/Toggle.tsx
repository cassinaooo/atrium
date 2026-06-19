"use client";

// A small accessible on/off switch (role="switch"). No app has needed one until
// now, so this is the shared primitive for the notification toggles.
export default function Toggle({
  checked,
  onChange,
  label,
  testid,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  testid?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testid}
      onClick={() => onChange(!checked)}
      className="toggle"
      data-on={checked}
    >
      <span />
    </button>
  );
}
