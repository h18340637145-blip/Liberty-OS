export function LibertyMark({ className = 'h-7 w-7' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect x="2" y="2" width="24" height="24" rx="6" fill="#133629" />
      <path
        d="M8.5 8V18.5C8.5 19.0523 8.94772 19.5 9.5 19.5H19.5"
        stroke="#FCFBF8"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <rect x="13.5" y="8.5" width="6" height="6" rx="1.5" fill="#7CC9AD" />
    </svg>
  );
}
