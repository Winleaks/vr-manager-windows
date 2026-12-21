import { useCallback, useEffect, useRef, useState } from 'react';

// A failed refresh after a committed write must never trigger another write.
export function useLocalList<T>(read: () => Promise<T[]>) {
  const [rows, setRows] = useState<T[]>([]);
  const [state, setState] = useState<'loading' | 'failed' | 'ready'>('loading');
  const sequence = useRef(0);
  const reload = useCallback(async () => {
    const request = ++sequence.current;
    setState('loading');
    setRows([]);
    try {
      const result = await read();
      if (request !== sequence.current) return;
      setRows(result);
      setState('ready');
    } catch {
      if (request === sequence.current) setState('failed');
    }
  }, [read]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { rows, state, reload };
}
