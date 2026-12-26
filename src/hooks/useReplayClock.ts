import { useEffect, useState } from "react";

export function useReplayClock(start: number, end: number) {
  const [time, setTime] = useState(start);
  const [origin, setOrigin] = useState<number>();
  const position = Math.max(start, Math.min(time, end));
  function seek(t: number) {
    setOrigin(undefined);
    setTime(t);
  }
  function toggle() {
    if (origin !== undefined) return setOrigin(undefined);
    const from = position >= end ? start : position;
    setTime(from);
    setOrigin(performance.now() - from * 1000);
  }
  useEffect(() => {
    if (origin === undefined) return;
    const handle = window.setInterval(() => {
      const t = (performance.now() - origin) / 1000;
      setTime(Math.min(t, end));
      if (t >= end) setOrigin(undefined);
    }, 40);
    return () => window.clearInterval(handle);
  }, [end, origin]);
  return { position, seek, playing: origin !== undefined, toggle };
}
