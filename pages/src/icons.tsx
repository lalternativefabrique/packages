export const Icon = ({ d }: { d: string }) => (
  <svg aria-hidden viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);

export const UP = "m5 12 7-7 7 7M12 19V5";
export const DOWN = "M12 5v14M19 12l-7 7-7-7";
export const PLUS = "M5 12h14M12 5v14";
export const TRASH = "M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6";
export const PICTURE = "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM21 15l-5-5L5 21M8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z";

export const Tool = ({ label, icon, disabled, onClick }: { label: string; icon: string; disabled?: boolean; onClick: () => void }) => (
  <button type="button" title={label} aria-label={label} disabled={disabled} onClick={onClick}>
    <Icon d={icon} />
  </button>
);
