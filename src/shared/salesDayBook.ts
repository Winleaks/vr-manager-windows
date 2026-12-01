export type SalesIssuer = 'goodness' | 'vatra';

export interface SalesDayBookRow {
  reference: string;
  customer: string;
  issued: string;
  due: string | null;
  gross: number;
  vat: number;
  net: number;
}

export interface SalesDayBook {
  issuerName: string;
  periodEnd: string;
  rows: SalesDayBookRow[];
}
