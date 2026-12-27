import {supabaseConfig} from './supabase-config.mjs';
import { createClient } from '@supabase/supabase-js';

const {url,key,configured:ready}=supabaseConfig(import.meta.env);
export const configured=ready;
export const db = configured ? createClient(url, key) : null;
export const money = (cents: number) => new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR' }).format(cents / 100);
export const date = (value: string | null) => value ? new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeZone: 'Asia/Colombo' }).format(new Date(value)) : 'Not activated';
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export function cents(value: string) {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) throw new Error('Enter an amount with up to two decimal places.');
  const [whole, fraction = ''] = value.split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(result) || result > 100_000_000_00) throw new Error('Amount is too large.');
  return result;
}
export function message(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error && 'message' in error) return String(error.message);
  return 'Something went wrong. Please try again.';
}
export async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!db) throw new Error('Supabase is not configured.');
  const { data, error } = await db.rpc(name, args);
  if (error) throw error;
  return data as T;
}
export type Profile = { id: string; role: 'admin' | 'seller' | 'cashier' };
export type Shop = { enabled_tools?:string[]; cashier_limit?:number; pos_type?:string; pos_features?:string[]|null; id: string; owner_id: string; name: string; reference: string; email: string; suspended: boolean; paid_until: string | null; monthly_fee_cents: number; created_at: string };
export type Order = { pos_details?:Record<string,string>; discount_cents?:number; credit_cents?:number; refunded_cents?:number; cancelled_at?:string|null; due_date?: string | null; customer_id?: string | null; customer_address?: string; fulfilment_status?: string; id: string; shop_id: string; customer_name: string; customer_phone: string; total_cents: number; paid_cents: number; note: string; created_at: string; request_id: string };
export type Payment = { id: string; amount_cents: number; method: string; reference: string; created_at: string };
export type SubscriptionPayment = Payment & { shop_id: string; months: number; paid_until: string };
export const access = (shop: Shop) => shop.suspended ? 'Suspended' : shop.paid_until && new Date(shop.paid_until) > new Date() ? 'Active' : 'Expired';
