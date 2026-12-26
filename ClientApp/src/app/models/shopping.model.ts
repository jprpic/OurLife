import type { SyncState } from './sync.model';

export type ShoppingCategoryId =
    | 'groceries'
    | 'hygiene'
    | 'health'
    | 'hardware'
    | 'household'
    | 'car'
    | 'online';

export interface ShoppingItem {
    id: string;
    title: string;
    categoryId: ShoppingCategoryId;
    checked: boolean;
    createdAt: string;
    syncStatus?: SyncState;
}

export interface ShoppingCategory {
    id: ShoppingCategoryId;
    label: string;
    subtitle: string;
}

export const shoppingCategories: ShoppingCategory[] = [
    { id: 'groceries', label: 'Groceries', subtitle: 'Supermarket' },
    { id: 'hygiene', label: 'Hygiene', subtitle: 'DM / Müller' },
    { id: 'health', label: 'Health', subtitle: 'Ljekarna / Pharmacy' },
    { id: 'hardware', label: 'Hardware', subtitle: 'Home improvement / DIY' },
    { id: 'household', label: 'Household', subtitle: 'Jysk / Ikea / Tedi' },
    { id: 'car', label: 'Car', subtitle: 'Auto supplies' },
    { id: 'online', label: 'Online', subtitle: 'Amazon / Webshops' },
];
