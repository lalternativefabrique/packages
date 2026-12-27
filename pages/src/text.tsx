import { createContext, useContext, type ComponentType, type ElementType } from "react";

export interface TextSlotProps {
  as: ElementType;
  /** Where the text sits in the block's props, such as ["items", 0, "title"]. */
  path: (string | number)[];
  value: string;
  className?: string;
}

/** An editor provides the component that takes over every text of the blocks below it, empty ones included. */
export const TextSlot = createContext<ComponentType<TextSlotProps> | null>(null);

export function Text({ as: Tag = "p", value = "", path, className }: { as?: ElementType; value?: string; path: TextSlotProps["path"]; className?: string }) {
  const Slot = useContext(TextSlot);
  if (Slot) return <Slot as={Tag} value={value} path={path} className={className} />;
  return value ? <Tag className={className}>{value}</Tag> : null;
}

export const useEditing = () => useContext(TextSlot) !== null;
