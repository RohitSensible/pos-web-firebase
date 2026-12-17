import { useEffect, useRef } from 'react';

/**
 * Reports have no Apply button: runs `apply` whenever `key` (the serialized filter values) changes and differs from
 * `appliedKey` (the same values as last applied). `delay` debounces typed values.
 */
export function useAutoApplyFilters(key: string, appliedKey: string, apply: () => void, delay = 0): void {
  const lastKey = useRef(key);
  const latestApply = useRef(apply);
  useEffect(() => { latestApply.current = apply; });
  useEffect(() => {
    if (key === lastKey.current) return;
    lastKey.current = key;
    if (key === appliedKey) return;
    const timer = window.setTimeout(() => latestApply.current(), delay);
    return () => window.clearTimeout(timer);
  // appliedKey is read only when key changes; re-running on it would cancel a pending apply.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, delay]);
}
