export const billCredits: readonly string[];
export type DocumentData = {
 logo_data_url?:string; business?:null|{phone:string;whatsapp:string;business_email:string;address:string;registration_number:string;receipt_message:string;return_policy:string;logo_path:string|null};
 shop_name: string; shop_reference: string; generated_at: string;
 order: { discount_cents?:number;credit_cents?:number;refunded_cents?:number;cancelled_at?:string|null; id: string; customer_name: string; customer_phone: string; customer_address: string; created_at: string; due_date: string | null; total_cents: number; paid_cents: number };
 lines: { description: string; quantity: number; unit_price_cents: number }[];
 receipt: null | { id: string; amount_cents: number; method: string; reference: string; created_at: string };
};
export function escapeHtml(value: unknown): string;
export function documentHtml(data: DocumentData): string;
