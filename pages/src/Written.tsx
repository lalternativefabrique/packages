import { useEffect, useLayoutEffect, useRef, type ElementType, type KeyboardEvent } from "react";

export interface WrittenProps {
  as: ElementType;
  value: string;
  placeholder: string;
  multiline: boolean;
  max: number;
  className?: string;
  onText: (text: string) => void;
}

/** A text of the page written in place. */
export function Written({ as: Tag, value, placeholder, multiline, max, className = "", onText }: WrittenProps) {
  const at = useRef<HTMLElement>(null);
  const typed = useRef<string | null>(null);
  const latest = useRef(onText);
  latest.current = onText;

  useLayoutEffect(() => {
    if (!at.current || typed.current === value) return;
    at.current.textContent = value;
    typed.current = value;
  }, [value]);

  useEffect(() => {
    const node = at.current;
    if (!node) return;
    node.contentEditable = "plaintext-only";
    const read = () => {
      const raw = node.innerText.replace(/\u00a0/g, " ").replace(/\r/g, "");
      const text = (multiline ? raw : raw.replace(/\n+/g, " ")).slice(0, max);
      typed.current = text.trim() ? text : "";
      if (typed.current !== raw) node.textContent = typed.current;
      latest.current(typed.current);
    };
    node.addEventListener("input", read);
    return () => node.removeEventListener("input", read);
  }, [multiline, max]);

  return (
    <Tag
      ref={at}
      role="textbox"
      aria-label={placeholder}
      aria-multiline={multiline}
      tabIndex={0}
      data-placeholder={placeholder}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key === "Enter" && !multiline) e.preventDefault();
      }}
      className={`${className} lp-written`.trim()}
    />
  );
}
