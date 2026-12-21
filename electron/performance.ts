import { AsyncLocalStorage } from 'node:async_hooks';

// Explicit opt-in only. Never collect SQL, arguments, credentials, names or results.
export const profiling = process.env.VR_HUB_PROFILE === '1';
const traces = new AsyncLocalStorage<{ sql: number }>();
let backgroundSql = 0;

export function countStatement() {
  const trace = traces.getStore();
  if (trace) trace.sql++;
  else backgroundSql++;
}

export async function profileHandler<T>(channel: string, role: string, run: () => Promise<T>) {
  const trace = {sql:0};
  const started = performance.now();
  let ok = false;
  try {
    const result = await traces.run(trace, run);
    ok = true;
    return result;
  } finally {
    console.info('[perf:ipc]', {channel, role, ok, sql:trace.sql, ms:Math.round((performance.now()-started)*100)/100});
  }
}

export function startSampling(metrics: () => Array<{type:string;cpu:{percentCPUUsage:number};memory:{workingSetSize:number}}>) {
  if (!profiling) return;
  setInterval(() => {
    const processes = metrics().map(({type,cpu,memory})=>({type,cpu:cpu.percentCPUUsage,workingSetKB:memory.workingSetSize}));
    console.info('[perf:process]', {backgroundSql,processes});
    backgroundSql = 0;
  }, 15000).unref();
}
