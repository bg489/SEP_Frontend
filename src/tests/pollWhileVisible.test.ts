import { afterEach, expect, it, vi } from "vitest";
import { pollWhileVisible } from "../utils/pollWhileVisible";

afterEach(() => vi.useRealTimers());

it("skips hidden tabs, waits for each read to finish, and stops on completion", async () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  let complete!: (keepPolling: boolean) => void;
  const pending = new Promise<boolean>(resolve => { complete = resolve; });
  const load = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(false);
  const stop = pollWhileVisible(load, 15_000);
  try {
    await vi.advanceTimersByTimeAsync(60_000);
    expect(load).not.toHaveBeenCalled();

    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(14_999);
    expect(load).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(load).toHaveBeenCalledTimes(1);

    complete(true);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(load).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(load).toHaveBeenCalledTimes(2);
  } finally { stop(); }
});
