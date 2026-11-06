type LecovaMarkProps = {
  className?: string;
};

export function LecovaMark({ className = "" }: LecovaMarkProps) {
  return (
    <span className={`lecova-mark ${className}`.trim()} aria-hidden="true">
      <svg viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path
          d="M12 9.5v21h16"
          stroke="currentColor"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M20 16h8M20 22h8"
          stroke="currentColor"
          strokeWidth="2.25"
          strokeLinecap="round"
        />
        <circle cx="12" cy="9.5" r="2.5" fill="currentColor" />
      </svg>
    </span>
  );
}
