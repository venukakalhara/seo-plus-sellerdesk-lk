import { useWorkspace, LockBadge } from './Workspace';
import { NavLink } from 'react-router-dom';
import { access } from './lib';
export type Supplier = {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  archived: boolean;
  version: number;
};
export type StockItem = {
  kind: 'product' | 'service';
  price_cents: number;
  id: string;
  name: string;
  sku: string;
  barcode: string;
  category: string;
  average_cost_cents: number | null;
  version: number;
  stock_on_hand: number;
  low_stock_threshold: number;
  low_stock: boolean;
  archived: boolean;
  track_stock: boolean;
};
export type Purchase = {
  id: string;
  supplier_name: string;
  reference: string;
  status: string;
  created_at: string;
};
export type PurchaseLine = {
  id: string;
  item_id: string;
  item_name: string;
  ordered: number;
  received: number;
  unit_cost_cents: number;
};
export const cleanSearch = (value: string) => value.replace(/[,()%_"\\]/g, ' ').trim();
export function InventoryNav() {
  return (
    <nav className="inventory-nav">
      <NavLink end to="/inventory">
        Stock
      </NavLink>
      <NavLink to="/inventory/reorder">
        Reorder <LockBadge tool="reorder" />
      </NavLink>
      <NavLink to="/inventory/batches">Batches &amp; expiry</NavLink>
      <NavLink to="/inventory/purchases">Purchases</NavLink>
      <NavLink to="/inventory/suppliers">Suppliers</NavLink>
      <NavLink to="/inventory/activity">Activity</NavLink>
    </nav>
  );
}
export function useInventoryAccess() {
  const { shop, error } = useWorkspace();
  return { shop, error, loading: !shop && !error, writable: !!shop && access(shop) === 'Active' };
}
