import { profiling } from '../performance.ts';
import { resolveVrBakerEntities } from './vrBakerEntities.ts';
import { createHash, randomUUID } from 'crypto';

export const VR_BAKER_API_ENDPOINT = 'https://qcblxsbzopvsgohfghrv.supabase.co/functions/v1/external-api';

export interface VrBakerCompany {
  id: string;
  name: string;
  address: string;
  vatNumber: string;
  registrationNumber: string;
}

export interface VrBakerDriver {
  id: string;
  name: string;
}

export interface VrBakerZone {
  id: string;
  name: string;
  color: string;
  driver: VrBakerDriver | null;
}

export interface VrBakerStore {
  id: string;
  name: string;
  address: string;
  postcode?: string;
  phone: string;
  routeOrder: number | null;
  zone: VrBakerZone | null;
  companyId?: string | null;
  company: VrBakerCompany | null;
  platformActive?: boolean;
}

export interface VrBakerStoreMerge { oldStoreId: string; storeId: string }

export interface VrBakerOrderItem {
  id: string;
  productId: string;
  productName: string;
  nameRo: string;
  variantLabel: string;
  unit: string;
  category: string;
  priceStandard: number;
  displayOrder: number | null;
  unitPrice: number;
  quantity: number;
  available: boolean;
}

export interface VrBakerOrder {
  id: string;
  deliveryDate: string;
  status: 'open' | 'locked' | 'delivered';
  updatedAt: string;
  store: VrBakerStore;
  items: VrBakerOrderItem[];
}

export interface VrBakerProduct {
  id: string;
  name: string;
  nameRo: string;
  variantLabel: string;
  unit: string;
  category: string;
  priceStandard: number;
  displayOrder: number | null;
  available: boolean;
}

interface RequestOptions {
  assertCurrent?: () => void;
  fetchImpl?: typeof fetch;
  endpoint?: string;
  timeoutMs?: number;
  maxAttempts?: number;
  wait?: (milliseconds: number) => Promise<void>;
}

// PostgreSQL's uuid type accepts the canonical 8-4-4-4-12 hexadecimal shape
// without requiring RFC version/variant marker bits. VR Baker contains legacy
// UUID rows with those otherwise-valid marker nibbles, so validate exactly the
// database representation instead of rejecting valid database identifiers.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RESPONSE_BYTES = 20 * 1024 * 1024;

function requireRecord(value: unknown, label: string): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} are un format invalid.`);
  }
  return value as Record<string, any>;
}

function requireString(value: unknown, label: string, max = 1000) {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    throw new Error(`${label} este invalid.`);
  }
  return value;
}

function optionalString(value: unknown, max = 2000) {
  return typeof value === 'string' && value.length <= max ? value : '';
}

function requireUuid(value: unknown, label: string) {
  const parsed = requireString(value, label, 64);
  if (!UUID_PATTERN.test(parsed)) throw new Error(`${label} nu este un UUID valid.`);
  return parsed;
}

function finiteNonNegative(value: unknown, label: string) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000_000) {
    throw new Error(`${label} este invalid.`);
  }
  return parsed;
}

function optionalDisplayOrder(value: unknown) {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 1_000_000) {
    throw new Error('Ordinea produsului este invalidă.');
  }
  return parsed;
}

function optionalRouteOrder(value: unknown) {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 1_000_000) {
    throw new Error('Ordinea magazinului în rută este invalidă.');
  }
  return parsed;
}

export function validateWeeklyPeriod(startDate: string, endDate: string) {
  if (!ISO_DATE_PATTERN.test(startDate) || !ISO_DATE_PATTERN.test(endDate)) {
    throw new Error('Perioada trebuie să folosească formatul YYYY-MM-DD.');
  }
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw new Error('Perioada nu este validă.');
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  if (start.getUTCDay() !== 1 || end.getUTCDay() !== 0 || days !== 6) {
    throw new Error('Perioada de facturare trebuie să fie de luni până duminică.');
  }
  return { startDate, endDate };
}

function parseCompany(value: unknown): VrBakerCompany | null {
  if (value === null || value === undefined) return null;
  const company = requireRecord(value, 'Compania VR Baker');
  return {
    id: requireUuid(company.id, 'ID companie'),
    name: requireString(company.name, 'Numele companiei', 300),
    address: optionalString(company.address),
    vatNumber: optionalString(company.vat_number, 100),
    registrationNumber: optionalString(company.registration_number, 100),
  };
}

function parseDriver(value: unknown): VrBakerDriver | null {
  if (value === null || value === undefined) return null;
  const driver = requireRecord(value, 'Șoferul zonei VR Baker');
  return {
    id: requireUuid(driver.id, 'ID șofer'),
    name: requireString(driver.name, 'Numele șoferului', 300),
  };
}

function parseZone(value: unknown): VrBakerZone | null {
  if (value === null || value === undefined) return null;
  const zone = requireRecord(value, 'Zona VR Baker');
  return {
    id: requireUuid(zone.id, 'ID zonă'),
    name: requireString(zone.name, 'Numele zonei', 300),
    color: optionalString(zone.color, 32) || '#64748B',
    driver: parseDriver(zone.driver),
  };
}

function parseStore(value: unknown): VrBakerStore {
  const store = requireRecord(value, 'Magazinul VR Baker');
  const company = parseCompany(store.client_company);
  const companyId = store.client_company_id == null ? company?.id ?? null : requireUuid(store.client_company_id, 'ID companie magazin');
  if (company && companyId?.toLowerCase() !== company.id.toLowerCase()) throw new Error('Asocierea companiei magazinului este inconsistentă.');
  return {
    id: requireUuid(store.id, 'ID magazin'),
    name: requireString(store.name, 'Numele magazinului', 300),
    address: optionalString(store.address),
    postcode: optionalString(store.postcode, 20),
    phone: optionalString(store.phone, 100),
    routeOrder: optionalRouteOrder(store.route_order),
    zone: parseZone(store.zone),
    companyId,
    company,
    platformActive: typeof store.active === 'boolean' ? store.active : undefined,
  };
}

function parseProduct(value: unknown): VrBakerProduct {
  const product = requireRecord(value, 'Produsul VR Baker');
  return {
    id: requireUuid(product.id, 'ID produs'),
    name: requireString(product.name, 'Numele produsului', 300),
    nameRo: optionalString(product.name_ro, 300),
    variantLabel: optionalString(product.variant_label, 200),
    unit: optionalString(product.unit, 50) || 'buc',
    category: optionalString(product.category, 100) || 'patisserie',
    priceStandard: finiteNonNegative(product.price_standard ?? 0, 'Prețul standard'),
    displayOrder: optionalDisplayOrder(product.display_order),
    available: product.available !== false,
  };
}

function parseOrder(value: unknown): VrBakerOrder {
  const order = requireRecord(value, 'Comanda VR Baker');
  const status = requireString(order.status, 'Statusul comenzii', 20);
  if (status !== 'open' && status !== 'locked' && status !== 'delivered') {
    throw new Error('API-ul a returnat un status de comandă neacceptat.');
  }
  if (!ISO_DATE_PATTERN.test(String(order.delivery_date || ''))) throw new Error('Data livrării este invalidă.');
  if (!Array.isArray(order.order_items) || order.order_items.length > 10_000) {
    throw new Error('Pozițiile comenzii au un format invalid.');
  }
  const items = order.order_items.map((rawItem: unknown) => {
    const item = requireRecord(rawItem, 'Poziția comenzii');
    const product = parseProduct(item.products);
    return {
      ...product,
      id: requireUuid(item.id, 'ID poziție'),
      productId: product.id,
      productName: product.name,
      unitPrice: finiteNonNegative(item.unit_price_snapshot, 'Prețul poziției'),
      quantity: finiteNonNegative(item.quantity, 'Cantitatea poziției'),
    } satisfies VrBakerOrderItem;
  }).filter((item: VrBakerOrderItem) => item.quantity > 0);
  return {
    id: requireUuid(order.id, 'ID comandă'),
    deliveryDate: String(order.delivery_date),
    status,
    updatedAt: requireString(order.updated_at, 'Data actualizării', 100),
    store: parseStore(order.client_store),
    items,
  };
}

export class VrBakerApiClient {
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly endpoint: string;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;
  private readonly assertCurrent?: () => void;
  private readonly wait: (milliseconds: number) => Promise<void>;

  constructor(token: string, options: RequestOptions = {}) {
    if (typeof token !== 'string' || token.length < 32 || token.length > 512) {
      throw new Error('Tokenul VR Baker API este invalid.');
    }
    this.assertCurrent = options.assertCurrent;
    this.token = token;
    this.fetchImpl = options.fetchImpl || fetch;
    this.endpoint = options.endpoint || VR_BAKER_API_ENDPOINT;
    this.timeoutMs = options.timeoutMs || 15_000;
    this.maxAttempts = options.maxAttempts || 3;
    this.wait = options.wait || ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  }

  publicationScope() {
    return createHash('sha256').update(JSON.stringify([this.endpoint,this.token])).digest('hex');
  }

  async request<T>(action: string, payload: Record<string, unknown> = {}, idempotencyKey?: string): Promise<T> {
    let lastError = new Error('VR Baker Platform nu este disponibilă.');
    // The durable Writer queues own the retry budget for these commands.
    const limit = action === 'pastry.post' || action === 'pastry.edit' ? 1 : this.maxAttempts;
    for (let attempt = 1; attempt <= limit; attempt += 1) {
      this.assertCurrent?.();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const bodyText = JSON.stringify(action==='pastry.edit' ? {action, declaration:payload} : {...payload,action});
        if (profiling) console.info('[perf:platform-request]', {attempt,bytes:Buffer.byteLength(bodyText)});
        const response = await this.fetchImpl(this.endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-API-Key': this.token,
            'X-Request-ID': randomUUID(),
            ...(idempotencyKey ? {'Idempotency-Key': idempotencyKey} : {}),
          },
          // The envelope reserves "action" for routing. The pastry RPC also names its command "action".
          body: bodyText,
          signal: controller.signal,
        });
        const raw = await response.text();
        if (profiling) console.info('[perf:platform-response]', {status:response.status,bytes:Buffer.byteLength(raw)});
        if (Buffer.byteLength(raw, 'utf8') > MAX_RESPONSE_BYTES) throw new Error('Răspunsul VR Baker este prea mare.');
        let body: any;
        try { body = JSON.parse(raw); } catch { throw new Error('VR Baker a returnat un răspuns invalid.'); }
        if (response.ok && body?.success === true) return body.data as T;
        lastError = new Error(typeof body?.error === 'string' ? body.error : 'Cererea VR Baker a eșuat.');
        if(response.status===429) {
          const header=response.headers.get('retry-after');
          const seconds=header && /^\d+$/.test(header) ? Number(header)*1000 : header ? Date.parse(header)-Date.now() : 60_000;
          throw Object.assign(lastError,{retryable:true,retryAfterMs:Math.max(5_000,Number.isFinite(seconds)?seconds:60_000)});
        }
        if (response.status < 500) {
          throw Object.assign(lastError, { retryable: false, status: response.status, stockConflict: response.status === 409 && body?.code === 'stock_conflict' });
        }
      } catch (error) {
        lastError = error instanceof Error && error.name === 'AbortError'
          ? new Error('Conexiunea cu VR Baker a expirat.')
          : error instanceof Error ? error : lastError;
        if ((error as any)?.retryAfterMs || (error as { retryable?: boolean })?.retryable === false || attempt >= limit) break;
      } finally {
        clearTimeout(timeout);
      }
      if (attempt < limit) await this.wait(250 * attempt);
    }
    throw lastError;
  }

  async health() {
    return this.request<{ status: string; credential_id: string; timestamp: string }>('health');
  }

  async fetchWeeklyOrders(startDate: string, endDate: string) {
    return (await this.fetchWeeklyBillingSnapshot(startDate, endDate)).orders;
  }

  async fetchWeeklyBillingSnapshot(startDate: string, endDate: string) {
    validateWeeklyPeriod(startDate, endDate);
    const collected: VrBakerOrder[] = [];
    const zones = new Map<string, VrBakerZone>();
    let cursor: string | null = null;
    for (let page = 0; page < 100; page += 1) {
      const data = await this.request<{ orders: unknown[]; zones?: unknown[]; next_cursor?: string | null; includes_delivered?: boolean }>('orders.weekly_export', {
        week_start: startDate,
        week_end: endDate,
        cursor,
        limit: 1000,
        include_delivered: true,
      });
      if (!data || !Array.isArray(data.orders)) throw new Error('Exportul săptămânal VR Baker este invalid.');
      if (data.includes_delivered !== true) throw new Error('API-ul VR Baker trebuie actualizat pentru a include comenzile livrate. Importul a fost oprit pentru a evita facturarea incompletă.');
      const parsed = data.orders.map(parseOrder);
      collected.push(...parsed);
      if (data.zones !== undefined) {
        if (!Array.isArray(data.zones) || data.zones.length > 5_000) throw new Error('Lista zonelor VR Baker este invalidă.');
        for (const rawZone of data.zones) {
          const zone = parseZone(rawZone);
          if (!zone) throw new Error('Zona VR Baker este invalidă.');
          zones.set(zone.id, zone);
        }
      }
      for (const order of parsed) {
        if (order.store.zone) zones.set(order.store.zone.id, order.store.zone);
      }
      const next = data.next_cursor || null;
      if (!next) {
        return {
          orders: collected,
          zones: [...zones.values()].sort((a, b) => a.name.localeCompare(b.name, 'ro')),
        };
      }
      if (!UUID_PATTERN.test(next) || next === cursor) throw new Error('Paginarea VR Baker este invalidă.');
      cursor = next;
    }
    throw new Error('Exportul VR Baker a depășit limita de paginare.');
  }

  async fetchProducts() {
    // products.list filters by exact availability, defaulting to orderable only.
    const groups = await Promise.all([true, false].map(async available => {
      const data = await this.request<unknown[]>('products.list', { available, limit: 1000 });
      if (!Array.isArray(data)) throw new Error('Catalogul VR Baker este invalid.');
      if (data.length >= 1000) throw new Error('Catalogul VR Baker a atins limita API; sincronizarea a fost oprită pentru a evita un import incomplet.');
      return data.map(value => {
        if (requireRecord(value, 'Produsul VR Baker').available !== available) {
          throw new Error('Disponibilitatea produselor VR Baker este inconsistentă. Reia sincronizarea.');
        }
        return parseProduct(value);
      });
    }));
    const products = groups.flat();
    if (!products.length) throw new Error('Catalogul VR Baker este gol; produsele locale nu au fost modificate.');
    if (new Set(products.map(product => product.id)).size !== products.length) {
      throw new Error('Catalogul VR Baker conține produse duplicate. Reia sincronizarea.');
    }
    return products;
  }

  async fetchInvoicePrices(storeIdInput: string) {
    const storeId = requireUuid(storeIdInput, 'Magazinul').toLowerCase();
    const data = await this.request<{ store_id: unknown; prices: unknown[] }>('products.invoice_prices', { store_id: storeId });
    if (!data || requireUuid(data.store_id, 'Magazinul din răspuns').toLowerCase() !== storeId || !Array.isArray(data.prices) || data.prices.length >= 1000) {
      throw new Error('Tarifele VR Baker nu corespund magazinului facturat sau sunt incomplete.');
    }
    const prices = new Map<string, number>();
    for (const value of data.prices) {
      const row = requireRecord(value, 'Tariful');
      const productId = requireUuid(row.product_id, 'Produsul').toLowerCase();
      if (prices.has(productId) || typeof row.unit_price !== 'number') throw new Error('Tarif VR Baker invalid sau duplicat.');
      prices.set(productId, finiteNonNegative(row.unit_price, 'Prețul clientului'));
    }
    return prices;
  }

  async fetchCompanies() {
    const data = await this.request<unknown[]>('companies.list', { limit: 5000 });
    if (!Array.isArray(data)) throw new Error('Lista companiilor VR Baker este invalidă.');
    return data.map((value) => {
      const company = parseCompany(value);
      if (!company) throw new Error('Compania VR Baker este invalidă.');
      return company;
    });
  }

  async fetchEntitySnapshot(storeIds?:string[]) {
    const selection=storeIds?.map(id=>requireUuid(id,'Magazinul').toLowerCase());
    if(selection && (!selection.length || selection.length>50 || new Set(selection).size!==selection.length)) throw Error('Selecție de magazine invalidă.');
    const results = await Promise.all(['companies.list', 'stores.list'].map(action =>
      this.request<unknown>(action, { limit: 5000, include_meta: true,...(action==='stores.list' && selection ? {store_ids:selection} : {}) })));
    const rows = results.map(value => {
      const envelope = requireRecord(value, 'Exportul complet de entități (necesită API actualizat)');
      if (envelope.version !== 1 || envelope.complete !== true || !Array.isArray(envelope.rows) ||
          !Number.isSafeInteger(envelope.count) || envelope.count !== envelope.rows.length || envelope.count <= 0) {
        throw new Error('Exportul de clienți/magazine este gol sau incomplet. Datele locale au fost păstrate; verifică API-ul VR Baker.');
      }
      return envelope.rows;
    });
    const companies = rows[0].map(value => {
      const company = parseCompany(value);
      if (!company) throw new Error('Compania VR Baker este invalidă.');
      return company;
    });
    const stores = rows[1].map(value => {
      const store = parseStore(value);
      if (typeof store.platformActive !== 'boolean') throw new Error('Statutul magazinului VR Baker lipsește. Datele locale au fost păstrate.');
      const raw = requireRecord(value, 'Magazinul');
      if ((raw.client_company_id == null ? null : requireUuid(raw.client_company_id, 'Compania magazinului').toLowerCase()) !== (store.companyId?.toLowerCase() ?? null)) {
        throw new Error('Asocierea magazinului nu poate fi verificată în exportul VR Baker.');
      }
      return store;
    });
    if(selection && (stores.length!==selection.length || stores.some(s=>!selection.includes(s.id.toLowerCase()))))
      throw Error('Exportul nu conține toate magazinele solicitate.');
    const companyIds = new Set(companies.map(row => row.id.toLowerCase()));
    if (companyIds.size !== companies.length || new Set(stores.map(row => row.id.toLowerCase())).size !== stores.length ||
        stores.some(row => row.company && !companyIds.has(row.company.id.toLowerCase()))) {
      throw new Error('Exportul VR Baker conține asocieri inconsistente sau ID-uri duplicate. Reîncearcă sincronizarea.');
    }
    const metadata = requireRecord(results[1], 'Exportul magazinelor');
    const merges: VrBakerStoreMerge[] = [];
    if (metadata.merges !== undefined) {
      if (!Array.isArray(metadata.merges) || metadata.merges_complete !== true) throw new Error('Lista unirilor de magazine este incompletă.');
      const seen = new Set<string>();
      const current = new Set(stores.map(row=>row.id.toLowerCase()));
      for (const value of metadata.merges) {
        const row = requireRecord(value, 'Unirea magazinului');
        const oldStoreId = requireUuid(row.old_store_id, 'Magazinul anterior').toLowerCase();
        const storeId = requireUuid(row.store_id, 'Magazinul păstrat').toLowerCase();
        if (seen.has(oldStoreId) || current.has(oldStoreId) || !current.has(storeId)) throw new Error('Asociere de magazine unite invalidă.');
        seen.add(oldStoreId); merges.push({oldStoreId,storeId});
      }
    }
    const resolved = resolveVrBakerEntities(companies, stores);
    return { ...resolved, merges };
  }

  async fetchStores() {
    const data = await this.request<unknown[]>('stores.list', { limit: 5000 });
    if (!Array.isArray(data)) throw new Error('Lista magazinelor VR Baker este invalidă.');
    return data.map(parseStore);
  }
}
