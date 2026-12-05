import { createContext, useContext, type ComponentProps, type ReactNode } from "react";
import { SheetHeader } from "@/components/SheetHeader";

export type ManualEditorHeaderProps = ComponentProps<typeof SheetHeader> & { onInternalBack?: () => void };
export const HostedManualEditorBodySize = createContext<((width: number, height: number) => void) | undefined>(undefined);
export const HostedManualEditorIntent = createContext<(() => boolean) | null>(null);
export const HostedManualEditorContext = createContext<((props: ManualEditorHeaderProps) => ReactNode) | null>(null);

export function ManualEditorHeader(props: ManualEditorHeaderProps) {
  const renderHosted = useContext(HostedManualEditorContext);
  const { onInternalBack, ...header } = props;
  return renderHosted ? renderHosted(props) : <SheetHeader {...header} onLeft={onInternalBack ?? header.onLeft} />;
}
