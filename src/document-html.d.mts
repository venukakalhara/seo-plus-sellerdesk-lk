export type DocumentData = {
 shop_name: string; shop_reference: string; generated_at: string;
 order: { id: string; customer_name: string; customer_phone: string; customer_address: string; created_at: string; due_date: string | null; total_cents: number; paid_cents: number };
 lines: { description: string; quantity: number; unit_price_cents: number }[];
 receipt: null | { id: string; amount_cents: number; method: string; reference: string; created_at: string };
};
export function escapeHtml(value: unknown): string;
export function documentHtml(data: DocumentData): string;
