import { useEffect, useState } from 'react';
import { api } from '../shared/api';

// The sidebar and active route mount together. Only share an outstanding read.
let reading: ReturnType<typeof api.system.getDeviceRole> | undefined;
export function useCashRole() {
  const [role, setRole] = useState<'writer' | 'viewer'>('viewer');
  useEffect(() => {
    let current = true;
    reading ??= api.system.getDeviceRole().finally(() => { reading = undefined; });
    void reading.then(state => { if (current) setRole(state.role); }).catch(() => {});
    return () => { current = false; };
  }, []);
  return role;
}
