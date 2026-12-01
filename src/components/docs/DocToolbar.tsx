import type { ComponentProps, ReactNode } from "react";
import { PrintButton } from "@/components/site/PrintButton";
import { ShareButton } from "@/components/site/ShareButton";

/** Above a printable page: a way back (inside the app), Share and Print. Hidden when printing. */
export function DocToolbar({ back, share }: { back?: ReactNode; share: ComponentProps<typeof ShareButton> }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
      {back ?? <span />}
      <div className="flex items-center gap-2">
        <ShareButton {...share} />
        <PrintButton />
      </div>
    </div>
  );
}
