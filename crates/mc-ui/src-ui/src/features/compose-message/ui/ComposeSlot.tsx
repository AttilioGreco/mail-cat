import { useLayoutEffect, useRef } from 'react';
import { useComposeStore } from '../model/compose-store';

/** Where the message being written is drawn, while it is mounted. */
export function ComposeSlot({ className }: { className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const setSlot = useComposeStore((s) => s.setSlot);
  useLayoutEffect(() => {
    const element = ref.current;
    setSlot(element);
    return () => {
      if (useComposeStore.getState().slot === element) setSlot(null);
    };
  }, [setSlot]);
  return <div ref={ref} className={className} />;
}
