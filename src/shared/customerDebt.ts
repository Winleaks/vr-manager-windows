export interface DebtInvoice {
  companyId: number;
  customer: string;
  store: string;
  reference: string;
  issued: string;
  due: string | null;
  gross: number;
  outstanding: number;
}

export interface CustomerDebtReport {
  issuerName: string;
  from: string;
  to: string;
  balanceDate: string;
  invoices: DebtInvoice[];
}
