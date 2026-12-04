type Poll = (isCurrent: () => boolean) => Promise<boolean | void>;

/** Schedule the next read after this one settles and pause when the tab is hidden. */
export function pollWhileVisible(load: Poll, delayMs: number, immediate = true) {
  let current = true;
  let pending = false;
  let timer: number | undefined;

  function clearTimer() {
    window.clearTimeout(timer);
    timer = undefined;
  }

  function stop() {
    current = false;
    clearTimer();
    document.removeEventListener("visibilitychange", onVisibilityChange);
  }

  function onVisibilityChange() {
    clearTimer();
    if (current && !document.hidden && !pending) timer = window.setTimeout(run, delayMs);
  }

  async function run() {
    timer = undefined;
    if (!current || document.hidden || pending) return;
    pending = true;
    try {
      if (await load(() => current) === false) stop();
    } finally {
      pending = false;
      onVisibilityChange();
    }
  }

  document.addEventListener("visibilitychange", onVisibilityChange);
  if (immediate && !document.hidden) timer = window.setTimeout(run, 0);
  else onVisibilityChange();
  return stop;
}
